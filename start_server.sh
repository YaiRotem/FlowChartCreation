#!/usr/bin/env sh
# FlowChartCreation - start the app (macOS / Linux). The terminal stays open while it runs; close it or press Ctrl+C to stop.
cd "$(dirname "$0")" || exit 1
for py in python3 python; do
  if command -v "$py" >/dev/null 2>&1 && "$py" -c 'import sys; sys.exit(0 if sys.version_info[:2] >= (3, 8) else 1)' >/dev/null 2>&1; then
    exec "$py" server.py --open "$@"
  fi
done
echo "Python 3.8 or newer was not found."
echo "Install it from https://www.python.org/downloads/ (macOS: or 'brew install python3'; Linux: your package manager),"
echo "then start this file again."
exit 1
