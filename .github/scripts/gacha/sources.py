import argparse
import concurrent.futures
import gzip
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


useragent = "coolsite.cv GD Gacha catalog (+https://coolsite.cv/gd/gacha/)"
demonlevels = {"easy", "medium", "hard", "insane", "extreme"}
quality = {1: "rated", 3: "featured", 7: "epic", 11: "legendary", 15: "mythic"}
ladderquality = {0: "rated", 1: "featured", 2: "epic", 3: "legendary", 4: "mythic"}
ratelevels = {"auto", "easy", "normal", "hard", "harder", "insane", "unrated", "demon-impossible"}
ratelevels.update(f"demon-{difficulty}" for difficulty in demonlevels)
ratelevels.add("demon-unknown")


def get(url, **params):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    request = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": useragent})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=35) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if attempt == 2 or error.code not in (429, 500, 502, 503, 504):
                raise
            retry = error.headers.get("Retry-After", "")
            time.sleep(min(90, int(retry)) if retry.isdecimal() else 2 ** (attempt + 1))
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2 ** (attempt + 1))


def positive(value):
    if str(value).isascii() and str(value).isdecimal() and int(value) > 0:
        return int(value)
    return None


def clean(value):
    return value.strip() if isinstance(value, str) else ""


def demon(value):
    name = str(value).strip().lower()
    return f"demon-{name}" if name in demonlevels else "demon-unknown"


def youtube(value):
    url = urllib.parse.urlparse(clean(value))
    if url.hostname in ("youtube.com", "www.youtube.com", "m.youtube.com"):
        if url.path.startswith(("/embed/", "/shorts/", "/live/")):
            value = url.path.split("/")[2]
        else:
            value = urllib.parse.parse_qs(url.query).get("v", [""])[0]
    elif url.hostname in ("youtu.be", "www.youtu.be"):
        value = url.path.strip("/")
    if re.fullmatch(r"[\w-]{11}", clean(value), re.ASCII):
        return f"https://i.ytimg.com/vi/{value}/mqdefault.jpg"
    return ""


def card(source, sourceid, name, levelid, *, creator="", difficulty="unknown", rank=None,
         preview="", server="gd", mode=None, feature=None):
    levelid = positive(levelid)
    name = clean(name)
    if not name or (not levelid and not sourceid):
        return None
    key = f"{server}:{levelid}" if levelid else f"{source}:{sourceid}"
    membership = {"id": source}
    if positive(rank):
        membership["rank"] = positive(rank)
    result = {"key": key, "name": name, "creator": clean(creator), "difficulty": difficulty,
              "server": server, "packs": [membership]}
    if levelid:
        result["levelid"] = levelid
    if preview:
        result["preview"] = preview
    if mode:
        result["mode"] = mode
    if feature:
        result["feature"] = feature
    return result


def pack(id, name, group="source"):
    return {"id": id, "name": name, "group": group}


def result(cards, *packs):
    return {"cards": [entry for entry in cards if entry], "packs": list(packs)}


def require_rows(rows):
    if not isinstance(rows, list) or not rows:
        raise ValueError("empty or invalid level response")
    return rows


# //////////////////////////////////////////////////////////////////////


def aredl():
    origin = "https://api.aredl.net/v2/api/"
    cards = []
    packs = [pack("aredl", "all rated extreme demons"), pack("arepl", "all rated extreme platformers")]
    for id in ("aredl", "arepl"):
        rows = require_rows(get(origin + id + "/levels", exclude_pending="true", exclude_removed="true"))
        for row in rows:
            cards.append(card(id, row.get("id"), row["name"], row.get("level_id"), difficulty="demon-extreme",
                              rank=row.get("position"), mode="platformer" if id == "arepl" else None))
    return result(cards, *packs)


def pointercrate(source, origin, display, server="gd"):
    cards = []
    after = 0
    for page in range(100):
        rows = get(origin + "/api/v2/demons/", limit=100, after=after)
        if not isinstance(rows, list):
            raise ValueError("invalid ranked list response")
        for row in rows:
            cards.append(card(source, row["id"], row["name"], row.get("level_id"),
                              creator=(row.get("publisher") or {}).get("name"),
                              difficulty="demon-extreme" if source == "pointercrate" and row.get("rated") else "demon-unknown",
                              rank=row.get("rated_position") or row.get("position"),
                              preview=row.get("thumbnail") or youtube(row.get("video")), server=server))
        if len(rows) < 100:
            return result(require_rows(cards), pack(source, display))
        cursor = rows[-1]["id"]
        if cursor <= after:
            raise ValueError("repeated demon cursor")
        after = cursor
    raise ValueError("demon pagination limit exceeded")


