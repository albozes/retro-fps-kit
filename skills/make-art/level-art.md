# The finished look of a level

The grey boxes stay. They are what people walk on and hide behind. The art is a model over them that hides them. So the level plays the same before and after.

## Steps

1. The grey level is fun and the person said yes to it. The rooms have a look: `make-world`, and one concept picture for each main area.
2. A file `art/blender/level_parts/<name>.blend`. Small level: one model for all. Large level: one for each area, so you can finish them one after another.
3. The guide: `runpy.run_path("<kit>/tools/blender/grey_level.py")["guide"]("<level id>")`. It shows each grey box in its place. It also returns `whole_level_space` for step 6.
4. Build over the boxes, in a collection with the name of the model:
   - The visible surface lies on the box, or up to 5 cm outside. Nobody then walks into the air or through a wall.
   - Walls, floors and ceilings with textures, one tile for 3 m. Then the large things, then the small ones.
   - Reuse materials. Each material is work for a phone. Good: fewer than 40 in view.
   - Write a script for things that repeat, and save it in `game/tools/blender/`. Then a change is one run.
   - No two faces in one plane. They flicker.
5. Light and life, as empties with custom properties:

   | Name | Properties | Result |
   |---|---|---|
   | `LIGHT_<n>` | `color` (hex), `intensity`, `range` in m, `flicker` 0 to 1 | A light that is always on: a reading lamp, a fire, a glow |
   | `LAMP_<n>` (a mesh) | none | The glass of a `lamp` line of the layout, within 1.5 m of it. It shines with this lamp and goes dark with it. A power cut then needs no work in the art |
   | `FX_<n>` | `fx` = `fire` | Fire |
   | `SWING_<n>` | `swing` in degrees, `period` in s | Its children hang and swing |

   All names: `object-names.md` in this folder.

   Materials with these names do more: `water_still`, `water_flow`, `water_fall` (water), `fx_...` (glow, no light on it), `decal_...` (marks with transparency).
   A color attribute `tint` darkens corners and changes large areas. It costs nothing.
6. Export: `run("level_parts", "<name>")`. Then `docs/levels/<id>.art.json`:

   ```json
   {
     "sky": "<name in sky.json>",
     "parts": [{ "model": "level_parts/<name>", "spaces": [[[-1, -2, -1], [19, 8, 19]]] }]
   }
   ```

   `spaces`: boxes from the lowest to the highest corner, in game meters. A grey box with its middle inside is hidden.
   A lamp of the layout inside has no ball: the art shows it with a `LAMP_` mesh. When the art has none, add `"lamps": "layout"`, and the game shows its own lamps.
7. `python3 -I kit/tools/levels/greybox.py docs/levels/<id>.layout` again, then `npm run check`.
8. Pictures of each area at eye height. Do the review in `make-world`.
9. Play it on a phone. The first thing to remove is a light, the second is a material.

Smaller download and less memory on phones: run `kit/tools/build/get_basisu.sh` once. It needs `cmake`.

## A room that is no box

A grey room says where things are and how far it is between them. It does not say what they look like. A room of plain boxes stays dull with each texture. Ask the person for the form of the place first: slanted and cut (ship, bunker), round (cave, temple), crooked (attic, old house). Put it into the prompt of the concept picture and into each room.

`kit/tools/blender/shapes.py` builds such rooms from numbers. Its head shows how. Order of work:

1. **The outline from above**, with cut corners: 0.5 m or more on each side. A niche for the largest thing (bed, shelf, machine) makes the outline interesting.
2. **The profile of the wall**: a foot that leans in, a straight part, an upper part that leans in, a low ceiling. Example in meters: `[(0, .3), (.75, 0), (2.35, 0), (3.3, .62)]`. A grey room is 4.5 m high. A cozy room has its ceiling at 2.8 to 3.3 m.
3. `shell(outline, profile, ...)` puts whole panels on each part of a wall. `cut` makes the holes, and `ring` the thick frames around doors, windows and niches. A frame hides the edge of its hole: cut only a little more than the opening, and let the frame stand out farther than the foot of the wall.
4. **Collision in the layout**, with `block ... invisible`:

   | Art | Collision |
   |---|---|
   | A wall that leans in up to 0.3 m at the floor | None. A body is wider than that |
   | A wall that leans in above 2.2 m | None |
   | A cut corner over 0.5 m | A block with a turn of 45 or 135 |
   | A lower ceiling | One flat block |
   | A niche | Blocks beside and above it, none in front: shots go in |

