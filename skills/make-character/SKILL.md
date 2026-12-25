---
name: make-character
description: Make a new person for the game, from the idea to a moving model - concept pictures, four views, 3D model, skeleton, clips, export - or a color variant or a new move. Use before each task with a character model or an animation.
---

# People

All people use one skeleton and one set of moves. So a new person is a new skin on the same bones, and everything works at once: walk, aim, fall.

The plain grey figure (`game/assets/models/characters/figure.glb`) is free to use until the real person is ready.

## Before the look

Make the person as data first (`make-game`, "A new person"), with the model `characters/figure`. Test speed, health and weapon. Then make the look.

## Steps

### 1. Concepts. The person decides

1. Ask: who is it, age, build, clothes, one thing that you see from far away.
2. Write one prompt and change only the open points. Make 2 or 3 pictures. Send no prompt that costs money before a yes (`make-art/generators.md`).
   - "A 3D game character render of a full-body ..." with age, skin, build, face, clothes and materials.
   - Relaxed, seen from the front at a slight angle, the whole figure, plain grey background.
   - "No text, no logos, no weapons." The game puts the weapon into the hand.
3. Write age, skin and build on purpose. Do not take what the generator gives by default. Name no real people and no known characters.
4. Save as `art/concepts/<name>/`. Write each prompt and its cost in `art/prompts/<name>.md`.

### 2. Four views. The person decides again

One square picture, 2 x 2: front, right, back, left. The same person, the same size, arms away from the body (an A), hands open and free.

- **Leave out everything that a texture can carry:** tie, buttons, belt, patches, pockets. The 3D generator turns each of them into geometry, and it stays in each later variant. Paint them later (step 5).
- Say where each side view looks. The right side of a person shows when the person faces the **right** edge of the picture, the left side when it faces the left edge. Check it with a thing that is only on one side, and give each tile to the 3D generator under its true name.
- Compare the size of the four figures: `python3 -I kit/tools/textures/four_views.py <sheet>`. From the second person on, add `--ref <sheet of the first person>`. Height and width differ by 2 % at most, so all moves fit.
- Show the sheet and the cost of the 3D model. Wait for a yes.

### 3. The model

1. Generate from the four views (`make-art/generators.md`): at most the triangles of `characters` in `game/data/budgets.json`, one texture.
2. Save as `art/generated/characters/<name>_raw.glb`.
3. Check: arms free of the body, hands with fingers, no holes. Show a picture. Do not continue with a bad model.

### 4. Skeleton and moves, in Blender

Start each call in its own Blender MCP call. `<kit>` is the full path of `kit/`.

1. In `game/data/view/rig.json`, `sceneClips`: add `"<name>"` to `models` of `stand` and `talk`. Without a weapon, the person uses these.
   A body that is not built like a person (short legs, no neck, a shell) needs a fit file first: `rig.md`, "Another build than a person".
2. An empty file: `bpy.ops.wm.read_homefile(use_empty=True, use_factory_startup=True)`.
3. `result = runpy.run_path("<kit>/tools/blender/rig_character.py")["start"]("<name>", "<path>/source.png")`. The joint `hand_l` must lie at the wrist of the mesh, not in the palm.
4. In the shell: `python3 -I kit/tools/textures/tile.py resize <path>/source.png art/textures/characters/<name>/<name>_1k.jpg 1024`.
5. `...["finish"]("<name>")`. It makes the moves, fits the fingers, elbows and legs, and saves `art/blender/characters/<name>.blend`.
6. Look at the moves: `kit/tools/blender/char_views.py`, `shots(...)`. Look near at the wrists and the hands in `idle`, `walk`, `run` and `jump`.
7. `runpy.run_path("<kit>/tools/blender/export_glb.py")["run"]("characters", "<name>")`. It stops at each fault. Correct the fault, not the check.
8. In `characters.json`: `"model": "characters/<name>"`.
9. Look: `npm run look -- --character <name>`, and in a level as an opponent.

A fault in one of these steps: `rig.md` in this folder explains the skeleton and the single steps.

### 5. Clothes and variants

A variant is a new texture on the same model. It costs a part of a new model.

1. Change the four-view sheet: other face, skin, hair, colors. The cut of the clothes stays.
2. Retexture the raw model with it. Keep the UV layout of the model.
3. Save the texture as `game/assets/textures/characters/<base>/<base>-<variant>_1k.jpg`. Add an entry to `characters.json` that extends the base, with `"skin": "characters/<base>/<base>-<variant>_1k.jpg"`.
4. Look near at the face and the chest in the game. The preview of the generator is not enough.

Opponents need 3 or more variants. Players see the same face at once.

**Free variety, without a new texture:** `variety` in `game/data/view/look.json` makes each guard of a character a little different. It works best for people without clothes (aliens, robots, animals).

| Part | Result |
|---|---|
| `skin` | The main color of the painted skin. Then `colors` are exact, and a pale belly keeps its color. Use it for each painted skin that is not grey |
| `paintGlow` | One painted color shines in the dark, for example a lure |
| `colors`, `shift` | A body color in turn, and a small random change of hue, saturation and lightness |
| `keepPale` | A pale belly or face keeps its color |
| `fade` | A second color from the feet up |
| `marks` | Spots, stripes or patches, also with glow |
| `size` | Height, head and belly change a little. The hit zones do not |

```json
"tide": { "colors": ["#6fb58a", "#8d86bd"], "shift": { "hueDegrees": 12 }, "marks": [{ "kind": "none" }, { "kind": "spots", "colors": ["#1f3a38"], "sizeMeters": [0.09, 0.16], "cover": 0.4 }], "size": { "height": 0.05 } }
```

- Without `skin`, the colors multiply the texture, so they can only make it darker. Paint the skin light and even, without own spots.
- Keep one mark for the special enemy only, for example large glowing spots. The player must know it at once.
- Look at 5 or more of them in one picture.

## A new move

Read `moves.md` in this folder.

## Rules

- Do not build a person from Blender geometry in code. It never looks good.
- Judge a pose near and from several sides. Show the person large pictures. They decide.
- The hit zones (`hitZones` in `characters.json`) fit the shared body. A person with another build needs own zones.
