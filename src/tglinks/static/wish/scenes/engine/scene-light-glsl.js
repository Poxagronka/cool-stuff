import { AWAY } from "./scene-away.js";
import { MOOD } from "./scene-moods.js";

// radiance in the palette of the scene. all terms go through the same
// shoulder, so the surrounding cloud can stay below the hot wire.
export const RADIANCE = `
${MOOD}
uniform vec4 uFlash, uImpact;
uniform vec4 uLine[4];

float ambientSky() {
  return min(1.54, 4.77 * uSky.x);
}

float energy(vec3 d, int i) {
  return uLine[i].w / (1.0 + (i == 0 ? 13.0 : 6.0) * dot(d, d));
}
float electric(vec3 p) {
  if (uFlash.w <= 0.0) return 0.0;
  float v = 0.0;
  for (int i = 0; i < 4; i++) v += energy(uLine[i].xyz - p, i);
  return v * uFlash.w;
}
// keep highlights continuous as the first and last flash samples pass zero
float expose(float base, float flash) {
  float knee = max(base, 0.49);
  float tail = max(0.0, base + flash - knee);
  float span = max(0.01, 0.98 - knee);
  return min(base + flash, knee) + tail * span / (span + tail);
}
float lighting(float sky, float direct, float flash) {
  return expose(0.0, ambientSky() * sky + direct * uKey.w + flash);
}
`;

// project the key onto the same moving ceiling seen by reflections
// and by the volume march. cap the reach of a grazing key.
export const SKYLIGHT = `
vec2 ceilingField(vec3 p) {
  float t = uCloud.y;
  return nz(turned(vec3(p.x * 0.26 - t * 0.0045, t * 0.003, p.z * 0.34 + 0.4)));
}
float shade(vec3 p) {
  float reach = clamp((uCell.y - p.y) / max(uKey.y, 0.16), 0.0, 1.31);
  vec2 cloud = ceilingField(p + reach * uKey.xyz);
  float veil = smoothstep(0.39, 0.70, 0.71 * cloud.r + 0.29 * cloud.g);
  float v = 1.0 - 0.36 * uCloud.x * veil;
  if (uSky.w > 0.0) {
    float x = moonLane(p.xz);
    v = mix(v, 0.44 + 1.07 * max(exp(-10.2 * x * x), 0.62 * smoothstep(0.39, 0.77, cloud.r)), uSky.w);
  }
  float fill = 0.24 * (uExposure - uKey.w);
  return (fill + uKey.w * mix(v, 1.18, uSquall.z)) * (1.0 - 0.29 * uSquall.x);
}
`;

// bilateral reconstruction. keep the original silhouette where the
// smaller buffer has no match. alpha stores remapped device depth.
export const RECEIVE = `
uniform sampler2D uLit;
uniform float uDpr, uQuality;
uniform vec4 uHero;
vec3 incoming() {
  ivec2 size = textureSize(uLit, 0);
  vec2 uv = gl_FragCoord.xy / (uHero.xy * uDpr);
  float fine = smoothstep(0.47, 0.64, uQuality);
  vec3 plain = fine < 1.0 ? texture(uLit, uv).rgb : vec3(0.0);
  if (fine <= 0.0) return plain;
  vec2 q = uv * vec2(size) - 0.5;
  float z = clamp((gl_FragCoord.z - 0.49) * 2.0, 0.0, 1.0);
  vec3 light = vec3(0.0045, 0.0, 0.0);
  float sum = 0.007;
  for (int i = 0; i < 4; i++) {
    ivec2 tap = ivec2(i % 2, i / 2);
    vec4 r = texelFetch(uLit, clamp(ivec2(floor(q)) + tap, ivec2(0), size - 1), 0);
    vec2 w = 1.0 - abs(fract(q) - vec2(tap));
    // sand lies a little behind the sheet of water that the smaller buffer holds in its place
    float gap = z - r.a;
    float weight = w.x * w.y * (1.0 - smoothstep(0.005, 0.029, max(-gap, 0.3 * gap)));
    light += r.rgb * weight;
    sum += weight;
  }
  return mix(plain, light / sum, fine);
}
`;

export const POINT_LIGHT = `
uniform sampler2D uLit;
vec3 pointLight(vec4 clip) {
  return textureLod(uLit, 0.5 + 0.5 * clip.xy / clip.w, 0.0).rgb;
}
`;

// a single overhead view feeds both the solids and the air. use the
// actual displacement function, including the reservation.
export function worldPass(common, sample = "swell(p, foam, n, back).y") {
  return `${common}${AWAY}
uniform sampler2D uCache;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 p = uBox.xy + vUv / uBox.zw;
  vec4 c = textureLod(uCache, vUv, 0.0);
  vec4 m = land(p);
  if (m.g > 0.0) {
    vec3 n;
    float foam = 0.0, back;
    float wave = ${sample};
    c.r = max(c.r, (wave - uHeights.x) / uHeights.y);
    c.b *= 0.51 + 0.49 * smoothstep(-0.15, 0.12, wave);
    c.a = max(c.a, min(1.0, foam));
  }
  // what has flown casts no shadow, and nothing around it stays darkened by it
  float gone = away(p), sea = -uHeights.x / uHeights.y;
  c.r -= gone * max(0.0, c.r - sea);
  c.ga *= 1.0 - gone;
  c.b += gone * (1.0 - c.b);
  o = c;
}`;
}
