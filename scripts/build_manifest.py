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


def natural_sort_key(path: Path) -> tuple:
    parts = re.split(r"(\d+)", path.as_posix().lower())
    return tuple(int(p) if p.isdigit() else p for p in parts)


def extract_label(path: Path) -> str:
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
            notes.append(
                {
                    "path": rel,
                    "label": extract_label(full),
                    "updated": updated,
                    "size": stat.st_size,
                }
            )

    notes.sort(key=lambda item: (item["updated"], natural_sort_key(Path(item["path"]))), reverse=True)
    return {
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "notes": notes,
    }


if __name__ == "__main__":
    manifest = build_manifest()
    out_path = ROOT / "notes-manifest.json"
    out_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {out_path} with {len(manifest['notes'])} note(s).")
