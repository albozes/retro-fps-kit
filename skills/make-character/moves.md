# A new move

A move is a clip on the shared skeleton. Two kinds:

- **For all people** (`clips` in `game/data/view/rig.json`): each model must have it, or the game does not start the model.
- **For some people** (`sceneClips`, with the list `models`): a person who cooks, repairs or sleeps in a level.

## 1. The idea

Write it down first: who, where, from how far does the player see it, the main poses with their times (24 frames in a second). One pose must be clear as a dark shape: arms away from the body, not in front of the face.

## 2. The source

| Need | Do |
|---|---|
| The library has it | `source` in `rig.json`. The names are the actions in `kit/tools/blender/rig/moves.glb` |
| The library has the legs only | The same, with `arms`: the clip that gives the arms |
| Nothing fits | Key it: `make` in `kit/tools/blender/authored_clips.py` reads a description with stance, legs, body, head, hands. Its examples `FUMBLE`, `CHARGE` and `PUSH` show each field. A script of the game loads that file, adds its own entry to `MOVES` and calls `make` |

For a move from the library: add it to `rig.json`, open the person in Blender, `rig_generated.py` `game_clips("<name>", only=["<clip>"])`, then `fit_rig.py` `retarget_clips("<name>", "art/blender/characters/archive/<name>_prefit.blend", only=["<clip>"])`, save, export. Repeat for each person who needs it.

## 3. In a level

`action=<clip>` on an `npc` or `enemy` line of the layout. An enemy with an action does not fight.

## 4. Look at it

- `char_views.py`: `strip(name, clip, frames, out)` draws 8 or more frames from the distance of the player. Also from the side. Look near at the hands and the head.
- The last frame is the same as the first, when it repeats.
- Then in the real game. A thing that is good in Blender can be wrong there.

## What goes wrong

- The wrist bends more than 60 degrees: the skin tears. Turn the fingers toward the forearm.
- A lean moves raised hands into the face. Keep the lean small while the hands are high.
- The feet slide: the clip moves faster or slower than the person.
- People with shorter arms do not reach far points. Keep the hands near.
- Turns blended number by number flip a leg. Blend them as turns (slerp).
- After you open a file, start the work in a new call.
