// depth-limited volume under the trees and the slab. upper clouds are
// independent. the lamp owns depth and clear air skips the march.
import { HEAD, AIR } from "./scene-glsl.js";
import { DRAIN, SPILL } from "./scene-air-glsl.js";
import { FLY } from "./scene-scatter.js";
import { SHALLOWS, SHALLOW_SAMPLE, shallowRay } from "./scene-shallows-glsl.js";
import { FLOOR, FOG, SHAPE } from "./scene-coast.js";
import { SHADOW } from "./scene-rays-glsl.js";
import { BEAMS } from "./scene-sky-glsl.js";
import { WAKE } from "./scene-wake-glsl.js";

// select at assembly time so the higher camera keeps its original shader
const slope = SHAPE.mistSlope;

export const FOG_FS = `${HEAD}${FLY}${AIR}${FLOOR}${SHADOW}${DRAIN}${WAKE}${slope ? SHALLOWS : SPILL}${BEAMS}
uniform mat4 uInv;
uniform vec2 uRes;
uniform vec3 uEye;
uniform vec2 uSteps; // over the valley, under it
uniform float uVeil;
uniform float uFoot; // the lowest row that is drawn
out vec4 o;

vec3 unproject(vec2 ndc, float z) {
  vec4 p = uInv * vec4(ndc, z, 1.0);
  return p.xyz / p.w;
}

vec2 valley(vec3 p, float gate, ${slope ? "vec3 rise, float strength" : "float limit, float strength, float graze"}, float stride) {
${FOG.model ? `  // for an eye this low a heap is thinner than a long step. a mean over the step does not miss
  // it. the short steps by the hand reach no farther than the map is smooth, and read it once
  vec4 mid = wake(p.xz), w = mid;
  float wide = uSeen > 0.0 ? smoothstep(0.03, 0.045, stride) : 0.0;
  if (wide > 0.0) {
    vec2 part = 0.33 * stride * normalize(p - uEye).xz;
    w = mix(mid, (wake(p.xz - part) + mid + wake(p.xz + part)) / 3.0, wide);
  }` : `  vec4 w = wake(p.xz);`}
  soft = min(0.09, 1.7 * stride * min(1.0, w.w + 8.0 * abs(w.x)));
  float up = max(w.x, 0.0) + soft;
  bool basin = !outsideBasin(p.xz), inland = basin || w.x > 0.004, shore = strength > 0.0 && p.y < (basin ? 0.174 : spillTop()) + up;
  if (!inland && !shore) return vec2(0.0);
  vec4 m = strength > 0.0 ? drainAt(p.xz) : land(p.xz);
  inland = inland && (uLayer.y > 0.0 || p.y < poolLimit(m) + up || w.x > 0.004);
  // the ground holds the fog and the top runs ahead, so a curl lies on the land and is no curtain
  vec2 gust = -w.yz * (0.35 + 0.65 * clamp((p.y - max(m.r, 0.0)) / 0.10, 0.0, 1.0));
  vec2 drift = p.xz + vec2(0.0044, -0.0052) * mix(uTime, uCloud.y, 0.7) + gust;
  vec3 frayed = vec3(drift.x, p.y - 0.6 * w.x, drift.y);
  float rag = 0.0;
${slope ? SHALLOW_SAMPLE : `  float top = m.g > 0.0 ? 0.047 + 0.027 * min(1.0, uSea.x + uSquall.x) : m.r + 0.069;
  shore = shore && m.a > 0.015 && p.y < top + 0.067 * uLayer.y + up;
  if (!inland && !shore) return vec2(0.0);
  vec2 roll = nz(turned(vec3(drift.x * 0.35, uTime * 0.0021, drift.y * 0.48)));
  vec2 low = vec2(0.0);
  if (shore) {
    rag = ragged(frayed, stride, w.w);
    low = spill(p, m, gust, roll, limit, strength, graze, w.x + 0.07 * rag);
  }
  if (!inland) return low;`}
  vec3 pool = floorAt(p.xz, roll, uLayer.y, m);
  if (!basin) pool.y = 0.0;
  // fog that was carried to a place without any stands there on the ground, as far as there is one
  float brought = smoothstep(${FOG.model ? "0.012, 0.04" : "0.004, 0.035"}, w.x);
  if (brought > 0.0) brought *= fade(p.xz);
  pool.x = mix(pool.x, max(m.r, 0.0), brought * (1.0 - smoothstep(0.0, 0.08, pool.y)));
  pool.y = max(pool.y, ${FOG.dense.toFixed(2)} * brought${FOG.model ? " * clamp(1.0 / distance(uEye.xz, p.xz), 1.0, 2.0)" : ""});
  // where the hand has swept the ground bare, no mean of a step may bring fog back. it comes
  // in with the depth of the sweep, or a thin edge far from the hand would flicker
  float left = max(0.0, pool.x + w.x - max(m.r, 0.0)), sunk = smoothstep(0.0, 0.01, -w.x), swept = mix(1.0, smoothstep(0.0, 0.035, left), sunk);
  soft = mix(soft, min(soft, 0.7 * left), sunk);
  float h = pool.x + w.x - p.y;
  if (pool.y <= 0.0 || h < -0.045 - soft - 0.09 * w.w) return low;
  if (!shore) rag = ragged(frayed, stride, w.w);
  float ripple = nz(turned(vec3(drift.x * 0.65, (p.y - 0.6 * w.x) * 1.16, drift.y * 0.83)) + (roll.g - 0.5) * 0.24).r;
  h += (ripple - 0.5) * mix(0.047, 0.032, uLayer.y) + 0.17 * rag;
  float d = smoothstep(-0.016 - soft, 0.036 + 0.022 * uLayer.y + soft, h) * pool.y * swept * (1.42 + 0.48 * ripple);
  if (d <= 0.0) return low;
  vec2 q = p.xz - uArch.xy;
  float throat = inlet(q - vec2(0.0, 0.17 * uLayer.y));
  d *= 1.0 - 0.64 * (1.0 - uLayer.y) * gate * throat;
  float lit = 1.0 - smoothstep(-0.009 - soft, 0.094 + 0.046 * uLayer.y + soft, h - 0.041 * uKey.y);
  float v = (0.19 + 0.31 * lit + 0.143 * roll.g) * uExposure;
  if (uSky.w > 0.0) {
    float x = moonLane(p.xz);
    v *= mix(1.0, 0.29 + 0.94 * exp(-10.2 * x * x), uSky.w);
  }
  // a heap shades its own foot and has a light crest, or it would be grey on the grey of the sand
  float heap = smoothstep(0.01, 0.05, w.x);
${FOG.model ? `  // on pale sand that is not enough: the side away from the light is dark, as far as there is a light
  float face = heap > 0.0 ? clamp(0.5 + 13.0 * length(uKey.xyz) * (mid.x - wake(p.xz + 0.04 * normalize(uKey.xz + 1e-3)).x), 0.0, 1.0) : 1.0;
  v *= (1.0 + 0.44 * pool.z) * mix(1.0, mix(1.35, 0.3, smoothstep(0.0, 0.9, h / (w.x + 0.02))) * (0.6 + 0.6 * face), heap);` : `  v *= (1.0 + 0.44 * pool.z) * mix(1.0, 0.5 + 1.15 * lit, heap);`}
  v *= 1.0 - 0.44 * throat * (1.0 - gate);
  float glow = (0.6 + uExposure) * (1.0 - 0.41 * uLayer.y * uExposure);
  v += throat * gate * (0.13 + 0.43 * lit) * glow * (1.0 + 0.38 * pool.z);
${FOG.model ? `  v = mix(v, min(v, ${FOG.model.toFixed(2)} * uExposure), heap); // no brighter than the lightest fog at rest
` : ""}  float dense = 19.5 * uLayer.x * d;
  // preserve the illuminated inlet where the old pool already fills the column
  float total = max(low.x, dense);
  return vec2(total, mix(low.y, v, dense / max(0.00001, total)));
}
vec2 bank(vec3 p) {
  float r = bankRadius(p.xz);
  if (r >= 2.25) return vec2(0.0);
  vec3 low = turned(vec3(p.x * 0.33 + mix(uTime, uCloud.y, 0.7) * 0.006, uTime * 0.007, p.z * 0.33));
  vec2 big = mix(nz(low), nz(low * 2.3 + 0.37), 0.36);
  float rim = 1.0 - smoothstep(0.95, 1.75, r + big.g - 0.5);
  if (rim <= 0.0) return vec2(0.0);
  vec3 q = p + mix(uTime, uCloud.y, 0.7) * vec3(0.020, 0.0, 0.012) - vec3(0.0, uTime * 0.004, 0.0);
  float n = nz(turned(q * vec3(0.42, 0.64, 0.35)) + (big.g - 0.5) * 0.117).r;
  float rel = (-0.31 + 0.30 * (big.r - 0.4) - p.y) / 0.3 + (n - 0.5) * 1.6;
  float d = smoothstep(-0.19, 1.08, rel) * smoothstep(0.19, 0.81, n - 0.16 * (1.0 - rim)) * rim;
  return vec2(2.5 * uLayer.z * d, (0.063 + 0.153 * (1.0 - n)) * uExposure);
}

void main() {
  vec2 ndc = gl_FragCoord.xy / uRes * 2.0 - 1.0;
  vec3 rd = normalize(unproject(ndc, 1.0) - uEye);
  float dy = abs(rd.y) < 1e-6 ? 1e-6 : rd.y;
  float z = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
  vec3 hit = unproject(ndc, z * 2.0 - 1.0);
  float wall = z >= 1.0 ? 1e3 : distance(uEye, hit);
  // let the bank show through the dissolving skirt without punching
  // random holes in the depth buffer at a different pixel scale
  if (z < 1.0) {
    float gap = 1.0 - fade(hit.xz) * (1.0 - smoothstep(0.04, 0.30, -hit.y));
    wall += 2.6 * gap * sqrt(gap);
  }
  // the part of the ray over the slab and a little around it
  vec2 dir = mix(rd.xz, vec2(1e-6), lessThan(abs(rd.xz), vec2(1e-6)));
  vec2 lo = (BOX_MIN - uEye.xz) / dir, hi = (BOX_MAX - uEye.xz) / dir;
  vec3 mouth = uEye + rd * ((uArch.y - uEye.z) / dir.y);
  float gate = (1.0 - smoothstep(uArch.w - 0.006, uArch.w + 0.025, mouth.y))
    * (1.0 - smoothstep(0.77 - 0.74 * uLayer.y, 1.17 + 0.31 * uLayer.y, abs(mouth.x - uArch.x) / uArch.z));
  if (gate > 0.0) gate *= 1.0 - flown(vec2(mouth.x, uArch.y)); // the light in the gate needs its stone
  if (gate > 0.0 && uBase >= 0) {
    float open;
    burst(0, vec3(0.0), open);
    gate *= 1.0 - open;
  }
  vec2 mn = min(lo, hi), mx = max(lo, hi);
  float near = max(max(mn.x, mn.y), 0.0), far = min(min(mx.x, mx.y), wall);
  float j = ${slope ? "0.5" : "mix(grain(gl_FragCoord.xy), 0.5, 0.32 * uLayer.y)"}, T = 1.0, L = 0.0;
  vec2 top = (HI + vec2(0.07 * uNear.w, 0.0) - uEye.y) / dy, bottom = (LO - uEye.y) / dy;
  vec2 start = max(vec2(near), min(top, bottom)), end = min(vec2(far), max(top, bottom));
  // the higher basin cannot start in front of its lip. a ray above the
  // near mist can skip straight to that lip or to the mist, whichever comes first.
  // the way of the ray through the round place about the hand. the steps get shorter by and by
  // towards its middle: a sudden edge would show as lines on the sand
  vec2 to = uNear.xy - uEye.xz;
  float mid = dot(to, dir) / dot(dir, dir), depth = max(0.0, 1.0 - dot(to - mid * dir, to - mid * dir) / (uNear.z * uNear.z));
  float reach = uNear.z * sqrt(depth) / length(dir), a = max(mid - reach, 0.0), b = min(mid + reach, far);
  float close = uNear.w * smoothstep(0.0, 1.0, depth) * clamp((b - a) / 0.3, 0.0, 1.0);
  float brim = spillTop() + ${FOG.high.toFixed(3)} * close;
  float room = airRoom(ndc * 0.5 + 0.5);
  if (dir.y < 0.0 && room > 0.0) {
    float lip = (BASIN_LIP - uEye.z) / dir.y;
    float first = dy < 0.0 ? min(lip, (brim - uEye.y) / dy) : lip;
    float enter = max(start.x, spillEntry(uEye, dir));
    enter = mix(enter, max(enter, first), smoothstep(0.0, 0.01, uEye.y - brim));
    start.x = mix(start.x, enter, room);
  }
  if (end.x <= start.x && end.y <= start.y) discard;
  if (end.x > start.x) {
${slope ? shallowRay(slope) : `    // centre the thin layer a little more to keep pale sand from sparkling
    float offset = mix(j, 0.5, 0.44 * room * (1.0 - uLayer.y));
    float graze = 1.0 - smoothstep(0.25, 0.39, abs(dy));
    float strength = room * (0.32 + 0.68 * smoothstep(0.07, 0.43, abs(dy)));
    // a grazing ray can see a whole tongue in front of one nearby boulder
    float high = smoothstep(0.011, 0.065, hit.y) * (1.0 - smoothstep(0.82, 1.75, distance(uEye, hit)));
    strength *= 1.0 - high * (0.34 + 0.42 * uLayer.y);`}
    float mass = 0.0, moment = 0.0, radiance = 0.0;
    // a short ray on the beach can end after just a few samples.
    // integrate the last fraction so a changing step count never pops.
    float n = uSteps.x, span = end.x - start.x;
    n -= room * max(0.0, n - ${slope ? "max(3.0, span * max(12.0, 58.0 * abs(dy)))" : "max(4.0, span * max(14.0, 76.0 * abs(dy)))"});
    // shorter steps where the hand has shaped the fog, each read near its middle: far from it
    // the mask of places shows as sand, and without a mask the steps show as lines
    a = clamp(a, start.x, end.x);
    b = clamp(b, a, end.x);
    close = uNear.w * smoothstep(0.0, 1.0, depth) * min(1.0, (b - a) / 0.3);
    n += 14.0 * close;
    float loose = mix(offset, 0.5, 0.6 * close);
    vec3 box = vec3(a - start.x, (b - a) * (1.0 + close), 1.0 + close);
    float dt = (span + box.y - (b - a)) / n;
    for (int i = 0; i < int(ceil(n)); i++) {
      if (T < 0.022) break;
      float from = paced(float(i) * dt, box), len = paced(min(n, float(i + 1)) * dt, box) - from;
      float at = from + (from + len > box.x && from < b - start.x ? loose : offset) * len;
      vec3 p = uEye + rd * (start.x + at);
      vec2 fog = valley(p, gate, ${slope ? "rise * len, room" : "abs(dy) * len, strength, graze"}, len);
      // the fog goes with its ground: over a hole its inside would show as a wall. a mean along
      // the step and across the ray, or the rim of the hole shows as steps and as an upright edge
      if (uFlown > 0.0 && fog.x > 0.0) {
        vec2 on = normalize(rd.xz), side = 0.08 * vec2(-on.y, on.x);
        on *= max(0.05, 0.38 * len);
        float stays = 1.0 - 0.25 * (flown(p.xz + on + side) + flown(p.xz + on - side) + flown(p.xz - on + side) + flown(p.xz - on - side));
        fog.x *= stays * stays * stays;
      }
      float al = 1.0 - exp(-fog.x * len);
      mass += T * al;
      moment += T * al * at;
      radiance += T * al * fog.y;
      T *= 1.0 - al;
    }
    // one shadow and one strike probe at the optical centre of the sheet
    if (mass > 0.0001) {
      vec3 probe = uEye + rd * (start.x + moment / mass);
      vec2 pass = airShadow(probe);
      pass.x = max(pass.x, smoothstep(0.0, 0.5, flown(probe.xz)));
      float hard = hardness();
      float exposure = mix(1.0, 0.15 + 0.96 * pass.x, 0.14 + 0.86 * hard);
      radiance *= mix(exposure, 0.94, 0.64 * uLayer.y);
      if (uFlash.w > 0.0) radiance = mass * expose(radiance / mass, pass.y * 0.51 * electric(probe));
      L += radiance;
    }
  }
  // the lower bank is always behind the water for an eye above sea level
  if (end.y > start.y && T > 0.022) {
    float n = uSteps.y, dt = (end.y - start.y) / n;
    for (int i = 0; i < int(ceil(n)); i++) {
      float part = min(1.0, n - float(i));
      vec3 p = uEye + rd * (start.y + (float(i) + mix(0.5, j, 0.21) * part) * dt);
      vec2 fog = bank(p);
      float rim = smoothstep(BOX_MIN.y, BOX_MIN.y + 0.35, p.z) * (1.0 - smoothstep(BOX_MAX.y - 0.38, BOX_MAX.y, p.z));
      float al = 1.0 - exp(-fog.x * dt * part * rim);
      L += T * al * fog.y;
      T *= 1.0 - al;
    }
  }
  // a beam ends as a glow in the vapour it falls into
  L += max(0.0, 1.0 - T - L) * beams(stage(ndc * 0.5 + 0.5)).x;
  o = vec4(vec3(min(L, 1.0 - T)), 1.0 - T) * (0.94 + 0.06 * uLayer.y) * uVeil
    * smoothstep(uFoot, uFoot + 0.14 * uRes.y, gl_FragCoord.y);
}`;

export const COMPOSITE_FS = `${HEAD}
uniform sampler2D uFog;
uniform vec4 uTitle;
in vec2 vUv;
out vec4 o;
void main() {
  // the last pass protects the title, even during the return stroke
  if (uTitle.y > 0.0) {
    vec2 uv = vUv * vec2(min(1.0, uTitle.y), 1.0 - max(0.0, uTitle.z));
    float a = (1.0 - smoothstep(uTitle.x, uTitle.y, uv.x)) * smoothstep(uTitle.z, uTitle.w, 1.0 - uv.y);
    o = vec4(0.88 * a);
    return;
  }
  vec4 c = texture(uFog, vUv);
  if (c.a < 0.002) discard;
  // half a grey level of noise hides the banding of a dark 8 bit gradient
  o = c + (grain(gl_FragCoord.xy) - 0.5) / 255.0;
}`;
