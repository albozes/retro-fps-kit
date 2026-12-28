# Names of objects in a level model

The prefix of an object says what the game does with it.

| Prefix | Type | Use |
|---|---|---|
| `COL_` | mesh | Collision only. The game does not render it. |
| `NAV_` | mesh | Walkable surface for the navmesh. |
| `SPAWN_PLAYER_` | empty | Player spawn. Custom property `team` (optional). |
| `SPAWN_ENEMY_` | empty | AI enemy spawn. Custom property `character`. Optional `action`: a level actor with no AI that loops the clip of that name, with no weapon (values in `game/data/view/levelEffects.json`). |
| `PATROL_<route>_<n>` | empty | Patrol route points, in order of `n`. |
| `ZONE_TARGET_` | mesh (box) | Breach target zone. |
| `CONCEAL_` | mesh (box) | Tall plants. The box blocks bot sight, not movement and not shots. Its top is 1.35 m above the floor, so a crouched player hides and a standing player does not. `write_collision` writes it to `concealment`. The game does not draw it. Layout line: `conceal`. |
| `WATER_` | mesh (box) | A pool or basin that a player can enter. Feet inside the box are in the water (movement and footsteps in the sim). The box reaches from the pool floor to a little above the water surface, inside the rims. `write_collision` writes it to `water`. The game does not draw it. Layout line: `pool`. |
| `DOOR_` | mesh | Door that opens. |
| `WEAPON_` | empty | Weapon spot. Custom property `weapon`: a weapon id of `weapons.json`. `bare` (true): it lies on a thing of the level, without its furniture. The weapon comes back after a swap. `write_collision` writes it to `weaponSpots`. Layout line: `weapon`. |
| `CRATE_` | empty | Lucky crate (placeholder name): it gives a random weapon. `write_collision` writes it to `luckyCrates`. Layout line: `crate`. |
| `RESTORE_` | empty | Item that gives health. Custom property `item`: an id of `restore.items` in `pickups.json`. `write_collision` writes it to `restores`. Layout line: `restore`. |
| `AMMO_` | empty | Ammo box. Custom property `ammo`: an id of `ammo.kinds` in `pickups.json`. `write_collision` writes it to `ammoBoxes`. Layout line: `ammo`. |
| `FX_` | empty or mesh | Effect. Custom property `fx`: `fire` (empty: a particle emitter) `lightshaft` (mesh: unlit, additive, no depth write), or `caustics` (empty: a window that throws the light of moving water, see the decision "Caustics"). |
| `LIGHT_` | empty | Point light. Custom properties `color` (hex), `intensity`, `range` (m), `flicker` (0 to 1, a fire), `loose` (0 to 1, an electric lamp with a loose contact: short dips, at most 3 in one second; glowing meshes below the same `SWING_` dim too). |
| `LAMP_` | mesh | The glass of a lamp of the layout (`lamp`), within 1.5 m of it. It shines with the color and the strength of that lamp. |
| `SKY_` | mesh | A window pane that shows the sky, whatever stands behind it: the far side of another room, the hull. An own mesh. Its material does not matter. |
| `SWING_` | empty | A thing that hangs from this point and swings, with all its children (meshes and a `LIGHT_`). Custom properties `swing` (degrees to each side) and `period` (seconds). |
| `DRESS_` | empty | Kit pieces only. An edge that can get a moss or dirt strip. `level_kit.dress()` uses and removes them. The export refuses a level that still has them. |

All other meshes are visible level geometry.

In the model of an object (`objects/<name>`): `MOVE_`, `LEVER_` and materials `state_`. See `level-art.md`, "Doors and machines".
