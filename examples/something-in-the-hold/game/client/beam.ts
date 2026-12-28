import { AdditiveBlending, CylinderGeometry, DoubleSide, Mesh, MeshBasicMaterial } from "three";
import type { ClientModule } from "@kit/client/parts";
import values from "@game/data/beam.json" with { type: "json" };

/** A column of light over an alien that beams away or beams in. */
export const beamView: ClientModule = {
  name: "beam",
  play(game) {
    const shape = new CylinderGeometry(1, 1, values.height, 12, 1, true);
    const beams: { readonly mesh: Mesh<CylinderGeometry, MeshBasicMaterial>; readonly grows: number; age: number }[] = [];
    /** grows: the seconds until the column has its full light. */
    const show = (x: number, y: number, z: number, grows: number) => {
      const mesh = new Mesh(shape, new MeshBasicMaterial({ color: values.color, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false }));
      mesh.position.set(x, y + values.height / 2, z);
      game.view.add(mesh);
      beams.push({ mesh, grows, age: 0 });
    };
    const clear = () => {
      for (const { mesh } of beams.splice(0)) {
        mesh.removeFromParent();
        mesh.material.dispose();
      }
    };
    return {
      event(event) {
        if (event.type === "beamIn") {
          const [x, y, z] = event.place;
          show(x, y, z, values.arriveSeconds);
          game.hud.message(values.arriveText, values.arriveTextSeconds);
          return true;
        }
        if (event.type !== "hit" || !event.killed) return false;
        const alien = game.others().find(({ id, bot }) => bot && id === event.victim);
        if (alien) show(alien.x, alien.y, alien.z, values.afterSeconds);
        return false;
      },
      update({ seconds }) {
        for (const beam of [...beams]) {
          beam.age += seconds;
          const grow = Math.min(1, beam.age / beam.grows);
          const fade = Math.max(0, 1 - Math.max(0, beam.age - beam.grows) / values.fadeSeconds);
          beam.mesh.material.opacity = 0.75 * grow * grow * fade;
          const wide = values.radius * (0.5 + 0.5 * grow) * (0.1 + 0.9 * fade);
          beam.mesh.scale.set(wide, 1, wide);
          if (fade > 0) continue;
          beams.splice(beams.indexOf(beam), 1);
          beam.mesh.removeFromParent();
          beam.mesh.material.dispose();
        }
      },
      clear,
    };
  },
};
