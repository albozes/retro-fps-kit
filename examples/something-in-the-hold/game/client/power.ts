import { Color, InstancedMesh, PointLight, Sprite, Vector3 } from "three";
import { lampEbb, lampStart, lampStop, lampWeak, roomStart } from "@kit/client/parts";
import type { ClientModule } from "@kit/client/parts";
import { levelObjects } from "@kit/sim";
import values from "@game/data/power.json" with { type: "json" };

/** The change of the light is over. */
const LONG_AGO = 100;

type Shares = { readonly lamps: Readonly<Record<string, number>>; readonly others: number };
const share = (state: Shares, color: string): number => state.lamps[color] ?? state.others;

/** The lamps and the even light of the ship before and after the repair of the reactor. */
export const powerView: ClientModule = {
  name: "power",
  view: () => {
    // Debug launch flag `power=on`: the light after the repair, for pictures. The rules do not know it.
    const forced = new URLSearchParams(globalThis.location?.search ?? "").get("power") === "on";
    let source = -1;
    /** Seconds since the reactor runs. */
    let clock = 0;
    /** Seconds in this level, for the tremble. */
    let time = 0;
    /** 1: all light. 0: only the emergency lamps. */
    let ebb = 1;
    let known = false;
    let lamps: { readonly light: PointLight; readonly full: number; readonly dark: number; readonly lit: number; readonly start: number; readonly weak: boolean; readonly keeps: boolean; readonly glow?: Sprite; readonly glowFull: number }[] = [];
    let balls: InstancedMesh | undefined;
    let even: { readonly ambient: number; readonly bounce: number } | undefined;
    const color = new Color();
    return {
      showLevel({ level, group }) {
        source = levelObjects(level).findIndex(({ id }) => id === values.source);
        clock = 0;
        time = 0;
        ebb = 1;
        known = false;
        even = undefined;
        lamps = [];
        balls = undefined;
        const root = group.getObjectByName("lamps");
        if (source < 0 || !root) return;
        const lights = root.children.filter((child): child is PointLight => child instanceof PointLight);
        const glows = root.children.filter((child): child is Sprite => child instanceof Sprite);
        balls = root.children.find((child): child is InstancedMesh => child instanceof InstancedMesh);
        const { min, max } = levelObjects(level)[source]!;
        const middle = new Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
        lamps = (level.lamps ?? []).map((lamp, i) => {
          const glow = lamp.bare ? undefined : glows.shift();
          // The lamps of one color share a glow. Each lamp needs its own brightness.
          if (glow) glow.material = glow.material.clone();
          return { light: lights[i]!, full: lights[i]!.intensity, dark: share(values.dark, lamp.color), lit: share(values.lit, lamp.color), start: values.darkSeconds + values.secondsPerMeter * middle.distanceTo(lights[i]!.position), weak: values.weak.includes(lamp.color), keeps: values.ebb.keeps.includes(lamp.color), glowFull: glow?.material.opacity ?? 0, ...(glow ? { glow } : {}) };
        });
      },
      update({ seconds, objects, light }) {
        if (source < 0) return;
        even ??= { ambient: light.ambient.intensity, bounce: light.bounce.intensity };
        const powered = forced || (objects?.[source]?.done ?? false);
        // A player who joins later sees the light at once.
        if (forced || (!known && objects && powered)) clock = LONG_AGO;
        known ||= objects !== undefined;
        clock = powered ? clock + seconds : 0;
        time += seconds;
        // The power can come back in a dark moment: then the light rises, it does not jump.
        ebb = powered ? Math.min(1, ebb + seconds) : lampEbb(time, values.ebb);
        lamps.forEach(({ light: lamp, full, dark, lit, start, weak, keeps, glow, glowFull }, i) => {
          // The eggs of the aliens, the starlight and the reading lamp with its battery need no power: they only change their strength.
          const steady = dark > 0 && lit > 0;
          const before = (weak && clock < start ? lampWeak(time, i) : 1) * (keeps ? 1 : ebb);
          const now = before * (steady ? dark + (lit - dark) * Math.min(1, Math.max(0, clock - start)) : dark * (powered ? lampStop(clock, i) : 1) + lit * lampStart(clock - start, i));
          lamp.intensity = full * now;
          if (glow) glow.material.opacity = glowFull * now;
          balls?.setColorAt(i, color.copy(lamp.color).multiplyScalar(0.08 + 0.92 * now));
        });
        if (balls?.instanceColor) balls.instanceColor.needsUpdate = true;
        const room = (from: number, to: number) => (powered ? roomStart(clock, values.darkSeconds, from, values.darkShare, to) : from);
        const all = room(values.dark.ambient, values.lit.ambient) * (values.ebb.evenLight + (1 - values.ebb.evenLight) * ebb);
        light.ambient.intensity = even.ambient * all;
        light.bounce.intensity = even.bounce * all;
        light.pool.artShare = room(1, 1) * ebb;
      },
    };
  },
};
