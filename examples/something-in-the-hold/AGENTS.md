# Something in the Hold

A first-person game for the web browser, made with the Retro FPS Kit. It is the example game of the kit and a test of it.

**Read `kit/skills/README.md` first.** It says where each thing goes, the commands and how to work with the person. Read the skill for your task before you start it. Then read `docs/levels/ship.md`.

## The rules

1. Never edit `kit/`. The game is in `game/`.
2. Run `npm run check` after each change. Look at the result with `npm run look`.
3. After a change of `docs/levels/ship.layout` or `ship.windows.json`: `npm run level`. Do not run `greybox.py` alone, it removes the windows.
4. Ask before each generation that costs credits. Give the number.

## This game

- Idea: you are the mechanic of a small freighter. You wake, the power is off, and aliens are aboard. Repair the reactor, and the whole ship wakes up. The aliens then know that you are here. Get to the escape pod.
- Mood: very spooky, not straight horror. A haunted house with a smile.
- Look: `art/reference/style-late-90s.png` (visible polygons, coarse painted textures, red emergency lamp, green-black distance). The ship was cozy. It gets more infested toward the bridge, but the cabin is already run down.
- Characters: really stylized, blocky and caricatured (the maker, 2026-12-25).
- Player: a mechanic, about 58, grey curls, patched mustard overall. A very prominent eyebrow ridge, thin eyebrows, a hard angular nose, mustache and goatee. Wide shoulders, thin legs. Weird hexagonal glasses and a work helmet: he must not look like a mechanic from Earth.
- Opponents: the tide people. Sea-green skin, exactly three black eyes, fins, no clothes. Not too human: the style picture shows a chest and legs that are too human. Their blasters look grown, not built. No two look the same: color, marks and size come from `variety` in `game/data/view/look.json`. Large glowing marks are only for the elder. A stronger elder is on the bridge. It must look clearly different: bone-white, a purple shell with coral, a glowing lure, a beard of tentacles.

## Decisions

- 2026-12-25: name "Something in the Hold". A web search found no game with it. No trademark check yet.
- 2026-12-25: style B, late 90s, chosen from four pictures.
- 2026-12-25: beaten aliens beam away at once. They do not sit down or fall first.
- 2026-12-25: no multiplayer and no co-op. The menu button is hidden in `theme.css`. The kit still needs one multiplayer map, so the grey room stays in the data.
- 2026-12-25: the storage room is gone. The escape pod is part of the bridge.
- 2026-12-25: first stars in the corridor, the gas giant only from the bridge. The cabin has no window.

