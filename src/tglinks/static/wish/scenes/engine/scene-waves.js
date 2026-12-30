// the sea provider. glsl is shared by the indexed water, scatter pieces and
// points, overhead light map and normal/depth pass. swell(xz, foam, normal, back)
// reads uTime in seconds and returns displacement from (x, 0, z). back is signed
// distance inside the swash. nothing here knows which coast it is on:
// a coast gives land, sandy, reef, beat, wash, acrossArch, uArch, and tide in js.
// scene-ocean.js bakes what it reads: bakeTiles(small) at any time, bakeShore(ground(land))
// when the land is there, and the page makes one Sea of both.
import { BOX, sampler, SHAPE, tide } from "./scene-coast.js";
import { OCEAN } from "./scene-ocean-glsl.js";

/** what the sea has to know of a coast */
export const ground = (land) => {
  const look = sampler(land);
  return { look: (x, z) => look(x, z, 0), box: BOX, tide: tide(land) };
};

export const WAVES = { glsl: `${OCEAN}
// where the water is the sheet that runs up the sand
float sheetAt(float sand, float g) { return smoothstep(0.1, 0.6, sand) * (1.0 - smoothstep(0.0, 0.085, g)); }

// the sea on this coast, at the resting place p
Sea water(vec2 p, out float back) {
  Sea w = sea(p);
  vec4 m = land(p);
  // the sea is spent before the slab melts into the page
  float sand = sandy(p), quiet = smoothstep(0.05, 0.9, fade(p));
  // under the arch and in the bay a crest stays below the crown
  vec2 q = p - uArch.xy;
  float inside = (1.0 - smoothstep(0.62, 1.5, abs(acrossArch(q)))) * (1.0 - smoothstep(-0.05, 0.2, q.y));
  // a small coast close to the eye has a lower swell off its rocks. on the sand it breaks as anywhere
  float calm = quiet * (1.0 - 0.66 * inside) * mix(${(SHAPE.swell ?? 1).toFixed(2)}, 1.0, smoothstep(0.4, 1.0, sand));
  w.move *= calm;
  w.slope *= calm;
  w.open *= calm;
  w.foam *= quiet * (1.0 - 0.6 * inside);
  w.fresh *= calm;
  // a trough never bares the ground, nor the ragged lower end of the cliffs
  float low = mix(-0.024, -0.083, smoothstep(0.02, 0.1, m.g));
  w.move.y = max(w.move.y, clamp(land(p + w.move.xz).r, low, -0.004) + 0.007 * quiet);
  // and at a wall a crest falls back before it climbs it
  float top = mix(0.1, 0.5, max(smoothstep(0.4, 1.0, sand), smoothstep(0.02, 0.24, m.g))), climb = max(w.move.y, 0.0) / top;
  w.move.y *= inversesqrt(1.0 + climb * climb);
  // inside of a cliff it sinks, or its last row of triangles would climb the rock
  float rock = (1.0 - smoothstep(0.0, 0.3, sand)) * (1.0 - smoothstep(-0.05, -0.016, m.g));
  w.move = mix(w.move, vec3(0.0, -0.05, 0.0), rock);
  back = 1.0;
  if (sand > 0.0 && m.g < 0.24) {
    vec4 f = reef(p);
    back = wash(p, -m.g, sand, f.r).x + m.g;
    float sheet = min(m.r, 0.26 * max(0.0, -m.g)) + 0.0045, still = sheetAt(sand, m.g);
    float lip = smoothstep(0.0, 0.025, back) * (1.0 - smoothstep(0.028, 0.08, back));
    w.move = mix(w.move, vec3(0.0, max(sheet + 0.003 * lip, w.move.y), 0.0), still);
    w.slope *= 1.0 - still;
    w.open *= 1.0 - still;
    // the sheet comes white and leaves clear
    float t = fract(beat(p));
    w.foam = mix(w.foam, max(0.9 * smoothstep(0.24, 0.8, uSea.x) * smoothstep(0.0, 0.16, t) * exp(-3.0 * t), 0.62 * f.g * min(1.0, 0.24 + uSea.x)), still);
    w.fresh *= 1.0 - still;
  }
  return w;
}

vec3 swell(vec2 p, out float foam, out vec3 n, out float back) {
  Sea w = water(p, back);
  vec4 f = seaRough(p, w.open);
  foam = max(max(w.foam, f.z), max(w.fresh, f.w));
  n = normalize(vec3(-w.slope.x - f.x, 1.0, -w.slope.y - f.y));
  return w.move;
}
` };
