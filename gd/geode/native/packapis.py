import argparse
import json
from pathlib import Path
import zipfile

from dependencies import apifiles, compatible, cue, jasmine, package, releases

apis = (
    "alphalaneous.alphas-ui-pack", "alphalaneous.alphas_geode_utils", "alphalaneous.editortab_api",
    "alphalaneous.level-storage-api", "capeling.garage-stats-menu", "dasshu.badgified",
    "fryy_55.amber", "prevter.imageplus"
)


def pack(cache, output):
    index = {}
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w") as archive:
        def write(name, data):
            entry = zipfile.ZipInfo(name)
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)

        for mod in apis:
            row = next(filter(compatible, releases(mod, cache)))
            archivepath = package(row, cache)
            index[mod] = {"version": row["version"], "hash": row["hash"]}
            for name, data in sorted(apifiles(mod, archivepath)):
                write(mod + "/" + name, data)
        local = cache / "local"
        if local.is_dir():
            for path in sorted(local.glob("*.geode")):
                if path.stem not in ("xblazegmd.geode-api", "hjfod.gmd-api"):
                    continue
                with zipfile.ZipFile(path) as source:
                    item = json.loads(source.read("mod.json"))
                mod = item["id"]
                if mod != path.stem or item["gd"].get("win") != "2.2091" or not item.get("api"):
                    raise ValueError("invalid local API " + path.name)
                index[mod] = {"version": item["version"].lstrip("v"), "local": True}
                for name, data in sorted(apifiles(mod, path)):
                    write(mod + "/" + name, data)
        for name, data in {**cue(cache), **jasmine()}.items():
            write(name, data)
        write("apis.json", json.dumps(index, sort_keys=True, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("cache", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "runtime/deps/apis.zip")
    args = parser.parse_args()
    pack(args.cache, args.output)
