# Shared character rig

All characters use this rig: the skeleton of the Quaternius Universal Animation Library (CC0, `kit/tools/blender/rig/README.md`) and one socket bone, `weapon`.

- Data source: `game/data/view/rig.json`. It has the bone names, parents, hit zones and the clip list. The game, the export script and the tests read it. Change the rig there only.
- Example character: the plain grey figure, `game/assets/models/characters/figure.glb`. `kit/tools/blender/make_figure.py` makes it.
- The clips `hammer`, `fumble`, `charge_hammer` and `push` below are optional. A game has only the clips that its `rig.json` lists.

## Space

- 1 unit = 1 meter. The origin is on the floor between the feet.
- In Blender, the character looks along +Y. The glTF export turns this into -Z, which is forward in the game.
- The left side of the character is -X in both programs.
- Rest pose: T-pose. The server does not use the rest pose.
- The hit capsules in `game/data/characters.json` follow the first frame of `idle` (weapon held in front of the chest). That file is the source for all body measurements. Each joint with a zone must lie inside a capsule of its zone in that frame.
- The eye height is in `game/data/movement.json`.

## Bones

- The bone names and parents are in `rig.json`. Do not use a dot in a name: the three.js glTF loader removes it.
- `zone` gives the hit zone of the joint (`head`, `body`, `limb`). `root`, `weapon` and the leaf bones (`*_leaf_*`) have no zone.
- `weapon` is a socket below `hand_r`. In the first frame of `idle` it sits in the grip and points forward (bone +Y). It deforms no mesh. The game puts the weapon model on it. The socket is the right-hand grip: the right hand holds the weapon by this point. The weapon origin sits at `gun.socketOffset` in socket space (`kit/packages/client/src/data/animation.json`), because the fingers close around an axis left of the bone.
- Do not animate `root`. The game moves the character.
- The glTF export keeps at most 4 bones for each vertex.

## Animation clips

The Blender script copies each game clip from a Quaternius clip (`source` in `rig.json`). `arms` holds the arms and hands in the first frame of another clip, so the character holds the weapon while it walks, runs and jumps. In these clips the clavicles keep their direction in space from that frame. Reason: the pistol pose turns the torso, but a walk keeps the torso square, so the arms would aim to the side. The clips run at 24 frames per second and stay at one place. The game reads the length of each clip from the model.

The Quaternius library has no clip for some actions. `kit/tools/blender/authored_clips.py` makes these clips: a still stance from the first frame of a Quaternius clip, a keyed lean of the spine, and the two hands on keyed points with arm IK. The script bakes the IK into normal keys. `game_clips` calls it when a `source` is in its list `AUTHORED`. To add one new clip to a finished character, call `game_clips(name, only=["<clip>"])`. It keeps the other clips of the file. A character with centred elbows (step 5 below) then needs `fit_rig.retarget_clips(name, <rest copy from before center_elbows>, only=["<clip>"])`, because `game_clips` bakes the clip on the old joint places. The rest copy is `art/blender/characters/archive/<name>_prefit.blend`.

`leanBack` (degrees) turns `spine_01` back in each frame of a clip. The Quaternius crouch bends the torso far forward, and the arms of `Pistol_Aim_Neutral` then go into the knees. 30 degrees keeps the torso upright and the head up.

| Clip | Layer | Source | Use |
|---|---|---|---|
| `idle` | base | `Pistol_Idle_Loop` | Holds the weapon in front of the chest. |
| `walk` | base | `Walk_Loop`, arms `Pistol_Aim_Neutral` | One full step cycle. 1.0 m/s. |
| `run` | base | `Jog_Fwd_Loop`, arms `Pistol_Aim_Neutral` | One full step cycle. 6.1 m/s. |
| `jump` | base | `Jump_Start`, arms `Pistol_Aim_Neutral` | Last frame is the pose in the air. |
| `crouch_idle` | base | `Crouch_Idle_Loop`, arms `Pistol_Aim_Neutral`, `leanBack` 30 | Crouched, the weapon held forward. |
| `crouch_walk` | base | `Crouch_Fwd_Loop`, arms `Pistol_Aim_Neutral`, `leanBack` 30 | One crouched step cycle. 0.67 m/s. |
| `death` | base | `Death01` | Last frame lies on the floor. |
| `hammer` | base | `Hammer_Swing` (authored) | Two-handed overhead swing with empty hands, for a level scene. 1.25 s a loop. The hammer head strikes at 0.75 s (frame 18). The game does not select it from movement. |
| `fumble` | base | `Fumble` (authored, `make`) | Startled, drops the held model, misses the hip, draws the pistol and juggles it. No loop, 2.5 s. The clip moves the `weapon` socket: hip, hand, air, hand the wrong way. |
| `charge_hammer` | base | `Charge_Hammer` (authored, `make`) | Raises the sledgehammer over the head, then the `run` legs. `loopFrom` in `rig.json`: the loop starts there. |
| `push` | base | `Push` (authored, `make`) | Palms forward at chest height, leans forward, short steps on the spot. No weapon. |
| `fire` | overlay | `Pistol_Shoot` | Recoil. |
| `reload` | overlay | `Pistol_Reload` | The game changes the speed to fit the reload time of the weapon. |
| `hit_head` | overlay | `Hit_Head` | Head snaps back. |
| `hit_body` | overlay | `Hit_Chest` | Body bends. |
| `hit_limb` | overlay | `Hit_Chest` | No own clip yet. |

