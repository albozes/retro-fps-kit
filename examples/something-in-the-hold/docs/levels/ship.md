# The ship

A lived-in freighter for one person, neglected and infested. The one thing to remember: the power comes back.

| Room | Job | What happens |
|---|---|---|
| Cabin | Start | The player wakes up in the bunk with empty hands. Stun tool beside the desk. The door has no power: three strokes of the emergency pump, then push it open |
| Corridor | Spine | Nobody is here: quiet, first stars, and the planet in the windows. The bridge door has no power |
| Engine room, two floors | Center | Three aliens. All look away from the way in, so a player who walks can take each one down from behind. They must not see the gallery, or one warns the other. The wrench is at the far end of the lower floor |
| Reactor | The fight | Three couplings in any order. After the first, two aliens come out of the locker beside it. After the second, three come from the gallery. After the third, the power is back and all aliens hunt the player to the end |
| Corridor again | Way back | The port locker opens, one alien, and all that still live |
| Bridge with escape pod | End | The planet fills the windows. The elder and one more. Start the pod at the orange panel (its round door is white and orange, with light on the floor. Inside it is dark: red light behind the seat, warm screens, a cold lamp over the supplies, and one egg behind the seat). Its door opens after 30 seconds. Three aliens come out of the bow locker beside the bridge door. When no alien is left near the player, more beam in on the bridge, until 3 seconds before the door opens (`game/data/lastStand.json`). Cover: the round chart table, a bank of growth, a crate, two seats. Hold out, get in, and it flies out. Nobody must be beaten |

First aid kits: lower engine room (corner), west end of the gallery, on the crate at the stern of the corridor, bridge.

Ammo: 20 charges with the stun tool. Four boxes of 10: corridor (crates in the middle), lower engine room (two crates), bridge (chart table). Each beaten alien leaves a blaster with 1 or 2 shells. An average player needs about 8 shots for an alien.

Measured on normal (with endless ammo) with a scripted player at the reactor: 16 of 24 die when they only repair, 3 of 24 when they also fight, 0 of 24 when they also use two kits. The runs used all six orders of the couplings.

Finished look: the cabin (`game/tools/blender/ship_cabin.py`) the corridor with its doors (`ship_corridor.py`), the engine room with the reactor and the couplings (`ship_engine.py`), and the bridge with the pod, its round door and its panel (`ship_bridge.py`), and the things to pick up (`ship_items.py`). Niches, cut corners, door frames and lower ceilings are unseen blocks in the layout.

The planet is the home of the tide people. Its three storms look like their three eyes. Nobody says it. The player sees it in the corridor, then large on the bridge, and may understand that the escape pod flies there. It is drawn by `game/tools/space.py`: low in the north-west, so that both rooms see it.

The large glass of the reactor looks north, to the gallery: it is the first thing that a player sees from the corridor. It is dark until all three couplings are repaired. Then the liquid in it lights up and bubbles (`TANK_`, a part of the kit). The sleeve of a coupling closes the gap while the player repairs it.

The texts never say that the power is off, because the emergency lamps and the reading lamp shine. They say: emergency power only. When the reactor starts, the red lamps die, the ship is dark for a moment, and the lamps start from the reactor outward (`game/data/power.json`).

The deck is one story up. The corridor enters the engine room on the gallery, so the player sees the reactor from above.

Known: `measure.py` says that an enemy is seen from the start. It stands behind a closed locker door, which the tool does not know.
