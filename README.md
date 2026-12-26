# Retro FPS Kit for coding agents

Make the console shooter you wish you had in 1998.

You describe what you want. Your coding agent builds it: a first-person game with levels, enemies, tools and missions, for the web browser. It runs on computers and phones, alone or with up to 4 players.

## Start

You need [Node.js](https://nodejs.org) 24 or later, a coding agent, and [Blender](https://www.blender.org). Your agent builds the 3D models with it.

Open an empty folder with your agent and give it this text:

```text
I want to make a game with the Retro FPS Kit (https://github.com/albozes/retro-fps-kit).

1. In this folder, run: npx --yes github:albozes/retro-fps-kit
2. Run npm install. Then start npm run dev in the background and tell me the address.
3. Read AGENTS.md.

I will then describe what game I want.
```

Or do it yourself:

```sh
mkdir my-game && cd my-game
npx github:albozes/retro-fps-kit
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

`npx github:albozes/retro-fps-kit --update` in the folder of the game replaces its folder `kit/`. The game does not change. Then read `kit/CHANGES.md`.

To change the kit itself, read [AGENTS.md](AGENTS.md).

## License

MIT, see [LICENSE](LICENSE). You can sell the games that you make with it. Keep the license text with the kit. Parts of others: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
