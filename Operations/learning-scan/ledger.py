"""Parse and serialize the friction-log ledger. Pure stdlib."""
import re
from dataclasses import dataclass, field

HEADING_RE = re.compile(r"^###\s+(?:(?P<id>[LF]-\d{4}-\d{2}-\d{2}-\d+)|(?P<date>\d{4}-\d{2}-\d{2}))(?:\s*[·:-]\s*|\s+)(?:(?:sig:(?P<sig>[A-Za-z0-9-]+)(?:\s+\(.*)?|(?P<title>.+)))$")
VALID_STATUSES = {"open", "applied", "graduated", "rejected", "reopened"}
KEBAB_RE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")


def clean_sig(value):
    return re.sub(r"^[\s*`]+|[\s*`]+$", "", value).lower()


def normalize_status(value):
    """Map documented legacy routing labels to the current lifecycle vocabulary."""
    first = re.match(r"[a-z-]+", value.strip().strip('*').lower())
    first = first.group() if first else ""
    if first in VALID_STATUSES:
        return first
    if first == "recurrence":
        return "reopened"
    if first in {"logged", "routed", "one-off", "backlog"}:
        return "open"
    if first == "fixed":
        return "applied"
    return value
HEADER_RE = re.compile(r"^#{2,3}\s+(?:[LF]-\d{4}-\d{2}-\d{2}-\d+|\d{4}-\d{2}-\d{2})\b")
LEGACY_RE = re.compile(r"^## (?:(?P<id>[LF]-\d{4}-\d{2}-\d{2}-\d+)|(?P<date>\d{4}-\d{2}-\d{2})) (?:- )?(?P<title>.+)$")
SIG_BODY_RE = re.compile(r"^-?\s*\*{0,2}sig:\*{0,2}\s*(?P<val>.*)$")
OCC_BODY_RE = re.compile(r"^-?\s*\*{0,2}occurrences:\*{0,2}\s*(?P<val>.*)$")
DATE_TITLE_HEADING_RE = re.compile(r"^###\s+(?P<date>\d{4}-\d{2}-\d{2})\s*[·:-]\s*(?P<title>.+)$", re.M)
INLINE_SIG_RE = re.compile(r"`sig:\s*([A-Za-z0-9-]+)`\s*\(occurrence\s*(\d+)([^)]*)\)", re.I)
ANY_HEADING_RE = re.compile(r"^#{2,3}\s", re.M)


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "untitled"


def coverage(text):
    return [line for line in text.splitlines() if HEADER_RE.match(line) and
            not re.search(r"\brecurrence note\b", line, re.I) and
            not (HEADING_RE.match(line) or LEGACY_RE.match(line))]


def merge_entries(live, archives):
    """Archive entries first; live wins identical (id, sig) pairs."""
    merged = {(e.id, e.sig): e for group in [*archives, live] for e in group}
    return list(merged.values())


def anomalies(entries):
    by_id = {}
    for e in entries:
        by_id.setdefault(e.id, set()).add(e.sig)
    return {
        "status": [e for e in entries if e.status not in VALID_STATUSES],
        "sig": [e for e in entries if not KEBAB_RE.fullmatch(e.sig)],
        "id_collisions": sum(len(sigs) - 1 for sigs in by_id.values()),
    }


def index_rows(text):
    """Read the authoritative live signature index, excluding entry prose."""
    section = text.split("## Sig index\n", 1)[1].split("\n## ", 1)[0]
    rows = {}
    for line in section.splitlines():
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if line.startswith("| ") and len(cells) == 5 and cells[1].isdigit():
            rows[cells[0]] = cells
    return rows


def entry_order(identifier):
    match = re.fullmatch(r"[LF]-(\d{4}-\d{2}-\d{2})-(\d+)", identifier)
    return (identifier[2:12], int(match.group(2)) if match else -1, identifier)


def latest_by_sig(entries):
    latest = {}
    for e in entries:
        # Date and id order are deterministic; live wins identical ids at merge time.
        if e.sig not in latest or entry_order(e.id) >= entry_order(latest[e.sig].id):
            latest[e.sig] = e
    return list(latest.values())


