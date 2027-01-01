import { atlas } from "./scene-air.js";

const { width, height, rows, zero, floor, ground, step, left, split } = atlas;
const MAP = `
uniform sampler2D uAirMap;
uniform vec4 uHero, uShelter;
const vec2 AIR_SIZE = vec2(${width}.0, ${height}.0);
float airRoom(vec2 uv) {
  float down = ((1.0 - uv.y) * uHero.y + uHero.w) / uHero.z;
  if (uHero.x < 760.0) return 1.0 - smoothstep(0.52, 0.72, down);
  float lower = smoothstep(uShelter.z - 0.12, uShelter.z + 0.08, down);
  return smoothstep(uShelter.x, mix(uShelter.x + 0.12, uShelter.y, lower), uv.x);
}
`;

export const RANGE = `${MAP}
uniform mat4 uInv;
uniform vec3 uEye;
uniform vec4 uAirEye;
const float DIVIDE = ${split.toFixed(5)};

float column(float x) { return clamp((x - (${left})) / ${step} + 0.5, 0.5, ${width - 1}.5); }

// the lookup plane only defines coordinates. reproject from the actual
// ridge depth before looking up the flow, including on a grazing view.
vec4 streamAt(vec2 uv, out vec2 path, out vec2 visibilityPair, out vec3 altitude) {
  float depth = textureLod(uDepth, uv, 0.0).r;
  vec4 hit = uInv * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec3 wall = hit.xyz / hit.w;
  if (wall.z >= -0.05) discard;
  vec2 slope = (wall.xy - uEye.xy) / (wall.z - uEye.z);
  vec2 xy = uEye.xy + slope * (uAirEye.w - uEye.z);
  vec4 ridge = textureLod(uAirMap, vec2(column(xy.x), ${rows}.5) / AIR_SIZE, 0.0);
  float z = ridge.r;
  vec2 q = uEye.xy + slope * (z - uEye.z);
  vec2 at = uAirEye.xy + (q - uAirEye.xy) * ((uAirEye.w - uAirEye.z) / (z - uAirEye.z));
  float h = at.y - DIVIDE;
  vec2 pixel = vec2(column(at.x), clamp(${zero}.5 + h / ${step}, 0.5, ${rows - 1}.5));
  vec4 flow = textureLod(uAirMap, pixel / AIR_SIZE, 0.0);
  vec2 bend = flow.rb;
  vec4 clip = uVP * vec4(xy + bend, uAirEye.w, 1.0);
  path = stage(clip.xy / clip.w * 0.5 + 0.5);
  visibilityPair = 1.0 - smoothstep(vec2(-0.15, 0.14), vec2(0.04, 0.39), vec2(wall.z - z));
  altitude = vec3(h, h - ridge.b, ridge.a);
  return flow;
}
`;

export const DRAIN = `${MAP}
uniform vec2 uDownhill;
uniform float uCold;
vec4 drainAt(vec2 p) {
  vec2 q = clamp((p - vec2(${atlas.x0}, ${atlas.z0})) / vec2(${atlas.w}, ${atlas.d}), 0.0, 1.0);
  vec2 pixel = q * vec2(${width - 1}.0, ${ground - 1}.0) + vec2(0.5, ${floor}.5);
  return textureLod(uAirMap, pixel / AIR_SIZE, 0.0);
}
float spillTop() { return 0.111 + 0.063 * uLayer.y; }
float waterHeight(vec2 p) {
  return readWorld(p).r;
}
`;

