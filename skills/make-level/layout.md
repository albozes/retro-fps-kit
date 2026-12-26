# Layout files

A layout file `docs/levels/<id>.layout` describes a level on the grid of the kit. The tools read it:

1. `kit/tools/levels/layout.py` places the kit pieces and composes the sim collision. It needs no Blender.
2. `kit/tools/levels/measure.py` measures the collision against the limits in `game/data/budgets.json`, and draws the grid plan and the report.
3. `kit/tools/levels/greybox.py` writes the grey level that the game plays.
4. `kit/tools/blender/build_layout.py` builds the same pieces in Blender. Only for a game with its own modular pieces.

The grid values (cell 3 m, sub-grid 0.75 m, story 4.5 m) come from the table of the piece set, `kit/tools/levels/kits/plain.json`. Another set lies in `game/data/kits/`.

## Commands

Grey version in the game without Blender: `python3 -I kit/tools/levels/greybox.py docs/levels/<id>.layout` writes the level file with plain colors. Add a new level to `game/data/levels.ts`.

```sh
python3 -I kit/tools/levels/layout.py docs/levels/<id>.layout --out review/levels/<id>
python3 -I kit/tools/levels/measure.py review/levels/<id>/collision.json --plan review/levels/<id>/plan.json --out review/levels/<id>
```

## Format

Lines in any order, except the grid. `#` at the line start or after a space starts a comment.

```text
level my_mission               # the level id
kit plain                      # optional, default plain: only the sizes of the pieces, no models
theme stone                    # optional: for a set with models, the default theme of the level
seed 7                         # the seed of the worn variants
worn 0.5                       # optional: the share of worn variants

area A Forest_clearing note=The_start
area B Gate_hall roof=yes
area G Courtyard wall=12            # optional: walls of this area rise to at least 12 sub-grid rows (9 m)

grid
.. A0 A0 A0 ..
## A0 A0 A0 ##
## B0 B0 B0 ##
end

door 2,1 2,2                   # a doorway between two neighbor cells (both floors at the same height)
window 3,1 3,2                 # a window between two neighbor cells (the floors may differ by 1 row)
crawl 4,1 4,2                  # a low crawl hole between two neighbor cells (both floors at the same height)
open 1,1 1,2                   # no wall between two areas
spawn player 2.5,0.5 s         # u,v in cells from the north-west corner, then the facing
enemy opponent 2.5,2.5 n patrol=a  # optional action=<clip>: a level actor that plays this clip (no AI). optional z=<meters>: above the floor (a person on a bed)
weapon blaster 3.5,2.5 s  # a weapon spot: WEAPON_<n>, the weapon id of weapons.json. The weapon comes back after a swap. "weapon wrench 4,2 s z=0.9 bare": it lies flat on a block that is 0.9 m high, without the furniture of a weapon spot
rock cave_rock 8.5,8.02 2.25,0.46,3.0 hinge=8.14,8.07 turn=90 model=level_parts/cave_rock  # a rock in a doorway: a player pushes it aside with E. center, size w,d,h, the hinge of the model, the turn when it is open
crate 4.5,2.5 s                # a crate: CRATE_<n>, gives a random weapon
restore medkit 4.5,3.5 s         # an item that gives health: RESTORE_<n>, an id of restore.items in pickups.json. optional z=<m>: on a table
ammo rounds 4.5,3.5 s            # an ammo box: AMMO_<n>, an id of ammo.kinds in pickups.json. optional z=<m>
object generator power 6.5,2.5 1.4,1.5,1.2   # a thing that a player uses a tool on: kind (objects.json), id, center, size w,d,h. optional z=<m>
object door hatch 6,4 1.8,0.2,2.3 needs=power  # needs=<ids>: these objects come first. any=<n>: so many of them are enough
npc opponent 3.5,2.5 s solid name=Dr_Lee say=Hello_there|The_door_has_no_power  # a person who does not fight. optional pose=, action=, protect=<reason>, z=<m>
goal done power Repair the generator  # the goals, in their order. The text is what the player reads. Several objects in any order: goal done a,b,c Repair the pumps: {done} of {all}
goal clear Beat all enemies
goal carry stun Take the stun tool    # a weapon that the player needs and could miss. The map shows its place. An advice: the mission can end without it
goal reach 1 Go to the light square   # 1: the first target line. A place to reach counts last
target 1,2 3,2                 # the target zone: a block of cells (both corners included)
prop rubble 1.5,1.5            # a kit piece at a position (optional turn in degrees)
prop lightshaft 9.5,27.5 hang  # hang: the piece hangs under the roof of its area (light shafts, roots)
landmark statue 2,2 s          # an asset from art/blender/props/<asset>.blend; it looks south (a relief on a north wall)
block crates 2.5,1.5 2,1,1.6 90 color=#806040  # a plain placeholder box: center u,v, size w,d,h (m), optional turn (degrees, counterclockwise from above), color, z=<m> above the floor, nocollide
conceal 1.5,1.5 2,1.5          # tall plants: CONCEAL_<n> (bot sight only), top 1.35 m above the floor, plain green cards in the same volume
conceal 1.5,1.5 2,1.5 nocards  # the same box without the placeholder cards: real plant landmarks fill it
label 2.5,0.2 Main_gate        # text on the plan image
pool 6.95,0.1 7.95,1.1          # a pool or basin (corners u,v): pool_rim stones on the edges (sides in 0.75 m steps), still water, a WATER_<n> zone
channel 6.75,4.05 6.75,4.8 8.667,4.8 ends=last   # a floor channel along the points (90 degree bends): channel, channel_corner, channel_end pieces
skylight 6,2                   # no roof over this cell: roof_edge pieces around the opening
area J Goal_room roof=yes band=10  # band=<rows>: the carved band on each wall of the area at that height
prop wall_spout 5.9,0.0833 z=0  # z=<m> lifts a prop
landmark coin 10.6,0.8 s tilt=90 z=0.02  # tilt: a turn about the asset's x axis; z lifts it (an object in a crate)
block steps 13.5,1.3 0.4,0.2,0.45 invisible   # only the collision box: a real asset (a scaffold) shows the shape
```

