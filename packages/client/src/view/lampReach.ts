import { ShaderChunk } from "three";

const STEP = "pointLight = pointLights[ i ];";
const LAST = "RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );";

/**
 * A lamp gives no light past its range, but the shader of three.js computes each lamp of the scene for each pixel (24 at
 * the high quality), also in open land with no lamp in reach. This version leaves a lamp out when the pixel
 * is past its range. The picture is the same. A range of 0 means: no limit. Call it before the first picture.
 */
export function lampsInReach(chunk = ShaderChunk.lights_fragment_begin): string {
  const from = chunk.indexOf(STEP);
  const to = chunk.indexOf(LAST, from);
  // A new version of three.js can change the text. Then look at the shader again.
  if (from < 0 || to < 0) throw new Error("The lamp shader of three.js has changed. Look at lampReach.ts.");
  const end = to + LAST.length;
  return `${chunk.slice(0, from)}{
			vec3 lampWay = pointLights[ i ].position - geometryPosition;
			float lampRange = pointLights[ i ].distance;
			if ( lampRange <= 0.0 || dot( lampWay, lampWay ) < lampRange * lampRange ) {
		${chunk.slice(from, end)}
			}
		}${chunk.slice(end)}`;
}

ShaderChunk.lights_fragment_begin = lampsInReach();
