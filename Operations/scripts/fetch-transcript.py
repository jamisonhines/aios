#!/usr/bin/env python3
"""
fetch-transcript.py - fetch + clean a YouTube transcript for SOP-ingest-source.

This is the connection-layer half of a YouTube ingest. It shells out to yt-dlp,
pulls the video metadata and English captions, cleans the VTT (stripping
timestamps and rolling-caption duplicates, injecting chapter headings from the
description), and writes an archive-ready markdown file with a Description +
Transcript section.

It does NOT route insights, write to the wiki, or touch the sources registry.
That is Curate's job in SOP-ingest-source. This script just produces the clean
source file and prints where it landed.

Usage:
    python3 fetch-transcript.py <youtube-url> [--out <path>]

    --out   Where to write the cleaned markdown. Default: a temp file under
            /tmp/. The SOP archives it to Wiki/sources/YYYY-MM-DD-<slug>.md.

Output (stdout, last line is machine-readable):
    Human-readable metadata summary, then a final line:
    RESULT <json>   where json = {out, slug, title, channel, duration,
                                  uploaded, words, chapters, url}

Dependency: yt-dlp (brew install yt-dlp). No ffmpeg/jq required - VTT is parsed
directly and metadata via Python's json.

Exit codes:
    0  success
    2  yt-dlp not installed
    3  bad URL / no metadata (private, region-locked, deleted)
    4  no English captions (auto or manual)
"""

import sys
import os
import re
import json
import glob
import shutil
import subprocess
import tempfile


def die(code, msg):
    print(f"ERROR: {msg}", file=sys.stderr)
    sys.exit(code)


def parse_ts(s):
    """'1:25:30' or '4:05' -> seconds. -1 if unparseable."""
    parts = s.strip().split(":")
    try:
        if len(parts) == 2:
            return int(parts[0]) * 60 + int(parts[1])
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    except ValueError:
        pass
    return -1


def fmt_duration(sec):
    if not sec:
        return "unknown"
    sec = int(sec)
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    if h:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m}:{s:02d}"


def fmt_date(yyyymmdd):
    if yyyymmdd and len(yyyymmdd) == 8 and yyyymmdd.isdigit():
        return f"{yyyymmdd[0:4]}-{yyyymmdd[4:6]}-{yyyymmdd[6:8]}"
    return ""


def slugify(title):
    s = re.sub(r"[^a-z0-9]+", "-", (title or "untitled").lower())
    s = re.sub(r"-+", "-", s).strip("-")
    return s[:60] or "untitled"


def clean_vtt(vtt_path, description):
    """Strip VTT markup + rolling-caption dupes; inject chapter headings from
    the description's timestamp list. Returns (clean_text, n_chapters)."""
    # Parse chapters from description (lines like "0:00 Intro" / "1:25:30 Build")
    chapters = []
    for line in (description or "").split("\n"):
        m = re.match(r"^\s*(\d{1,2}(?::\d{2}){1,2})\s+(.+?)\s*$", line)
        if m:
            t = parse_ts(m.group(1))
            if t >= 0:
                chapters.append((t, m.group(2).strip()))
    chapters.sort(key=lambda x: x[0])

    raw = open(vtt_path, encoding="utf-8", errors="replace").read()
    parts = []
    current_para = []
    current_time = 0
    ci = 0

    for line in raw.split("\n"):
        if line.startswith(("WEBVTT", "Kind:", "Language:")) or not line.strip():
            continue
        if "-->" in line:
            m = re.match(r"(\d+):(\d+):(\d+)", line)
            if m:
                h, mn, s = map(int, m.groups())
                current_time = h * 3600 + mn * 60 + s
            while ci < len(chapters) and current_time >= chapters[ci][0]:
                if current_para:
                    parts.append(" ".join(current_para))
                    current_para = []
                parts.append(f"\n## {chapters[ci][1]}\n")
                ci += 1
            continue
        line = re.sub(r"<\d{2}:\d{2}:\d{2}\.\d{3}>", "", line)
        line = re.sub(r"</?c>", "", line).strip()
        if line and (not current_para or current_para[-1] != line):
            current_para.append(line)
    if current_para:
        parts.append(" ".join(current_para))

    text = re.sub(r"[ \t]+", " ", "\n\n".join(parts)).strip()
    return text, len(chapters)


