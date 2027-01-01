# Changes

What an agent must do in a game after an update of the kit. The newest version is at the top.

## Next version

**Do this in a game:**

1. The choice of a character is off now. A game that wants it adds `"chooseFrom": ["player", "second"]` to `data/game.json`: the characters that a player can choose. This is also for the multiplayer lobby. Without it, each player is `defaultCharacter`.
2. The stars around the head of a beaten person are gone from the engine. A comic game that wants them makes its own client module: `view.character(id)?.downHead()` gives the place of the head and the time. The old code is `packages/client/src/view/dizzyStars.ts` in version 0.1.0, its values were `dazed.stars` in `animation.json`.
3. Look at each object without an own model (`data/view/objects.json`): it has a bright frame now.
4. A beaten enemy falls and lies there now. A game whose enemies sit down or faint adds `"defeat": { "pose": "faint" }` to each of its base enemies in `data/characters.json`.
5. Copy `data/view/moments.json` from the starter (`kit/starter/data/view/moments.json`). The game does not start without it.
6. The aim assist is Auto by default, and it helps toward the body, never toward the head. A game that wants the strong help for each device adds `"aimAssist": "high"` to `data/game.json`. Saved settings with High go to the default once.
7. The starter has no lethal head hit any more: `"lethalZones": []` and `"head": 2.0` in `zoneMultipliers` of `data/weapons.json`. Your file stays as it is. Take the new values if a head hit is too strong.
8. `hard` in `difficulty` of `data/bots.json` was not fair: the enemies had more health, saw at once and hardly missed. The starter has new values. Copy the `hard` block, then measure your level: `node kit/tools/bots/mission.ts <level> 12 trackpad hard`.
9. Shots and looks go through bars now: each block whose name starts with `fence_` or `gate_locked`, for players and enemies. An enemy behind a railing sees the player. A tool reaches through bars too: keep a machine behind a locked gate farther away than the `range` of the tool. For a closed fence, use another name.
10. Add `"objects": { "triangles": 3000, "texture": 512 }` to `assets` in `data/budgets.json`. The export of a door or a machine needs it.
11. Does a finished area show the lamps of the layout, without a `LAMP_` mesh in its model? Add `"lamps": "layout"` to `docs/levels/<id>.art.json` before you run `greybox.py` again. Without it, these lamps lose their shape and only their light stays.
12. The address of `npm run dev` is another one now. Each game has its own port, made from `storage` in `data/game.json`. Settings and best times that the browser saved at the old address do not come along. Correct the address where your notes name port 5173 or 8443.
13. The colors and fonts of `data/theme.css` had no effect in a game with the plain screens, because `plain.css` came later. They work now. Look at each screen: a token that you set before and never saw shows now.
14. A player takes ammo only for a weapon that they carry. Add `"noWeapon": "You do not have the weapon for this ammo"` to `refused` in `data/view/weaponItems.json`. Does your level have ammo before its weapon? Put the weapon first.
15. Add `"release": "node kit/tools/release/release.ts"` to `scripts` in `package.json`. `npm run release` makes the folder for the web host. Before, a game with own sounds could not do it.
16. Only for a check in VR: `npm install --save-dev --save-exact iwer@2.10.0`. A new project has it.
17. The menus of the engine have no look of a game any more. Before, they were an open travel journal of one game: paper, a fold, bookmarks at the side, a crooked photo. Now they are plain grey sheets with a row of tabs. Do this in your game, only for the names that it uses in `data/theme.css` and its own styles:
    - Classes: `.journal` is `.sheet`, `.journal-page` is `.pane`, `.journal-left` and `.journal-right` are `.pane-left` and `.pane-right`, `.journal-entry` is `.settings-page`, `.bookmarks` is `.settings-tabs`, `.bookmark` is `.settings-tab`, `.bookmark-keys` is `.tab-keys`, `.share-slip` is `.share-card`, `.invite-slip` is `.invite-card`. The tabs have no `data-color`: use `#tab-controls`, `#tab-game`, `#tab-sound`, `#tab-picture`.
    - Art: `--art-journal-cover` is `--art-sheet`, `--art-journal-page` is `--art-pane`, `--art-paper` is `--art-card`, `--art-desk` is `--art-back`. The four `--art-bookmark-...` are one `--art-settings-tab`, and `--art-settings-tab-chosen` is the open one. `--slice-journal-cover`, `--slice-journal-page` and `--slice-bookmark` are `--slice-sheet`, `--slice-pane` and `--slice-settings-tab`.
    - Colors: `...-on-paper...` is `...-on-pane...`, `--ink-on-paper-faded` is `--text-on-pane-faded`, `--paper-page` is `--surface-pane`, `--surface-desk` is `--surface-back`. `--ink-950` is `--dark-950`, `--walnut-900/800/700` are `--dark-900/800/700`, `--walnut-lacquer` is `--dark-glass`, `--ink-rule` is `--dark-rule`, `--paper-50/100/300/600` are `--light-50/100/300/600`, `--gold-100/300/500/glow/rule` are `--accent-100/300/500/glow/rule`, `--pulp-red-400/500/700` are `--red-400/500/700`, `--steel-400` is `--blue-400`, `--ochre-400` is `--amber-400`.
    - All `--slice-...` are 1 now, for flat shapes. A game with own frames gives the slice of each frame beside its picture.
    - A game that wants the film grain sets `--grain-strength: 0.24` beside `--art-grain`.
    - Gone, because only one game used them: `--journal-fold`, `--photo-paper`, `--ink-fold`, `--stamp`, `--page-edge`, `--page-gap`, `--page-thickness`, `--cover-crease`, `--band-back`, `--lamp-shade`, `--lettering-top`, `--lettering-bottom`, `--duration-move`, `--duration-turn`, `--duration-curl`. Loading pictures keep their colors, and speech keeps its small letters.
    - Look at each menu: title, pause, all four tabs, multiplayer, loading, end. A color that you never set is grey now, not brown.
