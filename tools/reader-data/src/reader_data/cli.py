"""Command line for the genanki read data export: `reader-data export`."""

from __future__ import annotations

import argparse
import os
from pathlib import Path

from . import export

# a stress-marking process with its models loaded, measured on Linux
WORKER_MEMORY = 1.7 * 2**30


def available_memory() -> int | None:
    """Bytes the system can give to new processes, or None where /proc/meminfo is missing."""
    try:
        with open('/proc/meminfo') as file:
            for line in file:
                if line.startswith('MemAvailable:'):
                    return int(line.split()[1]) * 1024
    except OSError:
        pass
    return None


def default_workers(cpus: int, memory: int | None) -> int:
    """One stress worker per core, as far as about two thirds of the available memory allows."""
    if memory is None:
        return min(2, cpus)
    return max(1, min(cpus, int(memory * 2 / 3 // WORKER_MEMORY)))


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
        default=default_workers(cpus, available_memory()),
        help='stress-marking processes, one thread each; each needs about 1.7 GB of memory '
        '(default: what the cores and free memory allow)',
    )
    build.add_argument('--threads', type=int, default=cpus, help='parallel translation threads')
    args = parser.parse_args(argv)
    if args.command == 'export':
        export.run(args.cache, args.scale, args.workers, args.threads, args.out)


if __name__ == '__main__':
    main()
