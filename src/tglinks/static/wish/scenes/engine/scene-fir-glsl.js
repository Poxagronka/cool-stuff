// the firs. a struck one splits, stays open and cools until the storm is over.
import { AIR, HEAD, NOISE, SPRITE, VIEW } from "./scene-glsl.js";
import { SHARDS } from "./scene-landing-glsl.js";
import { RECEIVE } from "./scene-light-glsl.js";
import { FLY } from "./scene-scatter.js";

export const FIR_VS = `${HEAD}${VIEW}${SPRITE}${AIR}${FLY}${SHARDS}
uniform bool uDepthOnly;
uniform ivec2 uTwigs;
uniform vec2 uGrove;
uniform vec4 uCuts[4]; // tree, seconds since the strike, how split, strength
layout(location = 0) in vec4 aTwig;
layout(location = 1) in vec4 aRoot;
layout(location = 2) in vec4 aForm;
out vec3 vTree, vNeedle;
out vec4 vWood; // place in the crown, split, its light
void main() {
  float h = aRoot.w, t = aTwig.y;
  vec2 r = mat2(aForm.x, aForm.y, -aForm.y, aForm.x) * aTwig.xz;
  float phase = 4.7 * uTime - 9.0 * aRoot.x + 3.1 * aRoot.z + 2.0 * aForm.w;
  float bow = h * (0.046 + uWind.x * (0.129 + 0.045 * sin(phase) + 0.024 * sin(1.71 * phase)));
  vec3 p = aRoot.xyz + vec3(r.x + t * (aForm.z + t * bow), t * h, r.y - 0.32 * t * t * bow);
  float whole = clamp((uGrove.x - float(gl_InstanceID)) / uGrove.y, 0.0, 1.0);
  float heat = 0.0, coal = 0.0, ember = 0.0, melt = 1.0;
  for (int i = 0; i < 4; i++) {
    vec4 cut = uCuts[i];
    if (float(gl_InstanceID) != cut.x) continue;
    whole = max(whole, step(0.5, cut.z));
    float open = smoothstep(0.12, 0.73, cut.y) * step(0.5, cut.z);
    melt = smoothstep(0.0, 0.8, abs(2.0 * cut.z - 1.0));
    float right = aTwig.w < 0.0 ? step(0.00001, aTwig.x) : step(2.0, aTwig.w);
    float hinge = h * max(0.0, t - 0.38) * open * smoothstep(0.0, 0.42, cut.w);
    p.x += mix(-0.021, 0.62, right) * hinge;
    p.y -= 0.34 * right * hinge;
    p.z += 0.13 * right * hinge;
    float scar = smoothstep(0.29, 0.8, t) * (0.36 + 0.77 * max(0.0, 1.0 - length(r) * 13.0 / h));
    heat = scar * smoothstep(0.0, 0.142, cut.y) * (1.0 - smoothstep(0.25, 5.56, cut.y)) * cut.w;
    // the split wood keeps an ember that breathes in the wind
    ember = (1.0 - 0.7 * smoothstep(8.0, 15.0, cut.y)) * (0.6 + 0.2 * sin(2.3 * uTime + 11.0 * t));
    coal = open * smoothstep(0.26, 0.52, t);
  }
  // the last trees of the forest grow and sink
  if (whole < 1.0) p = mix(aRoot.xyz, p, whole);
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
  // a split fir melts into the mist
  float cover = fade(aRoot.xz) * smoothstep(-0.04, 0.07, t) * melt;
  vWood = vec4(r.x / h, t, coal, ember);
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
    a *= (1.0 - 0.5 * gas) * cover * whole * part(gl_VertexID - 3 * uTwigs.x);
    sprite((0.69 + 0.28 * t) * (1.0 - 0.2 * gas), a);
    vTree = vec3(1.0, min(0.91, a), heat);
  } else {
    gl_PointSize = 1.0;
    float tone = 0.013 + (0.13 + 0.18 * needle) * light + 0.12 * uKey.w * mist;
    tone += uFall.z * smoothstep(0.09, 0.71, needle) * (0.095 + 0.53 * uLift + 0.52 * uKey.w);
    vTree = vec3(tone * (1.0 - 0.7 * coal) + 0.1 * gas, cover, heat);
  }
}`;

export const FIR_FS = `${HEAD}${NOISE}${RECEIVE}
uniform bool uDepthOnly;
in vec3 vTree, vNeedle;
in vec4 vWood;
out vec4 o;
void main() {
  if (vTree.y < 0.004) discard;
  if (uDepthOnly) { o = vec4(normalize(vNeedle) * 0.5 + 0.5, 0.1); return; }
  vec3 ray = incoming();
  float v = vTree.x * mix(0.49, 1.0, ray.r) + ray.g * 0.88 + ray.b, heat = vTree.z;
  if (vWood.z > 0.0) {
    // long shreds of dark bark. pale wood shows only along the break, and its edge glows
    vec2 bark = nz(vec3(vWood.x * 13.0, vWood.y * 1.9, vNeedle.z * 3.1)), chip = nz(vec3(vWood.x * 31.0, vWood.y * 5.3, 0.4));
    float shred = smoothstep(0.34, 0.66, 0.6 * bark.r + 0.4 * chip.g);
    float gap = abs(vWood.x) - 0.016 * (bark.g + chip.r - 0.62);
    float wood = 1.0 - smoothstep(0.0, 0.004, gap), rim = exp(-pow(gap / 0.0045, 2.0));
    v *= mix(1.0, 0.28 + 1.15 * shred, vWood.z);
    v += vWood.z * (0.13 * wood * (0.4 + shred) + 0.75 * rim * vWood.w * smoothstep(0.35, 0.7, chip.g));
    heat *= mix(1.0, 0.25 + 1.2 * shred, vWood.z);
  }
  v += heat;
  o = vec4(vec3(min(1.0, v)), 1.0) * vTree.y;
}`;