- A base clip plays alone. The game fades between base clips.
- The game adds an overlay clip on top of the base clip. It adds the change from the first frame of the clip.
- The game turns `spine_02` and `spine_03` up and down with the view of the player (`aimPitchParts` in `kit/packages/client/src/data/animation.json`).
- The game selects the base clip from the speed and the ground contact. The values are in `animation.json`. The clip speeds there are measured: the speed of a foot on the ground in Blender.

## Hands on the weapon

The clips place the right hand. The game puts the left hand on a grip point of the weapon with arm IK (`kit/packages/client/src/view/armIk.ts`). So the hands do not cross, and a new weapon brings its own grip.

- A grip is a wrist position and a hand rotation in the space of the `weapon` socket: x right, y forward (muzzle), z up. The hand rotation is the hand bone frame: y to the fingers, z to the thumb side, +x is the palm of the left hand.
- The placeholder weapon has its grip in `gun.grips.l` in `animation.json`. A weapon model will carry an empty `grip_l` in the same space.
- The IK keeps the elbow on the side where the clip has it. A target past `gun.reach.arm` of the arm length turns the clavicle forward, by at most `gun.reach.clavicleDegrees`. The walk and run arms (`Pistol_Aim_Neutral`) hold the weapon farther out than `idle`, so the shoulder must help there.
- The mesh has no twist bones. The forearm takes `gun.twistShare` of the wrist roll, so the roll does not twist the skin at one point.
- The left hand lets go for the reload clip and for death. It fades in `gun.holdFadeSeconds`.
- Author a grip in Blender with `kit/tools/blender/grips.py`: it has the same IK. `show_grip` returns the wrist bend and the roll at elbow and wrist. Keep the wrist bend below 20 degrees and the wrist roll below 30 degrees. Do not save the `.blend` after a check.

## Calm guards

A bot that has not noticed a player (bot mode `guard`) arrives with `calm` in its `RemotePlayer`. The client then puts a calm pose over the clip pose (`calmPose` in `characterView.ts`, values in `calm` of `animation.json`):

- One-hand weapon: arm IK puts the right-hand socket at `calm.oneHand.socket` in the chest frame, the nose down. The weapon hangs beside the thigh.
- Two-hand weapon: the hold of `look.json` with the chest frame turned down by `calm.twoHandPitchDegrees`. The weapon points at the floor in front of the guard.
- The head holds a direction for some seconds and then turns to a new one (`calmLook.ts`). Each guard has its own glances from its player id.
- The pose fades in over `calm.lowerSeconds`. It fades out in `calm.raiseSeconds`, so the weapon comes up fast when the guard notices the player.
- A blend from a stored pose to the current bone turn uses `bone.quaternion.slerp(stored, 1 - share)`. `slerpQuaternions(stored, bone.quaternion, share)` copies `stored` first and always gives the stored pose.

## Legs and direction

The game turns the hips to the direction of motion, up to `legTurn.maxDegrees`. `spine_01` to `spine_03` turn back by the same angle (`legTurn.spineParts`), so the upper body and the weapon keep the view direction. Past `legTurn.backFromDegrees` the legs face backward and the clip plays in reverse. Below `legTurn.forwardFromDegrees` they face forward again. The gap between the two values stops a flicker at the switch.

## New character from a generated mesh

`kit/tools/blender/rig_character.py` does all steps below in the correct order: `start`, then `finish`. Read its first lines. Check the wrist after `start`: the joint `hand_l` must lie at the wrist of the mesh, not in the palm.

`kit/tools/blender/rig_generated.py` rigs an image-to-3D mesh in an A-pose. The single steps:

