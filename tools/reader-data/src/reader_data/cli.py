"""Command line for the genanki read data export: `reader-data export`."""

from __future__ import annotations

import argparse
import os
from pathlib import Path

from . import export


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog='reader-data', description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    build = commands.add_parser(
        'export',
        help='download the sources and write src/reader/data',
        description='Download Tatoeba, OpenSubtitles, and Leipzig data, then write the sentence '
        'pool to src/reader/data. Finished stress marks and translations are cached, so an '
        'interrupted or repeated run continues where it stopped.',
    )
    cpus = os.cpu_count() or 2
    build.add_argument('--cache', type=Path, default=export.ROOT / '.cache/reader')
    build.add_argument('--out', type=Path, default=export.OUT)
    build.add_argument('--scale', type=float, default=1.0, help='fraction of the full pool (0.01 for a quick test)')
    build.add_argument(
        '--workers',
        type=int,
        default=min(4, max(1, cpus // 2)),
        help='stress-marking processes; each needs about 2 GB of memory',
    )
    build.add_argument('--threads', type=int, default=cpus, help='CPU threads for translation')
    args = parser.parse_args(argv)
    if args.command == 'export':
        export.run(args.cache, args.scale, args.workers, args.threads, args.out)


if __name__ == '__main__':
    main()
