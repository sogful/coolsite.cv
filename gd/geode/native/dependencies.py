from pathlib import Path
import hashlib
import json
import re
import struct
import urllib.request
import zipfile
import zlib

api = "https://api.geode-sdk.org/v1/mods/"
maxsize = 128 * 1024 * 1024
headers = (".h", ".hpp", ".hxx", ".inl", ".ipp", ".inc", ".tpp")
documents = ("about.md", "support.md", "changelog.md", "logo.png", "license", "license.md", "license.txt")


def safe(name):
    return all(part and not part.startswith(".") and not part.endswith((".", " ")) and
               not re.search(r'[\\:*?"<>|\x00-\x1f]', part) and not Path(part).is_reserved()
               for part in name.split("/"))


def get(url, path, digest=None):
    if path.exists() and (not digest or hashlib.sha256(path.read_bytes()).hexdigest() == digest):
        return path
    request = urllib.request.Request(url, headers={"User-Agent": "GeodeModConverter/1.0"})
    with urllib.request.urlopen(request, timeout=40) as response:
        data = response.read(maxsize + 1)
    if len(data) > maxsize or (digest and hashlib.sha256(data).hexdigest() != digest):
        raise ValueError("download failed integrity check for " + path.name)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def releases(mod, cache):
    if not re.fullmatch(r"[a-z0-9_-]+\.[a-z0-9_.-]+", mod) or not safe(mod):
        raise ValueError("invalid mod id")
    path = get(f"{api}{mod}/versions?per_page=100&page=1", cache / (mod + ".json"))
    return json.loads(path.read_bytes())["payload"]["data"]


def package(row, cache):
    mod, version = row["mod_id"], row["version"]
    if not safe(mod) or not re.fullmatch(r"[a-z0-9_.+-]+", version, re.I):
        raise ValueError("invalid package version")
    return get(f"{api}{mod}/versions/{version}/download", cache / f"{mod}-{version}.geode", row["hash"])


def read(archive, info):
    if info.file_size > maxsize or info.compress_size > maxsize:
        raise ValueError("package entry too large")
    if info.compress_type != 93 or hasattr(zipfile, "ZIP_ZSTANDARD"):
        return archive.read(info)
    import zstandard
    with open(archive.filename, "rb") as stream:
        stream.seek(info.header_offset + 26)
        name, extra = struct.unpack("<HH", stream.read(4))
        stream.seek(name + extra, 1)
        data = zstandard.ZstdDecompressor(max_window_size=maxsize).decompress(
            stream.read(info.compress_size), max_output_size=info.file_size + 1)
    if len(data) != info.file_size or zlib.crc32(data) != info.CRC:
        raise ValueError("invalid Zstandard entry")
    return data


def contents(path, accept):
    result = {}
    size = 0
    with zipfile.ZipFile(path) as archive:
        for info in archive.infolist():
            name = info.filename
            if info.is_dir() or not safe(name) or not accept(name):
                continue
            size += info.file_size
            if size > maxsize or name in result:
                raise ValueError("invalid package contents")
            result[name] = read(archive, info)
    return result


#//////////////////////////////////////////////////////////////////////#


def compatible(row):
    return (row["status"] == "accepted" and row["gd"].get("win") in ("2.2091", "*")
            and re.match(r"^v?6\.[01]\.", row["geode"]))


def apifiles(mod, path):
    files = contents(path, lambda name: name.endswith(headers) or name == mod + ".lib")
    if mod == "capeling.garage-stats-menu" and "stats_api.hpp" in files:
        files["StatsDisplayAPI.h"] = Path(__file__).with_name("stats.hpp").read_bytes()
    for name, data in files.items():
        if not name.endswith(".lib") and not name.startswith("include/"):
            name = "include/" + name
        yield name, data


def cue(cache):
    base = "https://raw.githubusercontent.com/dankmeme01/cue/e80ac94/"
    hashes = {
        "include/cue/PlayerIcon.hpp": "da121726baa549438ba42cad17cb8ab6fff56240138958807fba37a5a9168dd3",
        "src/PlayerIcon.cpp": "0621c475cfa9f19abe314e4543f404e615c1ae1792d19f4c8fb87165456a1390",
        "LICENSE": "9b952907621563c6a4f8eb85cc9e3f4af365244f66671eb846116e47d2f08ede"
    }
    files = {name: get(base + name, cache / "cue" / name, digest).read_text(encoding="utf8")
             for name, digest in hashes.items()}
    code = files["src/PlayerIcon.cpp"].replace("#include <cue/PlayerIcon.hpp>", "")
    code = re.sub(r"^(bool|void|PlayerIcon\*) PlayerIcon::", r"inline \1 PlayerIcon::", code, flags=re.M)
    return {"cue/PlayerIcon.hpp": (files["include/cue/PlayerIcon.hpp"] + "\n" + code).encode(),
            "cue/LICENSE.txt": files["LICENSE"].encode()}