18. The menus say "Leave mission", "Character" and "Awards" now. A game with other words sets `"words": { "leave": "...", "cast": "...", "awards": "..." }` in `data/game.json`.
19. Copy `under` and `splash` of `data/view/sea.json` from the starter (`kit/starter/data/view/sea.json`). The game does not start without them. Does your game have a level with `deepWater`? Then give them the colors of your water, and look at a fall.

New:

- In VR, a two-hand weapon can have two real hands: the player holds the left grip at its front, and it points along both hands. It works for each weapon with `"hands": 2` and for a thing of a module (`hands`) whose stance has both hands. A short press of the left grip still reloads. Nothing to do. Values: `twoHands` in `packages/client/src/data/vr.json`.
- A rule module that aims must use `aimOrigin(state, level)` and `aimAngles(state)`, not `eyePosition` and `state.yaw`. In VR, `yaw` and `pitch` are the head, so such a tool aims where the player looks and not where the hand points.
- In VR, the hands of the character point at a menu with the finger, with a thin ray and a ring. Before, they were grey cylinders. Nothing to do. Values: `pointing` and `menu.pointer` in `packages/client/src/data/vr.json`.
- In VR, a menu stands in the forward direction of the headset and never follows the view. A long press of the system button sets a new forward direction. `menu.turnBackDegrees` is gone.
- A thing of a module in the hands can move in VR for a moment, for example from the belt into the hand: `away` in the answer of `hands`.
- Repaired: in the development mode on Windows, a screen of the game showed no picture in VR.
- Repaired: on Windows, `npm run kit` said that each file of `kit/` was edited.
- The built game leaves out the notes in the data files (each name that starts with `_`). Do not read such an entry in code.
- `npm run look -- --built` takes the picture from the built game. A fault of the packed textures and models shows only there.
- `npm run look -- --seen` shows the player as another player sees them: front, side and back, on a real game server. It needs `npm run cert` once.
- `npm run look -- --press KeyW:400 --press KeyE`: the player presses keys before the picture.
- The debug flags of a rule module (`GameModule.flags`) work in a room too: the address of the host counts.
- Recipes for special features: `skills/make-game/recipes/`.
- A rule module can give points to a player: `match.emit({ type: "points", player, points })`. Only a team mission (goal `mission` in `data/versus.json`) counts them. The score and the room total have them. The award field `bonus` in `awards` of `data/view/multiplayer.json` is their sum.
- `holdsGoal(own)` of a `PlayPart`: the line "All clear" of a team mission waits while it gives `true`.
- A player who falls into deep water sees it: a splash, the line of the water, bubbles, the lamps of the level from below, and the dark before the respawn. Each body that falls in makes a splash with the sound `steps.water`. Values: `under` and `splash` in `data/view/sea.json`. In a headset, only the color and the dark show.
- Repaired: a model with a JPEG texture in `objects/`, `levels/`, `level_parts/` or `terrain/` was white in the built game, but not in `npm run dev`. Nothing to do.
- Repaired: in a headset, the picture came back from black with a red tint.
- A client module can put a thing in both hands of another player, in place of the weapon: `carries(player)` of a `ViewPart` gives the object, its hold and, with `back`, a thing on the back. `hands` does the same for the own player.
- VR for a headset with a browser (Quest). It sleeps: a game wakes it up with `"vr": true` in `data/game.json`. Read `skills/make-game/SKILL.md`, "VR". The protocol has a new number, so a game server and its players need the same kit.
- In VR, the title, the menus and the end screen show on a panel in the room. They show the real page, with the styles, fonts and art of the game. Its parts stand as solid things before the sky: give the parts of your own screens a `--vr-depth`, and put `data-vr-button` beside your Play button. Own screens: look at each one with a headset, and read the marks `data-vr` in the same place of the skill. The mark `data-vr="show"` is gone.
- Multiplayer works in VR: the lobby, the match, the results. Nothing to do. A game that kept its button "Multiplayer" out of VR can show it now.
- `data-vr="solid"` on a screen keeps its ground in VR.
- In VR, the settings, the plates and the briefing have grey sides now. Before, each game got brown leather and paper edges. Give `.pane`, `button.plate`, `.settings-tab` and `.briefing` your own `--vr-edge` under `body[data-headset]`. A game that wants a solid sheet adds `--vr-thick: 0.035` to `.sheet`.
- In VR, styles inside `@media (hover: hover)` count for the thing that a hand points at. Before, such a button lost its art.
- A choice list shows its value in the VR menus. Before, it was empty.
- In VR, the triangles over the last guards and the marks of a module show in the world. Before, only the page had them.
- A camera moment can have quiet views for VR: `headset` in `data/view/moments.json`. Add them to the moment of the win, else VR has no end film.
- After the win of a mission, players take no more damage.
- `shuts` in a camera moment closes an open door again: `"shuts": { "object": "pod_door", "at": 0.9 }`.
- `SKY_<name>` in a level part: a pane that shows the sky, also when a part of the level stands behind it. Use it for each window in place of a picture of stars.
- `upright` in a `shell` of `shapes.py`: a leaning wall ends exactly at a wall that does not lean. Without it, a hole stays at its foot.
- VR menus: a button with a picture shows as a picture with its name (the cover of a mission), a `role="spinbutton"` with two buttons (`data-step="-1"` and `"1"`) shows as a choice with arrows, and a list can hold buttons. Before, a mission in an `li` could not start. Hidden text and `data-vr="skip"` inside a button do not show.
- `data-headset` is on `body` while a headset runs. The page draws no pictures then: `requestAnimationFrame` and CSS animations can stand still. An own screen that waits for the end of an animation must skip it there.
- `inHand` in `HandsFrame`: the thing of a module (`hands`) lies in the real hand. The engine places it, so leave out each move of the weapon and do not hide it.
- The VR HUD shows the special action of a module (`special`): its name, how full it is, and its button.
- After the last guard, the weapon stays in the hand in VR. Before, it turned away from it.
- `view.photo()` in VR shows no hands.
- In VR, a long press of Y opens and closes the menu. A short press heals, when the finger goes up. Before, it was X, and the hero jumped first. Change a text or a picture of your game that says "Hold X".
- The arrival of a level plays in VR. The player stands at one place and watches it. Look at each arrival in a headset, and give a better place in `data/view/arrivals.json` (`headset`) if a wall or a box is in the way.
- The button of the headset that centers the view also brings the title and the menus back before the player.
- In VR, the forearm goes down to an elbow at the side of the body. Before, a turned weapon swung it into the face.
- The loading screen in VR stops for a much shorter time: textures, shaders and shapes get ready in small steps. A loading bar of your own needs `data-vr="bar"`, else each step draws the whole picture of the screen again.
- `npm run look -- --level <id> --vr` shows both eyes of a headset that the tool plays. `node kit/tools/quest.ts` opens the game on a real Quest.
- The interface can get an own look with a style sheet and few lines of code: the table in `skills/make-game/SKILL.md`, "Texts and screens". New for it: a health bar (`"healthBar": true` in `data/view/feedback.json`, off by default), the share of a work in the prompt, the number of a countdown in its own element, the tool of each slot, a mark on the HUD while the player is down, and `data-names="label"` for the button of a single mission. Nothing changes without them.
- `skills/make-level/SKILL.md`, "Things that a player must not miss": how a level marks its important things.
- The trigger strikes with a weapon that has no ammo at all.
- `goal carry <weapon> <text>` in a layout: the goal line and the map show a weapon that a player could miss. The mission can end without it.
- `weapon <id> u,v facing z=<m> bare` in a layout: the weapon lies on a table or a shelf, without the furniture of a weapon spot.
- `"endPicture": "action"` in `data/view/objects.json`: the end screen shows the best takedown of the player, not the last picture.
- `at` in the `sound` of a camera moment: the sound starts at this second, not with the moment.
- Several games run at the same time: a port that is taken is no error any more, for `npm run dev`, `npm run host` and `npm run starter`.
- `turns` in `data/view/objects.json`: a machine of a level can face its own way. A `MOVE_` part with `follows` moves together with the repair. `waitingColor` is the state light before that. `shapes.py` has `beam` (ribs), `rail` (pipe rails) and `sides` of a `shell`.
- A `LAMP_` mesh with a texture shines through its picture. One without a texture has one flat color.
- `TANK_` in the model of a machine: liquid with bubbles behind a glass. It wakes up when the machine is done.
- `turn` `[x, y, z]` in degrees on a `MOVE_` part: it turns while it moves. A hand wheel turns during the repair.
- `weather` of a sky in `data/view/sky.json`: a round part of the sky picture flows slowly, like the clouds of a planet. `storms` in it turn around their eyes.
- Repaired: at the picture quality low or medium, a room in the reach of many lamps was dark. No work in the game.
- `lampWeak` and `lampEbb` from `@kit/client/parts`: a lamp on weak power trembles a little, and light that goes away for some seconds and comes back.
- `strut` and `sweep` in `tools/blender/shapes.py`: a rib along any path in space (a dome, a room with many sides), and a desk that follows a bent wall.
- `match.add(enemy)` in a rule module: one more enemy in a running match, for example a second wave.
- `lampStart`, `lampStop` and `roomStart` from `@kit/client/parts`: lamps that go out or come on with a flicker and are too bright for a moment. `light.pool.artShare` in `update` of a client module dims the lights of the art.
- The trigger strikes with a tool in the hand that has a `meleeDamage` (a wrench, empty hands), like the melee button. When the tool aims at a thing that it can repair, or the player stands at a thing that they can use, the trigger does not strike.
- Rooms that are no boxes: `tools/blender/shapes.py` builds walls that lean, cut corners, niches, frames and pipes from numbers. How to plan them: `skills/make-art/level-art.md`, "A room that is no box".
- `objects` in `data/view/sfx.json`: sounds of doors, levers and machines. `sound` of a camera moment. See `skills/make-sound/SKILL.md`.
- The end screen waits until the camera moment of the win is over. Before, `endSeconds` cut a longer one.
- `work` in `weapons` of `data/view/sfx.json`: the sound of a tool while it works on an object. A weapon can now give only some of its sounds, the rest come from `default`.
- The picture tool also reports a missing sound or file that the game shows in red.
- `shapes.py` also has soft things: `cushion` and `cloth`, and `smooth` for round shapes.
- The muzzle flash stays at the muzzle while the weapon kicks or the player walks and turns. Before, it was one frame late. If you moved a `muzzle` point to repair this, move it back to the middle of the barrel.
- An object of a level can have its own model: `model` in `data/view/objects.json`, with leaves that slide, levers that swing and a light for its state. See "Doors and machines" in the same page.
- `LAMP_` in a level model: the glass of a lamp of the layout. It goes on and off with it. A lamp of the layout in a finished area has no ball any more.
- A `block` of the layout can stand at any angle.
- `tile.py split`: one generated picture gives four textures.
- `"lid": ""` in `trunk` of `data/view/weaponItems.json`: a furniture below the weapons without a lid.
- Enemies do not shoot into the wall beside them any more. They aim at the part of the player that they see, check the line of the gun, and step out of their corner when it is not free.
- A tool with a model (`"kind": "tool"` and `model` in `data/weapons.json`) stands upright in the fist and turns while it works. Before, it lay in the hand like a gun.
- `weaponViewTurns` in `data/view/look.json`: a turn of a weapon in the view of the player, for example to show its muzzle.
- `tools/blender/prep_weapon.py`: `load(..., turn=90)` for a model from several views.
- Characters that are not built like a person: a fit file for each one, and `tools/blender/fit_body.py`. See `skills/make-character/rig.md`, "Another build than a person". Characters without a fit file stay as they are.
- Short legs step faster. The game reads the leg length from the model.
- `thirdPerson.calmHand` and `thirdPerson.aimHand` in `data/view/look.json`: an own place of the right hand for a character with a wide belly or a low head.
- `skin` and `paintGlow` in `variety`: exact body colors on a painted skin, and a painted color that shines.
- Variety between the guards of one character: `variety` in `data/view/look.json`. Body colors, color shifts, a fade from the feet, marks (spots, stripes, patches, also with glow), and small changes of height, head and belly. Copy the block from the starter. Nothing changes without an entry for a character.
- An object with `"accepts": "auto"` and `work` takes so many seconds after its `needs` are done. The text of a `goal done` can show the rest with `{seconds}`. Use it for a last stand.
- A new melee strike: forearm, fist and weapon move as one piece, stop on the target, and the camera goes along. Add `"strikeSeconds": 0.12` to `melee` in `data/weapons.json`, so the damage comes at the contact. Delete `swing` in `data/view/weaponItems.json`, nothing reads it.
- Limited ammo. A weapon with `"ammo": "<kind>"` in `data/weapons.json` takes its reloads from a reserve. `reserve`: the rounds that come with it. `dropRounds`: the rounds in the one that a beaten enemy drops, a number or a range like `[1, 2]`. The kinds are `ammo.kinds` in `data/pickups.json`, their looks `ammo` in `data/view/weaponItems.json`, and a box is the layout line `ammo <kind> u,v facing`. Copy these entries and `refused.ammo` from the starter. Without `ammo`, a weapon stays endless. Give `"endlessAmmo": true` to the modes `free` and `versus` in `data/modes.json`.
- A prompt shows the melee key at each enemy in reach. The text is `hit` in `data/view/mission.json`.
- Camera moments: the game takes the view of the player, for example to wake up, or to fly away after the win. They are data in `data/view/moments.json`, with eyelids that open and close. A module starts one with `game.moment(name)`. See `skills/make-game/SKILL.md`.
- A swing from behind at an enemy that has noticed nobody takes it down, with a prompt. Add `"takedown": { "behindDegrees": 140 }` to `melee` in `data/weapons.json`. The text is `takedown` in `data/view/mission.json`.
- `carry` of a restoring item: the player keeps it for later and uses it with H, D-pad up, or the touch button "Heal". It also needs `name` and `taken` in `restores` and `full` in `refused` of `data/view/weaponItems.json`.
- `any=<n>` of an object in the layout: so many of its `needs` are enough. The text of a `goal done` with several objects can have `{done}` and `{all}`.
- `pauseSeconds` in `data/objects.json` and `lever` in `data/view/objects.json`: a pump with a handle. Its prompt can have `{done}` and `{all}`.
- `defeat` of a character: the pose of a beaten enemy (`faint`, `stand` or a clip of the rig) and an optional `fade`. A faded enemy leaves the match, so a rule module for that is not necessary any more.
- Items that give health: `restore` in `data/pickups.json`, `restores` in `data/view/weaponItems.json`, and the layout line `restore <item> u,v facing`. Copy both entries from the starter to use them.
- `regenerate` in `data/modes.json` has `upToShare`: health comes back by itself only up to this share.
- Objects without a model have a frame: yellow means "use it now", red means "locked", no frame means "done". A door also has a seam and a bar. Other colors: `"frame": { "ready": "#...", "locked": "#..." }` in `data/view/objects.json`.
- A grey level with lamps shows its own colors better (`greyGlow` in `data/view/look.json`, default 0.12).
- `carried` in `data/view/objects.json`: the line when the right tool is in another slot, for example "Switch to: Wrench".
- The line for a tool looks at the object that is ready first, and leaves out objects that start by themselves.
- A client module can change the even light of the level: `light` in `ViewFrame`.
- A rule module can give a player a bonus or a burden: `speed` (moves faster), `reload` (reloads faster) and `spread` (the factor of the spread of each shot) in the state of the player.
- `npm run look -- --flag <name>=<value>` gives the address one more option, for example of an own rule.
- `tools/bots/mission.ts` counts the leftovers right when a rule module removes beaten enemies.

## 0.1.0

The first version in its own repo.
