import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading

lock = threading.Lock()
dependencies = ("fmt", "TulipHook", "result", "json", "nontype_functional", "asp2", "arc")
systemlibs = (
    "kernel32", "user32", "gdi32", "winspool", "shell32", "ole32", "oleaut32", "uuid",
    "comdlg32", "advapi32", "opengl32", "delayimp", "ws2_32", "userenv"
)


def configure(sdk, template, deps, config):
    compiler = shutil.which("clang-cl")
    linker = shutil.which("lld-link")
    if not compiler or not linker:
        raise ValueError("install LLVM for Windows with clang-cl and lld-link.")
    sdk, template, deps = (Path(item).resolve(strict=True) for item in (sdk, template, deps))
    version = (sdk / "VERSION").read_text().strip()
    if not version.startswith("6."):
        raise ValueError("this compiler requires a Geode 6 SDK.")
    headers = sdk / "loader/include"
    includes = [
        headers, headers / "Geode/cocos/include", headers / "Geode/cocos/extensions",
        headers / "Geode/fmod", template / "bindings/bindings", template / "binding-source/bindings/include",
        *(deps / name / "include" for name in dependencies)
    ]
    libs = [
        *(headers / "link/win64" / (name + ".lib") for name in ("libcocos2d", "libExtensions", "glew32", "fmod")),
        template / "bindings/GeodeBindings.lib", template / "_deps/arc-build/arc.lib",
        template / "_deps/asp2-build/asp.lib", template / "_deps/fmt-build/fmt.lib",
        sdk / "bin" / version / "Geode.lib"
    ]
    for item in [*includes, *libs, sdk / "entry.cpp"]:
        if not item.exists():
            raise FileNotFoundError(item)
    settings = dict(compiler=compiler, linker=linker, includes=includes, libs=libs, entry=sdk / "entry.cpp")
    config.parent.mkdir(exist_ok=True, parents=True)
    config.write_text(json.dumps(settings, default=str, indent=2), encoding="utf8")


def run(command, work, timeout=300):
    env = {key: value for key, value in os.environ.items() if key.upper() not in ("CL", "_CL_", "LINK", "_LINK_")}
    result = subprocess.run(command, cwd=work, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            timeout=timeout, text=True, encoding="utf8", errors="replace")
    if result.returncode:
        raise RuntimeError(result.stdout.strip() or f"{Path(command[0]).name} exited with status {result.returncode}")


#//////////////////////////////////////////////////////////////////////#


def baseflags(config):
    return [
        config["compiler"], "/nologo", "/TP", "/std:c++latest", "/clang:-std=c++23", "/MD", "/EHsc",
        "/DNDEBUG", "/DWIN32", "/D_WINDOWS", "/DNOMINMAX", "/D_HAS_ITERATOR_DEBUGGING=0",
        "/DARC_FEATURE_TIME=1", "/DMAT_JSON_DYNAMIC=1", "/DGEODE_COMP_GD_VERSION=22091",
        "/DGEODE_GD_VERSION=2.2091", '/DGEODE_GD_VERSION_STRING="2.2091"', "/bigobj", "/O1",
        "/clang:-ferror-limit=15", "/clang:-Werror=return-type",
        *["/I" + path for path in config["includes"]]
    ]


