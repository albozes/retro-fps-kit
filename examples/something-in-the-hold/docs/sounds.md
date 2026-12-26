# Sounds of the game

The maker makes all audio. He made the effects with ElevenLabs and the music with Suno. The effects may not be shared as single files (https://elevenlabs.io/creative-terms, Exhibit 4), so the copy in the repo of the kit has none.

## In the game

| Sound | Files | When it plays |
|---|---|---|
| Stun tool, shot | `stun-shot-1`, `-2` | Each shot |
| Shell blaster, shot | `shell-shot-1`, `-2` | Each shot of the player and of the aliens |
| Strike | `wrench-hit-1` | A melee strike hits an alien. The engine has one strike sound for all weapons, so the stun tool and the shell blaster use it too |
| Repair | `wrench-repair-1`, `-2` | While the player holds the wrench on a coupling or the reactor. It stops when the player lets go |
| Alien, hit | `alien-hurt-1`, `-2` | An alien is hit and lives |
| Alien, down | `alien-death-1` | An alien is beaten |
| Steps | `step-1` to `-6` | Steps of the player and the aliens. Cut from one recording. Four steps that were much quieter are left out |
| Emergency pump | `lever-1` to `-3` | Each stroke |
| Doors | `door-open-1` | Cabin door, bridge door, lockers, pod door |
| Reactor | `reactor-start-1` | The third coupling is repaired |
| Escape pod | `pod-activate-1`, `pod-launch-1` | The panel is pressed. The pod flies away after the win |
| Reload | `stun-reload-1`, `shell-reload-1` | Reload of the player and of the aliens |
| Menu | `ui-click-1`, `-2` | Click on a button, and much softer when the pointer moves to it |
| Music | `hold` | Menu, loading screen, mission and end. One track for the whole game |

- To listen: `review/audio/sounds.html`, and `review/music/hold-seam.wav` for the jump of the music.
- The table of the cuts: `art/soundfx/sounds.json`. The connections: `game/data/view/sfx.json` and `music.json`.
- The music plays an intro of 21 seconds once. Then it repeats from 20.82 to 55.12 seconds. The last 9 seconds of the track do not play.
- A sound without a file is silent. Its name is in `pending` in `sfx.json`. Remove the name there when the file comes.

## Complete

The maker decided on 2026-12-26: these are all the sounds that the demo needs. Everything else stays silent. The names without a file are in `pending` in `sfx.json`.

Origin of the music: Suno, made on the Pro plan. The legal panel of the game names it (`game/client/licenses.ts`).
