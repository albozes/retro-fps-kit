# Retro FPS Kit for coding agents

Make the console shooter you wish you had in 1998.

You say what you want. Your coding agent builds it: a first-person game with levels, enemies, tools and missions, for the web browser. It runs on computers and phones, alone or with up to 4 players.

> This repo is private and not released yet. The name, the license and the support are open.

## Start

You need [Node.js](https://nodejs.org) 24 or later, a coding agent, and [Blender](https://www.blender.org) for your own models.

```sh
node tools/new/create.mjs ../my-game
cd ../my-game
npm install
npm run dev
```

A grey room opens. Repair the machine, open the door, beat the two opponents. Then open the folder with your agent and tell it your idea.

## What is in it

- **Rules:** movement, weapons, tools, doors, machines, goals, enemies, checkpoints, difficulty, co-op and versus. All values are data.
- **View:** rendering, light, sky, water, sound, menus, touch and controller.
- **Tools:** levels from a text plan, checks, pictures without a window, Blender scripts for people, weapons and level art.
- **Skills:** the instructions that your agent reads. They start in [skills/README.md](skills/README.md).
- **A plain grey person** with a skeleton and moves (CC0).

Image and 3D generators are optional. Magnific is tested and works.

## Update a game

`node tools/new/create.mjs --update <folder of the game>` replaces its folder `kit/`. The game does not change.

To change the kit itself, read [AGENTS.md](AGENTS.md). Parts of others: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
