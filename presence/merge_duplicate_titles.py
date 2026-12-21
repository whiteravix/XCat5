#!/usr/bin/env python3
"""Merge games that share the same normalized title AND platform into one card.

Cross-platform (PS4 + PS5) titles stay separate so 0.6.1 keeps distinct cards.
Keeps the best primary (more releases, better art), moves all releases onto that id.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def norm_title(t: str) -> str:
    t = (t or "").lower()
    t = re.sub(r"[^\w\s]", " ", t, flags=re.UNICODE)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def part_of(game_id: str) -> int:
    h = 2166136261
    for ch in game_id:
        h = (h ^ ord(ch)) * 16777619 & 0xFFFFFFFF
    return h % 4


def score_primary(g, details):
    rels = len((details.get(g["id"]) or {}).get("releases") or [])
    art = g.get("art") or {}
    art_score = sum(1 for k in ("cover", "hero", "logo") if art.get(k))
    id_bonus = 1 if str(g.get("id", "")).startswith("PPSA") else 0
    return (rels, art_score, id_bonus)


def main() -> None:
    games = json.loads((ROOT / "games.json").read_text(encoding="utf-8"))
    details = {}
    for n in range(4):
        p = ROOT / "data" / "catalog" / f"part-{n}.json"
        if p.is_file():
            details.update(json.loads(p.read_text(encoding="utf-8")))

    before = len(games)
    # SAME TITLE + SAME PLATFORM only (do not merge PS4 into PS5)
    groups = defaultdict(list)
    for g in games:
        plat = (g.get("platform") or "").lower() or (
            "ps4" if str(g.get("id", "")).startswith("CUSA") else "ps5"
        )
        g["platform"] = plat
        groups[(norm_title(g.get("title")), plat)].append(g)

    kept = []
    merged_away = []
    id_map = {}

    for (_title, _plat), members in groups.items():
        if len(members) == 1:
            kept.append(members[0])
            continue
        members_sorted = sorted(members, key=lambda g: score_primary(g, details), reverse=True)
        primary = dict(members_sorted[0])
        pid = primary["id"]
        prels = list((details.get(pid) or {}).get("releases") or [])
        seen_urls = {r.get("url") for r in prels if isinstance(r, dict) and r.get("url")}
        art = dict(primary.get("art") or {})

        for other in members_sorted[1:]:
            oid = other["id"]
            oart = other.get("art") or {}
            for k in ("cover", "hero", "logo", "tint"):
                if not art.get(k) and oart.get(k):
                    art[k] = oart[k]
            for k in ("developer", "publisher", "releaseDate", "year", "genres", "features", "sizeGb", "metacritic"):
                if not primary.get(k) and other.get(k):
                    primary[k] = other[k]
            for r in (details.get(oid) or {}).get("releases") or []:
                if not isinstance(r, dict):
                    continue
                url = r.get("url")
                if url and url in seen_urls:
                    continue
                if url:
                    seen_urls.add(url)
                rr = dict(r)
                lab = str(rr.get("label") or "Game")
                if oid and oid not in lab:
                    rr["label"] = f"{lab} · {oid}"
                rid = str(rr.get("id") or "")
                existing_ids = {x.get("id") for x in prels}
                if not rid or rid in existing_ids:
                    rr["id"] = f"{oid}-{rid or 'r'}-{len(prels)}"
                prels.append(rr)
            merged_away.append(oid)
            id_map[oid] = pid
            details.pop(oid, None)

        primary["art"] = art
        prov = sorted({str(r.get("provider") or "") for r in prels if r.get("provider")})
        primary["providers"] = [p for p in prov if p]
        details[pid] = details.get(pid) or {"releases": [], "page": {"about": [], "shots": [], "summary": ""}}
        details[pid]["releases"] = prels
        details[pid].setdefault("page", {"about": [], "shots": [], "summary": ""})
        kept.append(primary)

    kept.sort(key=lambda g: (g.get("title") or "").lower())
    new_parts = [{} for _ in range(4)]
    for gid, det in details.items():
        new_parts[part_of(gid)][gid] = det

    (ROOT / "games.json").write_text(json.dumps(kept, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for n in range(4):
        path = ROOT / "data" / "catalog" / f"part-{n}.json"
        path.write_text(json.dumps(new_parts[n], ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    h = hashlib.sha1()
    h.update((ROOT / "games.json").read_bytes())
    for n in range(4):
        h.update((ROOT / "data" / "catalog" / f"part-{n}.json").read_bytes())
    ver = h.hexdigest()
    (ROOT / "data" / "catalog-version.json").write_text(json.dumps({"version": ver}) + "\n")

    report = {
        "before": before,
        "after": len(kept),
        "merged_count": len(merged_away),
        "id_map": id_map,
        "version": ver,
        "mode": "same-title-same-platform",
    }
    (ROOT / "data" / "merge-titles-report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k: report[k] for k in ("before", "after", "merged_count", "version", "mode")}, indent=2))


if __name__ == "__main__":
    main()
