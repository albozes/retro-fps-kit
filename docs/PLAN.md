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

1. **The example game: a small spaceship.** It is built with the kit only, as a test of the kit. The pitch waits for a decision.
   - It is its own project, made with `tools/new/create.mjs`, beside this repo. The finished game goes to `examples/` here.
   - It is not copied into a new project. A new project keeps the one grey room.
   - A fault or a gap of the kit is repaired here first, then the game gets the update. Never edit the `kit/` folder of the game.
   - It shows each basic feature once: movement, tools, machines, doors, goals, enemies with one stronger rank, checkpoints, difficulty, co-op, versus, keyboard, touch and controller, sound, light, sky, one own rule module.
   - Order: grey level, play test by the person, then art.
2. **Recipes:** how a special feature was built, what failed, how to check it. First: the train, the animal companion, the films, the newspaper. Their code stays in the first game (`../intrepid`).
3. **New project:** start it with `npx` from GitHub. Bring tests into a project.
4. **Hosting skill:** a game goes online with the Cloudflare account of its maker. It names the costs before each step and asks before it publishes. Done when the ship runs online with two players in one room.
5. **Publish check:** the release stops when it finds art, music, names, addresses or keys of another game.
6. **Landing page** on another repo: the ship to play at once, the sentence for the agent, the instructions (from this repo), games made with the kit.

## Decisions of the owner that are open

- The last check of the name (trademark, web address).
- The license.
- Support: what the makers promise.
- The day of the release. The repo is private until then.

## Not tested yet

- Real phones, a real controller, Safari, Firefox.
- Multiplayer in a new project.