// the signed stream label controls coverage. billows travel through
// bounded offsets, with a shallower bend for detail crossing the wind.
export const BANKS = `
  float mask = skyWindow(p) * airRoom(uv);
  if (mask <= 0.0) discard;
  vec2 path, layers;
  vec3 altitude;
  vec4 flow = streamAt(uv, path, layers, altitude);
  if (layers.y <= 0.0) discard;
  float t = uCloud.y * 0.019, shear = uCloud.z, cover = uCloud.x;
  float h = ceiling(path), lee = max(0.0, -flow.a), pile = max(0.0, flow.a);
  vec2 wind = nz(turned(vec3(path.x * 0.32 - t * 0.64, h * 0.54, 0.3 + t * 0.17)));
  vec3 q = turned(vec3(path.x * 0.43 - t, h * (0.90 + 0.34 * shear) + 0.11, 0.25 * h + t * 0.13));
  vec2 billow = nz(q);
  // the edge towards the disc is the lit one. starlight has no disc, and no path on the water
  vec2 sunward = stage((uSky.w > 0.0 ? uMoon : uBody).xy) - p;
  sunward = uLight.z > 0.0 ? length(uKey.xyz) * sunward / (0.05 + length(sunward)) : uKey.xy;
  float edge = nz(q + turned(vec3(sunward * 0.062, 0.03))).r;
  vec2 apron = mix(p, path, 0.59);
  vec2 tuft = nz(turned(vec3(apron.x * 0.53 - 1.72 * t,
    1.91 * ceiling(apron) + 0.08, 0.31 + t * 0.24)));
  vec2 vein = billow.gr;
  float fine = smoothstep(0.47, 0.64, uQuality);
  if (fine > 0.0) {
    vec2 crosswind = mix(p, path, 0.32);
    vein = mix(vein, nz(turned(vec3(1.63 * crosswind.x - 3.65 * t,
      2.98 * ceiling(crosswind) + 0.24, 0.76 + 0.58 * t - 0.68 * crosswind.y))), fine);
  }
  float grit = grain(gl_FragCoord.xy) - 0.5;
  float n = 0.58 * billow.r + 0.19 * vein.r + 0.23 * tuft.g;
  float scud = 0.62 * tuft.r + 0.19 * tuft.g + 0.19 * vein.g;
  float mass = n * 0.73 + wind.r * 0.27 + 0.21 * uSquall.x - 0.14 * uSquall.z;
  float lift = pile * (0.43 + 0.72 * wind.r);
  float base = h + 0.18 * (wind.g - 0.5) + 0.09 * lift;
  float bank = smoothstep(0.63, 1.10, base + 0.43 * (mass - 0.5) + 0.09 * cover);
  float solid = smoothstep(0.64, 0.96, mass + 0.57 * cover + 0.052 * grit - 0.25 * (1.0 - bank * mask));
  float lid = mix(solid, 1.0, smoothstep(0.86, 0.98, cover)) * bank * layers.x;
  float fray = scud + 0.32 * (billow.g - 0.5) + (0.24 + 0.31 * shear) * (vein.r - 0.5);
  float shoulder = 1.0 - smoothstep(-0.09, 0.094, altitude.x + 0.10 * (wind.g - 0.5));
  float air = smoothstep(0.0, 0.064, abs(flow.g));
  float clear = mix(max(air, shoulder), 1.0, layers.x);
  float curl = 1.0 - smoothstep(0.025, 0.19, abs(base - 0.65) + 0.11 * (0.5 - scud));
  float streak = curl * smoothstep(0.33, 0.77, scud + 0.19 * (cover - 0.5) - 0.21 * (1.0 - curl * mask));
  float cap = 1.0 - smoothstep(0.02, 0.21, abs(flow.g) + 0.15 * (0.5 - fray));
  float collar = cap * (0.10 + 0.72 * cover) * smoothstep(0.46 - 0.27 * cover, 0.83, fray + 0.17 * lift);
  float needle = altitude.z * (1.0 - smoothstep(0.01, 0.086, abs(altitude.y - 0.04 + 0.09 * (fray - 0.5))));
  collar = mix(collar, 0.82, needle * (0.16 + 0.78 * cover) * (0.52 + 0.48 * billow.g));
  float banner = lee * (0.06 + 0.72 * shear) * smoothstep(0.38, 0.77, fray + 0.09 * tuft.g);
  float front = 1.0 - (1.0 - collar) * (1.0 - banner) * (1.0 - streak * (0.11 + 0.56 * cover));
  front *= 1.0 - 0.50 * shear * smoothstep(0.48, 0.85, 0.67 * tuft.g + 0.33 * vein.r);
  float a = lid + (1.0 - lid) * front;
  n = mix(n, scud, front * (1.0 - air) * 0.62);
  float lit = clamp(0.52 + 0.94 * (n - edge) + 0.27 * (vein.g - 0.5) + 0.13 * grit + 0.31 * (wind.g - 0.5)
    + 0.11 * (lift - shear * lee) + front * (0.16 + 0.8 * (scud - 0.5)), 0.0, 1.0);
`;