1. `load`: imports the mesh and the Quaternius body. It turns the mesh to face the body and scales it so the neck heights match. Baggy trousers make the crotch a bad landmark.
2. `fit_forearms`: finds the mesh wrist (the last thin slice before the hand) and makes the skeleton and body forearms as long as the mesh forearms. The bone lengths of each character can differ: the clips turn the arm bones and do not move them.
3. `bind`: turns the upper arms so the skeleton wrist lies in the mesh wrist, then turns the hands to the mesh hands. It copies the weights from the body, smooths the hand weights and moves the mesh to the T-pose.
4. `face_game`, `game_clips`, `add_weapon_socket`, `add_fist_socket`, `game_texture`, `make_asset`. `add_fist_socket` places the bone `fist` in the hole of the closed right fist. Hand props such as a hammer hang on it .
5. `center_elbows`: save a copy of the file, run it, then run `fit_rig.retarget_clips(name, <copy>)`. It moves each elbow joint to the middle of the mesh arm. An off-centre elbow folds one sleeve into the other.
6. The hammer clip: run `add_fist_socket(name)` again (center_elbows does not move the hand, but a new mesh fit does), then `rebuild(name, "Hammer_Swing", "hammer", passes=10)` in `kit/tools/blender/authored_clips.py`. The result must show `fist_error_cm` near 0 for both hands and `max_wrist_bend_deg` below 60. Then export with `kit/tools/blender/export_glb.py`.

Check each clip visually, close to the wrists and hands. A wrist bend in the middle of the forearm means the forearm length does not match. Then check the left grip in `idle`, `walk`, `run` and `jump` with `kit/tools/blender/grips.py` (`error_mm` 0 in each frame).

## Another build than a person

Short legs, long arms, a large head, no neck, a shell: the steps above fail, because they move only the wrists. Write a fit file first. `rig_character.py` finds it and uses `kit/tools/blender/fit_body.py`: `repair`, `shape`, `bind` and `ground`.

1. Load the raw mesh with the wanted height: `rig_generated.load(<glb>, <name>, <height>)`. When it looks away from -Y, use `"turn": 180`.
2. Take a front and a side picture with lines each 10 cm. Read the joints from them. Each joint lies in the middle of the mesh.
3. Write `art/blender/characters/<name>.fit.json`. The first lines of `fit_body.py` list all fields. The left side is +X, and the right side is the mirror image.
4. Run `start`, and look at the T-pose (`char_views.shots`). Then run `finish`, and look at `walk` and `run` from the side.

| Fault | Repair |
|---|---|
| A shell or a helmet bends with the arms | A box in `stiff` |
| A loose part floats behind the body | A box in `stiff` around its middle |
| "found 4 free fingers" with skin between them | `webMeters` |
| The chin follows the neck, or the shell follows the head | The joint `crown` |

- Each bone keeps its rest direction, so all clips fit. `ground` sets the height of the hips again, so the feet stand on the floor. Feet that are long for their legs turn less.
- The game reads the leg length from the model. Short legs step faster.
- A wide belly or a low head is in the way of the hands: `thirdPerson.calmHand` and `thirdPerson.aimHand` in `look.json`.
- Give the character own `hitZones`. Read the joints of the first frame of `idle` in Blender. Game (x, y, z) is Blender (x, z, -y).
- A half-closed hand with the thumb under the index finger works.

## Scene clips (people in a level)

A scene clip is a loop for a few characters only, for example a cook. `rig.json` lists it in `sceneClips` with its models. The export refuses a model without its scene clip, and a clip that no list names.

With a `source`, the clip is a clip of the library: `stand` (`Idle_Loop`) and `talk` (`Idle_Talking_Loop`) for people without a weapon. `rig_character.py` makes these for each model in the list. Without a `source`, the game makes the clip with its own script:

1. Write each move as code: the pose, the keys and the thing in the hand. `moves.md` in this folder has the method.
2. The `fist` bone must be in the true fist. Run `add_fist_socket(name)` again after each change of the fingers or of the hand mesh, then make the hammer clips again (step 6 above).
3. `levelEffects.json`, `actors`, connects an action of the layout to its clips: `held` is the thing in the fist, `beside` the things on the furniture.

## Files for the game

Export with `kit/tools/blender/export_glb.py` to `game/assets/models/<type>/<name>.glb`. The character data names the model file: `model` in `characters.json`.

## Check

The server uses the capsules in `characters.json` for hit tests. It does not run animations. Keep the body near the capsules in `idle`, `walk` and `run`, so a player hits what the screen shows.
