# Magnific

Tested with this kit in December 2026. It is not required. Names and prices change: read the tool list and use the cost tools first.

- Connect its MCP server for this project only. Make one project in Magnific for the game, and give its `folderReference` with each call.
- Cost: `simulate_cost` before each new kind of call. Then ask the person.
- Upload: `creations_request_upload`, `curl -X PUT` of the file, `creations_finalize_upload`. Download: `creations_register_download`, then `curl`.

| Task | Tool and settings |
|---|---|
| Concepts, textures, four views | `images_generate`, model `imagen-nano-banana-3`, count 1. 1k for concepts and single textures. 2k and 1:1 for four views and for sheets with four materials |
| Transparent background | `extraSettings: {"transparentBackground": true}` |
| Sky | 21:9 at 4k. There is no 2:1 |
| Painted art for menus | `seedream-5-flash`. Short prompts work best |
| Cut the four views | `images_split_grid`. The order is front, right, back, left |
| Person in 3D | `models3d_generate`, `model: "tripo-p2"`, `views` from the four tiles, `faceLimit: 14000`, `textureQuality: "detailed"` |
| Variant of a person | Retexture with `provider: "meshy"`, `aiModel: "meshy-7"`, `enableOriginalUv: true`, the new front view as `referenceImageIdentifier`, `textureResolution: "2k"` |
| Depth picture for a relief | `images_depth_map`, then `kit/tools/blender/relief_from_depth.py` |

What we learned:

- The 3D model shows everything that is in the picture. Leave out what the texture can carry.
- A retexture paints by the shape. A tie that is geometry stays a tie.
- A repair of a seam by the image model often changes nothing. Measure it.
- The preview picture of a model hides faults. Look at the model in the game.
