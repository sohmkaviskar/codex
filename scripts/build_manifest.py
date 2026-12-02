#!/usr/bin/env python3
"""Generate notes-manifest.json and optional GitHub Pages route files with extracted optimized images."""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import os
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXCLUDE_DIRS = {".git", ".github", "scripts", "node_modules", "_site", "assets"}
EXCLUDE_FILES = {"readme.md"}

MONTHS = {
    "january": 1, "jan": 1, "february": 2, "feb": 2, "march": 3, "mar": 3,
    "april": 4, "apr": 4, "may": 5, "june": 6, "jun": 6, "july": 7, "jul": 7,
    "august": 8, "aug": 8, "september": 9, "sep": 9, "sept": 9,
    "october": 10, "oct": 10, "november": 11, "nov": 11, "december": 12, "dec": 12,
}

DATA_URI_RE = re.compile(
    r"data:image/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)",
    re.IGNORECASE,
)


def extract_day_or_date_key(path: Path, text_head: str) -> tuple:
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


def make_slug(label: str, path: Path, seen: set[str]) -> str:
    m_day = re.match(r"^Day\s+(\d+)$", label.strip(), re.I)
    if m_day:
        base = f"day{int(m_day.group(1))}"
    else:
        base = re.sub(r"[^a-z0-9]+", "-", path.stem.lower()).strip("-") or "note"
    slug = base
    n = 2
    while slug in seen:
        slug = f"{base}-{n}"
        n += 1
    seen.add(slug)
    return slug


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

    notes.sort(key=lambda item: (item["_sort"], item["updated"]))
    seen_slugs: set[str] = set()
    for item in notes:
        item["slug"] = make_slug(item["label"], Path(item["path"]), seen_slugs)
        item.pop("_sort", None)

    return {
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "notes": notes,
    }


def extract_images_for_pages(out_dir: Path, manifest: dict) -> None:
    """Replace multi-MB base64 data URIs in staged markdown files with cached asset files."""
    assets_dir = out_dir / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    try:
        from PIL import Image  # type: ignore
    except ImportError:
        Image = None  # type: ignore

    for note in manifest.get("notes", []):
        md_path = out_dir / note["path"]
        if not md_path.exists():
            continue
        raw = md_path.read_text(encoding="utf-8", errors="replace")

        def _replace(match: re.Match[str]) -> str:
            ext = match.group(1).lower()
            raw_bytes = base64.b64decode(match.group(2))
            digest = hashlib.sha1(raw_bytes).hexdigest()[:14]

            if Image is not None and ext != "gif":
                out_file = assets_dir / f"{digest}.webp"
                if not out_file.exists():
                    img = Image.open(io.BytesIO(raw_bytes))
                    if img.width > 1400:
                        ratio = 1400 / img.width
                        img = img.resize((1400, max(1, int(img.height * ratio))), Image.LANCZOS)
                    if img.mode not in ("RGB", "RGBA"):
                        img = img.convert("RGBA")
                    img.save(out_file, "WEBP", quality=84, method=4)
                return f"assets/{out_file.name}"

            out_file = assets_dir / f"{digest}.{ext}"
            if not out_file.exists():
                out_file.write_bytes(raw_bytes)
            return f"assets/{out_file.name}"

        updated_md = DATA_URI_RE.sub(_replace, raw)
        if updated_md != raw:
            md_path.write_text(updated_md, encoding="utf-8")
            note["size"] = md_path.stat().st_size

    (out_dir / "notes-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def stage_pages_site(out_dir: Path, base_path: str, manifest: dict) -> None:
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    for item in ROOT.iterdir():
        if item.name in EXCLUDE_DIRS or item.name.startswith(".git"):
            continue
        dest = out_dir / item.name
        if item.is_dir():
            shutil.copytree(item, dest)
        else:
            shutil.copy2(item, dest)

    extract_images_for_pages(out_dir, manifest)
    (out_dir / ".nojekyll").write_text("", encoding="utf-8")
    index_html = (out_dir / "index.html").read_text(encoding="utf-8")

    norm_base = "/" + base_path.strip("/") + "/" if base_path.strip("/") else "/"
    (out_dir / "404.html").write_text(
        re.sub(r"<head>\r?\n", lambda m: m.group(0) + f'  <base href="{norm_base}" />\n', index_html, count=1),
        encoding="utf-8",
    )

    for note in manifest.get("notes", []):
        slug = note.get("slug")
        if not slug:
            continue
        (out_dir / f"{slug}.html").write_text(index_html, encoding="utf-8")
        sub = out_dir / slug
        sub.mkdir(parents=True, exist_ok=True)
        (sub / "index.html").write_text(
            re.sub(r"<head>\r?\n", lambda m: m.group(0) + '  <base href="../" />\n', index_html, count=1),
            encoding="utf-8",
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--pages-out", type=Path, default=None, help="Optional output directory for GitHub Pages build")
    parser.add_argument("--base-path", default="", help="GitHub Pages base path, e.g. /codex")
    args = parser.parse_args()

    manifest = build_manifest()
    out_path = ROOT / "notes-manifest.json"
    out_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {out_path} with {len(manifest['notes'])} note(s).")

    if args.pages_out is not None:
        stage_pages_site(args.pages_out, args.base_path, manifest)
        print(f"Staged GitHub Pages artifact in {args.pages_out} (base_path={args.base_path!r}).")
