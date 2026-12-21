#!/usr/bin/env python3
"""Apply presence/user-edits*.json patches onto the catalog (upsert games + details)."""
from __future__ import annotations
import hashlib, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PRESENCE = ROOT / "presence"


def part_of(game_id: str) -> int:
    h = 2166136261
    for ch in game_id:
        h = (h ^ ord(ch)) * 16777619 & 0xFFFFFFFF
    return h % 4


def load_patches():
    files = sorted(PRESENCE.glob("user-edits*.json"))
    merged = {}
    for path in files:
        obj = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(obj, dict):
            continue
        for key, entry in obj.items():
            if key.startswith("_"):
                continue
            merged[key] = entry
    return merged


def main() -> None:
    patch = load_patches()
    if not patch:
        raise SystemExit("No presence/user-edits*.json patches found")
    games = json.loads((ROOT / "games.json").read_text(encoding="utf-8"))
    by = {g["id"]: i for i, g in enumerate(games)}
    parts = []
    for n in range(4):
        p = ROOT / "data" / "catalog" / f"part-{n}.json"
        parts.append(json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {})

    applied = []
    for key, entry in patch.items():
        game = entry.get("game")
        detail = entry.get("detail") or {"releases": [], "page": {"about": [], "shots": [], "summary": ""}}
        if not game or not game.get("id"):
            continue
        gid = game["id"]
        game = dict(game)
        game.pop("platforms", None)
        if gid in by:
            games[by[gid]] = game
        else:
            by[gid] = len(games)
            games.append(game)
        for n in range(4):
            parts[n].pop(gid, None)
        parts[part_of(gid)][gid] = detail
        applied.append(gid)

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
