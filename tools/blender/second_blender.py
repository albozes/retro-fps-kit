"""Start the MCP bridge of a second Blender window on its own port.

Do not run this by hand. `tools/blender/start_second_blender.sh` opens Blender
with this script:

    Blender --python tools/blender/second_blender.py -- --port 9877

The MCP add-on starts its server on the port in the saved preferences (9876,
the first Blender). This script cancels that start and starts the server on
the given port. The saved preferences do not change.
"""
import sys

import bpy

ADDON = "bl_ext.lab_blender_org.mcp"


def _port():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if "--port" not in argv:
        raise SystemExit("second_blender.py: give the port after '--', for example: -- --port 9877")
    return int(argv[argv.index("--port") + 1])


PORT = _port()
addon = sys.modules[ADDON]

# Cancel the start on the saved port.
if bpy.app.timers.is_registered(addon._autostart_timer):
    bpy.app.timers.unregister(addon._autostart_timer)


def _start():
    from bl_ext.lab_blender_org.mcp import mcp_to_blender_server
    if mcp_to_blender_server.is_running():
        mcp_to_blender_server.stop()
    prefs = bpy.context.preferences.addons[ADDON].preferences
    saved = prefs.port
    prefs.port = PORT
    try:
        result = bpy.ops.blmcp.server_start()
    finally:
        prefs.port = saved  # keep the saved preference at the first Blender's port
    if result != {"FINISHED"}:
        print(f"second_blender.py: the MCP server did not start on port {PORT}", file=sys.stderr)
    else:
        print(f"second_blender.py: MCP server on port {PORT}")
    return None


bpy.app.timers.register(_start, first_interval=0.5)
