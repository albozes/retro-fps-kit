# Plan of the kit

Only the current state, next steps first. When a step is done, delete it here.

## What the kit is

- A game kit for coding agents, not a general engine. The style is the late-1990s console shooter, and it runs on phones.
- For creative people who direct and do not program.
- Keep it simple and attractive. This is the test for each decision.
- A feature enters the kit only when two games need it. Otherwise it is a recipe.
- VR is a base ability of the kit, like touch or a controller. It sleeps in each game until the game switches it on.
- Blender is needed for the art. Image and 3D generators are optional.
- There is no visual editor, no MCP server, and no hosting of the games of other people.

## Next steps

1. **The example game** is finished and lies in `examples/something-in-the-hold/`, without its sound effects (license). The original has its own repo. Its script `tools/to_kit.py` writes the copy here. Do not edit the copy.
   - A fault or a gap of the kit is repaired here first, then the game gets the update.
   - Before the next copy: the original needs the credit on its title screen (`thanks-label` in `game/client/page/front.html` and `ship.css` of the copy), and `under` and `splash` in `data/view/sea.json`. Without the two values the copy does not start (`CHANGES.md`, item 19).
   - A new project does not get the example: it keeps the one grey room.
2. **Recipes** (`skills/make-game/recipes/`): how a special feature was built, what failed, how to check it. Done: changed enemies, worn gear. Next: the train, the animal companion, the films, the newspaper. Their code stays in the first game.
3. **New project:** bring tests into a project.
4. **Hosting skill:** a game goes online with the Cloudflare account of its maker. It names the costs before each step and asks before it publishes. Done when the ship runs online.
5. **Publish check:** the release stops when it finds art, music, names, addresses or keys of another game.
6. **Landing page:** https://albertbozesan.com/retro-fps-kit. Its text for the agent is the same as in the README. Change both.

## VR

Decided on 2026-12-28. The test device is a Quest 3, in its own browser (WebXR). The test game is the ship, `something-in-the-hold`, not the grey room. Another game gets VR later with a kit update and the switch.

**Rules**

- One switch in the data of the game turns VR on. It is off by default. When it is off, the game loads no VR code and looks and plays as before.
- The engine does the work: picture, hands, aim, menus. A game changes only its own special things.
- Build it in the kit. The ship gets it with the kit update. Do not edit `kit/` or the copy in `examples/`.

**Steps**

1. **Play the ship in the headset.** All that works without a headset is done: hands, HUD, damage, menus, end of the mission. On 2026-12-28 a bot won the ship in the emulator with the head, the hands and the buttons only (84 s, easy). The owner has played it on the Quest 3 three times and likes it ("The game is pretty smooth now"). The owner has not seen the menus in VR yet. `node kit/tools/quest.ts` opens it on the Quest. Done when the owner has played it on the Quest 3 and says how it feels, and the frame rate is measured (`gameDebug().headset.speed`, over the cable).
   - Only the headset can show: the speed, the comfort, the angle of the weapon and the hands, the size of the texts and the dot, the rumble.
   - The heaviest place for both eyes on low is the reactor: 712 draw calls and 700,000 triangles.
   - A Quest starts on low if the page takes it for a touch device. Check that.
2. **Decide:** go on, or stop when the speed or the comfort is bad.
3. **Complete it:** comfort settings. Multiplayer works in VR since 2026-12-29: a host in VR, a guest in VR and a guest on a computer played three modes in the emulator, to the results and a new match.
4. **Intrepid** has VR since 2026-12-28. Its owner tried it on the Quest 3: the speed is good. A finger on a grip blocked all buttons, the room of the title turned with the head, and the menus did not look like the page. All three are corrected, and the owner likes the menus and the trigger. Then the owner found the hands knotted and the menus flat. Now the hands have a straight wrist (`EmptyHand`, `straightWrist`), and the parts of a menu are solid things before the sky (`vr/menuLayers.ts`), tested with the emulator only. The owner likes both. Then five more things were wrong: the menu button also jumped, the view did not center, the arrival showed for half a second, the loading screen stopped, and the forearm swung into the face with a long weapon. All are corrected, tested with the emulator only. Next: the owner looks again. The museum (1.36 million triangles for both eyes), the harbor (1.13 million) and the train (840 draw calls) are heavier than the ship, so measure them first.

What these rounds taught, for the next change in VR:

- A button with a long press does its short action when the finger goes up. So take an action that can wait. A jump cannot.
- The page clock stops in a headset. A wait with `requestAnimationFrame` or a CSS animation never ends. Count the time in the frame of the headset.
- Write to the page only when a value changes. The same value again also counts as a change: it draws the menu picture again and starts CSS animations again.
- Measure a loading screen with a slow processor (`Emulation.setCPUThrottlingRate` 4), and look at the longest picture, not at the total time. The Mac hides each stop. In Intrepid the longest one went from 6.3 s to 0.35 s. The cause was a comparison of all bytes of all pictures.
- A forearm that only follows the wrist goes through the face. It needs an elbow at the side of the body, found from the place of the head.
- A camera that moves by itself is not possible in VR, but a scene can still play: put the player at one good place.

## Gaps that the example game found

- A layout cannot make a window from a room to the outside. The game cuts them with its own script (`game/tools/level.py`).
- A game cannot switch multiplayer off. The game hides the button with CSS, and `versus.json` still needs a map.
- The sample names `blaster` and `opponent` are in many data files. A game that renames them must search for them.
- `measure.py` does not know closed doors, so it reports enemies behind them as visible.

## Decisions of the owner that are open

- The last check of the name (trademark, web address).
- Support: what the makers promise.

## Not tested yet

- Windows, and agents other than Claude Code.
- Real phones, a real controller, Safari, Firefox.
- Multiplayer in a new project.
