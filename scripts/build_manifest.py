#!/usr/bin/env python3
"""Generate notes-manifest.json from Markdown notes in the repository."""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXCLUDE_DIRS = {".git", ".github", "scripts", "node_modules"}
EXCLUDE_FILES = {"readme.md"}

MONTHS = {
    "january": 1, "jan": 1, "february": 2, "feb": 2, "march": 3, "mar": 3,
    "april": 4, "apr": 4, "may": 5, "june": 6, "jun": 6, "july": 7, "jul": 7,
    "august": 8, "aug": 8, "september": 9, "sep": 9, "sept": 9,
    "october": 10, "oct": 10, "november": 11, "nov": 11, "december": 12, "dec": 12,
}


def extract_day_or_date_key(path: Path, text_head: str) -> tuple:
    # Check for "Day N" in filename or first headings
    m_day = re.search(r"\bday\s*(\d+)\b", path.stem, re.I) or re.search(r"^#\s*Day\s*(\d+)\b", text_head, re.M | re.I)
    if m_day:
        return (0, int(m_day.group(1)), path.stem.lower())
    m_date = re.match(r"^\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{2,4})\s*$", path.stem)
    if m_date and m_date.group(2).lower() in MONTHS:
        day = int(m_date.group(1))
        mon = MONTHS[m_date.group(2).lower()]
        yr = int(m_date.group(3))
        if yr < 100:
            yr += 2000
        return (1, yr * 10000 + mon * 100 + day, path.stem.lower())
    parts = re.split(r"(\d+)", path.as_posix().lower())
    return (2, tuple(int(p) if p.isdigit() else p for p in parts))


def extract_label(path: Path, text_head: str) -> str:
    m_file_day = re.search(r"\bday\s*(\d+)\b", path.stem, re.I)
    if m_file_day:
        return f"Day {int(m_file_day.group(1))}"
    m_head_day = re.search(r"^#\s*Day\s*(\d+)\b", text_head, re.M | re.I)
    if m_head_day:
        return f"Day {int(m_head_day.group(1))}"
    stem = path.stem.replace("-", " ").replace("_", " ").strip()
    return stem[:1].upper() + stem[1:] if stem else path.name


def build_manifest() -> dict:
    notes = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS and not d.startswith(".")]
        for fname in filenames:
            if not fname.lower().endswith(".md"):
                continue
            if fname.lower() in EXCLUDE_FILES and Path(dirpath) == ROOT:
                continue
            full = Path(dirpath) / fname
            rel = full.relative_to(ROOT).as_posix()
            stat = full.stat()
            updated = datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d")
            # Read first 200 non-image lines without loading multi-MB base64 blobs into head
            head_lines = []
            with full.open("r", encoding="utf-8", errors="replace") as f:
                for idx, line in enumerate(f):
                    if idx >= 250:
                        break
                    if "data:image" not in line:
                        head_lines.append(line)
            head = "".join(head_lines)
            notes.append(
                {
                    "path": rel,
                    "label": extract_label(full, head),
                    "updated": updated,
                    "size": stat.st_size,
                    "_sort": extract_day_or_date_key(full, head),
                }
            )

    notes.sort(key=lambda item: (item["updated"], item["_sort"]))
    for item in notes:
        item.pop("_sort", None)

    return {
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "notes": notes,
    }


if __name__ == "__main__":
    manifest = build_manifest()
    out_path = ROOT / "notes-manifest.json"
    out_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {out_path} with {len(manifest['notes'])} note(s).")
