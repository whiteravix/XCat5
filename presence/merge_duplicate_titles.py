#!/usr/bin/env python3
"""Restore separate title IDs and link same-title games via `work` for 0.6.1.

XG5 lists one card per work (prefer PS5). Twins open from the version sheet
with their own releases/formats. Do NOT merge releases onto one id.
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


def main() -> None:
    games = json.loads((ROOT / "games.json").read_text(encoding="utf-8"))
    # drop editor-only platforms array if present (app recomputes platforms from editions)
    for g in games:
        g.pop("platforms", None)

    by_title = defaultdict(list)
    for g in games:
        by_title[norm_title(g.get("title"))].append(g)

    used_works = {int(g["work"]) for g in games if g.get("work") is not None}
    next_work = (max(used_works) + 1) if used_works else 1

    linked_groups = 0
    assigned = 0

    for title, members in by_title.items():
        if len(members) < 2:
            continue
        # Prefer an existing work already shared among members; else any member's work; else allocate
        work_counts = defaultdict(int)
        for g in members:
            if g.get("work") is not None:
                work_counts[int(g["work"])] += 1
        if work_counts:
            work = max(work_counts.items(), key=lambda kv: (kv[1], -kv[0]))[0]
        else:
            work = next_work
            next_work += 1
            assigned += 1
        for g in members:
            if g.get("work") != work:
                assigned += 1
            g["work"] = work
        linked_groups += 1

    (ROOT / "games.json").write_text(json.dumps(games, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Keep partitions/version as restored; only bump version hash for games.json change
    h = hashlib.sha1()
    h.update((ROOT / "games.json").read_bytes())
    for n in range(4):
        p = ROOT / "data" / "catalog" / f"part-{n}.json"
        if p.is_file():
            h.update(p.read_bytes())
    ver = h.hexdigest()
    (ROOT / "data" / "catalog-version.json").write_text(json.dumps({"version": ver}) + "\n")

    report = {
        "games": len(games),
        "linked_title_groups": linked_groups,
        "work_assignments_touched": assigned,
        "version": ver,
        "mode": "work-link-same-title-no-merge",
    }
    (ROOT / "data" / "merge-titles-report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
