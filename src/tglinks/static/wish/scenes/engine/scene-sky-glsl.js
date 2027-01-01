import { HEAD, AIR } from "./scene-glsl.js";
import { SHADOW } from "./scene-rays-glsl.js";
import { BANKS, RANGE } from "./scene-air-glsl.js";
import { SKY } from "./scene-coast.js";

const FBM = `
float fbm(vec3 p) {
  vec3 r = p * 2.03 + (nz(p * 1.3 + 0.5).g - 0.5) * 0.5;
  return nz(p).r * 0.56 + nz(r).r * 0.29 + nz(r * 2.07 + 0.67).r * 0.15;
}
`;

export const BACK_FS = `${HEAD}${AIR}${FBM}${SKY}
uniform vec2 uView;
uniform float uScroll, uAmount, uDawn;
float moonlight(vec2 d) {
  float r = length(d);
  float edge = max(0.012, 0.62 / (uView.y * uMoon.z));
  if (r > 6.4) return 0.0;
  float mask = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, r);
  float z = sqrt(max(0.0, 1.0 - r * r));
  vec3 normal = vec3(d, z);
  float maria = fbm(normal * 0.37 + vec3(0.57, 0.19, 0.11));
  float dust = nz(normal * 1.52).g;
  float face = 0.81 + 0.149 * z + 0.041 * d.x - 0.146 * smoothstep(0.49, 0.66, maria) + 0.061 * (dust - 0.5);
  float haze = 0.19 * exp(-0.88 * max(0.0, r - 1.0)) + 0.074 * exp(-0.087 * r * r);
  return mix(haze * (1.0 - smoothstep(4.0, 6.4, r)), face, mask);
}
uniform vec4 uStir;
out vec4 o;

float stars(vec2 p) {
  vec2 q = p * 19.0, s = floor(q);
  float a = grain(s);
  vec2 d = fract(q) - 0.16 - 0.68 * vec2(grain(s + 17.1), grain(s - 3.4));
  float r = length(d) * uView.y * uStage.z / 19.0;
  return smoothstep(0.65 - 0.45 * uLift, 1.0, a) * (1.0 - smoothstep(0.0, 0.5 + 0.91 * a + uLift, r));
}

void main() {
  vec2 local = stage(vUv);
  float mask = skyMask(local);
  float v = 0.0;
  if (mask > 0.0) {
    vec2 gap = (local - stage(uGlow)) / vec2(0.71, 0.23);
    v = uSky.x * smoothstep(0.13, 1.18, local.y) + uSky.y * exp(-dot(gap, gap));
    if (uSky.z > 0.0) v += uSky.z * stars(local);
    if (uSky.w > 0.0) v += uSky.w * moonlight(disc(vUv));
    float sun = uLight.x + uLight.y;
    if (sun > 0.0) {
      float r = length(disc(vUv));
      float core = 1.0 - smoothstep(0.73, 1.18, r);
      float bloom = exp(-0.58 * r);
      // leave headroom for the moving veil in front of a storm sun
      float clear = 0.39 * bloom + (1.0 - v) * (core + 0.52 * bloom);
      float diffuse = (1.0 - v) * (0.68 * exp(-0.74 * r * r) + 0.32 * bloom);
      v += sun * mix(clear, diffuse, uFall.w);
    }
    v = min(1.0, v) * mask * uDawn;
  }
  o = vec4(v);
  if (vUv.y > 0.62 || uAmount == 0.0) return;
  vec2 p = vec2(vUv.x * uAspect, vUv.y);
  vec2 d = p - vec2(uStir.x * uAspect, uStir.y);
  float push = uStir.z * exp(-dot(d, d) * 22.0);
  p -= d * push * 0.7;
  vec3 q = vec3(p.x * 0.17 + mix(uTime, uCloud.y, 0.7) * 0.0035, p.y * 0.30 - uScroll * 0.05, uTime * 0.0045);
  q = turned(q);
  float n = fbm(q + (nz(q * 0.6).g - 0.5) * 0.2);
  float h = 1.0 - smoothstep(0.0, 0.62, vUv.y);
  float a = smoothstep(0.34, 0.72, n + 0.16 * h) * h * uAmount * (1.0 - 0.75 * push);
  a += (grain(gl_FragCoord.xy) - 0.5) / 255.0;
  o += (1.0 - v) * vec4(vec3(0.86), 1.0) * max(a, 0.0);
}`;

