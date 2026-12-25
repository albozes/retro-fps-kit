# Hand holds on weapons

Read this file before you pose a hand on a weapon. A one-hand weapon needs no own hold: the right hand of the clip fits, when the grip point of the model is good. Do the steps below for a long gun, or when the hand looks wrong.

In a project, the tools are in `kit/tools/grip/`. The targets of the weapons are in `game/tools/grip/weapons.json`, and the finished holds in `game/data/view/look.json`.

## What a good hold is, the most important first

1. **No arm goes through the gun.** The forearm comes from the side of the stock. For a long gun, move the body to the right of the picture (`bodyShift` x). This also moves the left shoulder. When the left forearm then lies along the barrel, move only that shoulder back with `leftShoulderShift`.
2. **The palm lies on the gun.** Fingertips that touch while the palm hangs below is a failure. The left hand holds the fore-end from below: palm on the wood, fingers up one side, thumb up the other.
3. **The right hand sits on the grip, high.** It is fine when the index stays 2 to 3 cm short of the trigger. A hand below the trigger guard is wrong.
4. **The body turn stays normal:** 70 degrees at most.
5. **The left hand goes as far to the muzzle as the elbow permits.** The elbow stays out of the picture.
6. The left wrist may bend. Natural limits (`leftWristLimits`): 60 degrees up and down, 20 toward the thumb, 30 toward the little finger.
7. The gun and the arms do not cover the ammunition counter.
8. A wrist 1 or 2 degrees past its limit is fine when the picture is good (`wristSlackDegrees`).

The person judges the picture. Show pictures and numbers, not a verdict.

## Steps

1. Measure the targets on the mesh: `python3 kit/tools/grip/cut.py <weapon>` draws side cuts with a centimeter grid. `--forward 0.3` shows the fore-end.
2. Write them into `game/tools/grip/weapons.json`, in weapon space (x right, y up, -z to the muzzle, origin at the right-hand grip, meters):

   ```json
   {
     "long-gun": {
       "right": { "trigger": [0, 0.027, -0.073], "web": [0, 0.045, 0.05], "box": [[-0.07, -0.09, -0.13], [0.07, 0.11, 0.15]] },
       "left": { "barrel": [[0, 0.09, -0.25], [0, 0, -1]], "fingers": [0.56, 0.71, -0.42], "box": [[-0.08, -0.06, -0.54], [0.08, 0.16, -0.1]] }
     }
   }
   ```

   `trigger`: the front face of the trigger. `web`: the top of the grip, where thumb and index meet. `barrel`: a point on the axis that the left hand holds, and its direction. `fingers`: the direction from the left wrist to the fingers. `box`: the whole part of the gun that the hand can reach. `solids` (optional): boxes that count as closed, for a thin plate or a hollow barrel.
3. Take a picture without an own hold first: `npm run look -- --weapon <weapon> --out review/holds/none`. It is often good enough. `node kit/tools/grip/options.ts <weapon>` (about a minute) finds three holds: high, middle and trigger.
4. For each one: `node kit/tools/grip/options.ts <weapon> --apply <name>`, then `npm run look -- --weapon <weapon> --out review/holds/<name>`. Also with `--fire`.
5. Show all pictures to the person, also the one without a hold. Apply the choice. For "none", remove the weapon from `firstPerson.stances` in `look.json`.
6. `node kit/tools/grip/natural.ts <weapon> --write` closes the fingers as one hand. The hand, the arm and the gun stay.
7. `node kit/tools/grip/audit.ts <weapon>` prints the numbers: gaps, cuts, wrists, and values on the edge of a search.
8. Third person, for a long gun: `node kit/tools/grip/tpOptions.ts <weapon>`, then `node kit/tools/grip/tp_shots.ts <weapon>` for the pictures, `tpOptions.ts <weapon> --apply <name>`, and `natural.ts <weapon> --third --write`.
9. `node kit/tools/rig/motion_audit.ts <character>:<weapon>` measures the hold while the person walks, runs and crouches.

## When a hold is bad

| Sign | Do |
|---|---|
| The palm hangs below the gun. All candidates show a gap of 15 mm | 15 means "far away". Start nearer: `leftStarts.ts <weapon> <x,y,z>` |
| The left forearm crosses the gun | `leftShoulder.ts <weapon>` lists the best places of the shoulder |
| No place of the shoulder helps | Move the gun in the view: `weaponViewOffsets` in `look.json`. Try it first with `audit.ts --offset x,y,z` |
| A finger goes through a thin part | Name the part in `solids` |
| The hand stays at the back of the fore-end | `box` ends too early. Make it larger |
| The fingers point in a wrong direction | A thin barrel wants fingers that point up. A wide fore-end wants fingers across it. Give more `rolls`: `[-90, 90, 15]` |
| A value lies on the edge of its search | The search is too small there. The result is not the best one |
| The hold is good for one person and bad for another | Each model has its own palm length. Look at each one: `tp_shots.ts <weapon> --current --close --character <id>` |
| A change to the socket bone has no effect | Each clip sets this bone again. Change the grip values |

A search that fails twice with the same start has one of these faults. Find the fault. Do not turn more knobs.