5. **What a hand touches has one color**, what a player can use now has another one, and enemies have their own. No other thing has these colors.
   Soft things must not look like cut-out boards: `cushion` for a pillow or a seat (`dent` is where a head was), `cloth` for a shirt, a sleeve or a curtain with folds. `self.smooth = True` gives soft edges to the next faces, for roots and round things. Metal stays hard.
   A hall with a gallery: one `shell` for the walls from the ground and one for the walls from the gallery, each with `sides` of the same plan. `beam` makes the ribs along the bent wall, `rail` the pipe rails. A rib that stands out more than 0.2 m needs a block. For a room with many sides, `strut` runs up each corner and on to the middle of the ceiling, and `sweep` makes a desk along its bent wall. A front that leans in is a second `shell` with its own profile and `sides`: end both profiles at the same height and inset, so that the ceiling fits.
6. Then the traces of people (`make-world`), then soft shadows: `level_kit.py`, `bake_contact`. Start it in its own call.
7. One script for the parts that come back (vent, handle, bolts, growth), one for each room. The room is then built again in one run.

A window that would show the wall of the next room: close it with a pane that has a picture of the view and `glow`.

## Doors and machines

An object of the layout is a plain box until it has a model: `"model": "objects/<name>"` in `game/data/view/objects.json`.

- File `art/blender/objects/<name>.blend`, export `run("objects", "<name>")`. Long side along x, front to the south, origin at the bottom in the middle. The game turns it when the box is longer from north to south. `"turn": 180` turns it more. For one object of a level: `"turns": {"<object id>": 180}` beside `kinds`.
- `MOVE_<n>` with the property `move` `[x, y, z]`: goes there when the object is done. Two leaves that slide into the wall look better than one that goes up. The wall must be deeper than the leaf. With `follows` = 1 it moves together with the work: the player sees how the repair goes. With `turn` `[x, y, z]` in degrees it also turns around that axis: a hand wheel (`move` `[0, 0, 0]`), a nut. Its origin is the middle of the turn. Keep the whole way free: a part that moves goes along a bare pipe and stops at a flange, never through a ring or a cable.
- `LEVER_<n>` with `lean` in degrees: swings around its x axis with each press.
- A material `state_<n>` shines in the color of the state (`frame` in the same file: ready, locked). Give each door and machine one. Without it, nobody knows what works. `doneColor` and `waitingColor` in `view/objects.json` change the colors, for example the dark glass of a machine that lights up when it runs.
- `TANK_<n>`: the glass of a machine, with moving liquid behind it: clouds, a hot heart and bubbles, with real depth. An own mesh with one material, a disc or a dome. Its origin is the middle of the glass, and it looks to the south before its rotation. `doneColor` is the color of the liquid, `waitingColor` the dark liquid before.
- The same folder is good for the furniture below a weapon: `trunk.model` in `game/data/view/weaponItems.json`, with `"lid": ""` when it has no lid.

## Faults

| Sign | Reason |
|---|---|
| Grey boxes look through | Their middle is outside `spaces`, or the art lies behind the box |
| All is too dark | Too few `LIGHT_`, or the `range` is too short. The game uses the nearest lamps only |
| A door is a plain box with a frame | It needs its own model ("Doors and machines") |
| All is in one color | One strong colored lamp. Lower it, and add a weak warm or cold `LIGHT_` in the middle of the room |
| Bake or export says "context is incorrect" | Two steps in one call. Build, bake and export are three calls |
