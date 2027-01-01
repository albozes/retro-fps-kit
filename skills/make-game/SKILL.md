---
name: make-game
description: Change what happens in the game and what it says - weapons, tools, doors, machines, goals, enemies, characters as data, missions, difficulty, multiplayer, texts, menus, own rules. Use before each change in game/data, game/rules or game/client.
---

# Rules, data and screens

Most changes are data. Write code only when data cannot say it.

Each data file explains its own fields in the entry `"_"` at its top. Read that entry before you change a file. `npm run check` finds wrong fields and names that do not exist.

## The model

Everything in the hand is a tool. A weapon is a tool that does damage.

- A **tool** has an effect: `damage`, `repair`, or any word that you choose.
- An **object** in a level accepts one effect. A door accepts `operate`, which is the empty hand.
- A **goal** of a level watches: an object is done, all enemies are down, or a player reaches a place.

A new effect needs no code. Give the same word to a tool and to an object.

## Where to change what

| Wish | File |
|---|---|
| Weapon or tool: damage, speed, magazine, range, effect | `data/weapons.json` |
| Person: health, speed, start weapon, look | `data/characters.json` |
| Door, machine, switch: which effect, how much work | `data/objects.json` |
| Its texts, its color | `data/view/objects.json` |
| Goals, enemies, things in a level | the layout file (`make-level`) |
| Gravity, jump, run, crouch | `data/movement.json` |
| How the enemies see, aim and move, and the levels of difficulty | `data/bots.json` |
| Game modes, health that comes back by itself, checkpoints | `data/modes.json` |
| First aid kits, potions and other things that give health | `data/pickups.json`, `data/view/weaponItems.json` |
| Multiplayer: maps, points, time | `data/versus.json` |
| How many tools a player carries, the name of the game | `data/game.json` |
| The list of missions | `data/view/adventures.json`, `briefings.json`, `targetTimes.json` |
| Aim, light, colors of plain things | `data/view/look.json` |
| Sky and fog | `data/view/sky.json` |
| Sounds of events | `data/view/sfx.json` (`make-sound`) |
| Colors and fonts of the screens | `data/theme.css` |

## A new weapon

1. Add an entry to `weapons` in `data/weapons.json`. Copy `blaster` and change it. All possible fields with an explanation: `WeaponData` in `kit/packages/sim/src/catalog.ts`. Special ones: `rocket` (a slow shot that bursts), `chargeSeconds`, `falloff`, `bloom`, `hands: 2` (a long gun), `knockback`.
2. Give it to somebody: `weapon` or `tools` in `characters.json`, or a line `weapon <id> ...` in a layout.
3. Try it: `?weapon=<id>`. Compare it with the others: `node kit/tools/bots/weapons.ts` prints how long each one needs for an opponent, by distance.
4. Without a model, a gun is a plain box and each tool is a plain wrench. Tell the person, so they do not wonder. The model comes later (`make-art`, "A weapon or a tool").

**A start without a weapon:** give the person `"weapon": "hands"` (in `weapons.json`: empty hands, a punch with the melee button). The first weapon or tool that they take replaces the hands. Other people see the empty hands in the pose of a gun until the art has its own move.

**More than one:** `carry` in `game.json` is the number of slots. With full slots, a new one takes the place of the one in the hand.

**Limited ammo:** without the field `ammo`, reloads are endless. To limit them:

1. `ammo.kinds` in `data/pickups.json`: one entry for each kind, with `max` (the reserve of a player) and `box`. Its look and its word are `ammo` in `data/view/weaponItems.json`.
2. In `data/weapons.json`: `"ammo": "<kind>"`, `reserve` (the rounds that come with the weapon) and `dropRounds` (the rounds in the one that a beaten enemy drops: a number, or a range like `[1, 2]`). Two weapons can share a kind.
3. Boxes in the layout: `ammo <kind> 2,2 s`. A kind without boxes comes only from beaten enemies.

A player takes ammo by touch: from a box, and from a weapon that they carry already, on the floor or in its place. Enemies never run out. A new life has at least `reserve` again, so nobody is stuck. Count the hits that all enemies of a level need, and give a little more than an average player needs. With twice as many, nobody feels the limit. Try a level without the limit: `?ammo=endless`.

A weapon needs a reason to exist: a distance or a situation where it is the best one, and one where it is bad.

## A new tool and its object