def ratedplus():
    cards = []
    seen = set()
    for page in range(1, 21):
        payload = get("https://gdrateplus.com/api/levels/rating", limit=25000, page=page)
        rows = payload["results"]
        if not isinstance(rows, list) or payload.get("source") != "db":
            raise ValueError("invalid level rating response")
        for row in rows:
            if row["id"] in seen:
                raise ValueError("level rating page repeated or changed")
            seen.add(row["id"])
            difficulty = row.get("partialDiff")
            if difficulty not in ratelevels:
                difficulty = "unknown"
            cards.append(card("gdrateplus", row["id"], row["name"], row["id"], creator=row.get("creator"),
                              difficulty=difficulty, feature=quality.get(row.get("officialTierValue"))))
        if payload.get("dbExhausted"):
            return result(require_rows(cards), pack("gdrateplus", "GDRate+"))
        require_rows(rows)
    raise ValueError("level rating pagination limit exceeded")


def globaldemonlist():
    origin = "https://api.demonlist.org/level/"
    cards = []
    for row in require_rows(get(origin + "classic/list")["data"]["levels"]):
        cards.append(card("global-demonlist", row["id"], row["name"], row.get("ingame_id"),
                          creator=row.get("holder"), difficulty="demon-extreme", rank=row.get("placement"),
                          preview=youtube(row.get("verification_url"))))
    for row in require_rows(get(origin + "future/list")["data"]["levels"]):
        cards.append(card("future-demons", row["id"], row["name"], row.get("ingame_id"),
                          difficulty="demon-unknown", preview=youtube(row.get("showcase_url"))))
    return result(cards, pack("global-demonlist", "Global Demonlist"), pack("future-demons", "future demons", "theme"))


def nerfed():
    url = "https://www.nerfeddemonlist.net/api/public/levels"
    cards = []
    offset = 0
    while True:
        payload = get(url, limit=200, offset=offset)["data"]
        rows = require_rows(payload["levels"])
        if payload["offset"] != offset:
            raise ValueError("nerfed demonlist offset mismatch")
        for row in rows:
            cards.append(card("nerfed-demons", row["id"], row["name"], row.get("gdLevelId"),
                              creator=row.get("publisher") or row.get("nerfCreator"), difficulty=demon(row.get("difficulty")),
                              rank=row.get("rank"), preview=row.get("thumbnailUrl") or youtube(row.get("verificationVideoUrl"))))
        offset += len(rows)
        if offset >= payload["total"]:
            return result(cards, pack("nerfed-demons", "Nerfed Demonlist"))


def ladder():
    origin = "https://gdladder.com/api/"
    cards = []
    seen = set()
    page = 0
    while True:
        started = time.monotonic()
        payload = get(origin + "levels", limit=25, page=page)
        rows = require_rows(payload["data"])
        if payload["page"] != page or any(row["id"] in seen for row in rows):
            raise ValueError("ladder page repeated or changed")
        for row in rows:
            seen.add(row["id"])
            official = row.get("difficulty") == "Official"
            cards.append(card("demon-ladder", row["id"], row["name"], None if official else row["id"],
                              creator=row.get("publisherName"), difficulty="demon-unknown" if official else demon(row.get("difficulty")),
                              preview=youtube(row.get("showcase")), feature=None if official else ladderquality.get(row.get("rarity"))))
        if len(seen) >= payload["total"]:
            break
        page += 1
        time.sleep(max(0, .72 - (time.monotonic() - started)))
    for row in require_rows(get(origin + "platformerList")):
        level = row["Level"]
        meta = level["Meta"]
        cards.append(card("platformer-ladder", row["LevelID"], meta["Name"], row["LevelID"],
                          creator=(meta.get("Publisher") or {}).get("name"), difficulty=demon(meta.get("Difficulty")),
                          feature=ladderquality.get(meta.get("Rarity")), rank=row.get("Position"), mode="platformer"))
    return result(cards, pack("demon-ladder", "GD Demon Ladder"), pack("platformer-ladder", "GD Demon Ladder platformers"))


def ninecircles():
    origin = "https://api.ninecirclesdemonlist.com/"
    difficulties = {7: "easy", 8: "medium", 9: "hard", 10: "insane", 11: "extreme"}
    cards = []
    bylevel = {}
    for row in require_rows(get(origin + "list")):
        preview = row.get("thumbnail_url") or youtube(row.get("video_url"))
        entry = card("nine-circles", row["id"], row["name"], row.get("level_id"), creator=row.get("creator"),
                     difficulty=demon(difficulties.get(row.get("difficulty"))), rank=row.get("position"), preview=preview)
        if entry:
            bylevel[entry.get("levelid")] = entry
            cards.append(entry)
    packs = [pack("nine-circles", "NineCircles Demonlist")]
    for row in require_rows(get(origin + "packs")):
        id = f"nine-circles-{row['id']}"
        members = [bylevel.get(positive(grade.get("level_id"))) for grade in row["levels"]]
        if any(members):
            packs.append(pack(id, row["name"], "theme"))
            for entry in members:
                if entry:
                    entry["packs"].append({"id": id})
    return result(cards, *packs)