// three breaks drift with the bank under the disc. each opens and closes in its own
// time, with a width and a strength of its own. returns the light and the shadow beside it.
export const BEAMS = `${SKY}
vec2 beams(vec2 p) {
  // nothing to shine through in a clear sky, no gap in a closed lid
  float broken = smoothstep(0.09, 0.40, uCloud.x) * (1.0 - smoothstep(0.70, 0.88, uCloud.x));
  float power = (0.95 * uLight.x + 1.25 * uLight.y + 0.50 * uSky.w) * broken;
  if (power <= 0.0) return vec2(0.0);
  // the rays meet in the disc and fall from it to the FAN of the coast, to both sides of that way
  vec3 body = uSky.w > 0.0 ? uMoon : uBody;
  vec2 disc = stage(body.xy), d = p - disc, axis = normalize(FAN.xy - disc);
  float fall = dot(d, axis), size = body.z / uStage.z;
  if (fall <= 0.0) return vec2(0.0);
  // and leave its face alone
  power *= smoothstep(size, 4.0 * size, length(d)) * smoothstep(0.0, 0.4, fall);
  float lean = atan(d.y * axis.x - d.x * axis.y, fall), t = 0.042 * mix(uTime, uCloud.y, 0.5);
  float dust = nz(vec3(1.5 * lean, 0.37 + 0.13 * fall, 0.2 * t)).r;
  vec2 sum = vec2(0.0);
  for (float i = 0.0; i < 3.0; i++) {
    float life = fract(t + 0.37 * i), turn = floor(t + 0.37 * i);
    vec2 own = vec2(grain(vec2(turn, 3.0 * i)), grain(vec2(turn + 9.0, 5.0 * i)));
    float on = smoothstep(0.0, 0.36, life) * (1.0 - smoothstep(0.64, 1.0, life)) * mix(0.6, 1.0, own.x);
    float x = lean - FAN.z * (i - 1.0) - 0.14 * (own.y - 0.5) - 0.2 * (life - 0.5);
    x /= mix(0.15, 0.31, own.y) * (1.0 - 0.45 * uSky.w);
    // the edge of the bank is not level
    on *= smoothstep(0.08, 0.50, fall + 0.13 * uLight.y + 0.3 * (own.x - 0.5) + 0.2 * (dust - 0.5));
    sum += on * exp(-x * x * vec2(1.0, 0.16));
  }
  sum.x *= 0.6 + 0.8 * dust;
  float light = min(1.0, sum.x), shade = min(1.0, sum.y) * (1.0 - light);
  return power * smoothstep(-0.10, 0.25, p.y) * vec2(0.72 * light, 0.55 * shade);
}
`;

// projected onto the range in two winds. the higher bank casts a broken
// shadow on the fast low streaks, leaving apertures for the disc.
export const CLOUD_FS = `${HEAD}${AIR}${FBM}${BEAMS}${SHADOW}
uniform mat4 uVP;
${RANGE}
uniform vec2 uRes;
uniform float uVeil;
out vec4 o;
vec2 project(vec3 p) {
  vec4 c = uVP * vec4(p, 1.0);
  return stage(c.xy / c.w * 0.5 + 0.5);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, p = stage(uv);
${BANKS}
  float v = (0.115 + 0.66 * lit) * uExposure * (0.53 + 0.55 * bank + 0.19 * front);
  v += uSky.y * (0.28 + 0.45 * lit) * exp(-4.2 * abs(h - 0.72));
  float sun = uLight.x + uLight.y;
  if (uSky.w + sun > 0.0) {
    vec2 d = disc(uv);
    float halo = exp(-0.095 * dot(d, d));
    // the same moving wisps cross the face and scatter light at their edges
    float veil = smoothstep(0.53, 0.97, 0.59 * scud + 0.41 * mass + 0.39 * cover);
    a += (1.0 - a) * veil * halo * smoothstep(0.0, 0.19, sun + uSky.w);
    v += halo * (1.0 - 0.78 * a) * (0.63 * sun + 0.26 * uSky.w);
    v += 0.21 * sun * exp(-0.47 * dot(d, d)) * (1.0 - veil);
  }
  v += uLight.y * (0.12 + 0.24 * lit) * (1.0 - bank);
  if (uSquall.x > 0.0) {
    vec2 d = p - project(uCell);
    a = mix(a, 0.98, uSquall.x * exp(-dot(d, d) * 6.7));
    v *= 1.0 - 0.54 * uSquall.x;
  }
  if (uFlash.w > 0.0) {
    vec2 d = (p - project(uFlash.xyz)) * vec2(1.0, 1.7);
    float glow = uFlash.w * exp(-dot(d, d) * 4.7);
    vec3 probe = uFlash.xyz + vec3(d.x, d.y / 1.7, 0.0);
    float pass = visibility(probe, uLine[2].xyz - probe, 0.09, 3.0 + 2.0 * uQuality);
    float source = exp(-dot(d, d) * (65.0 + 85.0 * (1.0 - n)));
    vec2 span = (project(uImpact.xyz) - project(uFlash.xyz)) * vec2(1.0, 1.7);
    float along = clamp(dot(d, span) / max(0.0001, dot(span, span)), 0.0, 1.0);
    float gap = length(d - span * along);
    // let the emitter fill the folds overhead. keep contrast only below the cloud.
    float shade = smoothstep(0.07, 0.29, along) * (1.0 - smoothstep(0.013, 0.22, gap));
    v = expose(v, (glow * (0.34 + 0.55 * lit) + 0.44 * electric(probe)) * (0.31 + 0.69 * pass));
    v = mix(v * (1.0 - 0.47 * shade * uFlash.w), 0.98, source * glow);
    a += (1.0 - a) * glow;
  }
  a *= mask * clear * layers.y * uVeil * (1.0 - 0.76 * uSquall.z);
  vec2 beam = beams(p) * sqrt(mask) * layers.y * uVeil * (1.0 - 0.76 * uSquall.z);
  o = vec4(vec3(min(1.0, v) * a * (1.0 - beam.y)), a + (1.0 - a) * beam.y);
  o += (1.0 - o) * beam.x * (0.72 + 0.56 * wind.g);
}`;
