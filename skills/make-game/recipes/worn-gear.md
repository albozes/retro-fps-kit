# Recipe: gear on another player

A thing in the hands, a case on the back, straps, and a cable between them. The player does not see their own back, so all of this is for the eyes of the others.

`carries(player)` of a `ViewPart` gives the thing, its hold and, with `back`, the thing on the back. `CarriedThing` in `kit/packages/client/src/module.ts` explains each field.

## The hands

- Do not set a hand by eye. `kit/tools/grip/README.md` has the measuring tools. Use them for the first person and for the third person: the hands of a whole figure are larger than the hands of the player, so a good first-person hold can cut a thumb.
- Show the person two or three places (shoulder, chest, hip) as pictures and let them choose.
- A thing at the hip must be far enough to the side. Measure it on the people with long coats, not only on the hero.

## The back

- `back` gets points of the torso in the rest pose. Find the depth from the points behind the middle only, and ignore the farthest few (a hood).
- Straps are code, not a model: a model fits one body, and each character has another one. Go over the shoulder along the outline of the points.
- Mark a strap with `userData.soft`. The engine bends it with the chest. The vertex attribute `firm` keeps its ends on the case. Without it, the straps float while the person runs.

## The cable

- About 16 points, a fixed distance between them, gravity, and a part of the speed of the last frame. Repeat the distance rule about 20 times in each frame.
- It moves along with the person for the most part. Else it flies behind a runner.
- Give both ends a direction (the plug). Draw a smoothed line, or it shows corners.
- **It must not go through the body.** Three ways failed before one worked:
  1. A distance to the middle of the body: the arm is not there.
  2. The corner points of the mesh: a coat has large flat triangles, so there is no point where the cable is. The measurement used the same points and said that all was good.
  3. All layers of the mesh: the cable goes under the hem, because the trousers are nearer.
- What works: spread points over the **triangles** of the mesh, about 3.5 cm apart. Each one keeps the bones and weights between its three corners. Remove a point when another one is close in front of it (7 cm): then only the outer clothes are left. In each frame, move the points with the bones and push the cable out along the direction of the nearest one.
- This costs about 0.3 ms per person and frame, and 10 ms once. Sort the points into cells for the search of the layers. Without cells it was 60 ms, and that is a visible stop.
- Let the plug leave the case where the arm never is: at the bottom, not at the side.

## Check

1. `npm run look -- --seen --character <id>` for the hero, the largest person and the longest coat. Add `--built` once.
2. Measure the deepest cut in each movement: stand, run, sideways, turn, crouch, look up and down. Use finer points for the measurement than the cable uses.
3. Look at a picture of each one from near too. A number of zero can be a fault of the measurement.
