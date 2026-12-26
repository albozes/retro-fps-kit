# Work on the kit

This is the source of the Retro FPS Kit. To make a **game**, do not work here: run `node tools/new/create.mjs <folder>` and open that folder.

The next steps are in `docs/PLAN.md`. When `HANDOVER.md` exists, read it first.

Write code comments, commits and docs in short, simple English sentences.

## Folders

| Folder | Content |
|---|---|
| `packages/sim` | All game rules. No browser code. The server and the browser run it |
| `packages/client` | Rendering, input, sound, menus. A client sends input only and shows the state of the sim |
| `packages/server`, `packages/signal` | The game server, and the room codes on Cloudflare |
| `tools` | Level, art, sound and check tools. `tools/new/` makes a project |
| `skills` | What the agent of a game reads. In a skill, `kit/tools/...` is `tools/...` here |
| `examples` | Finished games, to learn from. A copy: the original has its own repo and a script that writes here. Do not edit it here |
| `starter` | The grey room. It is `@game/data` in this repo, and `game/` in a new project |

## Rules

1. Only the engine lies here, and finished games in `examples/`. Pictures, sounds, notes and tests of a game go into the folder of that game, also when they are temporary or ignored by git. There is no `review/` folder here: `npm run look` writes into a temporary folder.
2. The engine names no game. A name, a look or a value of one game belongs into that game.
3. All values are in data files. Code reads abstract actions (move, fire), not keys.
4. Special rules are modules of a game (`packages/sim/src/module.ts`, `packages/client/src/module.ts`). The engine knows none by name.
5. Keep it simple. A part that most small first-person games do not need stays out.
6. Fail loudly, and say how to repair the fault. An agent reads the message.
7. No textures and no third-party art in the kit, except the CC0 figure.
8. When a change needs a change in the games, write it into `CHANGES.md`: what an agent must do after the update.
9. Update the skill in the same step when a tool or a data field changes.
10. Versions are exact. Update `THIRD_PARTY_LICENSES.md` with each dependency.

## Checks

| Command | Result |
|---|---|
| `npm run typecheck`, `npm test` | Types and fast tests, on the grey room. The server tests need `npm run cert` once |
| `npm run check` | The data of the starter |
| `npm run starter` | Builds the grey room and opens it on port 5190 |
| `node tools/new/try.mjs` | Makes a project in a temporary folder, installs, checks and builds it |
| `npm run verify` | All of them, before a release |

Take a picture after a change of the look: `npm run look -- --level start`.
