import { HEAD, AIR } from "./scene-glsl.js";
import { SHADOW } from "./scene-rays-glsl.js";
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
  vec3 q = vec3(p.x * 0.17 + uTime * 0.0035, p.y * 0.30 - uScroll * 0.05, uTime * 0.0045);
  q = turned(q);
  float n = fbm(q + (nz(q * 0.6).g - 0.5) * 0.2);
  float h = 1.0 - smoothstep(0.0, 0.62, vUv.y);
  float a = smoothstep(0.34, 0.72, n + 0.16 * h) * h * uAmount * (1.0 - 0.75 * push);
  a += (grain(gl_FragCoord.xy) - 0.5) / 255.0;
  o += (1.0 - v) * vec4(vec3(0.86), 1.0) * max(a, 0.0);
}`;

// projected onto the range in two winds. the higher bank casts a broken
// shadow on the fast low streaks, leaving apertures for the disc.
export const CLOUD_FS = `${HEAD}${AIR}${FBM}${SKY}${SHADOW}
uniform mat4 uVP;
uniform vec2 uRes;
uniform float uVeil;
out vec4 o;
vec2 project(vec3 p) {
  vec4 c = uVP * vec4(p, 1.0);
  return stage(c.xy / c.w * 0.5 + 0.5);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, p = stage(uv);
  float mask = skyMask(p);
  if (mask <= 0.0) discard;
  float t = uCloud.y * 0.019, shear = uCloud.z;
  float h = ceiling(p), cover = uCloud.x;
  vec2 wind = nz(turned(vec3(p.x * 0.26 - t * 0.69, h * 0.53, 0.3 + t * 0.17)));
  float base = h + 0.17 * (wind.g - 0.5);
  vec3 q = vec3(p.x * 0.37 - t, h * (0.88 + shear * 0.59), t * 0.13);
  q.y += 0.19 * wind.r + 0.087 * shear * wind.g;
  q = turned(q);
  float grit = grain(gl_FragCoord.xy) - 0.5;
  vec2 vein = nz(q * vec3(2.07, 2.68, 1.7) + 0.24);
  float fleck = nz(q * vec3(6.7, 7.3, 5.2) + 0.073 * vein.g).r;
  float n = 0.62 * nz(q).r + 0.25 * vein.r + 0.13 * fleck;
  float edge = nz(q + turned(vec3(uKey.xy * 0.062, 0.03))).r;
  float mass = n * 0.73 + wind.r * 0.27 + 0.21 * uSquall.x - 0.14 * uSquall.z;
  float bank = smoothstep(0.63, 1.1, base + 0.37 * (mass - 0.5));
  float solid = smoothstep(0.64, 0.96, mass + 0.57 * cover + 0.052 * grit - 0.25 * (1.0 - bank * mask));
  float lid = mix(solid, 1.0, smoothstep(0.86, 0.98, cover)) * bank;
  vec3 low = turned(vec3(p.x * 0.43 - 1.39 * t, 1.83 * h + 0.19 * wind.g, 0.31 + t * 0.24));
  float scud = 0.68 * nz(low).r + 0.21 * nz(low * 2.31).g + 0.11 * fleck;
  float curl = 1.0 - smoothstep(0.025, 0.19, abs(base - 0.65) + 0.094 * (0.5 - scud));
  float streak = curl * smoothstep(0.33, 0.77, scud + 0.19 * (cover - 0.5) - 0.21 * (1.0 - curl * mask));
  float a = lid + (1.0 - lid) * streak * (0.11 + 0.56 * cover);
  float lit = clamp(0.53 + 1.29 * (n - edge) + 0.13 * grit + 0.27 * (wind.g - 0.5), 0.0, 1.0);
  float v = (0.115 + 0.66 * lit) * uExposure * (0.53 + 0.55 * bank);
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
  if (uLight.y > 0.0) {
    vec2 d = p - stage(uBody.xy);
    float travel = max(0.0, -d.y);
    vec3 width = vec3(0.13, 0.22, 0.33) * travel + 0.022;
    vec3 slit = (d.x - travel * vec3(0.11, 0.65, 1.51)) / width;
    float shaft = dot(exp(-slit * slit), vec3(0.17, 0.29, 0.14)) * uLight.y;
    shaft *= smoothstep(0.0, 0.09, travel) * (1.0 - smoothstep(0.12, 0.59, length(d)));
    shaft *= (1.0 - 0.91 * a) * (0.54 + 0.65 * wind.g);
    v += uLight.y * (0.12 + 0.24 * lit) * (1.0 - bank);
    float cloud = a * (1.0 - shaft);
    a = cloud + shaft;
    v = (v * cloud + shaft) / max(0.001, a);
  }
  if (uSquall.x > 0.0) {
    vec2 d = p - project(uCell);
    a = mix(a, 0.98, uSquall.x * exp(-dot(d, d) * 6.7));
    v *= 1.0 - 0.54 * uSquall.x;
  }
  if (uFlash.w > 0.0) {
    vec2 d = (p - project(uFlash.xyz)) * vec2(1.0, 1.7);
    float glow = uFlash.w * exp(-dot(d, d) * 4.7);
    vec3 probe = uFlash.xyz + vec3(d.x, d.y / 1.7, 0.0);
    float pass = visibility(probe, uLine[2].xyz - probe, 0.09, 3 + int(2.0 * uQuality));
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
  a *= mask * uVeil * (1.0 - 0.76 * uSquall.z);
  o = vec4(vec3(min(1.0, v)), 1.0) * a;
}`;