Example: an extinguisher that puts out a fire.

1. `data/weapons.json`: copy `wrench`. Set `"effect": "extinguish"`. `"hold": true` means that the work counts in seconds while the trigger is down. `range` is the reach in meters.
2. `data/objects.json`, `kinds`: `"fire": { "accepts": "extinguish", "work": 4, "blocks": "closed" }`. `blocks: "closed"` stops people until it is done.
3. `data/view/objects.json`, `kinds`: the texts and the color. Write the prompt as an order that names the button: "Press trigger to put out the fire: {part} %".
4. In the layout: `object fire kitchen_fire 6,2 1.5,1.5,1.5`, `weapon extinguisher 2,2 s`, `goal done kitchen_fire Put out the fire`.

The player looks straight ahead at 1.6 m. Make a thing for a tool at least 1.8 m high, or it is easy to miss.

Without a model, an object is a box with a frame: yellow is ready, red is locked, no frame is done. Its own model: `make-art/level-art.md`, "Doors and machines".

An object with `needs=<id>` waits for another object, for example a door for a generator. The player then still opens the door. A door that opens by itself has a kind with `"accepts": "auto", "blocks": "closed"`: it is done as soon as all that it needs is done.

**In any order:** an object with `needs=a,b,c any=2` waits for two of the three. Prefer this to a fixed order: a player who sees three machines wants to choose. One goal can watch all: `goal done a,b,c Repair the pumps: {done} of {all}`.

**A countdown:** a kind with `"accepts": "auto", "work": 30` is done 30 seconds after all that it needs is done. `goal done lift The lift comes in {seconds} s. Hold out!` shows the time. A way out that opens late, with enemies that come, is a good end of a mission. Enemies that still live then do not matter, so leave `goal clear` out.

**A pump or a crank:** a kind with `"accepts": "operate", "work": 3, "pauseSeconds": 0.8` in `data/objects.json`. With `"lever": true` in `data/view/objects.json`, it has a handle that swings with each press. Its prompt can count: `Pump the lever: {done} of {all}`.

## A new person

1. Add an entry to `data/characters.json` with `"extends": "player"` or `"opponent"`. Give only what differs. `opponent` itself extends `player`: a change of the health or the speed of the player changes the opponents too, until they have their own value.
2. `faction`: enemies of the player have another faction than the player.
3. Stronger enemies: an entry that extends the normal one, with `spawnEvery: 10` (1 of 10), `botHealthScale: 1.2`, `botAimErrorScale: 0.85`.
4. People who do not fight are `npc` lines in the layout. They stand calmly (`stand`), talk (`talk`), or loop another move. `say=` gives their words.
5. The look: `make-character`.

## How a beaten enemy ends

`defeat` of a character in `data/characters.json`. Without it, the enemy falls and stays there.

| `defeat` | Result |
|---|---|
| `{ "pose": "death" }` | The clip `death` of the rig, or the name of another clip in `view/rig.json` |
| `{ "pose": "faint" }` | Some sit down with a turning head, some fall flat. Nobody dies |
| `{ "pose": "stand" }` | It stops where it stands. Only with a fade or an own effect |

Each one can fade: `"fade": { "afterSeconds": 2, "seconds": 0.8 }`. The body then leaves the match. Look at it: `npm run look -- --level <id> --flag beaten=1`.

Ask the person which one fits the mood and the age rating of the game.

## Head hits and attacks from behind

- `zoneMultipliers.head` in `data/weapons.json`: how much more a head hit does. A zone in `lethalZones` takes all health at once: with it, most fights end with the first head hit.
- `melee.takedown`: a swing from behind at an enemy that has noticed nobody takes it down. The player sees a prompt. Without `takedown`, it is a normal hit. Walking is silent, running is heard.
- The trigger is a strike too when the hand holds a tool with a `meleeDamage` (a wrench, empty hands), except at a thing that the player can repair or use now. A tool without `meleeDamage` never strikes with the trigger.
- The trigger is also a strike with a weapon that has no ammo at all: an empty magazine and an empty reserve. The press that fires the last shot does not strike.
- `melee.strikeSeconds`: the swing lands this long after the press. The view shows the contact at the same moment. The motion is `meleeSwing` in `kit/packages/client/src/data/animation.json`: a gun strikes across, a tool comes down from above, an empty hand punches.
- `aimAssist` in `game.json`: the first setting for each player. Auto fits most games. High also pulls a mouse.

