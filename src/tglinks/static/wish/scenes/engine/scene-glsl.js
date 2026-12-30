// shaders of the land and the sea, with the wind, the pointer and the squall
// that move them. one light colour, every output is premultiplied.

import { COAST, SHAPE, SHORE } from "./scene-coast.js";
import { RELIEF } from "./scene-moods.js";
import { POINT_LIGHT, RECEIVE, SKYLIGHT } from "./scene-light-glsl.js";
import { LIGHT, SCARS, TRACES } from "./scene-weather-glsl.js";
import { GRAINS, SHARDS } from "./scene-landing-glsl.js";
import { DUST, FLY } from "./scene-scatter.js";

// the start of every shader, with plain white noise per pixel: an ordered
// pattern shows as ripples once the fog buffer is scaled up.
export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
float grain(vec2 f) {
  vec3 p = fract(vec3(f.xyx) * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
`;
export const NOISE = `
uniform sampler3D uNoise;
uniform float uTime;
vec2 nz(vec3 p) { return textureLod(uNoise, p, 0.0).rg; }
// keep the long faces of the noise lattice out of the plane of a cloud
vec3 turned(vec3 p) {
  p.xz = mat2(0.8, 0.6, -0.6, 0.8) * p.xz;
  p.yz = mat2(0.92, -0.392, 0.392, 0.92) * p.yz;
  p.y += 0.31 * p.x;
  return p;
}
`;
export const AIR = `${NOISE}${LIGHT}${COAST}`;

export const PLACE = `${AIR}${SKYLIGHT}`;

const STONE = `${PLACE}
const vec3 ORIGINAL = vec3(${RELIEF.join(", ")});
// preserve the seeded ridge highlights when the key moves
float relight(float tone, vec3 n, float facing) {
  float old = max(0.0, dot(n, ORIGINAL));
  return clamp(tone + 0.58 * (facing * facing - old * old), 0.024, 1.0);
}
// tilted shelves, narrow joints and a silver edge where a bed shears off
float face(vec3 p) {
  vec2 fault = nz(p * vec3(2.4, 0.73, 2.8) + 0.38);
  vec2 chip = nz(p * vec3(6.7, 3.8, 6.7));
  float joint = abs(fault.g - 0.51 + 0.084 * (chip.r - 0.5));
  float shelf = fract(16.0 * (p.y - 0.21 * p.x + 0.08 * p.z) + 0.39 * fault.r + 0.13 * chip.g);
  float cut = smoothstep(0.0, 0.10, shelf) * smoothstep(0.005, 0.052, joint);
  float lip = smoothstep(0.81, 0.99, shelf) * (0.32 + chip.r);
  return (0.23 + 0.77 * cut) * (0.31 + 0.52 * fault.r + 0.29 * chip.g + 0.74 * lip);
}
float scree(vec3 p) {
  vec2 grit = nz(p * vec3(9.3, 5.2, 8.3));
  float joint = abs(grit.g - 0.46 + 0.19 * (grit.r - 0.5));
  float fissure = 0.32 + 0.68 * smoothstep(0.0, 0.103, joint);
  return face(p * 1.73) * fissure * (0.84 + 0.41 * grit.r);
}
`;
export const VIEW = `
uniform mat4 uVP;
uniform float uVeil;
float edgeWeight(vec2 p) { return smoothstep(0.0, 1.0, 1.9 - length(p - vec2(0.2, 0.0)) * 0.55); }
`;
export const SPRITE = `
uniform float uUnit, uCoarse;
void sprite(float size, inout float a) {
  float s = size * uCoarse * uUnit * 0.0035 * 3.6 / gl_Position.w;
  // below one pixel of the screen a point loses light and not size, or it would shimmer
  float px = max(s, 1.0);
  a *= min(1.0, s / px + 0.15);
  gl_PointSize = px;
}
`;

export const LAND_VS = `${HEAD}${VIEW}${FLY}${SHARDS}
layout(location = 0) in vec4 aPos; // place, 1 at the hem of the skirt, -1 on the bridge
layout(location = 1) in vec4 aRelief;
out vec3 vRelief;
out vec3 vPos;
out float vHem, vGas;
void main() {
  vec3 p = aPos.xyz;
  float g = edgeWeight(p.xz);
  p.y = p.y * g - (1.0 - g) * 0.5 - max(aPos.w, 0.0) * float(${SHAPE.hem});
  vPos = p;
  vRelief = aRelief.xyz * 2.0 - 1.0;
  vHem = aPos.w;
  vec3 at = p + burst(gl_VertexID / 3, p, vGas);
  gl_Position = uVP * vec4(at, 1.0);
  if (uFlight >= 0.0) landShard(at, p, false, vGas);
}`;

export const LAND_FS = `${HEAD}${DUST}${STONE}${SHORE}${RECEIVE}${SCARS}
uniform int uDepthOnly;   // 1 for the fog, 2 for what hides all behind it
in vec3 vPos;
in vec3 vRelief;
in float vHem;
out vec4 o;
void main() {
  vec2 p = vPos.xz;
  vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
  float hem = 1.0 - smoothstep(0.0, 1.0, vHem);
  // a fading crest must never uncover the cut triangles of the seabed
  float cover = hem * fade(p) * smoothstep(-0.06, -0.009, vPos.y);
  if (cover < 0.004 || (vGas > 0.0 && crumbled())) discard;
  if (uDepthOnly == 2) { if (cover < 0.999) discard; o = vec4(0.0); return; }
  vec4 m = land(p);
  float b = beach(p, m), v;
  if (vHem < -1.5) n = normalize(0.83 * vRelief + 0.17 * n);
  // measure slope across sand and snow independently of mesh diagonals
  float up = n.y;
  if ((b > 0.0 || uFall.z > 0.0) && vHem == 0.0) {
    vec2 h = vec2(0.016, 0.0);
    vec3 bank = normalize(vec3(land(p - h).r - land(p + h).r, 2.0 * h.x,
                               land(p - h.yx).r - land(p + h.yx).r));
    n = normalize(mix(n, bank, smoothstep(0.0, 0.21, b)));
    up = mix(n.y, bank.y, 0.88);
    b *= smoothstep(0.46, 0.83, bank.y);
  }
  if (uDepthOnly == 1) {
    float wet = b > 0.25 && m.g > -0.29 && vHem == 0.0 ? 0.62 : 0.32;
    o = vec4(n * 0.5 + 0.5, vHem > 0.0 ? 0.0 : wet);
    return;
  }
  vec3 ray = incoming();
  float steep = 1.0 - abs(n.y), light = shade(vPos) * ray.r;
  float facing = max(0.0, dot(n, uKey.xyz));
  if (vHem < -1.5) {
    float wet = 1.0 - smoothstep(0.014, 0.048, vPos.y - m.r);
    float grit = grain(floor((vPos.xz + vPos.y * vec2(0.27, 0.84)) * 840.0));
    v = 0.018 + (0.078 + 0.65 * facing * facing) * (0.19 + 0.81 * light)
      * (1.0 - 0.48 * wet) * scree(vPos) * (0.76 + 0.46 * grit);
    if (vHem < -2.5) v *= 0.66;
  } else if (vHem < -0.5) {
    // backlight leaves only a raking plane on the front of the arch
    float rim = max(-n.y, 0.0) * (1.0 - smoothstep(0.025, 0.094, uArch.y - p.y));
    v = 0.013 + (0.026 + 0.6 * facing * facing + 0.12 * rim) * (0.16 + 0.84 * light) * face(vPos);
    v += uLift * (0.32 * rim + 0.51 * max(facing, n.y) * smoothstep(0.11, 0.24, vPos.y));
  } else {
    float tone = relight(m.a, n, facing);
    v = 0.014 + (0.46 + 0.16 * uLight.x) * tone * light;
    if (steep > 0.24) {
      float slab = (0.016 + 0.59 * (0.39 * tone + 0.61 * facing * facing) * light) * face(vPos);
      v = mix(v, slab, smoothstep(0.24, 0.63, steep));
    }
    // snow catches in ledges, leaving the steep gullies dark
    float snow = smoothstep(0.34, 0.62, vPos.y) * smoothstep(0.34, 0.89, tone);
    v += snow * (0.066 + 0.36 * facing) * (0.18 + 0.82 * light);
    v *= 0.48 + 0.52 * smoothstep(-0.005, 0.052, vPos.y);
    if (b > 0.0) {
      vec4 f = reef(p);
      vec3 w = wash(p, -m.g, b, f.r);
      vec2 ripples = nz(vec3(p.x * 2.1, m.g * 6.8, 0.46));
      float silk = 0.010 * sin(m.g * 364.0 + 11.0 * ripples.g) + 0.044 * (ripples.r - 0.5);
      float sand = (0.67 + 0.33 * m.a) * (0.035 + 0.19 * uKey.w + 0.51 * light) + silk * 0.67 + 0.035 * (grain(floor(p * 735.0)) - 0.5);
      sand *= 1.0 - 0.63 * w.y - 0.12 * w.y * (1.0 - smoothstep(0.0, 0.051, w.x + m.g));
      sand += w.z * 0.19 * ripples.g;
      v = mix(v, sand, b);
    }
  }
  v *= 1.0 - 0.38 * uFall.x;
  if (uFall.z > 0.0 && vHem <= 0.0) {
    float cap = smoothstep(0.56, 0.89, up) * smoothstep(0.005, 0.031, vPos.y);
    if (vHem == 0.0) {
      cap *= (1.0 - smoothstep(0.0, 0.18, b)) * (0.72 + 0.28 * nz(vPos * 11.0).r);
    }
    v = mix(v, 0.12 + 0.66 * uLift + 0.62 * light + 0.19 * facing * uKey.w, uFall.z * cap);
  }
  float heat;
  v = weathering(v, vPos, n, vHem == 0.0 ? b : 0.0, vHem < -0.5 && vHem > -1.5 ? 1.0 : 0.0, heat);
  float reflection = ray.b * (0.31 + 0.54 * b) * (0.42 + 0.58 * light);
  v = expose(v + reflection, heat + ray.g * (0.79 + 0.52 * v));
  v = mix(v, 0.03, step(0.001, vHem));
  o = vec4(vec3(clamp(dusty(v), 0.0, 0.94)), 1.0) * cover;
}`;

export const ROCK_VS = `${HEAD}${VIEW}${SPRITE}${STONE}${SHORE}${FLY}${POINT_LIGHT}${GRAINS}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aMeta; // tone, random, size, depth on a cut side
layout(location = 2) in vec3 aNormal;
out float vA;
void main() {
  float left = 0.0; bool lead;
  if (uFlight >= 0.0 && airborne(aPos, aMeta.y, false, left, lead)) return;
  float tag = floor(aMeta.w * 255.0 + 0.5), rnd = aMeta.y;
  float hang = tag < 252.5 ? tag / 400.0 : 0.0, g = edgeWeight(aPos.xz);
  vec3 p = aPos, o = vec3(0.0);
  p.y = p.y * g - (1.0 - g) * (0.5 - 1.1 * rnd) - hang;
  // a squall lifts dust and snow off the crests
  o += vec3(0.10, 0.035, 0.02) * (uSquall.x + uWind.x * 0.17) * step(0.93, rnd) * smoothstep(0.1, 0.5, p.y)
    * fract(uTime * 0.7 + rnd * 91.0);
  float gas;
  p += o * (0.1 + 0.9 * rnd * rnd) + fly(gl_VertexID, gas);
  gl_Position = uVP * vec4(p, 1.0);
  // the solid is a little coarser than the points, so they stand off it
  gl_Position.z -= 0.0027 * gl_Position.w;
  vec3 n = 2.0 * aNormal - 1.0;
  float lit = max(0.0, dot(n, uKey.xyz)), tone = relight(aMeta.x, n, lit);
  vec3 ray = pointLight(gl_Position);
  float light = shade(p) * mix(0.36, 1.0, ray.r);
  float a = tone * mix(light, uKey.w, step(0.001, hang)) * 1.42;
  float rim = smoothstep(0.26, 0.59, aPos.y) + 0.85 * step(254.5, tag);
  a += uLight.w * rim * aMeta.x * aMeta.x;
  a *= 1.0 - 0.31 * uFall.x;
  if (tag > 254.5) {
    a *= (0.74 + 0.54 * aMeta.x) * face(aPos);
    a += uLift * (0.13 + 0.51 * aMeta.x) * smoothstep(0.09, 0.23, aPos.y);
  }
  else if (tag > 253.5) a *= (0.82 + 0.43 * rnd) * scree(aPos);
  else if (tag > 252.5) {
    float mountain = smoothstep(0.21, 0.42, aPos.y);
    a *= mix(0.61 + 0.36 * aMeta.x, 1.29, mountain) * face(aPos);
  } else if (hang < 0.001 && sandy(aPos.xz) > 0.0) {
    vec4 m = land(aPos.xz);
    float b = beach(aPos.xz, m);
    if (b > 0.0) {
      vec4 f = reef(aPos.xz);
      vec3 w = wash(aPos.xz, -m.g, b, f.r);
      a *= mix(1.0, (1.0 - 0.64 * w.y) * smoothstep(0.0, 0.02, -m.g - w.x), b);
    }
  }
  a += 0.26 * ray.b + ray.g * (0.37 + aMeta.x);
  if (uFlash.w > 0.0 && gas > 0.0) a += 0.38 * gas * electric(p);
  a *= fade(aPos.xz) * mix(1.0, 0.77, clamp((gl_Position.w - 3.0) / 2.2, 0.0, 1.0));
  a *= 1.0 - 0.5 * gas;
  sprite(aMeta.z * 2.55 * 0.89 * (1.0 - 0.2 * gas), a);
  vA = min(1.0, a) * smoothstep(0.0, 0.25, g);
  if (left > 0.0) landPoint(aPos, aMeta.y, left, lead, vA);
}`;

export const FIR_VS = `${HEAD}${VIEW}${SPRITE}${AIR}${TRACES}${FLY}${SHARDS}
uniform bool uDepthOnly;
uniform ivec2 uTwigs;
uniform vec2 uCuts;
layout(location = 0) in vec4 aTwig;
layout(location = 1) in vec4 aRoot;
layout(location = 2) in vec4 aForm;
out vec3 vTree, vNeedle;
void main() {
  float h = aRoot.w, t = aTwig.y;
  vec2 r = mat2(aForm.x, aForm.y, -aForm.y, aForm.x) * aTwig.xz;
  float phase = 4.7 * uTime - 9.0 * aRoot.x + 3.1 * aRoot.z + 2.0 * aForm.w;
  float bow = h * (0.046 + uWind.x * (0.129 + 0.045 * sin(phase) + 0.024 * sin(1.71 * phase)));
  vec3 p = aRoot.xyz + vec3(r.x + t * (aForm.z + t * bow), t * h, r.y - 0.32 * t * t * bow);
  float heat = 0.0;
  for (int i = 0; i < 2; i++) {
    if (float(gl_InstanceID) != uCuts[i]) continue;
    float age = uTrace[i].w;
    float open = smoothstep(0.12, 0.73, age) * (1.0 - smoothstep(4.0, 5.61, age));
    float right = aTwig.w < 0.0 ? step(0.00001, aTwig.x) : step(2.0, aTwig.w);
    float hinge = h * max(0.0, t - 0.38) * open * smoothstep(0.0, 0.42, uStrength[i]);
    p.x += mix(-0.021, 0.62, right) * hinge;
    p.y -= 0.34 * right * hinge;
    p.z += 0.13 * right * hinge;
    float scar = smoothstep(0.29, 0.8, t) * (0.36 + 0.77 * max(0.0, 1.0 - length(r) * 13.0 / h));
    heat = scar * smoothstep(0.0, 0.142, age) * (1.0 - smoothstep(0.25, 5.56, age)) * uStrength[i];
  }
  float g = edgeWeight(aRoot.xz);
  p.y = p.y * g - (1.0 - g) * 0.5;
  float gas;
  int tree = gl_InstanceID * uTwigs.y;
  if (aTwig.w < 0.0) p += fly(tree + gl_VertexID - 2 * uTwigs.x, gas);
  else p += burst(tree + gl_VertexID / 3, p, gas);
  gl_Position = uVP * vec4(p, 1.0);
  if (uFlight >= 0.0) {
    float b = grain(vec2(float(gl_InstanceID), float(gl_VertexID / 3)));
    assemble(p, aRoot.xyz + vec3(0.0, 0.53 * h, 0.0), b, 1.54 + 0.18 * aForm.w + 0.20 * b - uFlight, gas);
  }
  float cover = fade(aRoot.xz);
  vNeedle = vec3(r.x * 10.0 / h, 0.44, 0.59 + r.y * 3.0 / h);
  if (uDepthOnly) { vTree = vec3(0.0, cover, 0.0); return; }
  float side = clamp(0.45 + 4.7 * dot(r, uKey.xz) / h, 0.0, 1.0);
  float light = (0.42 + 0.58 * aForm.w) * (0.26 + 0.74 * t) * (0.31 + 0.69 * side);
  light *= uKey.w;
  float mist = uLayer.z * (1.0 - smoothstep(-0.67, -0.04, p.z));
  float needle = mod(aTwig.w, 2.0);
  if (aTwig.w < 0.0) {
    gl_Position.z -= 0.00055 * gl_Position.w;
    float a = (light * 0.61 + 0.15 * uLight.w + 0.45 * heat) * g;
    a *= (1.0 - 0.5 * gas) * cover;
    sprite((0.69 + 0.28 * t) * (1.0 - 0.2 * gas), a);
    vTree = vec3(1.0, min(0.91, a), heat);
  } else {
    gl_PointSize = 1.0;
    float tone = 0.013 + (0.13 + 0.18 * needle) * light + 0.12 * uKey.w * mist;
    tone += uFall.z * smoothstep(0.09, 0.71, needle) * (0.095 + 0.53 * uLift + 0.52 * uKey.w);
    vTree = vec3(tone + 0.1 * gas, cover, heat);
  }
}`;

export const FIR_FS = `${HEAD}${RECEIVE}
uniform bool uDepthOnly;
in vec3 vTree, vNeedle;
out vec4 o;
void main() {
  if (vTree.y < 0.004) discard;
  if (uDepthOnly) { o = vec4(normalize(vNeedle) * 0.5 + 0.5, 0.1); return; }
  vec3 ray = incoming();
  float v = vTree.x * mix(0.49, 1.0, ray.r) + ray.g * 0.88 + ray.b + vTree.z;
  o = vec4(vec3(min(1.0, v)), 1.0) * vTree.y;
}`;

export const POINT_FS = `${HEAD}
in float vA;
out vec4 o;
void main() { o = vec4(vA); }`;

// water thrown up where a wave meets the rock. every drop is a real shot: a
// speed at the start, then only gravity, and it is gone when it falls back.
export const SPRAY_VS = `${HEAD}${VIEW}${SPRITE}${AIR}
uniform vec4 uSpot[48];
uniform float uMist;
out float vA;
float h(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
void main() {
  float i = float(gl_VertexID), kind = mod(i, 48.0);
  vec4 s = uSpot[int(kind)];
  vec3 b = vec3(h(i), h(i + 311.7), h(i + 743.1));
  // the same beat as the surf, and every beat has its own strength
  float along = nz(vec3(s.x * 0.6, 0.2, s.y * 0.6 + uTime * 0.01)).r;
  float beat = (uTime * 2.1 + along * 9.0) / 6.2832 - 0.25 - b.x * 0.10;
  float age = fract(beat) / (2.1 / 6.2832), power = h(floor(beat) * 7.3 + kind);
  power = (0.25 + 0.75 * power * power) * (uSea.z + 0.85 * uSquall.x);
  // drops of the big wave leave when it arrives, 1.75 s after it set out
  float hit = uSquall.y - 1.75 - 0.35 * b.x;
  if (hit > 0.0 && hit < 1.85 && b.z > 0.25) { age = hit; power = 2.2 * smoothstep(-0.7, -0.1, s.x); }
  float up = (0.20 + 0.40 * b.y * b.y) * sqrt(power) * 1.25;
  vec2 side = vec2(-s.w, s.z) * (b.z - 0.5) * 0.24 + s.zw * (0.03 + 0.10 * b.x);
  s.xy += vec2(-s.w, s.z) * (h(i + 97.3) - 0.5) * 0.10;
  vec3 p = vec3(s.x, 0.03, s.y) + vec3(side.x, 0.0, side.y) * age * sqrt(power);
  p.y += up * age - 0.36 * age * age;
  p.xz += vec2(0.18, -0.061) * age * age * (uWind.x + 0.51 * uSquall.x);
  float life = max(0.001, up / 0.36);
  if (age >= life) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    vA = 0.0;
    return;
  }
  gl_Position = uVP * vec4(p, 1.0);
  gl_Position.z -= 0.004 * gl_Position.w;
  float a = (0.65 + 0.42 * uKey.w) * power * (1.0 - smoothstep(0.55, 1.0, age / life)) * step(0.5, abs(s.z) + abs(s.w)) * fade(s.xy);
  if (uMist > 0.5) {
    gl_PointSize = (0.05 + 0.11 * age) * uUnit * (0.7 + 0.6 * b.x) * 3.6 / gl_Position.w;
    vA = min(0.125, a * 0.1) * uVeil;
  } else {
    a *= 0.42 + 0.54 * electric(p);
    sprite(0.61 + 0.73 * b.x, a);
    vA = min(1.0, a) * uVeil;
  }
}`;

export const SPRAY_FS = `${HEAD}
uniform float uMist;
in float vA;
out vec4 o;
void main() {
  if (uMist < 0.5) { o = vec4(vA); return; }
  float r = length(gl_PointCoord * 2.0 - 1.0);
  o = vec4(vA * (1.0 - smoothstep(0.0, 1.0, r)));
}`;

// motes come from the cpu in viewport pixels, each a little cube seen from its corner.
export const MOTE_VS = `${HEAD}
layout(location = 0) in vec4 aMote; // x, y, size, alpha
uniform vec2 uView;
uniform float uDpr;
out float vA;
void main() {
  gl_Position = vec4(aMote.x / uView.x * 2.0 - 1.0, 1.0 - aMote.y / uView.y * 2.0, 0.0, 1.0);
  gl_PointSize = aMote.z * uDpr;
  vA = aMote.w * 0.53;
}`;

export const CUBE_FS = `${HEAD}
in float vA;
out vec4 o;
void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float x = abs(uv.x);
  if (max(x * 1.1547, abs(uv.y) + x * 0.57735) > 1.0) discard;
  o = vec4(vec3(uv.y < -x * 0.57735 ? 1.0 : uv.x < 0.0 ? 0.62 : 0.36), 1.0) * vA;
}`;
