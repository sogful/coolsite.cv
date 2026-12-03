import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import gzip
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import ssl
import struct
from threading import Lock
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

from PIL import Image, ImageOps


thumbnailbudget = 75_000_000
thumbbits = 4
levelbits = 3
profiles = ((224, 62), (192, 52), (160, 46), (128, 40), (96, 35))
thumbhost = "levelthumbs.prevter.me"
previewhosts = {
    thumbhost,
    "i.ytimg.com",
    "img.youtube.com",
    "api.ninecirclesdemonlist.com",
    "ninecirclesdemonlist.com",
    "www.nerfeddemonlist.net",
    "ieanerneykfjpb32.public.blob.vercel-storage.com",
    "api.impossiblelevels.com",
    "impossiblelevels.com",
    "pemonlist.com",
}
generatedpath = re.compile(
    r"(?:cards-[0-9a-f]{2}-[0-9a-f]{20}\.json|thumbs-[0-9a-f]{2}-[0-9a-f]{20}\.bin"
    r"|(?:levels|thumbs)/[0-9a-f]{2}-[0-9a-f]{20})\.gz"
)
maxsourcebytes = 3_000_000
maxsourcepixels = 10_000_000
day = 86_400


#//////////////////////////////////////////////////////////////////////#


def jsonbytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def gzipped(value):
    compressed = gzip.compress(value, compresslevel=6, mtime=0)
    return compressed[:9] + b"\xff" + compressed[10:]


def readjson(path, default):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, value):
    if path.exists() and path.read_bytes() == value:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_suffix(path.suffix + ".new")
    pending.write_bytes(value)
    pending.replace(path)


def bucket(key, bits=8):
    value = 2166136261
    for byte in key.encode("utf-8"):
        value = ((value ^ byte) * 16777619) & 0xffffffff
    return value >> (32 - bits)


def digest(value):
    return hashlib.sha256(value).hexdigest()


#//////////////////////////////////////////////////////////////////////#


def previousimages(output, manifest):
    for entry in manifest.get("thumbs", []):
        name = entry["path"]
        if not generatedpath.fullmatch(name):
            continue
        path = output / name
        if not path.is_file():
            continue
        data = path.read_bytes()
        if len(data) != entry["bytes"] or digest(data)[:20] != path.name.split("-")[-1].split(".")[0]:
            continue
        raw = gzip.decompress(data)
        start = 4 + struct.unpack_from("<I", raw)[0]
        for key, (offset, length) in json.loads(raw[4:start]).items():
            yield key, raw[start + offset:start + offset + length]


def repackedimages(cards, output, previous):
    if not previous:
        raise ValueError("repacking requires an existing manifest")
    profile = tuple(previous["thumbprofile"])
    images = {key: (data, profile) for key, data in previousimages(output, previous)}
    if len(images) != previous["counts"]["thumbs"]:
        raise ValueError("the previous thumbnail bundle is incomplete")
    return {card["key"]: images[card["key"]] for card in cards if card["key"] in images}


def previewallowed(url):
    try:
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        return (
            parsed.scheme == "https"
            and not parsed.username
            and not parsed.password
            and parsed.port in (None, 443)
            and host in previewhosts
        )
    except (TypeError, ValueError):
        return False


class previewredirect(HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, url):
        if not previewallowed(url):
            raise HTTPError(url, code, "unsupported preview redirect", headers, file)
        return super().redirect_request(request, file, code, message, headers, url)


class hostrate:
    def __init__(self, persecond):
        self.interval = 1 / persecond
        self.starts = {}
        self.statuses = Counter()
        self.lock = Lock()
        self.opener = build_opener(previewredirect(), HTTPSHandler(context=ssl.create_default_context()))

    def wait(self, host):
        while True:
            with self.lock:
                now = time.monotonic()
                delay = self.starts.get(host, now) - now
                if delay <= 0:
                    self.starts[host] = now + self.interval
                    return
            time.sleep(delay)

    def backoff(self, host, delay):
        with self.lock:
            self.starts[host] = max(self.starts.get(host, 0), time.monotonic() + delay)

    def record(self, status):
        with self.lock:
            self.statuses[status] += 1

    def report(self):
        with self.lock:
            return " ".join(f"{status or 'error'}={count}" for status, count in sorted(self.statuses.items()))