## Camera moments

The game can take the view of the player for some seconds: to wake up, to look at a machine that starts, to fly away after the win. Moments are data in `data/view/moments.json`. The first line of the file explains each field. Example, eyes that open at the start:

```json
"wake": { "on": "start", "level": "ship", "keys": [
  { "at": 0, "place": [19.8, 5.3, 21.4], "yaw": 180, "pitch": 78, "eyes": 0 },
  { "at": 2, "place": [19.8, 5.3, 21.4], "yaw": 180, "pitch": 78, "eyes": 0.4 },
  { "at": 4, "place": [19.8, 5.9, 21.9], "yaw": 180, "pitch": 0 },
  { "at": 6 }
] }
```

- The last key has only `at`: the view goes back to the player. The moment of `won` keeps its last picture until the end screen, and the end screen waits for its last key.
- The picture on the end screen: `"endPicture": "action"` in `data/view/objects.json` shows the best takedown of the player. Use it when the last picture is only the end of a flight.
- In single player, the world waits. A key or a click ends the moment.
- Put the start place of the player near the end of the moment, or the camera flies through a wall.
- Look at one point of it: `npm run look -- --level ship --flag moment=wake@2`. Look at three or more points.
- An own module starts one with `game.moment("wake")`.
- For VR, add `headset` to the moment: quiet views, for example `"headset": [{ "seconds": 8, "place": [22.5, 5.8, 4.7], "yaw": 0, "rumble": 0.6 }]`. The picture goes to black between them, and the player can look around. A camera that moves by itself makes people sick there. The sound of the moment starts when the picture is black for the first time. `rumble` shakes the controllers from then on. Without `headset`, VR skips the moment.
- `"shuts": { "object": "pod_door", "at": 0.9 }` closes a door again that the player went through. In VR it closes in the first black.
- Keep it short. A player sees the start again after each restart of the page.

## Health

Two ways, alone or together. Ask the person which one they want.

- **By itself:** `regenerate` of a mode in `data/modes.json`. `afterSeconds` and `healthPerSecond` have a strong effect on the difficulty: 1.5 seconds and 12 per second forgive nearly each mistake.
- **By items:** an entry in `restore.items` of `data/pickups.json` (`medkit` is there), its look and message in `restores` of `data/view/weaponItems.json`, and a line `restore medkit 2,2 s` in the layout. A hurt player uses it by touch. With `"carry": 3`, the player keeps up to three for later and uses one with H (D-pad up, or the touch button). For only items, delete `regenerate`.
- **Both:** `"upToShare": 0.4` lets health come back to 40 %. The rest needs an item. The player is never stuck, and the items still matter.

## A new mission

1. Make the level (`make-level`) and add it to `data/levels.ts`.
2. Add an entry to `adventures` in `data/view/adventures.json`. `id` is the key in `briefings.json`. `mission.id` is the key in `targetTimes.json`.
3. Add its text to `missions` in `briefings.json`.
4. The first mission of a new project is a sample. To remove it: delete its entries in `adventures.json`, `briefings.json` and `targetTimes.json`, and set `defaultLevel` in `game.json` to your level. The grey room can stay as the multiplayer map (`versus.json`). To remove it there too, add your own map first, then take `start` out of `versus.json` and `levels.ts`.
5. Check: it shows in the menu (`npm run look -- --title`), it starts, and you can win it. `node kit/tools/bots/mission.ts <level>` plays the fights 20 times as an average player and prints how often it wins. That shows if they are too hard. It uses no tools and picks nothing up: a machine counts as done, and without a start weapon it gets the first one of the level.

## Multiplayer

Each level in `levels` of `data/versus.json` is a multiplayer map. `spawns` are the start places. The modes there are `team` (together), `deathmatch` and `last`.

- In one home: `npm run cert` once, then `npm run host`. The other devices open the address that it prints.
- The same rules run on the server and in the browser. Never put a rule into `game/client/`, or players see different things.

## Who the player is

Each player is `defaultCharacter` of `game.json`. No screen asks for a character. Add `"chooseFrom": ["player", "second"]` only when the person wants a choice. Never put enemies into it without a yes.

## Texts and screens