@dataclass
class FrictionEntry:
    id: str
    sig: str
    status: str = "open"
    occurrences: int = 1
    source: str = ""
    type: str = "bug"
    signal: str = "session-friction"
    flag: str = "none"
    what: str = ""
    lesson: str = ""
    routed: str = ""
    proven: str = "pending"
    notes: list = field(default_factory=list)
    heading_sig: bool = False
    body_sig_seen: bool = False


def _parse_meta(line):
    out = {}
    normalized = re.sub(r"\*\*([a-z]+):\*\*", r"\1:", line, flags=re.I)
    for chunk in re.split(r"\s*·\s*|\s+-\s+(?=[a-z]+:)", normalized.lstrip("- ")):
        if ":" in chunk:
            k, _, v = chunk.partition(":")
            out[k.strip().lower()] = v.strip().strip('*').strip()
    return out


def _field_bullet(line):
    body = line.lstrip("- ")
    k, _, v = body.partition(":")
    return k.strip(), v.strip()


def _parse_occurrences(value, fallback):
    """Take the leading integer from an occurrences value.

    Entries sometimes carry prose annotations like "3 (all within one session)"
    or bold-wrapped markers like "** 3"; the count is always the first integer.
    """
    if value is None:
        return fallback
    m = re.match(r"[^\d]*(\d+)", str(value))
    return int(m.group(1)) if m else fallback


def _extract_inline_sig_blocks(text):
    """Pull out date-only, no-real-sig headings whose body embeds one or more
    inline `` `sig: x` (occurrence N) `` markers (one per lesson bullet, buried in a
    "routed to:" sentence rather than on its own line). Each marker becomes its own
    entry sharing the block's synthetic D-id; the block is excised from the text so
    the normal line-by-line parser never also sees it as a single nosig entry.

    A block ends at the next heading of ANY shape: another date-title heading, an
    ordinary `### <id>` entry heading, or a legacy `## ` heading. Stopping only at a
    date-title heading or `## ` (as an earlier version of this function did) lets an
    intervening canonical `### L-...`/`### F-...` entry get silently swallowed into
    the span and lost outright, rather than parsed as its own entry.

    Returns (remaining_text, entries, spans) where spans are the excised (start, end)
    character ranges in the ORIGINAL text, for `swallowed_headings` to audit.
    """
    headings = list(DATE_TITLE_HEADING_RE.finditer(text))
    spans = []
    entries = []
    for m in headings:
        next_heading = ANY_HEADING_RE.search(text, m.end())
        block_end = next_heading.start() if next_heading else len(text)
        block = text[m.end():block_end]
        matches = list(INLINE_SIG_RE.finditer(block))
        if not matches:
            continue
        block_id = f"D-{m.group('date')}-{slug(m.group('title'))}"
        for sig_match in matches:
            sig = clean_sig(sig_match.group(1))
            occurrences = int(sig_match.group(2))
            paren = sig_match.group(3)
            status = "reopened" if re.search(r"reopen", paren, re.I) else "applied"
            entries.append(FrictionEntry(id=block_id, sig=sig, status=status,
                                          occurrences=occurrences, body_sig_seen=True))
        spans.append((m.start(), block_end))
    remaining = text
    for start, end in sorted(spans, reverse=True):
        remaining = remaining[:start] + remaining[end:]
    return remaining, entries, spans


def swallowed_headings(text):
    """Count real entry headings (### id, ### date-title, or legacy ##) that fall
    INSIDE an inline-sig block's excised span rather than starting their own entry.
    Zero when the block boundary is correct; nonzero means the excision is eating an
    entry the normal parser never gets to see, invisible to `coverage()` because that
    function only checks the ORIGINAL text for unparseable heading shapes, not for
    headings a different code path silently deleted.
    """
    _, _, spans = _extract_inline_sig_blocks(text)
    count = 0
    for start, end in spans:
        block = text[start:end]
        first_nl = block.find("\n")
        rest = block[first_nl + 1:] if first_nl != -1 else ""
        for line in rest.splitlines():
            if HEADING_RE.match(line) or LEGACY_RE.match(line):
                count += 1
    return count


def malformed_sig_lines(text):
    """Body 'sig:' lines whose value is not a bare kebab identifier. These are
    rejected by the prose-wrap guard in `parse_entries` (a real declaration is
    always kebab-case, so anything else is either a sentence continuation or a
    genuinely malformed declaration) and therefore produce no entry at all. Without
    this counter that rejection is a silent drop; callers should surface it as an
    anomaly rather than let it disappear.
    """
    count = 0
    for raw in text.splitlines():
        m = SIG_BODY_RE.match(raw.strip())
        if m and not KEBAB_RE.fullmatch(clean_sig(m.group("val"))):
            count += 1
    return count


