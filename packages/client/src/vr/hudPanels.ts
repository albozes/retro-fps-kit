// The HUD in a headset. A headset shows no page, so this draws the texts of the HUD (`Hud.shown`) on two panels in the
// world: one at the left hand (map, goal, health, ammo), and one that follows the view with the prompt and the messages.
// A shell around the head shows the damage. The colors and the fonts are the tokens of the game (theme.css).
import { BackSide, CanvasTexture, Group, LinearFilter, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, ShaderMaterial, SphereGeometry, SRGBColorSpace, Vector3, Vector4 } from "three";
import type { PerspectiveCamera } from "three";
import data from "../data/vr.json" with { type: "json" };
import { WorldMarks } from "./worldMarks.ts";
import type { WorldMark } from "./worldMarks.ts";
import type { HudShown } from "../ui/hud.ts";

const { hand: handSize, view: viewSize } = data.panels;

/** A token of the interface, for example `--hud-text`. */
export function token(name: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!value) throw new Error(`The theme has no token ${name}.`);
  return value;
}

class Panel {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  readonly pen: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  private readonly texture: CanvasTexture;
  private key = "";

  constructor(meters: readonly [number, number], pixels: readonly [number, number]) {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = pixels;
    [this.width, this.height] = pixels;
    this.pen = canvas.getContext("2d")!;
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.minFilter = LinearFilter;
    this.texture.generateMipmaps = false;
    // Over the level: a panel inside a wall would be cut.
    this.mesh = new Mesh(new PlaneGeometry(...meters), new MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false }));
    this.mesh.renderOrder = 1000;
    this.mesh.frustumCulled = false;
  }

  /** Draws again only when the content changed: each new picture costs an upload to the graphics chip. */
  show(key: string, draw: () => void): void {
    if (key === this.key) return;
    this.key = key;
    this.pen.clearRect(0, 0, this.width, this.height);
    draw();
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }
}

/** Breaks a text into lines of this width. */
export function linesOf(pen: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const part of text.split("\n")) {
    let line = "";
    for (const word of part.split(/\s+/)) {
      const longer = line ? `${line} ${word}` : word;
      if (line && pen.measureText(longer).width > width) {
        lines.push(line);
        line = word;
      } else line = longer;
    }
    if (line) lines.push(line);
  }
  return lines;
}

export class HudPanels {
  readonly root = new Group();
  private readonly hand = new Panel(handSize.meters as [number, number], handSize.pixels as [number, number]);
  private readonly view = new Panel(viewSize.meters as [number, number], viewSize.pixels as [number, number]);
  readonly marks = new WorldMarks(token);
  private readonly shell: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly color = { text: token("--hud-text"), warn: token("--hud-warn"), accent: token("--accent"), back: token("--hud-text-edge") };
  private readonly fonts = { text: token("--font-text"), display: token("--font-display"), ammo: token("--font-ammo") };
  private readonly target = new Vector3();
  private placed = false;
  private beat = 0;
  /** A new goal shows in the view for some seconds. Later, only the hand has it. */
  private goal = "";
  private goalSeconds = 0;
  /** The line of a match of a room shows in the view after each change, for example "2 lives left". */
  private versus = "";
  private versusSeconds = 0;
  /** The first other tool shows its button in the view, once. */
  private toolSeconds = 0;
  private toolTold = false;
  /** The special action shows its button in the view when it is ready for the first time. */
  private specialSeconds = 0;
  private specialTold = false;
  /** The way to the menu shows at the start of the play, once. */
  private menuSeconds = data.menu.hintSeconds;
  private mapSeconds = 0;
  private mapCount = 0;

