---
name: make-art
description: Make the art of the game - textures, props, weapon and tool models, skies, the finished look of a level - with Blender and an image or 3D generator. Use before each task with a texture, a model, Blender or image generation. For people use make-character.
---

# Art

## Pages of this skill

| Page | For |
|---|---|
| this one | The rules, a texture, a prop, a weapon, a sky |
| `level-art.md` | The finished look of a level |
| `generators.md` | What an image or 3D generator must do, and how to ask for money |
| `magnific.md` | Magnific, the generator that is tested with this kit |

## Rules

1. Grey first. Make art only for things that are fun already.
2. The person decides the look. Agree on one style picture for the whole game first (`art/reference/`). Use it for each prompt.
3. Show the picture, get a yes, then make the 3D model. A picture is cheap, a model is not.
4. The style of this kind of game: strong simple shapes, few triangles, small painted textures with clear light and dark parts. A real console of that time had less. Do not add detail that nobody sees at play distance.
5. Sizes and triangles: `assets` in `game/data/budgets.json`. The export stops above them. Do not raise a limit to pass.
6. No text, logos or known brands in a texture. Ask before you add a sign or a joke.
7. Write each prompt, its cost and the result in `art/prompts/<name>.md`. The next picture then fits.

## Where files go

| File | Folder |
|---|---|
| Blender source | `art/blender/<type>/<name>.blend` |
| Generated model, unchanged | `art/generated/<type>/<name>_raw.glb` |
| Large texture and its game size | `art/textures/<group>/<name>/` |
| Finished model | `game/assets/models/<type>/<name>.glb`. Only the export writes here |
| Picture that the data names (sky, skin) | `game/assets/textures/...` |

`<type>`: `characters`, `weapons`, `props`, `plants`, `level_parts`, `levels`, `vehicles`, `animals`, `figures` (posed bodies without a rig, for example ghosts or statues: their shape keys go into the file as blend shapes).

## Blender

You control the open Blender with its MCP add-on.

- Before you open a file: is the open one saved? Ask the person when it is not. Never throw away open work.
- Run the scripts of the kit: `runpy.run_path("<kit>/tools/blender/<script>.py")["<function>"](...)`. `<kit>` is the full path of `kit/`. The top of each script says how to use it.
- Load a file, work and render in separate calls. In one call, the picture is empty or the export fails.
- Meters. The game (x, y, z) is Blender (x, -z, y). North is +y.
- Names: letters, digits, `_` and `-`. No dots. Put the asset into a collection with its name. Cameras, lights and guides stay outside.
- Export: `...export_glb.py` `["run"]("<type>", "<name>")`. It checks first and names each fault. Correct the fault, not the check.
- No render or bake of more than 5 minutes.
- No answer from Blender: ask the person to open it and to start the add-on.

## A texture for walls, floors, ground

1. Prompt: the material, "seamless, tileable, straight from the front, flat even light, no shadows, no frame", and the style picture as a reference "only for the painting style and the colors". 1024 px.
2. `python3 -I kit/tools/textures/tile.py check <image> --out review/textures/<name>.png`. Look at the grid of 3 x 3 too.
3. A seam: `tile.py blendedges` for earth, grass, bark. `tile.py soften` when the edge is in a joint of stones. `tile.py flatten` for a bright side.
4. `tile.py resize <image> <out> 512`.
5. Normal map: `python3 -I kit/tools/textures/normal.py fromcolor <texture> <name>_normal_512.png`. It makes flat walls look rich.
6. One tile covers 3 m.

**Plan the surfaces for the whole game, not for one room.** About 15 are enough for a game: wall, floor and ceiling as own pictures, all others from sheets. A sheet is one picture with 2 x 2 materials. It costs as much as one texture:

1. Prompt: "exactly four square material samples in a 2 by 2 grid, each fills its quarter completely, no gaps, no border, no labels", then one line for each quarter. Good groups: painted metals, cloths, growth. "Even and calm, no single striking stain" for each one.
2. `python3 -I kit/tools/textures/tile.py split <sheet> art/textures/<group> <name> <name> <name> <name>`. `--keep <name>` for a hard pattern such as a quilt.
3. A stain that repeats on a floor: build the tile from its calm plates, mirrored. This costs nothing.
4. Other colors of one surface: `color` of a material in `shapes.py`. It can only make it darker.
5. Small pictures (photos on a wall, a sign, a screen): cut them out of the approved concept picture.