- The words of the engine are plain on purpose. Those of the game are in the files of `data/view/`.
- Colors, fonts and roundness: set the tokens of `kit/packages/client/src/ui/tokens.css` again in `data/theme.css`. Try this before own screens. They win over `plain.css`.
- More than tokens: write `game/client/page/head.html` and link an own style sheet there: `<link rel="stylesheet" href="game:client/page/<name>.css" />`. It loads last, so its rules win over those of the engine. Leave out the line with `plain.css` when the sheet covers all screens. `game:` also works for a picture and for the icon of the page.
- Frames with cut or round corners: `border-image` with a picture, as in the tokens `--art-plate`, `--art-key` and `--hud-plaque` (with their `--slice-...`).
- What the style sheet can use in the HUD:

| Selector | Meaning |
|---|---|
| `#health` | The health bar. Turn it on with `"healthBar": true` in `data/view/feedback.json`. `--health` is the part that is left, `--back-to` the part that comes back by itself, `data-low` the warning |
| `#use-prompt[data-part]` | A work at an object is under way. `--part` is the share that is done, 0 to 1 |
| `#objective[data-countdown] b` | The number of `{seconds}` in a goal |
| `#tools li[data-tool="wrench"]`, `.tool-name` | The slot of one tool, and its name. The ammo has `#ammo-box[data-tool]` |
| `#hud[data-down]` | The player is down |

- A game with one mission: `data-names="label"` on `#missions` in an own `front.html` writes the `label` of `adventures.json` on its button, for example Play, and not the title a second time.
- Own screens: put `front.html`, `end.html`, `controls.html`, `cast-picker.html` or `head.html` into `game/client/page/`. Each one replaces the plain part of `kit/packages/client/parts/`. The code of own screens is registered in `game/client/index.ts` (`GameScreens` in `kit/packages/client/src/screens.ts`). Copy the plain part and `plainFront.ts` as a start.
- Check each screen as a phone too: `npm run look -- --title --phone`.

## VR

The kit can show each game in a headset with a browser (made for the Quest 3). It sleeps until the game wakes it up. The hands come from the character model, and the HUD of the engine shows on a panel over the left hand (map, goal, tool, ammo, health, a cross for each medkit) and as messages in front of the player. It takes the colors and the fonts of `data/theme.css`. This is an early version: own HUD elements of a module do not show, and a camera moment shows only with its own quiet views (`headset`, see "Camera moments").

1. Add `"vr": true` to `data/game.json`. A device with a headset shows the button "Play in VR" on the title, on the end screen and in the pause menu.
2. Look at both eyes, without a headset: `npm run look -- --level <id> --vr`. Add `--weapon <id>` for a weapon in the hand. The left and the right picture must show the same things.
3. On a real Quest with a USB cable: `node kit/tools/quest.ts --level <id>`.

Controls: the left stick walks where the head looks, the right stick turns in steps. Right hand: trigger fires, A uses a thing, B takes the next tool, grip strikes, a click of the stick crouches. Left hand: X jumps, a short press of Y heals, a long one opens or closes the menu, grip reloads, trigger is the special button, a click of the stick runs. A real duck crouches too. A weapon with `"hands": 2` has a second grip: the left grip button, held at its front, takes it, and the weapon points along both hands. A short press there still reloads. The button with the long press (`menu.holdButton` in `vr.json`) does its own action only when the finger goes up, so never take one that must be fast, such as a jump.

The title, the missions, the settings, the loading screen, the pause and the end screen show on a panel in front of the player. It stands in the forward direction of the headset and never follows the view. The player points with a controller and presses the trigger or A. The panel shows a picture of the real page (`packages/client/src/vr/pagePicture.ts`), with your styles, fonts and art, so an own screen in `#front`, `#menu`, `#loading` or `#results` looks as in the browser. Its size is always 1280 x 800, without the window of the browser. A hand can press each visible `button`, `select` and `input` (checkbox, range). The styles for `:hover` count for the thing that the hand points at. Know these limits:

- The page stands still: no animation and no transition. While a headset runs, `body` has `data-headset`, and the clock of the page can stop. A screen that waits for the end of an animation must skip it.
- No 3D turns (`rotateY`, `backface-visibility`). Give such a thing a flat form under `body[data-headset]`.
- Only the page itself has the scripts. A picture of a `canvas` is taken when the page changes. A canvas that draws with WebGL is empty then: listen to its event `picture` and draw at once, in the size of `event.detail` (`width`, `height`, `scale`).
- The sky of the level is around the player, or the stopped level. The ground of a screen (`#front`, `#menu`) does not show, so give small letters a ground of their own.

