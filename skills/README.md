# The kit

Retro FPS Kit for coding agents. A first-person, level-based action game for the web browser, in the style of a late-1990s console. It runs on computers and phones, for 1 to 4 players.

You are the agent. A person directs you. They do not program and do not read code. Read this page before you start.

## What is where

| Folder | Content | Who changes it |
|---|---|---|
| `game/data/` | All values and texts of the game, as JSON: weapons, characters, objects, modes, levels | you |
| `game/data/view/` | How it looks and sounds, and the texts on the screen | you |
| `game/assets/` | What the game loads: `models/`, `textures/`, `sounds/`, `music/`, `ui/` | the tools and you |
| `game/rules/` | Own rules in TypeScript, for what data cannot say | you |
| `game/client/` | Own screens, and what the own rules show | you |
| `game/legal/` | Imprint, privacy policy, AI notice | the person decides the text |
| `art/` | Sources: Blender files, large textures, raw sounds, prompts | you |
| `docs/levels/` | The plan of each level (`<id>.layout`) and its notes | you |
| `review/` | Pictures for the person. Nothing here is important | the tools and you |
| `kit/` | The engine, the tools and the skills | **nobody** |

**Never edit `kit/`.** An update replaces the folder, and it stops when a file was changed. When something is missing: use a rule module (`make-game`, "Own rules"). When a file of `kit/` has a fault, tell the person. They can report it to the makers of the kit.

## Commands

| Command | Result |
|---|---|
| `npm run dev` | Starts the game and opens it. It prints the address. Each game has its own port, so several games can run at the same time. It shows each change at once. The person starts it. |
| `npm run check` | Checks the data, the types and the build. Run it after each change. It names each fault with its file. |
| `npm run look -- --title` | Takes a picture of the game, without a window. It also prints the errors of the page. The options are at the top of `kit/tools/look.ts`. Two are easy to forget: `--built` shows the game as it ships, `--seen` shows the player as another player sees them. |
| `npm run host` | Opens the game to the devices in the same home network, for multiplayer. First: `npm run cert`. |
| `npm run build` | Builds the game for the web. The folder `release/` is the whole game. |

First use of the picture tool: `npx playwright install chromium`.

Addresses that open the game at one place: `?level=<id>` (a level with goals starts as its mission), `?weapon=<id>`, `?character=<id>`, `?mode=free` (no enemies). They work together: `<address>/?level=start&weapon=wrench`.

## Skills

Read the skill before you start such a task. Each one is `kit/skills/<name>/SKILL.md`.

| Skill | Use |
|---|---|
| `make-game` | Weapons, tools, objects, goals, enemies, missions, multiplayer, texts, screens, own rules |
| `make-level` | Plan, build and measure a level |
| `make-world` | Make a level feel like a real place |
| `make-character` | A new person, from the idea to the moving model |
| `make-art` | Textures, props, weapon models, skies, level parts. Blender and image generation |
| `make-sound` | Sound effects, voices, music |

A finished game to learn from is in the repo of the kit: https://github.com/albozes/retro-fps-kit/tree/main/examples. Look there when you want to see how a whole level, a camera moment or an own rule was made. Do not copy its story or its look.

## How to work with the person

1. The person decides how things look, sound and feel, and all names. Ask before you decide such a thing. Show pictures, not descriptions.
2. You decide all that is technical. Do not ask about code, tools or numbers.
3. Work in small steps. After each step, the person can try something. Say how: the address and what to do there.
4. Grey first. Make it fun with plain boxes. Then make the art.
5. Ask before you spend money or credits. Give the number.
6. Run `npm run check` and take a picture before you say that something is done. After a new model, texture or effect, take one picture with `--built` too: the build packs the files, so a fault can show only there. Say what you did not check.
7. Save the work with git after each step that works. Publish only after a yes.

## Originality

Do not copy names, characters, levels, weapons, music or texts of existing games, films or comics. Do not name existing brands or artists in a prompt. Describe a style by its shapes, colors, light and materials.

## What the kit cannot do

Open worlds, large matches, physics puzzles, other cameras, a visual editor. Say this early when an idea needs it, and offer what fits.

## Tools that must be on the computer

| Tool | For |
|---|---|
| Node 24 or newer | everything |
| Python 3 with `numpy` and `Pillow` | the level tools and the texture tools |
| Blender with its MCP add-on | models, characters, finished levels. Not for grey levels |
| `ffmpeg`, and `scipy` for Python | sounds |
| An image generator, and an image-to-3D generator | finished art. See `make-art/generators.md` |
