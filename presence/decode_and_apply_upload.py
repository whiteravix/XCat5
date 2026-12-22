#!/usr/bin/env python3
"""Decode presence/user-edits-upload.json (or .gz.b64) and apply to catalog.

Supports:
  - New format: {"upsert": {id: {game, detail}}, "deleted": [id, ...], "sync": bool}
  - Legacy format: {id: {game, detail}, ...}  (treated as upsert only)
  - sync=true: after upsert, remove any game id not present in upsert keys
  - Optional gzip+base64 file: presence/user-edits-upload.json.gz.b64
"""
from __future__ import annotations

import base64
import gzip
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JSON_PATH = ROOT / "presence" / "user-edits-upload.json"
B64_PATH = ROOT / "presence" / "user-edits-upload.json.gz.b64"


def part_of(game_id: str) -> int:
    h = 2166136261
    for ch in game_id:
        h = (h ^ ord(ch)) * 16777619 & 0xFFFFFFFF
    return h % 4


def load_patch() -> dict:
    if JSON_PATH.is_file():
        return json.loads(JSON_PATH.read_text(encoding="utf-8"))
    if B64_PATH.is_file():
        raw = gzip.decompress(base64.b64decode(B64_PATH.read_text(encoding="utf-8").strip()))
        return json.loads(raw.decode("utf-8"))
    raise SystemExit("No presence/user-edits-upload.json (or .gz.b64) found")


def main() -> None:
    doc = load_patch()
    sync = False
    if isinstance(doc, dict) and ("upsert" in doc or "deleted" in doc or "sync" in doc):
        upsert = doc.get("upsert") or {}
        deleted = doc.get("deleted") or []
        sync = bool(doc.get("sync"))
    else:
        upsert = doc if isinstance(doc, dict) else {}
        deleted = []

    if not isinstance(upsert, dict):
        upsert = {}
    if not isinstance(deleted, list):
        deleted = []

    games = json.loads((ROOT / "games.json").read_text(encoding="utf-8"))
    by = {g["id"]: i for i, g in enumerate(games)}
    parts = []
    for n in range(4):
        p = ROOT / "data" / "catalog" / f"part-{n}.json"
        parts.append(json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {})

    removed = []

    # Explicit deletions
    for gid in deleted:
        gid = str(gid).strip()
        if not gid:
            continue
        if gid in by:
            games.pop(by[gid])
            by = {g["id"]: i for i, g in enumerate(games)}
            removed.append(gid)
        for n in range(4):
            parts[n].pop(gid, None)

    applied = []
    for key, entry in upsert.items():
        if not isinstance(entry, dict):
            continue
        game = entry.get("game")
        detail = entry.get("detail") or {
            "releases": [],
            "page": {"about": [], "shots": [], "summary": ""},
        }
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
        applied.append((gid, len(detail.get("releases") or [])))

    # Full sync: remove anything not in the uploaded upsert set
    if sync and upsert:
        keep = set(upsert.keys())
        # also keep ids from game objects in case keys differ
        for entry in upsert.values():
            if isinstance(entry, dict) and isinstance(entry.get("game"), dict):
                gid = entry["game"].get("id")
                if gid:
                    keep.add(gid)
        new_games = []
        for g in games:
            gid = g.get("id")
            if gid in keep:
                new_games.append(g)
            else:
                removed.append(gid)
                for n in range(4):
                    parts[n].pop(gid, None)
        games = new_games
        by = {g["id"]: i for i, g in enumerate(games)}

    games.sort(key=lambda g: (g.get("title") or "").lower())
    (ROOT / "games.json").write_text(
        json.dumps(games, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    for n in range(4):
        path = ROOT / "data" / "catalog" / f"part-{n}.json"
        path.write_text(
            json.dumps(parts[n], ensure_ascii=False, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )

    h = hashlib.sha1()
    h.update((ROOT / "games.json").read_bytes())
    for n in range(4):
        h.update((ROOT / "data" / "catalog" / f"part-{n}.json").read_bytes())
    ver = h.hexdigest()
    (ROOT / "data" / "catalog-version.json").write_text(
        json.dumps({"version": ver}) + "\n"
    )
    print(
        json.dumps(
            {
                "applied": len(applied),
                "removed": removed,
                "removedCount": len(removed),
                "sync": sync,
                "games": len(games),
                "version": ver,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