def pemon():
    cards = []
    for page in range(1, 101):
        payload = get("https://pemonlist.com/api/list", limit=100, page=page)
        for row in require_rows(payload["data"]):
            cards.append(card("pemonlist", row["level_id"], row["name"], row["level_id"], creator=row.get("creator"),
                              difficulty="demon-unknown", rank=row.get("placement"), preview=youtube(row.get("video_id")),
                              mode="platformer"))
        if len(cards) >= payload["count"]:
            return result(cards, pack("pemonlist", "Pemonlist"))
    raise ValueError("pemonlist pagination limit exceeded")


def impossible():
    cards = []
    packs = [pack("impossible-levels", "Impossible Levels List"), pack("silent-levels", "Silent Levels List")]
    for levels, details in zip(("ILL", "SLL"), packs):
        for row in require_rows(get("https://api.impossiblelevels.com/api/Levels", listType=levels)):
            if not row.get("visible"):
                continue
            preview = row.get("thumbnailUrl") or ""
            if not preview.startswith("https://"):
                preview = youtube(row.get("showcaseLink"))
            cards.append(card(details["id"], row["id"], row["name"], row.get("levelId"), creator=row.get("uploader"),
                              difficulty="demon-impossible", rank=row.get("rank"), preview=preview))
    return result(cards, *packs)


# //////////////////////////////////////////////////////////////////////


sources = {
    "aredl": aredl,
    "pointercrate": lambda: pointercrate("pointercrate", "https://pointercrate.com", "Pointercrate"),
    "gdrateplus": ratedplus,
    "global-demonlist": globaldemonlist,
    "nerfed-demons": nerfed,
    "demon-ladder": ladder,
    "nine-circles": ninecircles,
    "19gdps": lambda: pointercrate("19gdps", "https://demonlist.19gdps.com", "1.9 GDPS Demonlist", "19gdps"),
    "pemonlist": pemon,
    "impossible-levels": impossible,
}


def merge(snapshots):
    cards = {}
    packs = {}
    for name in sources:
        if name not in snapshots:
            continue
        for entry in snapshots[name]["packs"]:
            packs[entry["id"]] = entry
        for entry in snapshots[name]["cards"]:
            key = entry["key"]
            if key not in cards:
                cards[key] = {**entry, "packs": {}}
            current = cards[key]
            for membership in entry["packs"]:
                old = current["packs"].get(membership["id"], {})
                if membership.get("rank", float("inf")) <= old.get("rank", float("inf")):
                    current["packs"][membership["id"]] = membership
            for field in ("creator", "preview", "mode", "feature"):
                if not current.get(field) and entry.get(field):
                    current[field] = entry[field]
            if current["difficulty"] in ("unknown", "demon-unknown", "unrated", "demon-impossible"):
                if entry["difficulty"] not in ("unknown", "demon-unknown", "unrated"):
                    current["difficulty"] = entry["difficulty"]
    for entry in cards.values():
        entry["packs"] = sorted(entry["packs"].values(), key=lambda member: member["id"])
    used = {member["id"] for entry in cards.values() for member in entry["packs"]}
    return [cards[key] for key in sorted(cards)], [entry for key, entry in packs.items() if key in used]


def validate(snapshot, previous):
    count = len(require_rows(snapshot["cards"]))
    if previous and count < .75 * len(previous["cards"]):
        raise ValueError("source unexpectedly lost over a quarter of its levels")
    return snapshot


def gather(previous, selected=None):
    snapshots = dict(previous)
    failures = {}
    selected = sources if selected is None else selected
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        tasks = {pool.submit(sources[name]): name for name in selected}
        for task in concurrent.futures.as_completed(tasks):
            name = tasks[task]
            try:
                snapshots[name] = validate(task.result(), previous.get(name))
                print(f"{name}: {len(snapshots[name]['cards'])} rows", flush=True)
            except (OSError, ValueError, TypeError, KeyError, IndexError) as error:
                failures[name] = str(error)
                fallback = "using saved data" if name in snapshots else "no saved data"
                print(f"{name}: {error} ({fallback})", flush=True)
    cards, packs = merge(snapshots)
    return cards, packs, snapshots, failures


def atomicwrite(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(content)
    temporary.replace(path)


def textbytes(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--catalog", required=True, type=Path)
    parser.add_argument("--state", required=True, type=Path)
    parser.add_argument("--source", action="append", choices=list(sources))
    args = parser.parse_args()
    previous = {}
    for name in sources:
        path = args.state / f"{name}.json.gz"
        if path.is_file():
            previous[name] = json.loads(gzip.decompress(path.read_bytes()))
    cards, packs, snapshots, failures = gather(previous, args.source)
    for name, snapshot in snapshots.items():
        if name not in failures:
            atomicwrite(args.state / f"{name}.json.gz", gzip.compress(textbytes(snapshot), mtime=0))
    missing = failures.keys() - snapshots.keys()
    if missing:
        parser.exit(1, f"no complete catalog: {', '.join(sorted(missing))}\n")
    atomicwrite(args.catalog, textbytes({"cards": cards, "packs": packs}))
    print(f"{len(cards)} cards, {len(packs)} packs", flush=True)


if __name__ == "__main__":
    main()
