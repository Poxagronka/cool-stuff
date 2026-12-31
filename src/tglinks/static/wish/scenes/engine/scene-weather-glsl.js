import { FLY } from "./scene-scatter.js";
import { RADIANCE } from "./scene-light-glsl.js";
import { ARCH, SAND } from "./scene-coast.js";
import { HAZE } from "./scene-impact.js";

export const SCREEN = `
uniform vec4 uHero; // viewport, height of the hero, scroll in css pixels
float skyRoom(vec2 uv) {
  float down = ((1.0 - uv.y) * uHero.y + uHero.w) / uHero.z;
  float wide = step(760.0, uHero.x);
  float right = wide * smoothstep(0.71, 0.81, uv.x);
  float title = smoothstep(0.59 + wide * 0.057, 0.726, down) * (1.0 - right);
  return (1.0 - 0.91 * title) * (1.0 - smoothstep(0.82, 1.04, down));
}
float room(vec4 clip) { return skyRoom(0.5 + 0.5 * clip.xy / clip.w); }
`;

export const FLASH = `${RADIANCE}
uniform vec2 uWind;
uniform float uRain;
`;

export const LIGHT = `${FLASH}
uniform vec3 uSquall, uCell;
`;

export const TRACES = `
uniform vec4 uTrace[3]; // point and seconds since connection
uniform vec3 uKinds, uStrength;
`;

export const SCARS = `${TRACES}
uniform vec4 uFires[2];
// fan fine faults out in sectors, then split them at different radii
float glass(vec2 p, float t) {
  float d = length(p);
  vec2 n = nz(vec3(p * 5.2, 0.62)) - 0.5;
  float a = (d > 0.00001 ? atan(p.y, p.x) : 0.0) * 1.27324 + 0.24 * n.x;
  float k = floor(a + 0.5), seed = grain(vec2(k, 0.77));
  float r = d / (0.053 + 0.086 * seed);
  float path = a - k + n.y * 0.23 + sin(17.0 * r + k) * 0.043;
  float fork = abs(path + (0.37 - r) * sign(seed - 0.5) * 0.82) + max(0.37 - r, 0.0);
  float line = min(abs(path), fork);
  return (1.0 - smoothstep(0.00035, 0.0033, line * d)) * (1.0 - smoothstep(0.62, 1.0, r))
    * smoothstep(r * 0.19, 0.12 + r * 0.19, t);
}
float weathering(float v, vec3 p, vec3 n, float sand, float bridge, out float emission) {
  emission = 0.0;
  float wet = max(uRain, uFall.x);
  for (int i = 0; i < 2; i++) {
    if (uFires[i].w <= 0.0) break;
    vec3 d = uFires[i].xyz - p;
    float r = dot(d, d);
    if (r < 0.066) emission += 0.22 * uFires[i].w * max(0.0, dot(n, d)) * inversesqrt(0.002 + r) * (1.0 - smoothstep(0.0, 0.066, r));
  }
  if (wet <= 0.0 && uKinds.x < 0.0) return v;
  // wet shelves catch a narrow streak of sky between dark seams
  vec2 rain = nz(vec3(p.x * 6.7 + p.z * 3.6, p.y * 1.7 + p.z * 4.1 + 0.065 * uTime, 0.66));
  float shine = max(0.0, dot(n, normalize(uKey.xyz * 0.51 + vec3(0.0, 0.72, 0.29))));
  v += wet * uKey.w * (0.043 + 0.22 * pow(shine, 9.0)) * smoothstep(0.37, 0.91, rain.g) * (0.61 + 0.55 * rain.r);
  for (int i = 0; i < 3; i++) {
    if (uKinds[i] < 0.0) break;
    vec4 hit = uTrace[i];
    float t = hit.w;
    vec3 q = p - hit.xyz;
    if (uKinds[i] == 2.0 && bridge > 0.0 && dot(q, q) < 0.035) {
      float edge = 0.15 + 0.85 * max(abs(n.y), smoothstep(0.48, 0.82, rain.x));
      vec2 face = q.xy + q.z * vec2(0.21, 0.83);
      float crack = glass(face, t) * (1.0 - smoothstep(0.012, 0.035, dot(q, q))) * (1.0 - smoothstep(5.5, ${HAZE[ARCH].toFixed(1)}, t));
      emission += uStrength[i] * smoothstep(0.0, 0.09, t)
        * (1.36 * crack * exp(-0.34 * t) + 0.7 * edge * exp(-115.0 * dot(q, q) - 1.8 * t));
      v *= 1.0 - 0.67 * crack;
    }
    if (uKinds[i] == 4.0 && sand > 0.0 && dot(q.xz, q.xz) < 0.021) {
      float veins = glass(q.xz, t);
      float heat = smoothstep(0.0, 0.135, t) * exp(-1.32 * max(0.0, t - 0.28));
      float mask = veins * (1.0 - smoothstep(5.0, ${HAZE[SAND].toFixed(1)}, t));
      emission += 1.1 * uStrength[i] * heat * mask;
      v = mix(v, 0.025, mask * smoothstep(0.0, 0.39, uStrength[i]));
    }
  }
  return v;
}
`;

// a negative index pins the electrode to a swaying tip, a positive
// index to a corner of the shattered mesh. no gpu readback.
export const PIN = `${FLY}
uniform float uPin;
vec3 pin(float index, vec3 hit) {
  if (uBase < 0 || index == 0.0) return vec3(0.0);
  float gas;
  if (index < 0.0) return fly(int(-index) - 1, gas);
  return burst(int(index) - 1, hit, gas);
}
`;
