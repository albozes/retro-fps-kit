# Changes

What an agent must do in a game after an update of the kit. The newest version is at the top.

## Next version

**Do this in a game:**

1. The choice of a character is off now. A game that wants it adds `"chooseFrom": ["player", "second"]` to `data/game.json`: the characters that a player can choose. This is also for the multiplayer lobby. Without it, each player is `defaultCharacter`.
2. The stars around the head of a beaten person are gone from the engine. A comic game that wants them makes its own client module: `view.character(id)?.downHead()` gives the place of the head and the time. The old code is `packages/client/src/view/dizzyStars.ts` in version 0.1.0, its values were `dazed.stars` in `animation.json`.
3. Look at each object without an own model (`data/view/objects.json`): it has a bright frame now.
4. A beaten enemy falls and lies there now. A game whose enemies sit down or faint adds `"defeat": { "pose": "faint" }` to each of its base enemies in `data/characters.json`.

New:

- `defeat` of a character: the pose of a beaten enemy (`faint`, `stand` or a clip of the rig) and an optional `fade`. A faded enemy leaves the match, so a rule module for that is not necessary any more.
- Items that give health: `restore` in `data/pickups.json`, `restores` in `data/view/weaponItems.json`, and the layout line `restore <item> u,v facing`. Copy both entries from the starter to use them.
- `regenerate` in `data/modes.json` has `upToShare`: health comes back by itself only up to this share.
- Objects without a model have a frame: yellow means "use it now", red means "locked", no frame means "done". A door also has a seam and a bar. Other colors: `"frame": { "ready": "#...", "locked": "#..." }` in `data/view/objects.json`.
- A grey level with lamps shows its own colors better (`greyGlow` in `data/view/look.json`, default 0.12).
- `carried` in `data/view/objects.json`: the line when the right tool is in another slot, for example "Switch to: Wrench".
- The line for a tool looks at the object that is ready first, and leaves out objects that start by themselves.
- A client module can change the even light of the level: `light` in `ViewFrame`.
- `npm run look -- --flag <name>=<value>` gives the address one more option, for example of an own rule.
- `tools/bots/mission.ts` counts the leftovers right when a rule module removes beaten enemies.

## 0.1.0

The first version in its own repo.
