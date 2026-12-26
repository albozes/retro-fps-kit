---
name: make-sound
description: Add sound effects, voices and music to the game - cut, level, name and connect audio files, find music loops. Use when the person gives audio files, wants sounds, or asks why something is silent.
---

# Sound and music

The kit has no sounds. A game without sound files is silent and works. The person brings the audio: own recordings, a library with a license, or a generator. Ask where a file comes from, and write its license in `game/client/licenses.ts` when it needs one.

Do not play audio out loud on the computer of the person. Give them the page or the file.

## Sound effects

1. `python3 kit/tools/audio/sounds.py`. The first run makes the table `art/soundfx/sounds.json` and the folder `art/soundfx/inbox/`.
2. Put the raw files into the inbox. One file can hold many sounds.
3. Find them: `ffmpeg -i <file> -af silencedetect=noise=-45dB:d=0.15 -f null -`.
4. One row in `clips` for each sound:

   ```json
   { "clip": "blaster-shot-1", "category": "weapons", "source": "takes.wav", "window": [0.3, 1.2], "text": "", "use": "The blaster fires" }
   ```

   The name is `<thing>-<event>-<number>`. More numbers give more versions, and the game takes one at random. `window` is a rough time in seconds around one sound. A row with `"loop": true` is a sound without an end.
5. Run the script again. It cuts, sets the same loudness and writes to `game/assets/sounds/`. Then `sounds.py --check`.
6. Give the person `review/audio/sounds.html` to listen.
7. After their yes, the raw files can go to the Trash. The cut originals stay in `art/soundfx/masters/`.

## Connect a sound

`game/data/view/sfx.json` names the group, the file name without its number:

| Event | Entry |
|---|---|
| Shot and reload of a weapon | `weapons`: `"<weapon id>": { "shot": "blaster-shot", "reload": "blaster-reload" }` |
| A tool that the player holds down | `weapons`: `"<tool id>": { "work": { "group": "wrench-repair", "everySeconds": 0.95, "volume": 0.8 } }`. It stops with the work |
| A door, a lever, a machine | `objects`, `kinds`: `"<kind>": { "use": "lever", "done": "door-open", "volume": 0.8 }`. `use` is each press, `done` is when it opens or starts, also by itself |
| A camera moment, for example the flight after the win | `"sound": { "group": "pod-launch", "volume": 0.9 }` in the moment, in `view/moments.json`. `"at": 3.3` in it starts the sound later |
| Steps, for each ground | `steps` |
| Buttons and screens | `click`, `hover`, `start`, `page`, `confirm` |
| Water, engines | `loops` |
| Who says what | `voices`. Its `_rules` explains the times and chances |
| Loudness of each kind | `volumes` |

With the first sound file in the game, each event without a file shows a red line "No sound for ...". Put the groups that come later into `pending`, `groups`. Then they are silent without a message.

## Music

1. Put MP3 files into `game/assets/music/`: `<group>.mp3`, or `<group>-1.mp3`, `<group>-2.mp3` for a choice.
2. The groups: `menu` for the menu, the loading screen and the end (`scenes` in `game/data/view/music.json`). A mission plays the group with the id of its entry in `adventures.json`.
3. The game finds the loop itself. Listen to the jump: `node kit/tools/music/seams.ts <name>` writes `review/music/<name>-seam.wav`.
4. A bad jump: set the times by ear in `music.json`, `"loops": { "<file name>": { "startSeconds": 12.0, "endSeconds": 96.0 } }`.

## Order

Shot, hit, steps, button click. These four change the feel most. Then music. Then voices and the sounds of the place.
