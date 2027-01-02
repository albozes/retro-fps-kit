<p align="center"><img src="docs/logo/logo.png" width="520" alt="The Retro FPS Kit logo: the letters, a blaster, a wrench and a first aid kit in the frame of a plastic model kit"></p>

# Retro FPS Kit for coding agents

Make the console shooter you wish you had in 1998.

You describe what you want, and your coding agent builds it: a first-person game with levels, enemies, tools and missions, for the web browser. It runs on computers and phones, alone or with up to 4 players.

## Start

### 1. Install these programs

- **A coding agent that runs on your computer**, for example Claude Code, Codex or Cursor. A chat in the browser cannot do it. The kit is tested with Claude Code.
- **[Node.js](https://nodejs.org) 24 or later.** It runs the kit.
- **[Git](https://git-scm.com).** It downloads the kit.
- **[Python](https://www.python.org) 3.** It builds the levels.
- **[Blender](https://www.blender.org).** Your agent builds the 3D models with it. For this, Blender needs an MCP add-on, and your agent must be connected to it. Ask your agent to help you with that. The grey room works without it.

Your agent can check what is missing and help you to install it.

Optional: `ffmpeg` for own sounds, and an image and 3D generator for finished art. Magnific is tested and works. Commercial services can cost money. Untested with local generators, but may work!

### 2. Start your agent in an empty folder

Make a new folder and open it with your agent. The game goes into this folder.

### 3. Give it this text

```text
I want to make a game with the Retro FPS Kit (https://github.com/albozes/retro-fps-kit).

1. In this folder, run: npx --yes github:albozes/retro-fps-kit
2. Run npm install. Then start npm run dev in the background and tell me the address.
3. Read AGENTS.md.

I will then describe what game I want.
```

Your agent asks if it may run commands. Allow it. Then a grey room opens in your browser: repair the machine, open the door, beat the two opponents. Now tell your agent your idea. It changes the grey room into your game, step by step, and you try each step in the browser.

Or do it without an agent first:

```sh
mkdir my-game && cd my-game
npx github:albozes/retro-fps-kit
npm install
npm run dev
```

## What is in it

- **Rules:** movement, weapons, tools, doors, machines, goals, enemies, checkpoints, difficulty, co-op and versus. All values are data.
- **View:** rendering, light, sky, water, sound, menus, touch and controller.
- **VR (early version):** a game can run in a VR headset, in its browser, alone or with friends. See [VR](#vr).
- **Tools:** your agent designs the levels, checks the game for faults, and builds characters, weapons and rooms in Blender.
- **Skills:** the instructions that your agent reads. They start in [skills/README.md](skills/README.md).
- **A plain grey person** with a skeleton and moves (CC0).
- **A finished game:** [Something in the Hold](examples/something-in-the-hold/README.md), with its level, models, textures, music and rules. Its sound effects are not here, for reasons of license. To run it: `npx github:albozes/retro-fps-kit --example=something-in-the-hold` in an empty folder.

## VR

Each game can also run in VR, in the browser of the headset. No store and no app. You walk with the sticks, aim with your hand, and use the menus with a controller. The kit does the work.

VR sleeps until you want it. Tell your agent: "Switch on VR." Then open your game in the browser of the headset and press "Play in VR". The page needs `https`, as each normal web host has it.

Multiplayer works in VR too: friends in a headset, on a computer and on a phone play in the same room. Open a room and tell your friends the code. You type names and codes on a keyboard in front of you.

This is an early version, and only tested on a Meta Quest 3.

## Update a game

`npx github:albozes/retro-fps-kit --update` in the folder of the game replaces its folder `kit/`. The game does not change. Then read `kit/CHANGES.md`.

To change the kit itself, read [AGENTS.md](AGENTS.md).

## Thanks and credits

Kit and demo games created by Albert Bozesan.

Generative credits for image and 3D assets graciously provided by the Magnific Creative Partners Program.

## License

MIT, see [LICENSE](LICENSE). You can sell the games that you make with it. Keep the license text with the kit. Parts of others: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
