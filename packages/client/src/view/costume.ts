// The costume colors of players with the same character in a room (`costumes.json`). The shader dyes the clothes.
import { getCharacter } from "@kit/sim";
import { Color } from "three";
import type { MeshLambertMaterial } from "three";
import data from "@game/data/view/costumes.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };

interface Part {
  readonly area: { readonly y: readonly number[]; readonly x: number };
  readonly more: readonly (string | number)[];
  readonly less?: readonly (string | number)[];
  readonly lighter?: readonly (string | number)[];
  readonly darker?: readonly (string | number)[];
  readonly sleeve?: { readonly from: readonly number[]; readonly darker: readonly number[] };
  readonly not?: { readonly x: number; readonly below?: number; readonly above?: number };
  readonly light: number;
}

interface Wardrobe {
  readonly parts: readonly Part[];
  readonly costumes: readonly (readonly string[])[];
}

const wardrobes = data.characters as Readonly<Record<string, Wardrobe>>;

/** The face and skin variants of a character share its model, so they share its costumes. */
function wardrobeOf(character: string): Wardrobe | undefined {
  return wardrobes[getCharacter(character).model.replace("characters/", "")];
}

/** The number of costumes of a character next to its normal look. */
export function costumeCount(character: string): number {
  return wardrobeOf(character)?.costumes.length ?? data.others.length;
}

/** The main color of a costume, for the portrait of the player. Undefined: the normal look. */
export function costumeColor(character: string, costume: number | undefined): string | undefined {
  if (!costume) return undefined;
  const pick = (costume - 1) % costumeCount(character);
  return wardrobeOf(character)?.costumes[pick]![0] ?? data.others[pick];
}

const float = (value: string | number | undefined) => Number(value).toFixed(4);
const fade = (value: string, from: string | number | undefined, to: string | number | undefined) => `smoothstep(${float(from)}, ${float(to)}, ${value})`;
/** How far one channel is above the other, as a share of the brightest channel. */
const above = ([a, b]: readonly (string | number)[]) => `((cloth.${a} - cloth.${b}) / (max(cloth.r, max(cloth.g, cloth.b)) + 0.02))`;

/** The GLSL that gives the share (0 to 1) of a texel in a part of the clothes. */
function partMask({ area, more, less, lighter, darker, sleeve, not }: Part): string {
  let mask = fade(above(more), more[2], more[3]);
  if (less) mask += ` * (1.0 - ${fade(above(less), less[2], less[3])})`;
  if (lighter) mask += ` * ${fade(`cloth.${lighter[0]}`, lighter[1], lighter[2])}`;
  if (darker) mask += ` * (1.0 - ${fade(`cloth.${darker[0]}`, darker[1], darker[2])})`;
  if (not) mask += ` * (1.0 - step(abs(vRest.x), ${float(not.x)}) * step(vRest.z, 0.0) * ${not.above === undefined ? `step(vRest.y, ${float(not.below)})` : `step(${float(not.above)}, vRest.y)`})`;
  if (sleeve) mask = `max(${mask}, ${fade("abs(vRest.x)", ...(sleeve.from as [number, number]))} * (1.0 - ${fade("cloth.r", ...(sleeve.darker as [number, number]))}))`;
  return `${mask} * step(${float(area.y[0])}, vRest.y) * step(vRest.y, ${float(area.y[1])}) * step(abs(vRest.x), ${float(area.x)})`;
}

/** Changes the color of the map in the shader of a character material. `code` changes `diffuseColor`. */
function changeColor(material: MeshLambertMaterial, name: string, colors: readonly Color[], code: string, rest: boolean): void {
  const base = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer);
    colors.forEach((color, i) => (shader.uniforms[`dye${i}`] = { value: color }));
    const uniforms = colors.map((_, i) => `uniform vec3 dye${i};\n`).join("");
    if (rest) shader.vertexShader = `varying vec3 vRest;\n${shader.vertexShader}`.replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = position;");
    shader.fragmentShader = `${rest ? "varying vec3 vRest;\n" : ""}${uniforms}${shader.fragmentShader}`.replace("#include <map_fragment>", `#include <map_fragment>\n{\n${code}\n}`);
  };
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key} ${name}`;
}

/**
 * Multiplies the clothes of a character material by a tint in the shader. A texel counts as cloth when it is not
 * warm (red well above green): skin, leather and red cloth keep their color.
 * `below`: only the clothes below this height (meters in the rest pose), so hair and hats keep their color.
 */
export function tintClothes(material: MeshLambertMaterial, tint: Color, below?: number): void {
  const { warmFrom, warmTo } = look.clothTint;
  changeColor(
    material,
    below === undefined ? "clothTint" : "clothTint below",
    [tint],
    `float top = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
     float warm = (diffuseColor.r - diffuseColor.g) / (top + 0.001);
     float share = (1.0 - smoothstep(${warmFrom.toFixed(3)}, ${warmTo.toFixed(3)}, warm))${below === undefined ? "" : ` * step(vRest.y, ${float(below)})`};
     diffuseColor.rgb *= mix(vec3(1.0), dye0, share);`,
    below !== undefined,
  );
}

/** The own body colors of a character (`clothTint.characters` in look.json): one for each guard in turn, so neighbors differ. */
export function bodyTint(character: string, id: number): Color | undefined {
  const own = (look.clothTint as { readonly characters?: Readonly<Record<string, readonly string[] | undefined>> }).characters?.[character];
  return own?.length ? new Color(own[id % own.length]) : undefined;
}

/** Multiplies the color of the whole body. Black eyes stay black. */
export function tintBody(material: MeshLambertMaterial, tint: Color): void {
  changeColor(material, "bodyTint", [tint], "diffuseColor.rgb *= dye0;", false);
}

/** Puts a costume on a character material. Costume 0 is the normal look. */
export function wearCostume(material: MeshLambertMaterial, character: string, costume: number): void {
  if (costume <= 0) return;
  const wardrobe = wardrobeOf(character);
  const pick = (costume - 1) % costumeCount(character);
  if (!wardrobe) return tintClothes(material, new Color(data.others[pick]), data.othersBelow);
  const { parts, costumes } = wardrobe;
  const code = parts.map(
    (part, i) => `worn = mix(worn, dye${i} * min(light / ${float(part.light ** 2.2)}, 1.7), ${partMask(part)});`,
  );
  changeColor(
    material,
    `costume ${getCharacter(character).model}`,
    costumes[pick]!.map((color) => new Color(color)),
    `vec3 cloth = pow(diffuseColor.rgb, vec3(1.0 / 2.2));
     float light = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
     vec3 worn = diffuseColor.rgb;
     ${code.join("\n     ")}
     diffuseColor.rgb = worn;`,
    true,
  );
}
