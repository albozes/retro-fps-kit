---
name: make-level
description: Plan, build, measure and test a level - layout file, rooms, doors, stairs, cover, enemies, spawns, goals, grey level, multiplayer map. Use before you make or change a level.
---

# Levels

A level starts as a text file on a grid. A tool makes a grey level from it that you can play at once. The art comes last, over the grey boxes (`make-art`, `level-art.md`).

Read `make-world` too when you plan a new place. It has the rules that make a level feel real.

## Steps

1. **Idea.** Write in `docs/levels/<id>.md`: the place, the goal, the one thing that a player remembers, the list of rooms. Ask the person for a yes to the idea.
2. **Layout.** Write `docs/levels/<id>.layout`. The format and an example of each line: `layout.md` in this folder. A small complete example is below.
3. **Plan and numbers:**

   ```sh
   python3 -I kit/tools/levels/layout.py docs/levels/<id>.layout --out review/levels/<id>
   python3 -I kit/tools/levels/measure.py review/levels/<id>/collision.json --plan review/levels/<id>/plan.json --out review/levels/<id>
   ```

   Look at `plan.png` and `report.png`. Read `report.md`. Correct each FAIL, or write down why it is good here.
4. **Grey level:** `python3 -I kit/tools/levels/greybox.py docs/levels/<id>.layout` writes `game/data/levels/<id>.json`. Do not edit that file by hand. A change goes into the layout.
5. **Add it** to `game/data/levels.ts`. For a mission in the menu: `make-game`, "A new mission". For a multiplayer map: `game/data/versus.json`.
6. **Look:** `npm run check`, then `npm run look -- --level <id> --at <x>,1.6,<z>,<yaw>,0` for each room. A cell is 3 m: cell `u,v` of the layout is x = 3u, z = 3v.
7. **Test:** `node kit/tools/bots/mission.ts <id>` plays the fights 20 times as an average player. It uses no tools, so a machine counts as done, and it walks straight to the goal. Its time is much shorter than that of a person. Then the person plays it: `http://localhost:5173/?level=<id>`. Write down what they say. Change the layout.
8. **Art** only when the grey level is fun. A layout change after the art costs the art again.

## A small complete level

```text
level hall

area A Entry
area B Hall wall=12
area C Store roof=yes
area D Control_room roof=yes

grid
.. .. A0 A0 .. ..
C0 C0 A0 A0 B0 B0
C0 C0 B0 B0 B0 B0
## ## B0 B0 B0 B0
## ## D0 D0 ## ##
## ## D0 D0 ## ##
end

door 2,1 2,2
door 1,1 2,1
door 1,2 2,2
door 2,3 2,4

spawn player 2.5,0.4 s
enemy opponent 4.5,2.5 w
enemy opponent 5.5,1.5 s
npc opponent 0.5,1.5 e solid name=Worker say=The_door_has_no_power
weapon wrench 1.5,2.5 n
block crates 4,2 1.6,1,1.1
block desk 2.6,5.4 1.6,0.8,1.1
object generator machine 0.4,2.5 1.2,1.2,1.4
object door gate 2.5,4 1.9,0.3,2.6 needs=machine
goal done machine Repair the machine in the store
goal clear Beat all opponents
goal reach 1 Go to the control room
target 3,5 3,5
```

## Sizes that work

The limits that the tool checks are in `game/data/budgets.json`, `level`.

| Height | The player sees |
|---|---|
| up to 0.45 m | A step. They walk over it |
| 1.0 to 1.2 m | Low cover. They can jump on it |
| 1.25 to 1.5 m | Do not use. It looks climbable and is not |
| 1.5 m and more | Full cover, or a wall |

- Corridors with a fight: at least 3 m wide. Rooms for a close fight: 6 x 6 to 12 x 12 m.
- From each open place, cover is at most 6 m away.
- Think in seconds: distance divided by `moveSpeed` of the person (`characters.json`).

## Rules for a mission

1. The player sees the goal, or a sign of it, early.
2. Each fight has cover at the entry, a good place for the enemies and a second way in.
3. No enemy starts where the player can see it from the start, and none appears in view.
4. Change the pace: fight, quiet part, fight. The hardest fight is near the goal.
5. No long walk back through empty rooms.
6. Things to find on the way: the tool before its machine, the machine before its door.

7. Each thing that the player must not miss stands out. See below.

## Things that a player must not miss

A player who walks past the first weapon or a tool does not know it. The mission then only feels unfair.

1. Make a list of the things that the mission needs, or that it is much harder without: weapons, tools, the machine to repair, the way out. Write it into `docs/levels/<id>.md`.
2. Give each one at least two signs. One works from the door of the room. Choose what fits the place:

   | Sign | Examples |
   |---|---|
   | Contrast | The brightest spot of a dark room, a dark thing on a light cloth, the only strong color, the only thing that moves |
   | Place | At the end of the view from the door, on the way that everybody walks, alone with free space around it |
   | Sense | Where a person looks for it: a wrench on the workbench, not in a corner |
   | Lines | Pipes, cables, a rail or a row of lamps lead to it |
   | Words | The goal line and the map: `goal carry <weapon> <text>` in the layout |
   | Sound | It hums, ticks or drips |

3. Use one sign for one meaning in the whole game, for example one color for what a player can use. Decoration never has it.
4. The less a thing matters, the weaker its signs. When everything shines, nothing stands out.
5. Test: take a picture from the door with `npm run look`, also in the darkest light of the level. Make it small. Can you point at the thing? Then ask the person after their first play what they missed.

## Rules for a multiplayer map

1. Loops. Each area has two ways out.
2. Three routes between the main areas. Two or three heights. A high place is open from two sides.
3. At least 2 `spawn` places for each player, with a wall behind. No two of them see each other.
4. A walk across takes 5 to 8 seconds.
5. No goals and no objects that end the match.

## Problems

| Sign | Reason |
|---|---|
| "not reachable" in the report | A door is missing, or two floors differ by more than a step |
| The player sees over a wall | Give the area `wall=<rows>` |
| Decoration looks like a door | A flat, door-sized block on a wall does. Use small, uneven blocks. Only objects have a frame |
| A room is black | Give it a `lamp`. Lamps work in the grey level |
| The enemies stand still | They have not seen the player. Use `patrol=<letter>` |
| "Visible floor that is not reachable" names the top of a machine | Fine, when nobody should stand there |
| No enemies and no goals | The level has no `goal` line, or the address has `mode=free`. `npm run look -- --at ...` shows a still place, also with enemies |
| The player did not find a weapon or a tool | It has too few signs. See "Things that a player must not miss" |
| The mission does not end | A `goal done` names an object that no tool can reach |