def uses(root, dependency):
    script = root / "CMakeLists.txt"
    return script.is_file() and dependency in script.read_text(encoding="utf8", errors="replace")


def jasmine():
    return {
        "jasmine/hook.hpp": Path(__file__).with_name("jasmine.hpp").read_bytes(),
        "jasmine/setting.hpp": b'#include "hook.hpp"\n',
        "jasmine/web.hpp": b"#include <Geode/utils/web.hpp>\n"
    }


def prepare(root, cache):
    manifest = json.loads((root / "mod.json").read_bytes())
    manifest.update(gd={"win": "2.2091"}, geode="6.1.0")
    dependencies = manifest.get("dependencies", {})
    if isinstance(dependencies, list):
        dependencies = {item["id"]: {k: v for k, v in item.items() if k != "id"} for item in dependencies}
        manifest["dependencies"] = dependencies
    for mod, rule in list(dependencies.items()):
        options = rule if isinstance(rule, dict) else {}
        if options.get("platforms") and "win" not in options["platforms"]:
            del dependencies[mod]
            continue
        rows = releases(mod, cache)
        row = next(filter(compatible, rows), None)
        local = cache / "local" / (mod + ".geode")
        if row:
            version = row["version"]
            source = package(row, cache) if row["api"] else None
        elif local.exists():
            item = json.loads(contents(local, lambda name: name == "mod.json")["mod.json"])
            if item["id"] != mod or item["gd"].get("win") != "2.2091" or not item["geode"].startswith("6."):
                raise ValueError("incompatible local dependency " + mod)
            version = item["version"].lstrip("v")
            source = local
        elif options.get("required") is False or options.get("importance") in ("suggested", "recommended"):
            continue
        else:
            raise ValueError("no compatible Windows dependency for " + mod)
        constraint = ">=v" + version
        dependencies[mod] = {**rule, "version": constraint} if isinstance(rule, dict) else constraint
        if not source:
            continue
        output = root / ".geode-deps" / mod
        for name, data in apifiles(mod, source):
            path = output / name
            if not path.resolve().is_relative_to(root.resolve()):
                raise ValueError("invalid dependency destination")
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(data)
    extras = {}
    if uses(root, "dankmeme01/cue"):
        extras.update(cue(cache))
    if uses(root, "hiimjasmine00/jasmine-tools"):
        extras.update(jasmine())
    for name, data in extras.items():
        path = root / ".geode-deps" / name
        if not path.resolve().is_relative_to(root.resolve()):
            raise ValueError("invalid dependency destination")
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_bytes(data)
    return manifest


#//////////////////////////////////////////////////////////////////////#


def resources(root, cache):
    manifest = json.loads((root / "mod.json").read_bytes())
    mod = manifest["id"]
    result = {}
    if manifest.get("resources"):
        version = manifest["version"].lstrip("v")
        row = next((r for r in releases(mod, cache) if r["version"] == version and r["status"] == "accepted"), None)
        if not row:
            raise ValueError(f"no indexed resource bundle for {mod} {version}")
        result = contents(package(row, cache), lambda name: name.startswith("resources/" + mod + "/")
                          and not name.lower().endswith((".dll", ".exe", ".lib", ".so", ".dylib")))
    for path in root.iterdir():
        if path.is_file() and path.name.lower() in documents:
            result[path.name.lower()] = path.read_bytes()
    for pattern in manifest.get("api", {}).get("include", []):
        if ".." in pattern or ":" in pattern or pattern.startswith(("/", "\\")):
            raise ValueError("invalid API header pattern")
        for path in root.glob(pattern):
            if path.is_file() and path.resolve().is_relative_to(root.resolve()) and path.name.endswith(headers):
                result[path.relative_to(root).as_posix()] = path.read_bytes()
    if uses(root, "dankmeme01/cue"):
        result["licenses/cue.txt"] = cue(cache)["cue/LICENSE.txt"]
    return result
