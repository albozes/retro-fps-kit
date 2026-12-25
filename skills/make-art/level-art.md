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
   | `LIGHT_<n>` | `color` (hex), `intensity`, `range` in m, `flicker` 0 to 1 | A lamp. Put it at a thing that can shine |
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
7. `python3 -I kit/tools/levels/greybox.py docs/levels/<id>.layout` again, then `npm run check`.
8. Pictures of each area at eye height. Do the review in `make-world`.
9. Play it on a phone. The first thing to remove is a light, the second is a material.

Smaller download and less memory on phones: run `kit/tools/build/get_basisu.sh` once. It needs `cmake`.

## Faults

| Sign | Reason |
|---|---|
| Grey boxes look through | Their middle is outside `spaces`, or the art lies behind the box |
| All is too dark | Too few `LIGHT_`, or the `range` is too short. The game uses the nearest lamps only |
| A door has no art | Objects of `objects.json` are own boxes. They move, so they are not part of the level model |
