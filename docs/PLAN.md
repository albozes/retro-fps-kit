# Plan of the kit

Only the current state, next steps first. When a step is done, delete it here.

## What the kit is

- A game kit for coding agents, not a general engine. The style is the late-1990s console shooter, and it runs on phones.
- For creative people who direct and do not program.
- Keep it simple and attractive. This is the test for each decision.
- A feature enters the kit only when two games need it. Otherwise it is a recipe.
- Blender is needed for the art. Image and 3D generators are optional.
- There is no visual editor, no MCP server, and no hosting of the games of other people.

## Next steps

1. **The example game.** The owner approved it as finished on 2026-12-26. Open: the link in the README, when the game has a public address. It was built with the kit only, as a test of the kit. It lives in its own repo beside this one: `../something-in-the-hold`. Its state, its plan and its files are there, never here.
   - A fault or a gap of the kit is repaired here first, then the game gets the update. Never edit the `kit/` folder of the game.
   - A new project does not get it: it keeps the one grey room.
   - It is not copied into this repo.
2. **Recipes:** how a special feature was built, what failed, how to check it. First: the train, the animal companion, the films, the newspaper. Their code stays in the first game (`../intrepid`).
3. **New project:** start it with `npx` from GitHub. Bring tests into a project.
4. **Hosting skill:** a game goes online with the Cloudflare account of its maker. It names the costs before each step and asks before it publishes. Done when the ship runs online.
5. **Publish check:** the release stops when it finds art, music, names, addresses or keys of another game.
6. **Landing page** on another repo: the ship to play at once, the sentence for the agent, the instructions (from this repo), games made with the kit.

## Gaps that the example game found

- A layout cannot make a window from a room to the outside. The game cuts them with its own script (`game/tools/level.py`).
- A game cannot switch multiplayer off. The game hides the button with CSS, and `versus.json` still needs a map.
- The sample names `blaster` and `opponent` are in many data files. A game that renames them must search for them.
- `measure.py` does not know closed doors, so it reports enemies behind them as visible.

## Decisions of the owner that are open

- The last check of the name (trademark, web address).
- The license.
- Support: what the makers promise.
- The day of the release. The repo is private until then.

## Not tested yet

- Real phones, a real controller, Safari, Firefox.
- Multiplayer in a new project.
