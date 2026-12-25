import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace } from "three";

/** The look of the shapes: hard comic edges, comic edges with a dark ink line, or soft glow. */
export type AtlasLook = "hard" | "ink" | "soft";

/** The atlas has 4 columns and 2 rows. The tile names and numbers are in `muzzleFlashes.json`. */
export const ATLAS_COLUMNS = 4;
export const ATLAS_ROWS = 2;
const TILE = 128;

type Draw = (context: CanvasRenderingContext2D, look: AtlasLook) => void;

/** A random generator with a seed, so that each atlas is the same in each session. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** A star with uneven spikes, centered on (0, 0). */
function starPath(spikes: number, outer: number, inner: number, seed: number): Path2D {
  const random = seeded(seed);
  const path = new Path2D();
  for (let i = 0; i < spikes * 2; i += 1) {
    const angle = (i / (spikes * 2)) * Math.PI * 2 + (random() - 0.5) * 0.25;
    const radius = i % 2 === 0 ? outer * (0.62 + random() * 0.38) : inner * (0.8 + random() * 0.3);
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  path.closePath();
  return path;
}

/** A flame tongue from the left edge (the muzzle) to the right edge, with a wavy outline. */
function flamePath(): Path2D {
  const path = new Path2D();
  path.moveTo(-60, 0);
  path.bezierCurveTo(-50, -26, -14, -30, 8, -18);
  path.bezierCurveTo(22, -12, 30, -22, 40, -12);
  path.bezierCurveTo(50, -6, 58, -3, 62, 0);
  path.bezierCurveTo(58, 3, 50, 6, 40, 12);
  path.bezierCurveTo(30, 22, 22, 12, 8, 18);
  path.bezierCurveTo(-14, 30, -50, 26, -60, 0);
  path.closePath();
  return path;
}

/** A cloud of a few round lumps. */
function puffPath(): Path2D {
  const random = seeded(7);
  const path = new Path2D();
  path.arc(0, 4, 30, 0, Math.PI * 2);
  for (let i = 0; i < 7; i += 1) {
    const angle = (i / 7) * Math.PI * 2 + random() * 0.4;
    const radius = 16 + random() * 8;
    const x = Math.cos(angle) * 28;
    const y = Math.sin(angle) * 24;
    path.moveTo(x + radius, y);
    path.arc(x, y, radius, 0, Math.PI * 2);
  }
  return path;
}

function twinklePath(): Path2D {
  const path = new Path2D();
  const long = 58;
  const waist = 7;
  path.moveTo(0, -long);
  path.quadraticCurveTo(waist, -waist, long, 0);
  path.quadraticCurveTo(waist, waist, 0, long);
  path.quadraticCurveTo(-waist, waist, -long, 0);
  path.quadraticCurveTo(-waist, -waist, 0, -long);
  path.closePath();
  return path;
}

/** Fills a shape for a look. White carries the color of the particle. Black stays black (ink). */
function fillShape(context: CanvasRenderingContext2D, path: Path2D, look: AtlasLook, inkWidth = 7): void {
  if (look === "soft") {
    context.save();
    context.filter = "blur(7px)";
    context.fillStyle = "rgba(255,255,255,0.55)";
    context.fill(path);
    context.filter = "blur(2px)";
    context.scale(0.72, 0.72);
    context.fillStyle = "#ffffff";
    context.fill(path);
    context.restore();
    return;
  }
  if (look === "ink") {
    context.lineJoin = "round";
    context.lineWidth = inkWidth;
    context.strokeStyle = "#000000";
    context.stroke(path);
  }
  context.fillStyle = "#ffffff";
  context.fill(path);
}

const tiles: Draw[] = [
  // 0: star A, eight thin spikes.
  (context, look) => {
    fillShape(context, starPath(8, 58, 22, 11), look);
  },
  // 1: star B, six broad spikes.
  (context, look) => {
    fillShape(context, starPath(6, 58, 28, 23), look);
  },
  // 2: flame tongue for the side view.
  (context, look) => {
    fillShape(context, flamePath(), look, 6);
  },
  // 3: smoke puff.
  (context, look) => {
    if (look === "soft") {
      context.filter = "blur(6px)";
      context.fillStyle = "rgba(255,255,255,0.9)";
      context.fill(puffPath());
      context.filter = "none";
      return;
    }
    fillShape(context, puffPath(), look, 6);
  },
  // 4: spark streak. The bright head is on the left (the direction of travel).
  (context) => {
    const gradient = context.createLinearGradient(-60, 0, 60, 0);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.25, "rgba(255,255,255,0.9)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.beginPath();
    context.ellipse(0, 0, 60, 14, 0, 0, Math.PI * 2);
    context.fill();
  },
  // 5: four-point twinkle.
  (context, look) => {
    fillShape(context, twinklePath(), look === "soft" ? "soft" : look, 5);
  },
  // 6: ring.
  (context, look) => {
    context.save();
    if (look === "soft") context.filter = "blur(4px)";
    context.lineWidth = look === "soft" ? 10 : 7;
    if (look === "ink") {
      context.strokeStyle = "#000000";
      context.lineWidth = 13;
      context.beginPath();
      context.arc(0, 0, 50, 0, Math.PI * 2);
      context.stroke();
      context.lineWidth = 7;
    }
    context.strokeStyle = "#ffffff";
    context.beginPath();
    context.arc(0, 0, 50, 0, Math.PI * 2);
    context.stroke();
    context.restore();
  },
  // 7: round glow.
  (context, look) => {
    const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 60);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(look === "soft" ? 0.2 : 0.45, "rgba(255,255,255,0.85)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.fillRect(-64, -64, 128, 128);
  },
];

const cache = new Map<AtlasLook, CanvasTexture>();

/** Draws the sprite atlas of the muzzle flashes once for each look. White shapes on a transparent ground. */
export function flashAtlas(look: AtlasLook): CanvasTexture {
  const found = cache.get(look);
  if (found) return found;
  const canvas = document.createElement("canvas");
  canvas.width = TILE * ATLAS_COLUMNS;
  canvas.height = TILE * ATLAS_ROWS;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The browser cannot draw the muzzle flash sprites (no 2D canvas).");
  tiles.forEach((draw, index) => {
    context.save();
    // three.quarks counts tiles from the top left. The texture is flipped, so row 0 is at the top of the canvas.
    context.translate((index % ATLAS_COLUMNS) * TILE + TILE / 2, Math.floor(index / ATLAS_COLUMNS) * TILE + TILE / 2);
    context.beginPath();
    context.rect(-TILE / 2, -TILE / 2, TILE, TILE);
    context.clip();
    draw(context, look);
    context.restore();
  });
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  cache.set(look, texture);
  return texture;
}
