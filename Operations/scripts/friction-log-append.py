#!/usr/bin/env python3
"""Append a friction observation and atomically refresh the live signature index."""
import argparse
import fcntl
import os
import re
import sys
import tempfile
import time
import unicodedata
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "Operations/learning-scan"))
from ledger import (FrictionEntry, parse_entries, merge_entries, serialize_entry, slug,
                    index_rows, entry_order)  # noqa: E402


@contextmanager
def exclusive_lock(path, timeout=5):
    lock = path.with_name(path.name + ".lock")
    with open(lock, "a+b") as handle:
        deadline = time.monotonic() + timeout
        while True:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise TimeoutError(f"friction log lock timed out: {lock}")
                time.sleep(0.05)
        try:
            yield
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


def update_index(text, entries, known=()):
    start = text.index("## Sig index\n")
    end = text.index("\n## ", start + 4)
    section = text[start:end]
    rows = {}
    for line in section.splitlines():
        if line.startswith("| ") and not line.startswith(("| sig |", "|---")):
            cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
            if len(cells) == 5:
                rows[cells[0]] = cells
    for e in entries:
        date = e.id[2:12]
        old = rows.get(e.sig)
        if old is None or entry_order(e.id) >= entry_order(old[3].split(':')[0]):
            total = int(old[1]) if old and old[1].isdigit() else 0
            rows[e.sig] = [e.sig, str(max(total, e.occurrences)), e.status, e.id, date]
    # Repair truncated title cells using parsed source entries before falling back to the title.
    for cells in rows.values():
        old_id = cells[3]
        match = re.match(r"(?:[LF]-\d{4}-\d{2}-\d{2}-\d+|D-\d{4}-\d{2}-\d{2}-[a-z0-9-]+)", old_id)
        if match:
            cells[3] = match.group()
            if cells[3].startswith("D-"):
                longer = [e.id for e in known if e.id.startswith(cells[3])]
                if len(set(longer)) == 1:
                    cells[3] = longer[0]
        elif re.match(r"\d{4}-\d{2}-\d{2}\s+[·-]\s+", old_id):
            match = re.match(r"(\d{4}-\d{2}-\d{2})\s+[·-]\s+(.*)", old_id)
            matches = [e.id for e in known if e.sig == cells[0] and e.id.startswith("D-" + cells[4])]
            if not matches:
                prefix = "D-" + match.group(1) + "-" + slug(match.group(2))
                matches = [e.id for e in known if e.id.startswith(prefix)]
            cells[3] = matches[-1] if matches else "D-" + match.group(1) + "-" + slug(match.group(2))
    # One uppercase legacy header was previously indexed with a truncated key.
    if "zsh-path-var-clobbers-" in rows:
        row = rows.pop("zsh-path-var-clobbers-")
        row[0] = "zsh-path-var-clobbers-path"
        rows[row[0]] = row
    header = section[:section.index("| sig |")]
    table = "| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n"
    table += "".join("| " + " | ".join(rows[sig]) + " |\n" for sig in sorted(rows))
    return text[:start] + header + table.rstrip("\n") + text[end:]


def append(path, archive_dir, *, sig, type, what, lesson, source, status="open", flag="none", date=None):
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", sig):
        raise ValueError("sig must be kebab-case")
    validate_source(source)
    for name, value in [('what', what), ('lesson', lesson)]:
        validate_text(name, value)
    with exclusive_lock(path):
        return _append_locked(path, archive_dir, sig=sig, type=type, what=what,
                              lesson=lesson, source=source, status=status, flag=flag, date=date)


def _append_locked(path, archive_dir, *, sig, type, what, lesson, source, status, flag, date):
    from datetime import date as calendar_date
    date = date or calendar_date.today().isoformat()
    text = path.read_text(encoding="utf-8")
    live = parse_entries(text)
    archive = [parse_entries(p.read_text(encoding="utf-8")) for p in sorted(archive_dir.glob("friction-log-archive-*.md"))]
    entries = merge_entries(live, archive)
    identifier = allocate_id(text, entries, date)
    prior = [e for e in entries if e.sig == sig]
    latest = max(prior, key=lambda e: entry_order(e.id), default=None)
    index_match = re.search(rf"^\| {re.escape(sig)} \| (\d+) \|", text, re.M)
    prior_total = int(index_match.group(1)) if index_match else 0
    total = max([prior_total, *(e.occurrences for e in prior)]) + 1
    index_status = re.search(rf"^\| {re.escape(sig)} \| \d+ \| ([^|]+) \|", text, re.M)
    prior_status = index_status.group(1).strip() if index_status else latest.status if latest else None
    if prior_status in ("applied", "graduated", "reopened"):
        status = "reopened"
    entry = FrictionEntry(id=identifier, sig=sig, status=status,
                          occurrences=total, source=source, type=type, flag=flag,
                          what=what, lesson=lesson)
    text = insert_entry(text, entry, entries)
    atomic_write(path, text)
    return entry


