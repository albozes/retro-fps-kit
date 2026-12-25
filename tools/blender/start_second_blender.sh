#!/bin/sh
# Opens a second Blender window for a second Claude session.
# Its MCP server listens on the port "blenderMcp2" in tools/ports.json.
# Claude reaches it through the MCP entry "blender2" (tools mcp__blender2__*).
# The first Blender keeps the port "blenderMcp" (MCP entry "blender").
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
PORT=$(python3 -I -c "import json,sys; print(json.load(open(sys.argv[1]))['blenderMcp2'])" "$ROOT/tools/ports.json")

if nc -z localhost "$PORT" 2>/dev/null; then
  echo "Port $PORT is in use. A second Blender is probably open already." >&2
  exit 1
fi

# -n: a new Blender, also when one is open. -g: do not bring it to the front.
open -n -g -a Blender --args --python "$ROOT/tools/blender/second_blender.py" -- --port "$PORT"

i=0
while ! nc -z localhost "$PORT" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then
    echo "The second Blender did not open its MCP port $PORT within 30 s." >&2
    exit 1
  fi
  sleep 0.5
done
echo "Second Blender is ready on port $PORT (MCP entry blender2)."