def main():
    args = sys.argv[1:]
    if not args:
        die(1, "usage: fetch-transcript.py <youtube-url> [--out <path>]")

    url = args[0]
    out_path = None
    if "--out" in args:
        i = args.index("--out")
        if i + 1 >= len(args):
            die(1, "--out requires a path")
        out_path = args[i + 1]

    if not shutil.which("yt-dlp"):
        die(2, "yt-dlp not installed. Run: brew install yt-dlp")

    workdir = tempfile.mkdtemp(prefix="aios-yt-")

    # 1. Metadata
    meta_raw = subprocess.run(
        ["yt-dlp", "--dump-single-json", "--skip-download", url],
        cwd=workdir, capture_output=True, text=True,
    )
    if meta_raw.returncode != 0 or not meta_raw.stdout.strip():
        die(3, "could not fetch metadata - bad URL, or video is private/region-locked.")
    try:
        m = json.loads(meta_raw.stdout[meta_raw.stdout.find("{"):])
    except json.JSONDecodeError:
        die(3, "could not parse video metadata.")

    title = m.get("title") or "Untitled"
    channel = m.get("channel") or m.get("uploader") or "unknown"
    duration = fmt_duration(m.get("duration"))
    uploaded = fmt_date(m.get("upload_date"))
    webpage_url = m.get("webpage_url") or url
    description = m.get("description") or ""
    slug = slugify(title)

    # 2. Captions - try auto-subs, fall back to manual subs
    subprocess.run(
        ["yt-dlp", "--write-auto-subs", "--sub-langs", "en", "--skip-download",
         "-o", "yt.%(ext)s", url],
        cwd=workdir, capture_output=True, text=True,
    )
    vtts = glob.glob(os.path.join(workdir, "*.vtt"))
    if not vtts:
        subprocess.run(
            ["yt-dlp", "--write-subs", "--sub-langs", "en", "--skip-download",
             "-o", "yt.%(ext)s", url],
            cwd=workdir, capture_output=True, text=True,
        )
        vtts = glob.glob(os.path.join(workdir, "*.vtt"))
    if not vtts:
        die(4, "no English captions (auto or manual). Paste a transcript manually instead.")

    clean_text, n_chapters = clean_vtt(vtts[0], description)

    # 3. Assemble archive-ready markdown
    body = (
        f"# {title}\n\n"
        f"Source: {webpage_url}\n"
        f"Channel: {channel}\n"
        f"Duration: {duration}\n"
        f"Uploaded: {uploaded or 'unknown'}\n\n"
        f"---\n\n"
        f"## Description\n\n"
        f"{description.strip()}\n\n"
        f"---\n\n"
        f"## Transcript\n\n"
        f"{clean_text}\n"
    )

    if not out_path:
        out_path = os.path.join(tempfile.gettempdir(), f"aios-transcript-{slug}.md")
    out_path = os.path.abspath(out_path)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    open(out_path, "w", encoding="utf-8").write(body)

    shutil.rmtree(workdir, ignore_errors=True)

    words = len(clean_text.split())
    print(f"Fetched: {title} ({duration})")
    print(f"Channel: {channel}")
    print(f"Uploaded: {uploaded or 'unknown'}")
    print(f"Cleaned: {words} words, {n_chapters} chapters")
    print(f"Wrote: {out_path}")
    result = {
        "out": out_path, "slug": slug, "title": title, "channel": channel,
        "duration": duration, "uploaded": uploaded, "words": words,
        "chapters": n_chapters, "url": webpage_url,
    }
    print("RESULT " + json.dumps(result))


if __name__ == "__main__":
    main()
