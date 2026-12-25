// The third-party licenses of the game. The texts come from the license files, so a new version updates them.
// `legal.test.ts` fails when a package is not in this list. The game adds its own list (`game/client/licenses.ts`).
import { licenses } from "@game/data/client/licenses.ts";
import barlow from "installed/@fontsource/barlow/LICENSE?raw";
import basisUniversal from "../../../../tools/build/licenses/basis_universal.txt?raw";
import fflate from "installed/fflate/LICENSE?raw";
import meshoptimizer from "installed/meshoptimizer/LICENSE.md?raw";
import quarksCore from "installed/quarks.core/LICENSE?raw";
import three from "installed/three/LICENSE?raw";
import threeQuarks from "installed/three.quarks/LICENSE?raw";
import ws from "installed/ws/LICENSE?raw";

export type { License } from "./license.ts";
import type { License } from "./license.ts";

const cc0 = "CC0 1.0 Universal (public domain dedication). No attribution is necessary.\nhttps://creativecommons.org/publicdomain/zero/1.0/";

export const LICENSES: readonly License[] = [
  { name: "three", use: "3D graphics", text: three },
  { name: "Basis Universal", use: "Unpacks the level textures (a part of three)", text: basisUniversal },
  { name: "meshoptimizer", use: "Unpacks the 3D models (a part of three)", text: meshoptimizer },
  { name: "fflate", use: "Compresses the multiplayer data (a part of three)", text: fflate },
  { name: "three.quarks", use: "Particle effects", text: threeQuarks },
  { name: "quarks.core", use: "Particle effects", text: quarksCore },
  { name: "@fontsource/barlow", use: "Barlow font (plain screens)", text: barlow },
  ...licenses,
  { name: "ws", use: "Game server", text: ws },
  { name: "Quaternius Universal Animation Library", use: "Character skeleton and animations", text: cc0 },
  { name: "Quaternius Universal Base Characters", use: "Character bone weights", text: cc0 },
];
