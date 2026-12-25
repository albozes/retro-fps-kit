// Compares the weapons in numbers: how long an average player needs for one guard and for four guards, by distance.
// It uses the real hit zones, damage, spread and reload of the sim, and the aim error of a human profile.
// Run: node tools/bots/weapons.ts [aim error in degrees, default 2.0] [health, default 60]
import { DEFAULT_CHARACTER, characterIds, getCharacter, eyeHeight, getWeapon, hash01, damageFor, raycastTargets, weaponIds } from "../../packages/sim/src/index.ts";
import type { Vec3 } from "../../packages/sim/src/index.ts";

const aimDegrees = Number(process.argv[2] ?? 2);
const health = Number(process.argv[3] ?? 60);
if (!Number.isFinite(aimDegrees) || !Number.isFinite(health)) throw new Error("The aim error and the health must be numbers.");
const DISTANCES = [3, 7, 12, 20, 30, 45];
const RUNS = 800;
const LIMIT_SECONDS = 40;
const GUARD = characterIds().find((id) => getCharacter(id).faction !== getCharacter(DEFAULT_CHARACTER).faction) ?? DEFAULT_CHARACTER;

/** The time from the first shot to the last of `guards` kills. The player changes to the next guard without a delay. */
function clearTime(id: string, distance: number, guards: number, run: number): number {
  const weapon = getWeapon(id);
  let random = 0;
  const roll = () => hash01(run * 7919 + distance, (random += 1));
  const disc = (degrees: number) => {
    const radius = ((degrees * Math.PI) / 180) * Math.sqrt(roll());
    const angle = Math.PI * 2 * roll();
    return [radius * Math.cos(angle), radius * Math.sin(angle)] as const;
  };
  let time = 0;
  let ammo = weapon.magazine;
  let bloom = 0;
  let left = guards;
  let life = health;
  const target = [{ id: 1, character: GUARD, x: 0, y: 0, z: -distance, yaw: Math.PI, crouch: 0 }];
  // A player aims at the upper chest.
  const pitch = Math.atan2(1.25 - eyeHeight(0), distance);
  while (time < LIMIT_SECONDS) {
    if (ammo === 0) {
      time += weapon.reloadSeconds;
      ammo = weapon.magazine;
      bloom = 0;
    }
    const aim = disc(aimDegrees);
    const spread = disc(weapon.spreadDegrees + bloom);
    const yaw = aim[0] + spread[0];
    const up = pitch + aim[1] + spread[1];
    const direction: Vec3 = [-Math.sin(yaw) * Math.cos(up), Math.sin(up), -Math.cos(yaw) * Math.cos(up)];
    const hit = raycastTargets(target, [0, eyeHeight(0), 0], direction, weapon.range);
    ammo -= 1;
    bloom += weapon.bloom?.degreesPerShot ?? 0;
    if (weapon.bloom) bloom = Math.min(bloom, weapon.bloom.maxDegrees + weapon.bloom.degreesPerShot);
    if (hit) {
      life -= damageFor(weapon, hit.zone, life, hit.distance);
      if (life <= 0) {
        left -= 1;
        life = health;
        if (left === 0) return time;
      }
    }
    time += 1 / weapon.shotsPerSecond;
    bloom = Math.max(0, bloom - (weapon.bloom?.coolDegreesPerSecond ?? 0) / weapon.shotsPerSecond);
  }
  return LIMIT_SECONDS;
}

for (const guards of [1, 4]) {
  console.log(`\nMean seconds for ${guards} guard${guards > 1 ? "s" : ""} (health ${health}, aim error ${aimDegrees} degrees)`);
  console.log("".padEnd(20) + DISTANCES.map((distance) => `${distance} m`.padStart(8)).join(""));
  for (const id of weaponIds().filter((weapon) => weapon !== "placeholder" && !getWeapon(weapon).effect)) {
    const means = DISTANCES.map((distance) => {
      let sum = 0;
      for (let run = 0; run < RUNS; run += 1) sum += clearTime(id, distance, guards, run);
      return sum / RUNS;
    });
    console.log(id.padEnd(20) + means.map((mean) => mean.toFixed(2).padStart(8)).join(""));
  }
}
