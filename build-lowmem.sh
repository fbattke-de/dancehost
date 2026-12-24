#!/usr/bin/env bash
# Runs a build command so the computer stays usable: at most 4 GB of memory (the build fails
# instead of the computer slowing down), lowest CPU and disk priority.
# Usage: ./build-lowmem.sh ./build-android.sh
cd "$(dirname "$0")"
exec systemd-run --user --scope --quiet -p MemoryHigh=3500M -p MemoryMax=4G -p CPUWeight=20 -p IOWeight=10 \
  nice -n 19 ionice -c 3 "$@"
