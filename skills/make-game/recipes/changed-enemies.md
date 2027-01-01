# Recipe: enemies that panic, hide or change

A player does something in the level, and the enemies are not the same any more: they run in fear, hide, or become another kind of opponent that needs another tool. It was built for ghosts. It fits an infection, an alarm or machines that wake up too.

It is one rule module and one client module. Read `module.md` first.

## The order of the event

1. A player takes the thing (`items`, `useItem`, `itemRule` of `GameModule`).
2. **Panic**, about 4 seconds: all enemies drop the fight. This gives the player time to understand.
3. **Change**, one enemy after another, about 2.5 seconds apart, the nearest first. Never all at once.
4. **Over**: the last one is gone. The other enemies get their own thoughts back.

Keep the phase in the snapshot. The screen needs one line that says what to do and how many are left.

## Numbers that worked

- At most 8 changed enemies in a mission, at most 4 at one time. The first version changed all of them, and the players said that it was far too many.
- At most 60 % of the living enemies change. The others hide and are normal enemies later. Without them, the rest of the level is empty.
- The change is optional and gives a bonus for this mission only. So a player who does not like it can leave it.

## Enemies in fear

Replace `think` of the brain (`match.seats.get(id)!.bot`) and keep the old one. Put it back at the end.

- **Panic:** choose a place 3 to 9 m around the post, run there, choose again after 1.5 to 3 seconds.
- **Hide:** search the walk grid only near the enemy (45 m). A search of a whole large map stopped the game for seconds. Let only one enemy search in each tick.
- A good hiding place is far from the players, beside a wall, not beside another enemy who hides, and at least 10 m from the own post.
- **Walk around corners:** do not walk straight to the goal. Take the farthest point of the path that is free:

```ts
const path = nav.findPath(nearNode(nav, from), nearNode(nav, to));
if (!path || path.length < 2) return undefined;
let next = 1;
while (next + 1 < path.length && nav.canWalkStraight(path[0]!, path[next + 1]!)) next += 1;
return nav.position(path[next]!);
```

- **Deep water:** an enemy who runs slides at a corner and drowns. Look for the floor 0.15 and 0.3 seconds ahead. When it is missing, push back for that tick.
- An enemy who does not move for 2 seconds searches again.

## The change

- The old body stays in the match. `match.hold` keeps it far below the level, and the new opponent is an own object of the module. At the end the body comes back. So the count of the enemies, the goals and the points stay right.
- The new opponent can go through walls only when it always comes to the player. It needs a windup before each attack that the player can see and hear.
- At the end, the body needs a free place for its whole length: no wall, no edge, no other body, and the player must see it. Test the floor at several points from the feet to the head, in 16 directions.
- All players were down: the changed enemies start again with full health. The enemies who are done stay done.
- `safe`, `pausesCleanup` and `holdsGoal`: nothing of the normal end of the mission may run during the event.

## A tool that holds and drains

- It hooks an opponent near the middle of the view, and then needs less aim. About 13 degrees to hook, about 38 to hold.
- It lets go when a wall is between them for a short time, not at once. A pillar must not end it.
- Something must happen for a player without the tool: a normal shot stops the opponent for a moment.
- Parts of the tool lie in the level, and each part makes it stronger. Each player takes each part once.

## Points with more players

- Count the most that a team can get without the event. The event adds about 25 %, not more.
- The thing itself never pays more than the main goal of the mission.
- An opponent pays once. Give the normal points of the old enemy in it, when no player got them before. Else a team loses points because an enemy changed.
- Share the points by the work of each player, in whole numbers. Give what is left after the division to the largest rest, so the sum is exact.
- `match.emit({ type: "points", player, points })`. The score shows only in a match that started from a room, not with `?net=server`.

## Check

1. A test in the sim that plays the event to its end, in each level that has it.
2. One run with many enemies and a clock: no tick may take longer than 16 ms.
3. Ask the person about the number of opponents after the first try. It is the first thing that is wrong.
