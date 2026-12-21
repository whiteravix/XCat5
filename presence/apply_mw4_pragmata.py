#!/usr/bin/env python3
import hashlib, json, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from presence.mw4_data import MW4
from presence.pragmata_data import PRAGMATA

def part_of(game_id: str) -> int:
    h = 2166136261
    for ch in game_id:
        h = (h ^ ord(ch)) * 16777619 & 0xFFFFFFFF
    return h % 4

def unpack_releases(rows):
    rels = []
    for row in rows or []:
        parts = row.split("|")
        while len(parts) < 11:
            parts.append("")
        rid, fmt, provider, label, version, set_bytes, record, volume, filename, url, req = parts[:11]
        rel = {
            "id": rid or None,
            "format": fmt or None,
            "provider": provider or None,
            "label": label or None,
            "version": version or None,
            "setBytes": int(set_bytes) if set_bytes.isdigit() else None,
            "record": record or None,
            "volume": volume or None,
            "filename": filename or None,
            "url": url or None,
            "requiresBrowser": req == "1",
        }
        rels.append({k: v for k, v in rel.items() if v is not None and v != ""})
    return rels

def upsert(games, by, parts, entry):
    game = dict(entry["game"])
    gid = game["id"]
    game.pop("platforms", None)
    detail = {
        "releases": unpack_releases(entry.get("rels")),
        "page": entry.get("page") or {"about": [], "shots": [], "summary": ""},
    }
    if gid in by:
        games[by[gid]] = game
    else:
        by[gid] = len(games)
        games.append(game)
    for n in range(4):
        parts[n].pop(gid, None)
    parts[part_of(gid)][gid] = detail
    return gid

def main():
    games = json.loads((ROOT / "games.json").read_text(encoding="utf-8"))
    by = {g["id"]: i for i, g in enumerate(games)}
    parts = []
    for n in range(4):
        p = ROOT / "data" / "catalog" / f"part-{n}.json"
        parts.append(json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {})
    applied = [upsert(games, by, parts, MW4), upsert(games, by, parts, PRAGMATA)]
    games.sort(key=lambda g: (g.get("title") or "").lower())
    (ROOT / "games.json").write_text(json.dumps(games, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for n in range(4):
        path = ROOT / "data" / "catalog" / f"part-{n}.json"
        path.write_text(json.dumps(parts[n], ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    h = hashlib.sha1()
    h.update((ROOT / "games.json").read_bytes())
    for n in range(4):
        h.update((ROOT / "data" / "catalog" / f"part-{n}.json").read_bytes())
    ver = h.hexdigest()
    (ROOT / "data" / "catalog-version.json").write_text(json.dumps({"version": ver}) + "\n")
    print(json.dumps({"applied": applied, "games": len(games), "version": ver}, indent=2))

if __name__ == "__main__":
    main()