  constructor() {
    this.shell = new Mesh(
      new SphereGeometry(0.5, 24, 16),
      new ShaderMaterial({
        side: BackSide,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        // edge: the red border. side: the angle to the shooter and its strength. flash: white. dark: black.
        uniforms: { dark: { value: 0 }, edge: { value: 0 }, side: { value: 0 }, sideShare: { value: 0 }, flash: { value: 0 }, red: { value: new Vector4(0.62, 0.05, 0.03, 1) } },
        vertexShader: "varying vec3 way;\nvoid main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `varying vec3 way;
uniform float dark, edge, side, sideShare, flash;
uniform vec4 red;
void main() {
  vec3 to = normalize(way);
  float border = smoothstep(${data.hurt.inner.toFixed(3)}, ${data.hurt.outer.toFixed(3)}, -to.z);
  float turn = atan(to.x, to.y) - side;
  float near = pow(max(0.0, cos(turn)), 6.0) * sideShare;
  float share = border * min(1.0, 1.3 * edge + near) * ${data.hurt.share.toFixed(3)};
  // The black lies over the colors. Half black alone is grey, not red.
  float lit = max(share, flash) * (1.0 - dark);
  float all = lit + dark;
  gl_FragColor = vec4(mix(red.rgb, vec3(1.0), flash) * lit / max(all, 0.001), all);
}`,
      }),
    );
    this.shell.renderOrder = 999;
    this.shell.frustumCulled = false;
    this.root.add(this.shell, this.hand.mesh, this.view.mesh, this.marks.root);
  }

  /** `tip`: how the room lies while the player is down. The messages lie with it, so the player can read them. `aside`: the hand holds a weapon, so the panel goes to the left, out of the sight line. `palm`: the left hand in the world. Undefined: the panel waits at the lower left of the view. */
  update(shown: HudShown, seconds: number, camera: PerspectiveCamera, palm: Vector3 | undefined, aside: boolean, black: number, alone: boolean, marks: readonly WorldMark[], tip?: Quaternion): void {
    this.marks.update(alone ? [] : marks, camera);
    this.drawHand(shown, seconds);
    this.hand.mesh.visible = !alone && !tip;
    this.drawView(shown, seconds, alone);
    const { dark, edge, side, sideShare, flash } = this.shell.material.uniforms as Record<string, { value: number }>;
    dark!.value = black;
    this.beat = (this.beat + seconds) % 1;
    // Two short beats a second, as a heart.
    const { from, slope } = data.hurt;
    const wounded = shown.health > 0 ? Math.min(1, Math.max(0, (slope * (from - shown.health)) / from)) : 0;
    const beat = shown.health > 0 && shown.health < data.hurt.pulseBelow ? 0.75 + 0.45 * Math.max(0, Math.sin(this.beat * Math.PI * 4)) * (this.beat < 0.5 ? 1 : 0.6) : 1;
    edge!.value = alone ? 0 : Math.min(1, (wounded + shown.damage) * beat);
    side!.value = shown.direction;
    sideShare!.value = alone ? 0 : shown.directionShare;
    flash!.value = shown.flash * data.flashShare;
    this.shell.visible = dark!.value + edge!.value + sideShare!.value + flash!.value > 0.01;
    this.shell.position.copy(camera.position);
    this.shell.quaternion.copy(camera.quaternion);

    const { mesh } = this.hand;
    if (palm && aside) mesh.position.set(-handSize.aside, 0, 0).applyQuaternion(camera.quaternion).add(palm);
    else if (palm) mesh.position.copy(palm).y += handSize.above;
    else mesh.position.set(-0.3, -0.3, -0.7).applyQuaternion(camera.quaternion).add(camera.position);
    mesh.lookAt(camera.position);

    // The panel follows the view with a delay. It never sticks to the head: that makes people sick.
    const back = tip?.clone().invert() ?? new Quaternion();
    const ahead = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion).applyQuaternion(back);
    const yaw = Math.atan2(-ahead.x, -ahead.z);
    this.target.set(-Math.sin(yaw) * viewSize.away, viewSize.down + Math.max(-0.5, Math.min(0.4, ahead.y)) * viewSize.away * 0.8, -Math.cos(yaw) * viewSize.away).applyQuaternion(back.invert());
    const at = this.view.mesh.position;
    if (!this.placed) this.offset.copy(this.target);
    this.placed = true;
    this.offset.lerp(this.target, 1 - Math.exp(-seconds / viewSize.followSeconds));
    // The way around the head, not through it.
    if (this.offset.lengthSq() < 1e-4) this.offset.copy(this.target);
    this.offset.setLength(this.target.length());
    at.copy(camera.position).add(this.offset);
    this.view.mesh.up.set(0, 1, 0).applyQuaternion(back);
    this.view.mesh.lookAt(camera.position);
  }
  private readonly offset = new Vector3();

  /** For the tests. */
  get text(): string {
    return this.said;
  }
  private said = "";

  private drawView(shown: HudShown, seconds: number, alone: boolean): void {
    if (shown.goal !== this.goal) {
      // A countdown changes each second. That is no new goal.
      if (shown.goal.replace(/\d+/g, "") !== this.goal.replace(/\d+/g, "")) this.goalSeconds = data.goalSeconds;
      this.goal = shown.goal;
    }
    this.goalSeconds = Math.max(0, this.goalSeconds - seconds);
    if (shown.versus !== this.versus) [this.versus, this.versusSeconds] = [shown.versus, data.goalSeconds];
    this.versusSeconds = Math.max(0, this.versusSeconds - seconds);
    if (shown.nextTool && !this.toolTold) [this.toolTold, this.toolSeconds] = [true, data.goalSeconds];
    this.toolSeconds = Math.max(0, this.toolSeconds - seconds);
    const special = shown.special && shown.special.charge >= 1 ? shown.special.text : undefined;
    if (special && !this.specialTold) [this.specialTold, this.specialSeconds] = [true, data.goalSeconds];
    // The time runs only while the line shows: the action can go away for a moment.
    if (special) this.specialSeconds = Math.max(0, this.specialSeconds - seconds);
    const names = data.names as Readonly<Record<string, string>>;
    const rows: { text: string; key?: string; color: string; part?: number }[] = [];
    if ((this.goalSeconds > 0 || shown.won) && this.goal) rows.push({ text: this.goal, color: this.color.accent });
    if (this.versusSeconds > 0 && this.versus) rows.push({ text: this.versus, color: this.color.accent });
    if (this.toolSeconds > 0 && shown.nextTool) rows.push({ text: data.takeTool.replace("{tool}", shown.nextTool), key: names.tool!, color: this.color.text });
    if (this.specialSeconds > 0 && special) rows.push({ text: special, key: names.special!, color: this.color.text });
    if (shown.speech) rows.push({ text: shown.speech, color: this.color.text });
    if (shown.notice) rows.push({ text: shown.notice, color: this.color.text });
    if (shown.remedy && shown.health < data.hurt.healBelow) rows.push({ text: data.healText.replace("{item}", shown.remedy), key: names.heal!, color: this.color.warn });
    if (shown.prompt) rows.push({ text: shown.prompt.text, color: this.color.text, ...(shown.prompt.action ? { key: names[shown.prompt.action] ?? "" } : {}), ...(shown.prompt.part === undefined ? {} : { part: shown.prompt.part }) });
    this.menuSeconds -= seconds;
    if (this.menuSeconds > 0) rows.push({ text: data.menu.hint, key: names.menu, color: this.color.text });
    // A view of a moment has only the line of the win.
    if (alone) rows.splice(shown.won ? 1 : 0);
    this.said = rows.map(({ key, text }) => (key ? `[${key}] ${text}` : text)).join(" | ");
    this.view.mesh.visible = rows.length > 0;
    this.view.show(JSON.stringify(rows), () => {
      const { pen, width, height } = this.view;
      const [size, gap, pad] = [44, 14, 20];
      let y = height;
      pen.textBaseline = "middle";
      // From the bottom up: the prompt keeps its place when a message comes.
      for (const { text, key, color, part } of [...rows].reverse()) {
        pen.font = `600 ${size}px ${this.fonts.text}`;
        const keyWidth = key ? pen.measureText(key).width + pad * 2 : 0;
        const lines = linesOf(pen, text, width - pad * 4 - keyWidth);
        const wide = Math.max(...lines.map((line) => pen.measureText(line).width)) + pad * 2 + keyWidth;
        const tall = lines.length * size * 1.2 + pad * 1.2;
        const [left, top] = [(width - wide) / 2, y - tall];
        this.plate(pen, left, top, wide, tall);
        if (part !== undefined) {
          pen.fillStyle = this.color.accent;
          pen.fillRect(left, y - 8, wide * part, 8);
        }
        if (key) {
          pen.fillStyle = this.color.accent;
          pen.fillRect(left, top, keyWidth, tall - (part === undefined ? 0 : 8));
          pen.fillStyle = this.color.back;
          pen.fillText(key, left + pad, top + tall / 2);
        }
        pen.fillStyle = color;
        lines.forEach((line, i) => pen.fillText(line, left + keyWidth + pad, top + pad * 0.6 + size * 1.2 * (i + 0.5)));
        y = top - gap;
      }
    });
  }

  private drawHand(shown: HudShown, seconds: number): void {
    this.mapSeconds -= seconds;
    if (this.mapSeconds <= 0) {
      this.mapSeconds = data.mapSeconds;
      this.mapCount += 1;
    }
    const map = shown.map;
    this.hand.show(JSON.stringify([map ? this.mapCount : 0, shown.goal, shown.health, shown.tool, shown.nextTool, shown.ammo, shown.supplies, shown.kits, shown.timer, shown.versus, shown.roster.map(({ face, ...one }) => [face.src, face.complete, one]), shown.special?.text, Math.round((shown.special?.charge ?? 0) * 50)]), () => {
      const { pen, width, height } = this.hand;
      const pad = 20;
      this.plate(pen, 0, 0, width, height);
      let left = pad;
      if (map && map.width > 0) {
        const side = height - pad * 2;
        pen.drawImage(map, pad, pad, side, side);
        left += side + pad;
      }
      const room = width - left - pad;
      let y = pad;
      pen.textBaseline = "top";
      const line = (text: string, size: number, font: string, color: string, most = 1) => {
        pen.font = `600 ${size}px ${font}`;
        pen.fillStyle = color;
        for (const part of linesOf(pen, text, room).slice(0, most)) {
          pen.fillText(part, left, y, room);
          y += size * 1.15;
        }
      };
      line(shown.tool, 34, this.fonts.display, this.color.text);
      if (shown.nextTool) line(`[${data.names.tool}] ${shown.nextTool}`, 24, this.fonts.text, this.color.accent);
      if (shown.ammo) line(shown.ammo.text, 64, this.fonts.ammo, shown.ammo.low ? this.color.warn : this.color.text);
      const people = shown.roster.length > 0;
      // In a match of a room, the clock stands beside the ammo: the faces need its row.
      if (shown.timer && people) {
        pen.font = `600 34px ${this.fonts.ammo}`;
        pen.fillStyle = this.color.text;
        pen.textAlign = "right";
        pen.fillText(shown.timer, left + room, y - 50);
        pen.textAlign = "left";
      } else if (shown.timer) line(shown.timer, 34, this.fonts.ammo, this.color.text);
      if (shown.special) {
        const { text, charge } = shown.special;
        const ready = charge >= 1;
        line(ready ? `[${data.names.special}] ${text}` : text, 25, this.fonts.text, ready ? this.color.accent : this.color.text);
        // It fills until the action is ready.
        if (!ready) {
          pen.fillStyle = "rgb(255 255 255 / 18%)";
          pen.fillRect(left, y, room, 6);
          pen.fillStyle = this.color.accent;
          pen.fillRect(left, y, room * charge, 6);
          y += 8;
        }
      }
      y += 6;
      if (shown.versus) line(shown.versus, 25, this.fonts.text, this.color.accent);
      if (shown.goal) line(shown.goal, 25, this.fonts.text, this.color.accent, Math.max(1, Math.floor((height - y - pad * 2.2 - (shown.kits ? 46 : 0) - (people ? 46 : 0)) / 29)));
      const [barTop, bar] = [height - pad - 16, 16];
      if (people) this.drawRoster(pen, left, barTop - (shown.kits ? 92 : 46), room, shown.roster);
      if (shown.kits) this.drawKits(pen, left, barTop - 46, shown.kits);
      pen.fillStyle = "rgb(255 255 255 / 18%)";
      pen.fillRect(left, barTop, room, bar);
      pen.fillStyle = shown.health <= 0.4 ? this.color.warn : this.color.accent;
      pen.fillRect(left, barTop, room * shown.health, bar);
    });
  }

  /** The face of each player with the score. A player who is down is pale. The own one has a frame. */
  private drawRoster(pen: CanvasRenderingContext2D, x: number, y: number, room: number, roster: HudShown["roster"]): void {
    const size = 38;
    const step = Math.min(118, room / roster.length);
    roster.forEach(({ face, color, score, alive, own }, index) => {
      const left = x + index * step;
      pen.globalAlpha = alive ? 1 : 0.35;
      pen.fillStyle = color || "rgb(255 255 255 / 18%)";
      pen.fillRect(left, y, size, size);
      if (face.complete && face.naturalWidth > 0) pen.drawImage(face, left, y, size, size);
      pen.globalAlpha = 1;
      if (own) {
        pen.lineWidth = 4;
        pen.strokeStyle = this.color.accent;
        pen.strokeRect(left, y, size, size);
      }
      pen.font = `600 28px ${this.fonts.ammo}`;
      pen.fillStyle = own ? this.color.accent : this.color.text;
      pen.fillText(score, left + size + 5, y + 6, step - size - 9);
    });
  }

  /** One cross for each kit that fits. A kept one is full, a free place is only a line. The button stands behind them. */
  private drawKits(pen: CanvasRenderingContext2D, x: number, y: number, { count, most }: { readonly count: number; readonly most: number }): void {
    const [size, arm] = [34, 11];
    for (let i = 0; i < most; i += 1) {
      const [left, a, b] = [x + i * (size + 10), (size - arm) / 2, (size + arm) / 2];
      pen.beginPath();
      for (const [px, py] of [[a, 0], [b, 0], [b, a], [size, a], [size, b], [b, b], [b, size], [a, size], [a, b], [0, b], [0, a], [a, a]] as const) pen.lineTo(left + px, y + py);
      pen.closePath();
      pen.lineWidth = 2.5;
      pen.strokeStyle = pen.fillStyle = i < count ? this.color.accent : "rgb(255 255 255 / 40%)";
      if (i < count) pen.fill();
      else pen.stroke();
    }
    if (count === 0) return;
    pen.font = `600 28px ${this.fonts.text}`;
    pen.textBaseline = "middle";
    pen.fillText(`[${data.names.heal}]`, x + most * (size + 10) + 6, y + size / 2);
    pen.textBaseline = "top";
  }

  private plate(pen: CanvasRenderingContext2D, x: number, y: number, width: number, height: number): void {
    pen.globalAlpha = 0.82;
    pen.fillStyle = this.color.back;
    pen.beginPath();
    pen.roundRect(x, y, width, height, 12);
    pen.fill();
    pen.globalAlpha = 1;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.marks.dispose();
    this.hand.dispose();
    this.view.dispose();
    this.shell.geometry.dispose();
    this.shell.material.dispose();
  }
}
