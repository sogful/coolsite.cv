import argparse
import gzip
import json
from pathlib import Path
import re
import struct

from toolchain import precompile


def archive(path, files):
    with path.open("wb") as raw, gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0, compresslevel=5) as stream:
        for name, data in sorted(files.items()):
            if isinstance(data, Path):
                data = data.read_bytes()
            if re.search(rb"(?i)[a-z]:[\\/](users|documents and settings)[\\/]", data):
                raise ValueError("local path in " + name)
            key = name.encode()
            stream.write(struct.pack("<II", len(key), len(data)))
            stream.write(key)
            stream.write(data)


def headers(folder, prefix):
    types = {"", ".h", ".hpp", ".hxx", ".inc", ".inl", ".ipp", ".def", ".tcc", ".idl"}
    return {prefix + "/" + path.relative_to(folder).as_posix(): path
            for path in folder.rglob("*") if path.is_file() and path.suffix.lower() in types}


#//////////////////////////////////////////////////////////////////////#


def pack(config, clang, output):
    settings = json.loads(config.read_text(encoding="utf8"))
    _, entry = precompile(settings, config.resolve().parent / "cache")
    cache = entry.parent
    files = headers(clang, "clang")
    for index, path in enumerate(settings["includes"]):
        if index not in (1, 2, 3):
            files.update(headers(Path(path), "i" + str(index)))
    files["i0/Geode/loader/Mod.hpp"] = cache / "commonmod.hpp"
    files["sprite.hpp"] = cache / "sprite.hpp"
    files["common.hpp"] = cache / "common.hpp"
    name = "i0/Geode/utils/file.hpp"
    files[name] = files[name].read_bytes().replace(b"constexpr FileError(", b"          FileError(")
    output.mkdir(exist_ok=True, parents=True)
    archive(output / "sdk.gz", files)
    libraries = {"lib/entry.obj": entry}
    for path in map(Path, settings["libs"]):
        data = path.read_bytes()
        if path.name == "arc.lib":
            pattern = rb"(?i)[a-z]:[\\/]users[\\/][^\x00\r\n]{1,350}?[\\/]deps[\\/](?=arc[\\/])"
            data = re.sub(pattern, lambda match: b"/" + b"_" * (len(match[0]) - 2) + b"/", data)
        libraries["lib/" + path.name] = data
    archive(output / "libs.gz", libraries)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("config", type=Path, help="toolchain.py --configure output")
    parser.add_argument("clang", type=Path, help="Clang 18 built-in include directory")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "runtime")
    args = parser.parse_args()
    pack(args.config, args.clang, args.output)
