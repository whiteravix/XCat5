#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
chunks = ROOT / "presence" / "_chunks"
for name in ["mw4_data.py", "pragmata_data.py"]:
    parts = sorted(chunks.glob(name + ".*"), key=lambda p: int(p.name.rsplit(".", 1)[-1]))
    if not parts:
        raise SystemExit(f"missing chunks for {name}")
    text = "".join(p.read_text(encoding="utf-8") for p in parts)
    (ROOT / "presence" / name).write_text(text, encoding="utf-8")
    print("wrote", name, len(text))
