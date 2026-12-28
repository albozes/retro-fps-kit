# Third-party licenses

Update this file with each dependency change.

## In the game (players receive this code)

| Package | Version | License |
|---|---|---|
| three | 0.187.0 | MIT, copyright 2010-2026 three.js authors |
| three.quarks | 0.18.0 | MIT, copyright 2019 Forrest Sun (particle effects) |
| quarks.core | 0.18.0 | MIT, copyright 2019 Forrest Sun (dependency of three.quarks) |
| Basis Universal transcoder (`three/examples/jsm/libs/basis/`, in the game as the folder `basis/`) | from three 0.187.0 | Apache-2.0, Binomial LLC. Text: `tools/build/licenses/basis_universal.txt` |
| fflate 0.8.3 (`three/examples/jsm/libs/fflate.module.js`, compresses the multiplayer data) | from three 0.187.0 | MIT, copyright Arjun Barrett |
| ktx-parse and zstddec (in three, used by its KTX2 loader) | from three 0.187.0 | MIT (Don McCurdy). zstddec contains Zstandard, BSD-3-Clause (Meta) |
| @fontsource/barlow | 5.3.1 | Font: SIL Open Font License 1.1 (Barlow), plain screens of the kit |

| Asset | Use | License |
|---|---|---|
| Quaternius Universal Animation Library (Standard) | Character skeleton and animation clips in `starter/assets/models/characters/` and `tools/blender/rig/` | CC0 1.0. No attribution needed. |
| Quaternius Universal Base Characters (Standard) | Bone weights of the characters (copied in Blender), and the grey figure of `starter/` | CC0 1.0. No attribution needed |
| Depth Anything 3 Mono Large (code and weights, not part of the kit) | Tool only: shape maps of pictures (`tools/textures/depth_local.py`). Nothing of it is in the game | Apache License 2.0 (ByteDance). |

## On the game server

| Package | Version | License |
|---|---|---|
| ws | 8.23.2 | MIT |

## Development tools only

| Package | Version | License |
|---|---|---|
| @cloudflare/workers-types | 5.20261217.1 | MIT or Apache-2.0 |
| @playwright/test | 1.66.0 | Apache-2.0 |
| @types/node | 24.19.5 | MIT |
| @types/three | 0.187.0 | MIT |
| @types/ws | 8.18.2 | MIT |
| iwer | 2.10.0 | MIT (Meta). It plays a headset in the picture tool (`tools/fakeHeadset.ts`). Nothing of it is in the game |
| meshoptimizer | 1.1.1 | MIT. Build tool: it compresses the model geometry. Its decoder is in the game as a part of three (`three/examples/jsm/libs/meshopt_decoder.module.js`) |
| Basis Universal encoder `basisu` (not part of the kit) | 1.60 (tag `v1_60`, commit 323239a) | Apache-2.0. Build tool only: it makes the GPU texture files. Make it with `tools/build/get_basisu.sh` |
| sharp | 0.35.6 | Apache-2.0. Its image library libvips (in `@img/sharp-libvips-*`) is LGPL-3.0-or-later. Build tool only: it makes the WebP textures. Nothing of it is in the game |
| typescript | 7.0.2 | Apache-2.0 |
| vite | 8.4.4 | MIT |
| vitest | 5.1.2 | MIT |
| wrangler | 4.177.0 | MIT or Apache-2.0. It runs and deploys the room code service (`packages/signal/`). Nothing of it is in the game |
