# Something in the Hold

A finished game, made with the Retro FPS Kit. You wake up on a run-down freighter, and something else has moved in. Repair the reactor, get to the bridge and find the escape pod.

Play it in the browser: https://albertbozesan.com/retro-fps-kit

## Run it

Open an empty folder in a terminal:

```sh
npx github:albozes/retro-fps-kit --example=something-in-the-hold
npm install
npm run dev
```

To learn from it, open the folder with your coding agent and ask how a part was made. Start with `AGENTS.md`, `docs/levels/ship.layout` and `game/data/`.

## What is not here

- **The sound effects.** They come from ElevenLabs, and its terms do not allow to share them as single files. So this copy plays only the music. The version on the web has all sounds. To add your own, read `kit/skills/make-sound/SKILL.md`. The list is in `docs/sounds.md`.
- **The Blender files and the raw models.** They are large. The finished models are in `game/assets/models/`, and Blender can open them.

## License

MIT, like the kit, with these exceptions:

- **Fonts:** SIL Open Font License, the texts are in `game/assets/fonts/`.
- **Music:** made with Suno (Pro plan). The terms of Suno also apply.
- **Pictures and models:** made with AI generators through Magnific, then changed by hand and by script. The terms of Magnific also apply. AI pictures may have no copyright protection.
- **Skeleton and moves:** Quaternius, CC0.