def parse_entries(text):
    text, inline_entries, _spans = _extract_inline_sig_blocks(text)
    entries = []
    cur = None
    for raw in text.splitlines():
        legacy = LEGACY_RE.match(raw)
        if legacy:
            if cur:
                entries.append(cur)
            cur = FrictionEntry(id=legacy.group("id") or f"D-{legacy.group('date')}-{slug(legacy.group('title'))}",
                                sig="nosig-" + slug(legacy.group("title")))
            continue
        if raw.startswith("### "):
            if cur:
                entries.append(cur)
                cur = None
            if re.search(r"\brecurrence note\b", raw, re.I):
                continue
            m = HEADING_RE.match(raw)
            if m:
                title = m.group("title")
                sig = clean_sig(m.group("sig")) if m.group("sig") else "nosig-" + slug(title)
                cur = FrictionEntry(id=m.group("id") or f"D-{m.group('date')}-{slug(title)}",
                                    sig=sig, heading_sig=bool(m.group("sig")))
            continue
        if raw.startswith("## "):
            if cur:
                entries.append(cur)
                cur = None
            continue
        if cur is None:
            continue
        stripped = raw.strip()
        sig_m = SIG_BODY_RE.match(stripped)
        occ_m = OCC_BODY_RE.match(stripped)
        if sig_m and not KEBAB_RE.fullmatch(clean_sig(sig_m.group("val"))):
            # A wrapped narrative line can accidentally start with "sig:" while
            # cross-referencing another entry in prose (e.g. "...a FALSE YES (see
            # sig:some-other-entry). Only the..."), where the "value" is not a bare
            # kebab identifier but a sentence continuation. A real sig declaration is
            # always kebab-case; anything else is prose, not a declaration, and must
            # not create a split entry or corrupt the current one.
            pass
        elif sig_m:
            sig = clean_sig(sig_m.group("val"))
            if cur.heading_sig or cur.body_sig_seen:
                # A real sig already exists for this block (from the heading, or from
                # an earlier body "sig:" line): a further body sig line is a NESTED
                # lesson, not an override, so it becomes its own split entry sharing
                # this block's id. The already-flushed `cur` keeps its own fields
                # (occurrences included) untouched by anything the nested lesson sets.
                entries.append(cur)
                cur = FrictionEntry(id=cur.id, sig=sig, body_sig_seen=True)
            else:
                cur.sig = sig
                cur.body_sig_seen = True
        elif re.match(r"^-?\s*(?:\*\*)?status:", stripped):
            meta = _parse_meta(stripped)
            cur.status = normalize_status(meta.get("status", cur.status))
            cur.occurrences = _parse_occurrences(meta.get("occurrences"), cur.occurrences)
            cur.source = meta.get("source", cur.source)
            cur.type = meta.get("type", cur.type)
            cur.signal = meta.get("signal", cur.signal)
            cur.flag = meta.get("flag", cur.flag)
        elif occ_m:
            cur.occurrences = _parse_occurrences(occ_m.group("val"), cur.occurrences)
        elif stripped.startswith("- what:"):
            cur.what = _field_bullet(stripped)[1]
        elif stripped.startswith("- lesson:"):
            cur.lesson = _field_bullet(stripped)[1]
        elif stripped.startswith("- routed:"):
            cur.routed = _field_bullet(stripped)[1]
        elif stripped.startswith("- proven:"):
            cur.proven = _field_bullet(stripped)[1]
    if cur:
        entries.append(cur)
    entries.extend(inline_entries)
    return entries


def serialize_entry(e):
    lines = [
        f"### {e.id} · sig:{e.sig}",
        f"- status: {e.status} · occurrences: {e.occurrences} · source: {e.source} "
        f"· type: {e.type} · signal: {e.signal} · flag: {e.flag}",
        f"- what:   {e.what}",
        f"- lesson: {e.lesson}",
        f"- routed: {e.routed}",
        f"- proven: {e.proven}",
    ]
    for note in e.notes:
        lines.append(f"- note: {note}")
    return "\n".join(lines) + "\n"
