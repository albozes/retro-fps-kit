// Where the speech bubble goes and how long it shows. No browser code, so a unit test can run it.
import data from "@game/data/view/people.json" with { type: "json" };

const { baseSeconds, secondsPerCharacter, marginPixels, topPixels, tailPixels, cornerPixels } = data.bubble;

interface Size {
  readonly width: number;
  readonly height: number;
}

export interface BubblePlace {
  readonly left: number;
  readonly top: number;
  /** The side of the bubble with the tail. */
  readonly tail: "down" | "left" | "right";
  /** Pixels from the left edge (tail down) or from the top edge (tail left or right) to the tail. */
  readonly tailAt: number;
}

/** A long line shows longer: time to look up, then time to read. */
export function bubbleSeconds(text: string): number {
  return baseSeconds + text.length * secondsPerCharacter;
}

const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));

/**
 * The place of the bubble. `head`: the head of the speaker in screen units, -1 to 1, x to the right and y up. The
 * bubble never leaves the screen. A head outside of the picture gives a bubble at that edge, with the tail to it.
 */
export function bubblePlace(head: { readonly x: number; readonly y: number }, screen: Size, bubble: Size, topEdge = topPixels): BubblePlace {
  const x = ((head.x + 1) / 2) * screen.width;
  const y = ((1 - head.y) / 2) * screen.height;
  const top = clamp(y - tailPixels - bubble.height, topEdge, Math.max(topEdge, screen.height - marginPixels - bubble.height));
  const rightmost = Math.max(marginPixels, screen.width - marginPixels - bubble.width);
  if (Math.abs(head.x) > 1) {
    const tail = head.x < 0 ? "left" : "right";
    return { left: tail === "left" ? marginPixels + tailPixels : rightmost - tailPixels, top, tail, tailAt: bubble.height / 2 };
  }
  // The tail stays under the head when the edge of the screen holds the bubble back.
  const left = clamp(x - bubble.width * 0.4, marginPixels, rightmost);
  return { left, top, tail: "down", tailAt: clamp(x - left, cornerPixels, bubble.width - cornerPixels) };
}

const { radiusPixels, wobblePixels, wobbleEvery, tailWidthPixels, tailBendPixels } = data.bubble.ink;

/** A fixed small number for each point, -1 to 1: the line of the same bubble does not shake from frame to frame. */
function wobble(index: number): number {
  const value = Math.sin(index * 127.1 + 11.7) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
}

/**
 * The outline of the bubble as one pen line, tail included, like the bubbles of European comics of the 1940s to 1960s:
 * almost a rectangle, soft corners, a line that is not quite straight, a short bent tail. The text box is 0, 0 to
 * `size`. It gives an SVG path.
 */
export function bubbleOutline({ width, height }: Size, tail: BubblePlace["tail"], tailAt: number): string {
  const r = Math.min(radiusPixels, height / 2, width / 2);
  let seed = 0;
  const jitter = () => wobble((seed += 1)) * wobblePixels;
  const n = (value: number) => value.toFixed(1);
  // One side from a to b. `out` is its outside direction. The tail starts at `at` along the side.
  const side = (ax: number, ay: number, bx: number, by: number, ox: number, oy: number, at?: number): string => {
    const length = Math.hypot(bx - ax, by - ay);
    const [dx, dy] = [(bx - ax) / length, (by - ay) / length];
    const line = (from: number, to: number): string => {
      const parts = Math.max(1, Math.round((to - from) / wobbleEvery));
      let path = "";
      for (let part = 1; part <= parts; part += 1) {
        const middle = from + ((to - from) * (part - 0.5)) / parts;
        const end = from + ((to - from) * part) / parts;
        const bend = jitter();
        path += `Q${n(ax + dx * middle + ox * bend)} ${n(ay + dy * middle + oy * bend)} ${n(ax + dx * end)} ${n(ay + dy * end)}`;
      }
      return path;
    };
    if (at === undefined) return line(0, length);
    const half = Math.min(tailWidthPixels / 2, length / 2);
    const middle = clamp(at, half, length - half);
    const tip = [ax + dx * middle + ox * tailPixels, ay + dy * middle + oy * tailPixels];
    const [near, far] = [middle - half, middle + half];
    // Both edges of the tail bend the same way, so it looks like one stroke of the pen.
    const bent = (along: number) => `${n(ax + dx * (along + tailBendPixels) + ox * tailPixels * 0.55)} ${n(ay + dy * (along + tailBendPixels) + oy * tailPixels * 0.55)}`;
    return `${line(0, near)}Q${bent(near + half * 0.5)} ${n(tip[0]!)} ${n(tip[1]!)}Q${bent(far - half * 0.3)} ${n(ax + dx * far)} ${n(ay + dy * far)}${line(far, length)}`;
  };
  const corner = (cx: number, cy: number, x: number, y: number) => `Q${n(cx + jitter())} ${n(cy + jitter())} ${n(x)} ${n(y)}`;
  return [
    `M${n(r)} 0`,
    side(r, 0, width - r, 0, 0, -1),
    corner(width, 0, width, r),
    side(width, r, width, height - r, 1, 0, tail === "right" ? tailAt - r : undefined),
    corner(width, height, width - r, height),
    side(width - r, height, r, height, 0, 1, tail === "down" ? width - r - tailAt : undefined),
    corner(0, height, 0, height - r),
    side(0, height - r, 0, r, -1, 0, tail === "left" ? height - r - tailAt : undefined),
    corner(0, 0, r, 0),
    "Z",
  ].join("");
}
