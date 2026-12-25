/**
 * Finds four spawn points and the place of the film for the multiplayer match on a level:
 * `node tools/levels/versus_spawns.ts <level> <center x> <center z> <radius m>`. It prints JSON for `versus.json`.
 * The points are on floor that a player can reach, near the center, far apart by walk distance, out of sight of each
 * other when possible, with free room around them. The film lies where the walk from each spawn is most equal.
 * Each spawn looks along the walk to the film. With only `<level>`, it prints that view for the spawns in `versus.json`.
 */
import { EYE_HEIGHT, getLevel, navGridOf, raycastLevel } from "../../packages/sim/src/index.ts";
import type { Vec3 } from "../../packages/sim/src/index.ts";

import versusData from "@game/data/versus.json" with { type: "json" };

const [id = "", cx, cz, radius] = process.argv.slice(2);
const level = getLevel(id);
/** The direction of the first 8 m of the walk from a node to the end of a distance field. */
function alongWalk(node: number, field: Float32Array): number {
  const from = nav.position(node);
  let at = node;
  while (field[node]! - field[at]! < 8 && field[at]! > 0) {
    const next = [...nav.links(at)].reduce((a, b) => (field[b]! < field[a]! ? b : a), at);
    if (next === at) break;
    at = next;
  }
  const to = nav.position(at);
  return Math.atan2(-(to.x - from.x), -(to.z - from.z));
}
const round = (v: number) => Math.round(v * 100) / 100;
const nav = navGridOf(level);
if (cx === undefined) {
  const { spawns, film } = versusData.levels[id as keyof typeof versusData.levels];
  const field = nav.distancesTo(nav.nodeAt(film[0]!, film[1]!, film[2]!));
  console.log(JSON.stringify(spawns.map(({ position: [x, y, z] }) => round(alongWalk(nav.nodeAt(x!, y!, z!), field)))));
  process.exit(0);
}
const [centerX, centerZ, reach] = [Number(cx), Number(cz), Number(radius)];
if (![centerX, centerZ, reach].every(Number.isFinite)) throw new Error("Give the center x, the center z and the radius in meters.");
const start = level.spawns[0]!.position;
const from = nav.nodeAt(start[0], start[1], start[2]);
if (from < 0) throw new Error("The mission spawn is not on the walk grid.");
// Both ways: a roof that a player can only drop from has a way to the mission spawn, but none back.
const back = nav.distancesTo(from);
const there = new Uint8Array(back.length);
there[from] = 1;
const queue = [from];
for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
  for (const link of nav.links(next)) {
    if (there[link]) continue;
    there[link] = 1;
    queue.push(link);
  }
}
/** The number of first places that the search tries. Each try needs four distance fields of the whole level. */
const TRIES = 4;
/** The free distance in 8 directions at eye height. */
const views = (p: Vec3) => Array.from({ length: 8 }, (_, i) => {
  const yaw = (i * Math.PI) / 4;
  return raycastLevel(level, [p[0], p[1] + EYE_HEIGHT, p[2]], [-Math.sin(yaw), 0, -Math.cos(yaw)], 60) ?? 60;
});
const seen = new Set<string>();
const places: { node: number; at: Vec3 }[] = [];
for (let node = 0; node < back.length; node += 1) {
  if (!there[node] || !Number.isFinite(back[node]!)) continue;
  const p = nav.position(node);
  if (Math.hypot(p.x - centerX, p.z - centerZ) > reach) continue;
  const key = `${Math.round(p.x / 2)} ${Math.round(p.y / 2)} ${Math.round(p.z / 2)}`;
  if (seen.has(key)) continue;
  if (level.deepWater !== undefined && p.y < level.deepWater + 0.3) continue;
  const at: Vec3 = [p.x, p.y, p.z];
  if (views(at).some((free) => free < 0.9)) continue;
  seen.add(key);
  places.push({ node, at });
}
if (places.length < 4) throw new Error(`Only ${places.length} places found.`);
const sees = (a: Vec3, b: Vec3) => {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const length = Math.hypot(...d);
  return length < 0.1 || raycastLevel(level, [a[0], a[1] + EYE_HEIGHT, a[2]], [d[0] / length, d[1] / length, d[2] / length], length) === undefined;
};
let best: { score: number; chosen: typeof places; fields: Float32Array[] } | undefined;
const stride = Math.max(1, Math.floor(places.length / TRIES));
for (let first = 0; first < places.length; first += stride) {
  const chosen = [places[first]!];
  const fields = [nav.distancesTo(chosen[0]!.node)];
  while (chosen.length < 4) {
    const value = (place: (typeof places)[number]) => Math.min(...fields.map((field) => field[place.node]!)) - (chosen.some((other) => sees(other.at, place.at)) ? 15 : 0);
    const next = places.reduce((a, b) => (value(b) > value(a) ? b : a));
    chosen.push(next);
    fields.push(nav.distancesTo(next.node));
  }
  let score = Infinity;
  for (let i = 0; i < 4; i += 1) for (let j = i + 1; j < 4; j += 1) score = Math.min(score, fields[i]![chosen[j]!.node]! - (sees(chosen[i]!.at, chosen[j]!.at) ? 15 : 0));
  if (!best || score > best.score) best = { score, chosen, fields };
}
const { chosen, fields } = best!;
const uneven = (place: (typeof places)[number]) => {
  const walks = fields.map((field) => field[place.node]!);
  // Nobody starts next to the film.
  return (Math.min(...walks) < 18 ? 100 : 0) + Math.max(...walks) - Math.min(...walks) + Math.max(...walks) * 0.1;
};
const film = places.reduce((a, b) => (uneven(b) < uneven(a) ? b : a));
console.log(JSON.stringify({ [id]: { spawns: chosen.map(({ at, node }) => ({ position: at.map(round), yaw: round(alongWalk(node, nav.distancesTo(film.node))) })), film: film.at.map(round) } }));
console.error(id, "places", places.length, "walks between spawns", chosen.flatMap((_, i) => chosen.slice(i + 1).map((o) => round(fields[i]![o.node]!))).join(" "), "seen pairs", chosen.flatMap((a, i) => chosen.slice(i + 1).filter((b) => sees(a.at, b.at))).length, "film walks", fields.map((f) => round(f[film.node]!)).join(" "));