export const SPILL = `
vec2 spill(vec3 p, vec4 m, vec2 gust, vec2 roll, float limit, float strength, float graze, float lift) {
  float flood = uLayer.y, wet = smoothstep(-0.035, 0.034, m.g);
  float shear = min(1.0, uSea.w + 0.38 * uFall.w + 0.48 * uSquall.x);
  float y = m.g > 0.0 ? waterHeight(p.xz) : m.r;
  float crest = wet * smoothstep(0.004, 0.043, y);
  float gap = p.y - y + 0.73 * max(0.0, y) * wet;
  if (gap > 0.069 + 0.067 * flood + max(lift, 0.0) + soft || gap < -0.035) return vec2(0.0);

  // tongues run downhill. offshore the same wind draws them out flat.
  // only the spatial part turns with the shore or changes with a gust.
  vec2 q = p.xz - uArch.xy + gust;
  vec2 crossway = vec2(uDownhill.y, -uDownhill.x);
  vec2 drain = vec2(dot(crossway, q) * 2.55, dot(uDownhill, q) * 0.78);
  vec2 sweep = vec2(0.62 * q.x, 4.23 * (q.y + 0.082 * q.x));
  vec2 lane = mix(drain, sweep, max(wet, shear) * (1.0 - 0.74 * flood));
  lane += (roll - 0.5) * vec2(0.20, 0.25);
  lane -= vec2(0.048 * uCloud.y, 0.009 * uTime);
  vec2 fold = nz(turned(vec3(lane.x, uTime * 0.0041, lane.y)));
  float wisps = 0.62 * fold.r + 0.38 * fold.g;
  float run = max(0.0, (m.a - 0.125) * 1.143);
  float front = smoothstep(0.30, 0.78, run + 1.11 * (wisps - 0.5) + 0.68 * (roll.r - 0.5) + 0.42 * flood);
  float tear = smoothstep(0.39, 0.71, wisps + 0.12 * run);
  float smoke = smoothstep(0.53 - 0.11 * shear, 0.78, wisps + 0.15 * (roll.g - 0.5)) * (0.14 + 0.79 * run);
  float body = mix(front * (1.0 - shear * (1.0 - tear)), smoke, wet);
  // an almost level view stacks several tongues on top of one another
  float shallow = graze * (1.0 - wet);
  float dry = 24.0 * (1.0 - (0.535 - 0.145 * shear) * shallow);
  float density = mix(dry, 14.7, wet) * (uCold + 0.58 * uFall.w);
  density = mix(density * body, 4.7 + 4.0 * front, flood);
  float thick = mix(0.024 + 0.026 * front, 0.022 + 0.012 * tear, wet);
  thick *= (1.0 - 0.23 * shear) * (1.0 - (0.48 - 0.12 * shear) * shallow);
  thick = max(0.0, mix(thick, 0.063 + 0.021 * front, flood) + 0.019 * (fold.g - 0.5) + lift);
  float sunk = smoothstep(0.0, 0.01, -lift);
  float edge = 0.004 + 0.51 * limit + 0.004 * shear + mix(soft, min(soft, 0.7 * thick), sunk);
  float fill = 1.0 - smoothstep(thick - edge, thick + edge, gap);
  float wash = 1.0 - smoothstep(0.0, 0.080, abs(m.g + 0.009));
  float hold = (1.0 - 0.86 * wash * (1.0 - flood)) * (1.0 - 0.94 * crest);
  float d = density * fill * hold * mix(1.0, smoothstep(0.0, 0.012, thick), sunk) * smoothstep(0.015, 0.18 + 0.16 * flood * (roll.g - 0.5), m.a);
  d *= 1.0 - smoothstep(0.122, 0.174, p.y - max(lift, 0.0));
  // the bottom absorbs direct light on pale sand, the upper folds catch it
  float daylight = hardness();
  float shade = mix(0.53 - 0.34 * daylight + 0.24 * shear, 0.33 + 0.26 * shear, wet);
  float lum = (mix(shade, 0.43, flood) + 0.13 * wisps + (0.22 + 0.16 * wet) * (1.0 - fill)) * uExposure;
  if (uSky.w > 0.0) {
    float x = moonLane(p.xz);
    lum *= mix(1.0, 0.44 + 0.8 * exp(-10.2 * x * x), uSky.w);
  }
  return vec2(uLayer.x * d * strength, lum);
}
`;