Marks (moss, dirt, cracks, leaves): a picture with a transparent background, then `decal.py prep`. In Blender, a flat quad 2 cm in front of the surface.
Fire, sparks, glow: a picture on pure black. The game adds it to what is behind.

## A prop

Simple shapes (crate, table, pipe, shelf): build in Blender and use the textures of the level. Complex shapes (statue, machine): generate from a picture, then reduce.

1. Origin on the floor, in the middle. Real size.
2. A prop that stands in one level only belongs into the model of that level (`level-art.md`).
3. Holes in a generated model: `kit/tools/blender/hole_view.py` draws them red.

## A weapon or a tool

1. Picture: exactly from the right side, the whole thing, plain grey background, no hand. Realistic proportions and working parts. Yes from the person.
2. 3D model from it. Save as `art/generated/weapons/<name>_raw.glb`.
3. In Blender, `kit/tools/blender/prep_weapon.py`, each step in its own call, first an empty file:
   - `load(name, length in meters, <path for the texture>)` sets the size and the triangles.
   - Shell: `tile.py resize` to 512 into `art/textures/weapons/<name>/`.
   - `side_view(name, png)`, then `side_grid.py` draws a centimeter grid on it. Read three points: the middle of the right hand on the grip, the wrist of the left hand, the end of the barrel.
   - `finish(name, texture, grip, grip_l, muzzle)`.
   - `close_holes(name)`, then look at it with `hole_view.py`.
4. Export: `run("weapons", name)`.
5. `"model": "weapons/<name>"` in `game/data/weapons.json`.
6. Look at both views: `npm run look -- --weapon <name>`, and a second person who holds it.
7. The player sees only the back of a short thick weapon? `game/data/view/look.json`: `weaponViewOffsets` moves it (right, up, back in meters), and `weaponViewTurns` turns it (nose up, nose left, lean left in degrees). About `[4, 14, 0]` shows its side and its muzzle.
8. A long gun, or a hand that looks wrong: `kit/tools/grip/README.md`.

A tool like a wrench (`kind` `tool`) goes the same way: it lies like a gun in Blender, and its `muzzle` is the end that works. In the game it stands upright in the fist, with the lower side of the Blender model to the front.

Four views for the 3D model (`magnific.md`) are better than one picture. Such a model comes in with the barrel to +X: give `load` `turn=90`.

A part that glows: in Blender, give its faces a second material, a copy of the first one with an emission color.

## A sky

1. Picture as wide as possible (21:9), 360 degrees, the horizon exactly in the middle, one even color at the top.
2. `python3 -I kit/tools/textures/sky.py fit <raw> <out> 2048`, then `sky.py pole <out> <out2>`. Check left and right: `tile.py check <out2> --axis x`.
3. Save as `game/assets/textures/sky/<name>.jpg`.
4. `game/data/view/sky.json`: `"<name>": { "image": "sky/<name>.jpg", "sunU": 0.3, "fog": "#9bac97", "rings": [] }`. `sunU` is the place of the sun from left (0) to right (1). `fog` is the color of the horizon.
5. A planet or a bank of clouds in the picture can move: `"weather": { "azimuth": -38, "elevation": -25, "radius": 57, "strength": 0.045, "whirls": 0.16, "seconds": 10 }` in the same entry. Middle and radius in degrees (0 is north, 90 is east). `strength` 0.02 is hardly visible in the coarse retro picture, 0.05 is clear. `whirls` is the size of the whirls, `seconds` is one pass: more is slower. `"storms": [{ "azimuth": -50, "elevation": -4, "radius": 12, "turnSeconds": 50 }]` (at most 4): round storms of the picture that turn around their eyes.
6. Name it in `docs/levels/<id>.art.json` (`level-art.md`). Space, sea and night skies work the same way.
