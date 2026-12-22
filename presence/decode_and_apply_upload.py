#!/usr/bin/env python3
"""Decode presence/user-edits-upload.json (or .gz.b64) and apply to catalog.

Supports:
  - New format: {"upsert": {id: {game, detail}}, "deleted": [id, ...]}
  - Legacy format: {id: {game, detail}, ...}  (treated as upsert only)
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
    if isinstance(doc, dict) and ("upsert" in doc or "deleted" in doc):
        upsert = doc.get("upsert") or {}
        deleted = doc.get("deleted") or []
    else:
        upsert = doc if isinstance(doc, dict) else {}
        deleted = []

    games = json.loads((ROOT / "games.json").read_text(encoding="utf-8"))
    by = {g["id"]: i for i, g in enumerate(games)}
    parts = []
    for n in range(4):
        p = ROOT / "data" / "catalog" / f"part-{n}.json"
        parts.append(json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {})

    removed = []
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
    for key, entry in (upsert or {}).items():
        game = entry.get("game") if isinstance(entry, dict) else None
        detail = (entry.get("detail") if isinstance(entry, dict) else None) or {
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
    print(json.dumps({"applied": applied, "removed": removed, "games": len(games), "version": ver}, indent=2))


if __name__ == "__main__":
    main()
