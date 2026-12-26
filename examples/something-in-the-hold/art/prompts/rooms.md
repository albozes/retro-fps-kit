# Rooms, 2026-12-26

The maker: "make sure none of the corners are 90 degrees. We want this to look nice and spaceshipy. Don't take the gray rooms too literally."

Four pictures, `imagen-nano-banana-3`, 2k, 16:9, 65 credits each, 260 together. References for each: the approved style picture (`art/reference/style-late-90s.png`), and a screenshot of the grey room without the interface. Camera of `look.ts`: cabin `15.6,6.2,26.5,315,-12`, corridor `12.6,6.1,31.5,3,-4`, engine room `4.9,6.3,34.4,222,-20`, bridge `11.6,6.2,10.2,335,-6`. Files: `review/round-6/`.

## The same in each prompt

- Start: "In-game screenshot of a late-1990s first-person video game, eye height, no hands, no interface, no creatures, no people: <the room>."
- References: "First reference picture: the approved style. Take from it the way of building and painting: cream wall panels with worn paint, sloped lower and upper walls, thick eight-sided frames, orange pipe handles, vents, teal metal floor, sea growth. Ignore the alien in it. Second reference picture: only a rough map of a grey test room. It shows where things are, not what they look like. Replace every box in it with a real designed spaceship thing."
- Shape: "No right-angled corners anywhere, no plain flat walls: every edge is beveled, slanted or rounded."
- End: "Spooky with a smile, no gore. Late 1990s 3D look: low-polygon models with visible facets, coarse low-resolution hand-painted textures, colored light painted into the corners. Clear readable shapes, not too dark. No text, no logos."

## The rooms

| Room | Shape and contents in the prompt | Result |
|---|---|---|
| Cabin | Cozy capsule, bunk in a rounded niche, wall desk, tool on a locker, eight-sided door with a yellow hand pump, wardrobe, round rug, photos, dead plant, string of lamps. A few barnacles, one vent with kelp | Very good. The pump looks like a bicycle pump, the game has a box with a lever |
| Corridor | Wide eight-sided tunnel, bay with rounded windows, two sliding doors, orange bridge door at the end, clothesline, cargo containers. Growth gets thicker with the distance | Very good. The windows are in a side bay, in the level they are in the wall of the corridor |
| Engine room | Barrel hall with curved ribs, gallery with orange pipe rails, two stairs, round reactor "like an old boiler and a sea mine together" with a dark glass core and three couplings with yellow frames, tank, workbench | Very good |
| Bridge | Diving bell with curved ribs, slanted panorama window, gas giant, curved consoles, two seats, round chart table, white pod hatch in an orange ring with light strips | Very good. Less growth than asked: it must be the most infested room |

Status: The maker approved all four on 2026-12-26, with three changes for the build: much more growth on the bridge, the pump as a sturdy yellow box with a big lever, and a large planet in the windows of the corridor. The grey rooms get slanted corners under the art. The cabin comes first, as a test.

## Surfaces for the whole ship, 2026-12-26

Six pictures, `imagen-nano-banana-3`, 2k, 1:1, 65 credits each, 390 together, all good at the first try. References: the approved cabin picture and the style picture, "only the painting style and the colors". Raw files: `art/textures/ship/raw/`. Tiles: `art/textures/ship/`.

| Picture | Prompt in short | Tiles |
|---|---|---|
| wall | Cream metal panels, two by two, cut corners, brown groove, bolts | `wall`. `paint_cream` is the inside of one panel |
| floor | Teal plates, two by two, worn | `floor`, built from the two calm plates: the other two had stains |
| ceiling | Dark green-grey lanes with ribs and air slots | `ceiling` |
| metals (sheet) | Yellow paint, orange paint, warm steel, dark steel | `paint_yellow`, `paint_orange`, `steel`, `steel_dark` |
| cloth (sheet) | Quilt, linen, orange wool, brown leather | `quilt`, `linen`, `wool`, `leather` |
| growth (sheet) | Barnacles, violet skin, kelp, mint polyps | `barnacles`, `skin`, `kelp`, `polyps` |

`photos` is cut out of the approved cabin picture, `stars` out of the sky.

Colors with a meaning: orange is for the hand, yellow for what works now, mint and violet only for the aliens.

## The planet, 2026-12-26

One picture, `imagen-nano-banana-3`, 2k, 1:1, 65 credits, good at the first try. Raw file: `art/textures/sky/raw/planet.jpg`. `game/tools/space.py` wraps it into the sky.

Prompt in short: one full planet on pure black. "An ominous alien ocean world: black-violet and deep petrol green seas, sickly pale cloud bands that curl like tentacles, thin glowing mint green veins of living light. In the upper left half three huge dark round storms close together, like three black eyes that watch the viewer. Painted look of a late 1990s science fiction game."