def precompile(config, cache):
    header = Path(config["includes"][0]) / "Geode/loader/Mod.hpp"
    code = header.read_text(encoding="utf8")
    start = code.index("#ifdef GEODE_MOD_ID")
    stop = code.index("#endif", start) + len("#endif")
    key = hashlib.sha256((code + str(baseflags(config)) + str(Path(config["compiler"]).stat().st_mtime_ns)).encode())
    cache = cache / key.hexdigest()[:16]
    cache.mkdir(exist_ok=True, parents=True)
    overlay = cache / "overlay.json"
    common = cache / "common.hpp"
    pch = cache / "common.pch"
    entry = cache / "entry.obj"
    flags = [*baseflags(config), "/clang:-ivfsoverlay", "/clang:" + str(overlay), "/I" + str(cache),
             "/FIcommon.hpp", "/Fp" + str(pch)]
    if not entry.exists() or not pch.exists():
        mapped = cache / "commonmod.hpp"
        mapped.write_text(code[:start] + code[stop:], encoding="utf8")
        (cache / "sprite.hpp").write_text(code[start:stop] + "\n", encoding="utf8")
        common.write_text("#include <Geode/Geode.hpp>\n", encoding="utf8")
        overlay.write_text(json.dumps({"version": 0, "case-sensitive": False, "use-external-names": False,
                                      "roots": [{"type": "file", "name": header.as_posix(),
                                                 "external-contents": mapped.as_posix()}]}), encoding="utf8")
        run([*flags, "/Yccommon.hpp", "/Fo" + str(entry), "/c", "--", config["entry"]], cache, 900)
    return [*flags, "/Yucommon.hpp"], entry


#//////////////////////////////////////////////////////////////////////#


def build(root: Path, out: Path, sdkconfig: Path) -> Path:
    root = root.resolve(strict=True)
    out = out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    config = json.loads(sdkconfig.read_text(encoding="utf8"))
    modid = json.loads((root / "mod.json").read_text(encoding="utf-8-sig"))["id"]
    if not re.fullmatch(r"[a-zA-Z0-9_-]+\.[a-zA-Z0-9_.-]{1,128}", modid):
        raise ValueError("invalid mod id.")
    sources = [path for path in sorted(root.rglob("*")) if path.suffix.lower() in (".cpp", ".cc", ".cxx")
               and (path.parent == root or path.relative_to(root).parts[0] == "src")]
    if not sources:
        raise ValueError("no C++ files in the project root or src folder.")
    with lock:
        flags, entry = precompile(config, sdkconfig.resolve().parent / "cache")
    deps = root / ".geode-deps"
    includes = [root, root / "src", root / "include", root / "src/include", deps, *sorted(deps.glob("*/include"))]
    local = out / "project.hpp"
    definitions = [f'#define GEODE_MOD_ID "{modid}"', '#include "sprite.hpp"']
    cmake = root / "CMakeLists.txt"
    if cmake.is_file():
        script = cmake.read_text(encoding="utf8", errors="replace")
        project = re.search(r"^\s*project\s*\(\s*([a-zA-Z_][a-zA-Z0-9_-]{0,100})(?=[\s)])", script, re.I | re.M)
        if project:
            name = project[1].replace("-", "_")
            definitions.extend([f"#define PROJECT_NAME {name}", f"#define {name}_EXPORTS 1"])
        for group in re.findall(r"^\s*target_compile_definitions\s*\(([^)]*)\)", script, re.I | re.M):
            for item in group.split():
                if re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]{0,100}_(?:EXPORTING|EXPORTS)", item):
                    definitions.append(f"#define {item} 1")
    local.write_text("\n".join(definitions) + "\n", encoding="utf8")
    flags += ["/FI" + str(local), *["/I" + str(path) for path in includes if path.is_dir()]]
    objects = [entry]
    for index, source in enumerate(sources):
        if not source.resolve().is_relative_to(root):
            raise ValueError("source path outside project.")
        obj = out / f"{index}.obj"
        run([*flags, "/Fo" + str(obj), "/c", "--", source], out)
        objects.append(obj)
    dll = out / (modid + ".dll")
    run([config["linker"], "/nologo", "/dll", "/machine:x64", "/incremental:no", "/opt:ref", "/opt:icf",
         "/out:" + str(dll), *objects, *config["libs"], *[name + ".lib" for name in systemlibs],
         *sorted(deps.glob("*/*.lib"))], out)
    return dll


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--configure", action="store_true")
    parser.add_argument("paths", type=Path, nargs="+")
    args = parser.parse_args()
    try:
        if args.configure:
            configure(*args.paths)
        else:
            print(build(*args.paths))
    except (ValueError, OSError, RuntimeError, subprocess.TimeoutExpired) as error:
        sys.exit(str(error))