def retrydelay(value):
    try:
        return max(1, int(value))
    except (TypeError, ValueError):
        try:
            wait = parsedate_to_datetime(value) - datetime.now(timezone.utc)
            return max(1, wait.total_seconds())
        except (TypeError, ValueError, OverflowError):
            return 5


def imagebytes(image, profile):
    width, quality = profile
    size = (width, width * 9 // 16)
    with Image.open(io.BytesIO(image)) as opened:
        if opened.width * opened.height > maxsourcepixels:
            raise ValueError("preview exceeds pixel limit")
        source = ImageOps.exif_transpose(opened).convert("RGB")
        resized = ImageOps.fit(source, size, Image.Resampling.LANCZOS)
        buffer = io.BytesIO()
        resized.save(buffer, "WEBP", quality=quality, method=4)
    return buffer.getvalue()


def fetchimage(url, old, rate):
    host = urlsplit(url).hostname
    headers = {"User-Agent": "gd-gacha/1.0 (+https://coolsite.cv/gd/gacha/)", "Accept": "image/*"}
    if url == old.get("url"):
        if old.get("etag"):
            headers["If-None-Match"] = old["etag"]
        if old.get("modified"):
            headers["If-Modified-Since"] = old["modified"]

    for attempt in range(2):
        rate.wait(host)
        try:
            with rate.opener.open(Request(url, headers=headers), timeout=15) as response:
                rate.record(response.status)
                if not response.headers.get_content_type().startswith("image/"):
                    return "missing", {}
                data = response.read(maxsourcebytes + 1)
                if len(data) > maxsourcebytes:
                    return "missing", {}
                return "found", {
                    "image": imagebytes(data, profiles[0]),
                    "url": url,
                    "etag": response.headers.get("ETag"),
                    "modified": response.headers.get("Last-Modified"),
                    "profile": profiles[0],
                }
        except HTTPError as error:
            status = error.code
            rate.record(status)
            wait = error.headers.get("Retry-After")
            error.close()
            if status == 304:
                return "unchanged", {}
            if status in (400, 401, 403, 404, 410):
                return "missing", {}
            if status in (429, 503):
                rate.backoff(host, retrydelay(wait))
            if status not in (429, 500, 502, 503, 504):
                break
        except (OSError, URLError, TimeoutError, ValueError, Image.DecompressionBombError):
            rate.record(0)
            if attempt == 0:
                time.sleep(1)
    return "retry", {}


#//////////////////////////////////////////////////////////////////////#


def previewurls(card):
    urls = []
    levelid = card.get("levelid")
    if card["key"] == f"gd:{levelid}" and isinstance(levelid, (int, str)) and str(levelid).isdigit():
        urls.append(f"https://{thumbhost}/thumbnail/{levelid}/small")
    fallback = card.get("preview")
    if fallback and previewallowed(fallback) and fallback not in urls:
        urls.append(fallback)
    return urls


def refreshtime(key, status, now):
    if status == "retry":
        return now + day
    if status == "missing":
        return now + (14 + bucket(key) % 8) * day
    return now + (45 + bucket(key) % 31) * day


def fetchcard(key, urls, imagepath, old, rate, now):
    original = old if imagepath.is_file() else {}
    retrying = False
    for url in urls:
        status, result = fetchimage(url, original, rate)
        if status == "retry":
            retrying = True
            continue
        if status == "missing":
            continue
        if status == "found":
            write(imagepath, result.pop("image"))
        return {**(result or original), "urls": urls, "active": True,
                "refresh": refreshtime(key, "retry" if retrying else "found", now)}
    status = "retry" if retrying else "missing"
    return {**(old if retrying else {}), "urls": urls,
            "active": retrying and imagepath.is_file(), "refresh": refreshtime(key, status, now)}


def collectimages(cards, output, previous, cache, limit, skipfetch, workers, persecond):
    now = int(time.time())
    statepath = cache / "thumbnails.json"
    state = readjson(statepath, {})
    paths = {card["key"]: cache / "images" / f"{digest(card['key'].encode('utf-8'))[:28]}.webp" for card in cards}
    restore = set()
    if previous.get("thumbs"):
        restore = {key for key, path in paths.items() if not path.is_file() and state.get(key, {}).get("active", True)}
    if restore:
        for key, data in previousimages(output, previous):
            if key not in restore:
                continue
            write(paths[key], data)
            expires = now + (1 + bucket(key) % 29) * day
            old = state.get(key, {"refresh": expires})
            state[key] = {**old, "active": True, "profile": previous.get("thumbprofile", profiles[0])}

    pending = []
    for card in cards:
        key = card["key"]
        urls = previewurls(card)
        old = state.get(key, {})
        fresh = old.get("urls", urls) == urls and old.get("refresh", 0) > now
        if not skipfetch and urls and not (fresh and (not old.get("active") or paths[key].is_file())):
            pending.append((key, urls, paths[key], old))
    pending.sort(key=lambda item: (item[3].get("refresh", 0), item[0]))
    if limit is not None:
        pending = pending[:limit]
    if pending:
        rate = hostrate(persecond)
        print(f"checking {len(pending)} thumbnail sources", flush=True)
        with ThreadPoolExecutor(max_workers=workers) as pool:
            results = pool.map(lambda entry: fetchcard(*entry, rate, now), pending)
            for index, (entry, result) in enumerate(zip(pending, results), 1):
                state[entry[0]] = result
                if index % 250 == 0:
                    print(f"checked {index}/{len(pending)} thumbnail sources ({rate.report()})", flush=True)
                    write(statepath, jsonbytes(state))
    write(statepath, jsonbytes(state))
    saved = [(key, path) for key, path in paths.items() if state.get(key, {}).get("active")]
    print(f"reading {len(saved)} cached thumbnails", flush=True)

    def readimage(entry):
        key, path = entry
        try:
            return key, (path.read_bytes(), tuple(state[key].get("profile", profiles[0])))
        except FileNotFoundError:
            return key, None

    with ThreadPoolExecutor(max_workers=min(workers * 2, 32)) as pool:
        return {key: image for key, image in pool.map(readimage, saved) if image is not None}


#//////////////////////////////////////////////////////////////////////#


def chunk(folder, number, data):
    compressed = gzipped(data)
    path = f"{folder}/{number:02x}-{digest(compressed)[:20]}.gz"
    return {"path": path, "bytes": len(compressed)}, compressed


def cardchunks(cards):
    groups = {}
    for card in cards:
        public = {key: value for key, value in card.items() if key != "preview"}
        groups.setdefault(bucket(card["key"], levelbits), []).append(public)
    return [chunk("levels", number, jsonbytes(group)) for number, group in sorted(groups.items())]


def thumbchunks(images, profile):
    groups = {}
    for key, (original, originalprofile) in sorted(images.items()):
        data = original if originalprofile[0] <= profile[0] else imagebytes(original, profile)
        groups.setdefault(bucket(key, thumbbits), []).append((key, data))

    chunks = []
    for number, group in sorted(groups.items()):
        index = {}
        offsets = {}
        payload = bytearray()
        for key, data in group:
            signature = digest(data)
            if signature not in offsets:
                offsets[signature] = (len(payload), len(data))
                payload.extend(data)
            index[key] = offsets[signature]
        header = jsonbytes(index)
        entry, compressed = chunk("thumbs", number, struct.pack("<I", len(header)) + header + payload)
        chunks.append(({**entry, "bucket": f"{number:02x}"}, compressed))
    return chunks


def chunkpaths(manifest):
    return {entry["path"] for entry in manifest.get("cards", []) + manifest.get("thumbs", [])}


def prunechunks(output, cache, current, previous, retain):
    tracking = output / "retained.json"
    retired = set(readjson(tracking, []))
    active = chunkpaths(current)
    old = chunkpaths(previous)
    keep = (old if current != previous else retired) - active if retain else set()
    keep = {name for name in keep if name.startswith(("levels/", "thumbs/"))}
    for name in (old | retired) - active - keep:
        if not generatedpath.fullmatch(name):
            continue
        obsolete = output / name
        if os.name == "nt" and obsolete.is_file():
            archived = cache / "retired" / name
            archived.parent.mkdir(parents=True, exist_ok=True)
            obsolete.replace(archived)
        else:
            obsolete.unlink(missing_ok=True)
    if retain or tracking.exists():
        write(tracking, jsonbytes(sorted(keep)))


def bundle(catalog, output, cache, limit, skipfetch, workers, persecond, prune, retain=False, repack=False):
    previous = readjson(output / "manifest.json", {})
    cards = sorted(catalog["cards"], key=lambda card: card["key"])
    if not cards or len({card["key"] for card in cards}) != len(cards):
        raise ValueError("catalog needs unique card keys")
    images = repackedimages(cards, output, previous) if repack else collectimages(
        cards, output, previous, cache, limit, skipfetch, workers, persecond
    )
    data = cardchunks(cards)
    oldprofile = tuple(previous.get("thumbprofile", profiles[0]))
    start = profiles.index(oldprofile) if oldprofile in profiles else 0
    for profile in profiles[start:]:
        print(f"packing thumbnails at {profile[0]}px", flush=True)
        thumbs = thumbchunks(images, profile)
        thumbbytes = sum(entry["bytes"] for entry, value in thumbs)
        if thumbbytes < thumbnailbudget:
            break
    else:
        raise ValueError(f"thumbnail chunks exceed budget of {thumbnailbudget} bytes")

    manifest = {
        "version": 1,
        "cards": [entry for entry, value in data],
        "thumbs": [entry for entry, value in thumbs],
        "packs": catalog["packs"],
        "counts": {"cards": len(cards), "thumbs": len(images)},
        "thumbprofile": list(profile),
        "thumbbits": thumbbits,
    }
    for entry, value in data + thumbs:
        write(output / entry["path"], value)
    write(output / "manifest.json", jsonbytes(manifest))
    if prune:
        prunechunks(output, cache, manifest, previous, retain)
    cardbytes = sum(entry["bytes"] for entry, value in data)
    print(f"{len(cards)} cards ({cardbytes} bytes), {len(images)} thumbnails ({thumbbytes} bytes), width {profile[0]}")


#//////////////////////////////////////////////////////////////////////#


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--catalog", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--skip-fetch", action="store_true")
    parser.add_argument("--repack", action="store_true", help="reuse thumbnails from the current bundle offline")
    parser.add_argument("--prune", action="store_true")
    parser.add_argument("--retain-previous", action="store_true")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--requests-per-second", type=float, default=6)
    args = parser.parse_args()
    if args.workers <= 0 or not math.isfinite(args.requests_per_second) or args.requests_per_second <= 0:
        parser.error("workers and rate must be positive")
    if args.limit is not None and args.limit < 0:
        parser.error("limit must be nonnegative")
    if args.repack and args.limit is not None:
        parser.error("--repack cannot be used with --limit")
    if args.retain_previous and not args.prune:
        parser.error("--retain-previous requires --prune")
    bundle(readjson(args.catalog, {}), args.output, args.cache, args.limit, args.skip_fetch,
           args.workers, args.requests_per_second, args.prune, args.retain_previous, args.repack)


if __name__ == "__main__":
    main()