def allocate_id(text, entries, date):
    identifiers = [e.id for e in entries] + [r[3] for r in index_rows(text).values()]
    taken = [int(i.rsplit('-', 1)[-1]) for i in identifiers
             if re.fullmatch(rf'[LF]-{re.escape(date)}-\d+', i)]
    return f'L-{date}-{max(taken, default=0) + 1:02d}'


def insert_entry(text, entry, entries):
    marker = "\n## Recent legacy-format entries"
    insertion = text.index(marker) if marker in text else len(text)
    text = text[:insertion].rstrip() + "\n\n" + serialize_entry(entry) + "\n" + text[insertion:].lstrip("\n")
    return update_index(text, [entry], entries)


def atomic_write(path, text):
    original_mode = os.stat(path).st_mode
    fd, tmp = tempfile.mkstemp(prefix=".friction-log-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            out.write(text)
        os.chmod(tmp, original_mode)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def resolve_home(home, root=ROOT, memory_dir=None):
    memory_dir = memory_dir or (Path.home() / '.claude/projects' / str(root.resolve()).replace('/', '-') / 'memory')
    expanded = Path(home).expanduser()
    if (expanded if expanded.is_absolute() else root / expanded).exists():
        return True
    if re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', home):
        if (memory_dir / (home + '.md')).is_file():
            return True
    if re.fullmatch(r'tsk-\d{4}-\d{2}-\d{2}-\d+', home):
        return any(p.is_file() and (p.stem == home or p.stem.startswith(home + '-'))
                   for p in (root / 'Operations/tasks').rglob('*.md'))
    return False


def validate_text(name, value, message=None):
    """Keep every free-text value on one ledger line, without control characters."""
    message = message or f'{name} must be single-line text without control characters'
    if not isinstance(value, str):
        raise ValueError(message)
    lines = value.splitlines()
    if len(lines) > 1 or lines != [value]:
        raise ValueError(message)
    if any(unicodedata.category(char) in ('Cc', 'Cf', 'Cs') for char in value):
        raise ValueError(message)


def validate_source(source):
    """Reject source text that the ledger parser could read as another field/line."""
    message = 'source must be single-line text without metadata delimiters'
    validate_text('source', source, message)
    # Match the parser's bold-field normalization before checking its separators.
    normalized = re.sub(r'\*\*([a-z]+):\*\*', r'\1:', source, flags=re.I)
    if '·' in normalized or re.search(r'\s+-\s+(?=[a-z]+:)', normalized, re.I):
        raise ValueError(message)


def validate_decision(rows, *, sig, action, level=None, home=None, note, source,
                      root=ROOT, memory_dir=None):
    if sig not in rows:
        raise ValueError(f'unknown sig: {sig}')
    if action not in ('graduate', 'reject'):
        raise ValueError(f'unknown action: {action}')
    validate_source(source)
    validate_text('note', note)
    if action == 'graduate':
        if level not in ('L1', 'L2', 'L3'):
            raise ValueError('level must be L1, L2 or L3')
        if not home:
            raise ValueError(f'unresolved home: {home}')
    if home is not None:
        validate_text('home', home)
    if action == 'graduate' and not resolve_home(home, root, memory_dir):
        raise ValueError(f'unresolved home: {home}')


def decision_text(text, entries, *, sig, action, level=None, home=None, note, source, date):
    total = int(index_rows(text)[sig][1])
    entry = FrictionEntry(id=allocate_id(text, entries, date), sig=sig,
                          status='graduated' if action == 'graduate' else 'rejected',
                          occurrences=total, source=source, signal='graduation-decision',
                          what=f'{action} decision', lesson=note,
                          routed=f'{level}: {home}. {note}' if action == 'graduate' else note)
    return insert_entry(text, entry, entries), entry


def decision(path, archive_dir, *, root=ROOT, memory_dir=None, date=None, **kwargs):
    from datetime import date as calendar_date
    with exclusive_lock(path):
        text = path.read_text(encoding='utf-8')
        validate_decision(index_rows(text), root=root, memory_dir=memory_dir, **kwargs)
        entries = merge_entries(parse_entries(text), [parse_entries(p.read_text(encoding='utf-8'))
                                for p in sorted(archive_dir.glob('friction-log-archive-*.md'))])
        text, entry = decision_text(text, entries, date=date or calendar_date.today().isoformat(), **kwargs)
        atomic_write(path, text)
        return entry


def batch_rows(file):
    with file.open(encoding='utf-8', newline='') as stream:
        text = stream.read()
    if text.count('<!-- batch:start -->') != 1 or text.count('<!-- batch:end -->') != 1:
        raise ValueError('expected exactly one pair of batch markers')
    start = text.index('<!-- batch:start -->') + len('<!-- batch:start -->')
    end = text.index('<!-- batch:end -->')
    if end < start:
        raise ValueError('batch markers out of order')
    rows = []
    for line in text[start:end].split('\n'):
        line = line.removesuffix('\r')  # Structural CRLF, not an in-cell character.
        if not line.strip(' '):
            continue
        cells = [c.strip(' ') for c in line.strip(' ').strip('|').split('|')]
        if not line.strip(' ').startswith('|') or len(cells) != 5:
            raise ValueError(f'invalid batch row: {line}')
        if cells == ['sig', 'action', 'level', 'home', 'note'] or all(re.fullmatch(r':?-+:?', c) for c in cells):
            continue
        row = dict(zip(('sig', 'action', 'level', 'home', 'note'), cells))
        for name, value in row.items():
            validate_text(name, value)
        rows.append(row)
    if not rows:
        raise ValueError('batch has no rows')
    if len({r['sig'] for r in rows}) != len(rows):
        raise ValueError('duplicate batch sig')
    return rows


def apply_batch(path, archive_dir, file, *, root=ROOT, memory_dir=None, source=None, date=None):
    from datetime import date as calendar_date
    rows = batch_rows(file)
    source = str(file) if source is None else source
    validate_source(source)
    with exclusive_lock(path):
        text = path.read_text(encoding='utf-8')
        index = index_rows(text)
        for row in rows:
            if row['action'] == 'queued':
                continue
            validate_decision(index, root=root, memory_dir=memory_dir, source=source, **row)
        entries = merge_entries(parse_entries(text), [parse_entries(p.read_text(encoding='utf-8'))
                                for p in sorted(archive_dir.glob('friction-log-archive-*.md'))])
        lines = []
        changed = False
        for row in rows:
            sig = row['sig']
            status = 'graduated' if row['action'] == 'graduate' else 'rejected'
            if row['action'] == 'queued':
                lines.append(f'{sig}: skipped queued')
            elif index[sig][2] == status:
                lines.append(f'{sig}: skipped already {status}')
            else:
                text, entry = decision_text(text, entries, source=source,
                                           date=date or calendar_date.today().isoformat(), **row)
                entries.append(entry)
                changed = True
                lines.append(f'{sig}: {status} {entry.id}')
        if changed:
            atomic_write(path, text)
        return lines


def main():
    parser = argparse.ArgumentParser()
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--graduate', action='store_true')
    modes.add_argument('--reject', action='store_true')
    modes.add_argument('--apply-batch', type=Path)
    for name in ('sig', 'type', 'what', 'lesson', 'source', 'level', 'home', 'note'):
        parser.add_argument('--' + name)
    parser.add_argument('--status', default='open')
    parser.add_argument('--flag', default='none')
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--log', type=Path)
    parser.add_argument('--archive-dir', type=Path)
    args = parser.parse_args()
    path = args.log or args.root / 'Operations/learning/friction-log.md'
    archive = args.archive_dir or args.root / 'Operations/learning/archive'
    try:
        if args.apply_batch:
            print('\n'.join(apply_batch(path, archive, args.apply_batch, root=args.root, source=args.source)))
        elif args.graduate or args.reject:
            entry = decision(path, archive, root=args.root, sig=args.sig,
                             action='graduate' if args.graduate else 'reject',
                             level=args.level, home=args.home, note=args.note, source=args.source)
            print(entry.id)
        else:
            for name in ('sig', 'type', 'what', 'lesson', 'source'):
                if not getattr(args, name):
                    parser.error(f'--{name} is required for an observation')
            entry = append(path, archive, **{n: getattr(args, n) for n in
                           ('sig', 'type', 'what', 'lesson', 'source', 'status', 'flag')})
            print(entry.id)
    except (ValueError, OSError, TimeoutError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
