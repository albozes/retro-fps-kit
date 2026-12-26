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

1. **The example game** is finished and lies in `examples/something-in-the-hold/`, without its sound effects (license). The original has its own repo. Its script `tools/to_kit.py` writes the copy here. Do not edit the copy.
   - A fault or a gap of the kit is repaired here first, then the game gets the update.
   - A new project does not get the example: it keeps the one grey room.
2. **Recipes:** how a special feature was built, what failed, how to check it. First: the train, the animal companion, the films, the newspaper. Their code stays in the first game.
3. **New project:** bring tests into a project.
4. **Hosting skill:** a game goes online with the Cloudflare account of its maker. It names the costs before each step and asks before it publishes. Done when the ship runs online.
5. **Publish check:** the release stops when it finds art, music, names, addresses or keys of another game.
6. **Landing page:** https://albertbozesan.com/retro-fps-kit. Its text for the agent is the same as in the README. Change both.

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
