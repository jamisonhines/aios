#!/usr/bin/env python3
"""Informational graduate-by-three check over the live signature index."""
import argparse
from pathlib import Path
from ledger import index_rows

ROOT = Path(__file__).resolve().parents[2]


def check(path, threshold=3):
    if threshold < 1:
        raise ValueError('threshold must be positive')
    rows = index_rows(Path(path).read_text(encoding='utf-8'))
    pending = sorted((r for r in rows.values() if int(r[1]) >= threshold
                      and r[2] not in ('graduated', 'rejected')), key=lambda r: (r[4], r[0]))
    if not pending:
        return [f'Graduation: every sig at {threshold}+ is graduated or rejected']
    return [f'Graduation: {len(pending)} sig(s) at {threshold}+ occurrences not graduated or rejected',
            *(f'{r[0]} ({r[1]}x, {r[2]}, last {r[4]})' for r in pending)]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--log', type=Path)
    parser.add_argument('--threshold', type=int, default=3)
    args = parser.parse_args()
    print('\n'.join(check(args.log or args.root / 'Operations/learning/friction-log.md', args.threshold)))


if __name__ == '__main__':
    main()
