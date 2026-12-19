#!/usr/bin/env bash
cd "$(dirname "$0")/.." || exit 0
here=$(git rev-parse --short=7 HEAD 2>/dev/null || echo "?")
if [ "${KE_CHANNEL:-stable}" = "main" ]; then
  echo "test channel: staying on $here (KE_CHANNEL=main)"; exit 0
fi
if ! git fetch -q --depth=1 origin stable 2>/dev/null; then
  echo "warning: stable branch not reachable, staying on $here"; exit 0
fi
if [ "$(git rev-parse HEAD)" = "$(git rev-parse FETCH_HEAD)" ]; then
  echo "stable $here (already)"
elif git checkout -q --detach FETCH_HEAD 2>/dev/null; then
  echo "stable $(git rev-parse --short=7 HEAD) (switched from $here: read cloud/ROUTINE.md again)"
else
  echo "warning: could not switch to stable, staying on $here"
fi
exit 0
