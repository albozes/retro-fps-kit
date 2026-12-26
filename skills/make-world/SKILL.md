---
name: make-world
description: Make a level feel like a real place - rooms with a job, landmarks, hideouts, terrain, pace, traces of people. Use when you plan a new place, add rooms or props, or when a level feels empty, dull or all the same.
---

# Places

The aim: a player knows each corner by name, has a favorite one, and believes that people use the place. The rules fit each theme.

The person decides the place, its rooms and its landmarks. Show them the room list before you build.

## Plan of a new place

Answer these in `docs/levels/<id>.md`:

1. The place in one sentence: who built it, who uses it now, what went wrong.
2. A normal day there: five things that people do. Each one gives a room.
3. The rooms: name, job, the one large object, its part in the mission or "none".
4. The kinds of ground, and what each one changes for the player.
5. The landmarks: one for the level, one for each area.
6. The hideouts: a name for each.
7. The surprise.

## Ten rules, each with a test

1. **A place first, then a level.** Start from how a real place of this kind works. *Test: without enemies and mission, can you still say what it is for?*
2. **Each room has one job.** Kitchen, store, guard post. "Hall" is a shape, not a job. One large object shows the job from the door. About 1 room in 4 has no part in the mission. *Test: a picture from the door is enough to name the job.*
3. **Each corner has its own name.** Neighbors differ in three or more of these: shape, ceiling height, floor, wall, light color, landmark, sound. *Test: mix pictures of all areas. Somebody names each one from the plan. 8 of 10 are correct.*
4. **Plan hideouts.** A good one is hidden, has a view, a way out and a weakness. *Test: write these four for each. No two are the same.*
5. **Change the ground.** Tall plants, shallow water, rubble, a narrow ledge, a dark crawl hole. *Test: complete "Here I play differently, because ...".*
6. **Give a choice at each fight.** Loud and short, quiet and long, high and open. *Test: name the choice. "Left door or right door" is not one.*
7. **Few heights, clear difference.** At most three in one area. A high place has a price. A drop in one direction is a good short way. *Test: each high place can be hit from somewhere.*
8. **Tight, wide, quiet.** Change width, light and noise from area to area. Frame the next goal in a door. Break the pattern once. *Test: one line for each area with width, light and mood. No neighbors are the same.*
9. **Leave traces of people.** What happened here? Say it with objects, not with text. Put things where a hand would put them, in groups. *Test: one sentence of story for each room, and the objects that tell it.*
10. **Repeat walls, never details.** Nobody sees the same wall twice. Everybody sees the same stain twice. *Test: turn once in each area. No detail shows up twice.*

## Fill a room in three layers

1. **Anchor:** one large object. Often it is the cover or the light too.
2. **Support:** 2 to 4 pieces of furniture or equipment. They shape the paths.
3. **Traces:** 5 or more small things without collision, off the paths.

Measure again after each change with collision (`make-level`, step 3).

## Rooms to start from

| Job | Anchor | Around it | How it plays |
|---|---|---|---|
| Guard post | Desk or lookout window | Stool, lamp, old food | View over a path, weak from behind |
| Sleeping room | A row of beds | Chests, clothes, one personal thing | Many small gaps |
| Kitchen | Stove or fire | Table, pots, sacks | Bright, loud, two doors |
| Store | High shelves | Crates, a list, one open crate | A small maze |
| Workshop | Machine or bench | Tools, half-finished work | Circle around the middle |
| Heart of the place | Statue, reactor, altar | Gifts, worn steps, warning lights | Open middle, hideouts behind |
| Office | Table with a plan | Chairs, papers, a locked chest | A clue, one window |
| Water place | Basin, pump, tank | Buckets, wet floor | Sound gives people away |
| Broken room | Fallen wall or roof | Rubble slope, light from above | A secret way |
| Passage | One thing that gives its name | A niche, a change of light | Quiet, a place to hide |

## Review of a finished level

1. Take pictures at eye height, two or more for each area, one of them of a plain corner: `npm run look -- --level <id> --at ... --at ...`.
2. Do the ten tests. Give each one PASS, PART or FAIL, with a picture or a number. Without evidence it is not a PASS.
3. List the corrections, the largest effect first. Mark those that the person must decide.

## What makes a finished place look good

- A texture on each surface. No floor, wall, wood or cloth in one flat color.
- Two or three versions of large textures, marks on walls and floor, things in the corners.
- One strong light with a color, and dark parts beside it. The way to the goal is the brightest. Things that a player needs stand out too: `make-level`, "Things that a player must not miss".
- Even spread looks like a game. Make groups with empty space between them.
- The look of one area does not reach into the next one. Look at each border from both sides.