Names and notes use `_` for spaces.

### Cells

Each cell is 2 characters, separated by spaces. Row 0 is the north edge.

| Cell | Meaning |
|---|---|
| `..` | Nothing. The map edge. |
| `##` | Solid rock or masonry. |
| `~~` | Deep water: no floor. An area without a roof has no wall at this edge, so a player can fall in. A roofed area keeps its wall. |
| `A0` to `A9`, `Aa` to `Az` | A floor cell of area A. The second character is the floor height in sub-grid rows: `0` is the ground, `6` is one story up, `a` is 10 rows. |
| `A^`, `A>`, `Av`, `A<` | Stairs of area A that rise to the north, east, south or west. A run is 2 cells long and rises one story. Longer chains are stacked runs. The floor before the run sets its base. The floor after the run must be at the top height. |

### Rules of the builder

- Floor at the ground: a `floor` piece. A raised floor stands on `terrace` blocks.
- Two walkable cells of the same area (or with `open`): no wall. A height step of one row gets `steps_low` on the lower cell. A larger step shows the terrace face.
- Two walkable cells of different areas: a wall. `door` makes the lowest wall a `wall_door`, `window` a `wall_window` and `crawl` a `wall_crawl`.
- `door` and `crawl` need two floor cells at the same height. `window` permits floors that differ by one row (0.75 m). The window wall stands on the lower floor. The sill (1.5 m) is full cover from the lower side. From the higher side it is 0.75 m high: a crouched player jumps over it and drops to the lower side (a one-way drop). The opening top is at 3.0 m. A player on either side looks and shoots through it. The crawl hole is 1.35 m high: a crouched player passes, a standing player does not.
- A walkable cell next to `..` or `##`: a wall. Walls stack up to one story above the higher floor. A floor at the end of a wall that can jump onto the wall top makes the wall one story higher, so players do not walk on the walls.
- `wall=<rows>` on an area: its walls rise to at least that height. Use it when a high floor (a gallery) can look over a normal wall onto roofs, or for a tall room. A roof sits on top of these walls.
- Walls of areas without a roof get a `cap`. Areas with `roof=yes` get a roof of `floor` pieces one story above the floor.
- Stairs get a `stairs_cheek` on each open side, unless a higher floor or a parallel run is there.
- Walls, terraces, caps and cheeks get worn variants from the seed and the position (`pick_variant`, the same choice as `level_kit.place_varied`). A worn wall has a broken top, so only the top wall of an area without a roof can be worn, and it gets no cap.

### Curves: `bend`

The grid in the file always stays straight. The `bend` lines say where the world turns:

```text
bend 1 10 24           # from u 1 to u 10 (cells from the west edge) the map turns right by 24 degrees. A negative angle turns left
bend 11 21 30
bendrow 6              # the grid row that keeps its length. Default: the middle row
deepwater -0.6         # the height of the surface of the deep water, in meters
```

- The map east of the last bend keeps its place and its straight grid. All other parts turn around it. Put the target zone, tall plants and large set pieces there: zones cannot turn.
- `kit/tools/levels/bend.py` moves every piece, block, guard and label with one function. A change of an angle needs only a new build.
- The game gets turned boxes (`yaw` on a box of the level file): one slice for each 3 m. A block up to 4.6 m long turns as one object.
- Rows away from `bendrow` get longer or shorter. A curve that shortens them to less than half is an error.
- `measure.py` measures the curved map. `plan.png` shows it.
- `build_layout.py` (Blender) stops with an error on a layout with a bend. It must first bend the meshes with `Bend.point`.

- No face may flicker (z-fighting). Each slice has its exact outline (`corners`), so neighbors share an edge. `kit/tools/levels/unflicker.py` moves the smaller of two faces in one plane back by 6 mm (`corners`, `drawTop`). Both change only the picture, not the collision.
- The finished art of a bent map is one bent mesh with shared vertices, not turned copies of a straight piece. No two faces may lie in one plane.

### Water in the grey level

A `pool` and a `channel` have still or running water that people can walk in: it slows them and splashes. `~~` is deep water: people drown in it. Both need no art. For a wet floor that only looks wet, use a flat `block` with a color and `nocollide`.

### Lanterns: `lamp`

```text
lamp 9.3,10.8 z=2.5 color=#ff7440 power=1 range=8    # cells, height above the floor in meters
```

The game shows a plain lamp with a glow and gives its light to the light pool. The deep water mirrors the first 16 lanterns of the file, so write the ones at the water first.

### Blocks and plants

- A block whose name starts with `fence_` is a railing with bars: it stops bodies. Looks and shots go through it.
- `block` makes the object `block_<name>` with a flat color and the collision box `COL_block_<name>`. `nocollide` leaves out the collision. Heights: low cover 1.0 to 1.2 m, full cover 1.5 m or more, or below the step height. The plan collision has the block boxes, so `measure.py` checks them.
- `conceal` makes the box `CONCEAL_<n>` (written to `concealment` in the collision file, not drawn) and the placeholder plants `plants_conceal_<n>` (no collision). A crouched player inside is hidden from bots, a standing player is not.

### Coordinates

Cell (c, r) covers Blender x 3c to 3c+3 and y -3r-3 to -3r. North is +y. Blender (x, y, z) is sim (x, z, -y). Facing `n` is yaw 0 in the sim.
