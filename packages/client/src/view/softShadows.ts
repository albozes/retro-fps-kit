import { ShaderChunk } from "three";

/** Samples in the soft edge of a sun shadow. Each one is smooth over 2 x 2 texels of the shadow map. */
const SAMPLES = 16;
const FIRST = "float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;";
const LAST = ") * 0.2;";

/**
 * Changes the soft edge of the sun shadows in the shader of three.js. The original takes 5 samples and turns them at random for
 * each screen pixel. That grain stands on the screen, so the shadows flicker when the player walks. This version takes more
 * samples in a fixed pattern: the edge is smooth and stays on the floor. Call it before the first picture.
 */
export function steadyShadows(chunk = ShaderChunk.shadowmap_pars_fragment): string {
  const from = chunk.indexOf(FIRST);
  const to = chunk.indexOf(LAST, from);
  // A new version of three.js can change the text. Then look at the shader again.
  if (from < 0 || to < 0) throw new Error("The shadow shader of three.js has changed. Look at softShadows.ts.");
  return `${chunk.slice(0, from)}shadow = 0.0;
				for ( int i = 0; i < ${SAMPLES}; i ++ ) {
					shadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, ${SAMPLES}, 0.0 ) * radius, shadowCoord.z ) );
				}
				shadow /= ${SAMPLES}.0;${chunk.slice(to + LAST.length)}`;
}

ShaderChunk.shadowmap_pars_fragment = steadyShadows();