- 2026-12-25, after the first play: the corridor is empty until the first repair. Aliens come during the repair, in waves. No choice of a character. No dizzy stars. The pod is opened and entered, nothing is released from outside, and it then flies toward the gas giant.
- 2026-12-25: on normal, two aliens may shoot at one time (`bots.json`), because the repair was too easy.
- 2026-12-25, after the second play: the doors and the pod are clear. The repair was still a little easy, so the second wave has three aliens and alien shots do a little more damage (`bots.json`). Health comes back slowly and only to 40 % (`modes.json`). The rest needs a first aid kit (`restore` in the layout).
- 2026-12-25, after the third play: the player wakes up in the bunk (eyes open, sit up, stand up). The stun tool is in the cabin. The cabin door is the first sign that the power is off, and only this small door has an emergency pump. The couplings have no order. First aid kits are kept for later (up to three, H). A quiet attack from behind takes an alien down (V). No head hit is lethal at once: an alien needs three body hits or two head hits on normal. The goal says "All enemies have been alerted".
- 2026-12-25, after the fourth play: ammo is limited. The stun tool uses charges, from its own place in the cabin and from boxes. The shell blaster uses shells, and only beaten aliens leave them. No shells lie around the ship. The melee key shows at each alien in reach. The wake-up is short after the player sits. Headshots and the three aliens that can be taken down from behind are right as they are.
- 2026-12-25, after the fifth play: a beaten alien leaves 1 or 2 shells, not 3. There are about half as many charges, because nobody felt the limit. The melee strike has a new motion (a part of the kit).
- 2026-12-25, after the sixth play: the melee is approved. The end is a last stand. After the third repair all aliens hunt the player to the end, also after a death. The player starts the pod at the orange panel. Its door opens 30 seconds later (`pod_door` in `objects.json`), and three aliens come out of the locker outside the bridge. A death does not reset the countdown. Aliens that still live do not matter. Measured on normal (12 simulated last stands for each place, average aim, a player who only sidesteps): 9 deaths in the open, 8 to 10 beside the bridge door, 0 to 4 in the two far corners. Easy: 0. With two aliens in the locker: 1 to 9 on normal, 4 to 12 on hard. No place on the bridge is out of reach for the aliens. Open: hard is probably too hard.
- 2026-12-26, last stand: The maker had beaten all aliens half way through the 30 seconds and waited. Now more aliens beam in as soon as nobody is left near him (`game/rules/lastStand.ts`, values in `game/data/lastStand.json`). A player who still fights gets no more. Simulated, a good player was alone for 16 to 19 seconds before, and now for at most 3 seconds at a time.
- 2026-12-26, light before the repair: no hard flicker, it looks like a graphics fault. About every 20 seconds all lamps except the red ones fade out fully for 2 seconds (`ebb` in `game/data/power.json`).
- 2026-12-26, planet: the clouds move and the three storms turn, about once in 50 seconds (`weather` in `game/data/view/sky.json`).
- 2026-12-26, escape pod: The maker likes the bridge, but the pod inside was too plain. It is now dark, with small pools of light, full of supplies, and with eggs behind the seat. The take-off shows the supplies first, then the seat.
- 2026-12-26, interface: "glass is what the ship tells you, enamel is what you can press". Rules in `DESIGN.md`. It has a health bar with a mark at 40 %, where health stops to come back by itself (`healthBar` in `game/data/view/feedback.json`). The maker keeps the bar.
- 2026-12-26, after the eighth play: The maker missed the stun tool in the cabin. It now has a lamp and the first goal line (`goal carry` in the layout). The wrench lies on the workbench below a lamp. A box of charges gives 5, the reserve is at most 15, and the tool comes with 5 (all half of before). Nobody takes ammo without its weapon. The trigger strikes with an empty weapon. The end screen shows the best takedown of the player (`endPicture`). The last stand on hard is fine as it is.

## Own rules

- Interface: read `DESIGN.md` first. Colors and fonts: `game/data/theme.css`. Rules: `game/client/page/ship.css`. Frames: `game/assets/ui/draw.py`. A new weapon needs `game/assets/ui/tool-<id>.webp` and one rule in `ship.css`.
- `game/rules/power.ts`, `game/client/power.ts`, `game/data/power.json`: the return of the power, and who hears the first two repairs (`wakes`), and the hunt after the third (`huntSeconds`). `?power=on` shows the light after it, for pictures.
- `game/data/view/moments.json`: the wake-up at the start and the flight of the pod at the end. Camera moments are a part of the kit. `?moment=wake@4` holds one for a picture.
- `game/client/beam.ts`, `game/data/beam.json`: the light of the beam. The alien itself fades by `defeat` in `characters.json`, a part of the kit.

## Next steps

1. The demo is finished: The maker approved it on 2026-12-26. Change it only when he asks. To change a character: `kit/skills/make-character/rig.md`, "Another build than a person". To change a weapon: `kit/skills/make-art/SKILL.md`, and `art/prompts/round-2.md`, "Weapons". Blender: the MCP `blender`, his normal window (port 9876). First check that its open file is saved. Port 9877 belongs to Intrepid.
2. Difficulty, measured on 2026-12-26 with `kit/tools/bots/mission.ts ship 12 trackpad`: normal 7 deaths in 12 runs, hard 14. Both always reach the target. The tool does not play the last stand.
3. Build the look of the ship: `art/prompts/rooms.md` (approved pictures in `review/round-6/`, no right angles anywhere). The cabin and the corridor are approved. The engine room is approved. The bridge with the escape pod is approved. The new inside of the pod, the things to pick up (`ship_items.py`) and the interface are approved too (2026-12-26). With it, no grey room is left. All four lockers are finished (`locker` in `ship_parts.py`). Scripts: `game/tools/blender/make.py` (start here), `ship_parts.py` (parts for each room), `ship_cabin.py`, `ship_corridor.py` (also the two doors for the other rooms), `ship_engine.py` (also the reactor and the couplings), `ship_bridge.py` (also the pod door and its panel; its `blocks()` prints the unseen walls for the layout). The pictures of the screens: `game/tools/screens.py`. Steps: `kit/skills/make-art/level-art.md`.
4. The sounds are complete: `docs/sounds.md`. The maker wants no more.