A menu must not look like a flat screen. Give each part a depth in your style sheet, under `body[data-headset]`. Then it is a solid thing before the player, and a hand that points at it pulls it nearer:

- `--vr-depth`: meters to the player, from the arc around the player or from the part around it. This one makes the thing.
- `--vr-thick`: its thickness in meters. `--vr-edge`: the color of its sides.
- `--vr-shape: free`: a drawn name or torn paper keeps its outline. Without it, the thing is a box.
- `--vr-turn`: degrees around the up axis, for example for the two pages of a book.

The engine gives a depth to the pages of the settings (`.pane`), the plates, the briefing and the plain screens. Their sides are grey: give them the material of your game with `--vr-edge`. When a screen has one part with a depth, only its parts with a depth show. A screen without any shows on one flat panel.

Marks in the HTML:

- `data-vr="skip"` leaves an element out, for example the key of a keyboard inside a button.
- `data-vr="flat"` shows a button that nobody can press, for example one that opens a link.
- `data-vr="floor"` on a canvas: it lies under the feet of the player. Without it, the floor is a plain disc.
- `data-vr-button` on an empty element beside your Play button: "Play in VR" stands there on a device with a headset. Without it, the button is in the corner.
- `data-vr="bar"` on a bar that fills (`role="progressbar"` with `aria-valuenow`): only the bright part moves. Each other change of the page draws the whole picture of the screen again, and that takes time. So never change a text, a class or a style on each picture.
- `data-vr="live"` on a canvas: it moves on the panel too, for example the cast.

The list of the controls and the elements that never show are in `packages/client/src/data/vr.json`, `menu`.

Multiplayer works in VR too. A player in a headset opens or joins a room, picks the character and the rules, types the name and the room code on a keyboard before them, and plays with people on computers and phones. The lobby shows no "Invite" there: tell the friend the code. The figure of a player in VR aims where the hand aims. The names of teammates, the marks of a module (`marks` in a guide) and the film stand in the world (`vr/worldMarks.ts`), the scores are on the panel at the left hand.

The picture quality in VR is always `low` (`quality` in `packages/client/src/data/vr.json`): 6 lamps light one picture and no sun shadow. With 24 lamps, the chip of a Quest 3 needs nearly twice the time. Look at the level with this quality too. A person in VR looks into and behind each thing. The engine draws the back of each surface there, but a hole in a model stays a hole: close each tube that a person can look into.

In an own shader, never use a random formula of fractions (`fract(p * 123.34)`): the chip of a Quest rounds it differently from pixel to pixel. Use whole numbers, as `hash` in `view/skyWeather.ts`.

The arrival of the hero (`data/view/arrivals.json`) plays in VR too. The player stands at one place and watches it, because a camera that moves by itself makes people sick. Give that place as `"headset": { "place": [x, y, z], "yaw": degrees }`: on solid ground, at eye height (1.62 above the floor), 4 m or more from the end of the drive, and with the whole way within 35 degrees to each side.

A level gets ready in small steps behind the loading screen (`warmSlowly` in `view/levelWarmup.ts`). Work of your own that takes longer than 5 ms, for example over all bytes of a picture or a sound, goes into a worker or into steps. Else the picture in the headset stops.

A module of the game must not move or turn the camera in VR: that makes people sick. The engine does not call `feel` there. `view.worn` tells that a headset runs. A thing in the hands (`hands`) gets `inHand`: then it lies in the real hand, and the module must not move the weapon or hide the thing. In Three.js, the layers 1 and 2 belong to the left and the right eye. Never put an object on them.

An own tool of a rule module aims with `aimOrigin(state, level)` and `aimAngles(state)` of the sim. `state.yaw` and `state.pitch` are the head in VR.

## Own rules

When data cannot say it, write a rule module. Read `module.md` in this folder. It has a complete small example.

## Before the game is public

The person decides these. Ask for each one:

1. The name of the game: `title` in `data/game.json`.
2. The imprint and the privacy policy in `game/legal/`. Some countries demand them.
3. The age rating in `data/view/ageRating.json`.
4. The AI notice in `game/legal/ai.md`: what an AI made.
5. The licenses of fonts, sounds and models of others: `game/client/licenses.ts`.
