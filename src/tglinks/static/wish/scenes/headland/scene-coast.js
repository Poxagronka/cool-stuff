// headland: an arch at the water, seen from the shallows, with a beach on the right.
// the engine takes from here all it knows about the shape of this coast, and imports
// nothing past it. the contract stands at the head of the same file of the cove.
// x runs to the right, z to the viewer, the still sea is y = 0.
import { BOX, buildLand } from "./scene-land.js";
import { FIRST } from "./scene-day.js";
import { buildMesh } from "./scene-mesh.js";
import { FIELD } from "./scene-strand.js";
import { AIM, EYE, FAR, heroHeight, NEAR } from "./scene-camera.js";
import { atBeach, SAND as BEACH_SLOPE } from "./scene-shore.js";
import { pause } from "./scene-gl.js";
import { smooth } from "./scene-random.js";

export { BOX, FIELD, heroHeight };
export { Camera } from "./scene-camera.js";
export { rngOf } from "./scene-random.js";
export { sampler } from "./scene-mesh.js";
export { canStrike, exposure, strikeSites, origin, retry, FIR, PEAK, ARCH, SEA, SAND } from "./scene-sites.js";
export { SHORE } from "./scene-shore-glsl.js";

export const RIDGE = { plane: -0.82, front: -0.46, split: 0.336 };
export const CELL = [0.05, 0.60, -0.62];

// this camera stands about twice as close as the one of the cove, so what flies is half as large
// the fog as a fluid: the plot of land it moves over (corner x z, size), the radius of the hand,
// the weight of the fog and its highest heap, half the box in which the march takes shorter steps,
// how dense the fog is that was carried to a place without any, how fast a heap creeps apart and
// what the air has lifted falls, how little the strands bend. model: the sand is as pale as the
// fog, so a heap has a dark side here and no crest brighter than this share of the sky
export const FOG = { plot: [-1.25, -1, 2.6, 2.1], radius: 0.09, weight: 1, high: 0.095, box: 0.4, dense: 0.6, creep: 0.00267, fall: 0.8, stiff: 7, model: 0.8 };
export const MOVE = { scale: 0.9, hand: 2, hover: 0.12, drag: 0.17 };

// the eddy of the opening: its centre and its size. as large on the screen as over the cove
export const EDDY = [0.07, 0.205, -0.08, 0.54];

export const SHAPE = {
  hem: 0.42, piece: 0.03, strip: 0.1, swell: 0.25, night: [2.7, 2.7],
  mistSlope: BEACH_SLOPE, // the eye sees the side of the layer across sloping sand
  /** `fade` of the shaders without its noise */
  seen(x, z) {
    const d = [x - EYE[0], z - EYE[2]], side = (d[1] * ahead[0] - d[0] * ahead[1]) / Math.max(0.05, d[0] * ahead[0] + d[1] * ahead[1]);
    const left = 0.42 * smooth(0.05, 0.6, EYE[0] - x), near = 0.35 * Math.max(z, 0);
    return smooth(0.24 + left, 0.46 + 1.5 * left, Math.hypot(d[0], d[1])) * smooth(-0.56, -0.4, side)
      * smooth(-1.3, -0.6, x - near) * (1 - smooth(1.24, 1.68, x + near));
  },
};

// the clouds hang at the range, behind the arch: their place in the depth buffer
const CLOUDS = (FAR / (FAR - NEAR)) * (1 - NEAR / 1.6);

// the dark under the words on a wide page: full up to the first share of the width, gone
// at the second, and from one height of the hero to the other. ENGINE.md, point 1
export const TITLE = [0.56, 0.84, 0.58, 0.73];

const way = [AIM[0] - EYE[0], AIM[2] - EYE[2]], ahead = way.map((v) => +(v / Math.hypot(...way)).toFixed(4));

// where the discs stand, clear of the title and of the arch on every seed: the low sun
// over the left shoulder, the high one and the moon above the arch. the first is where
// the day begins
const GLOW = [0.03, 0.37, -1.0], LOW = [-0.84, 0.46, -0.69], HIGH = [-0.48, 0.69, -0.81];

export async function buildCoast(seed, small, rest = pause) {
  const land = await buildLand(seed, small ? 0.0085 : 0.0055, rest);
  await rest();
  const budget = small ? { land: 90000, sea: 20000 } : { land: 230000, sea: 50000 };
  return { land, mesh: await buildMesh(land, budget, !small, rest) };
}

export function geography({ cell, W, H, shore: { arch, beach } }) {
  return {
    uBox: [BOX.x0 - cell * 0.5, BOX.z0 - cell * 0.5, 1 / (W * cell), 1 / (H * cell)],
    uFieldBox: [FIELD.x, FIELD.z, 1 / FIELD.size],
    uArch: [arch.x, arch.z, arch.a, arch.crown],
    uBend: arch.bend,
    uBeach: [beach.x, beach.half, 5.6, beach.z],
    uAlong: [beach.tx, beach.tz],
    uShelter: [0.47, 0.78, 0.58, 0.73],
    uDownhill: [beach.tz, -beach.tx],
    uCell: CELL,
    uHeights: [-0.36, 255 / 195, 255 / 420],
  };
}

// two breakers feed one wash of the sand. `beat` is a whole number at the middle of the beach at second 0
export const tide = ({ shore }) => ({ heading: [0.5, -0.866], deeper: 2.1, period: 2.8, at: atBeach(shore, 0, 0), start: 0 });

export function sky(cam, { shore: { arch } }, { hour, lunar, dusk, moon }) {
  const { vw, vh, middle: [cx, cy] } = cam, wide = vw >= 760, hero = heroHeight(vh);
  // the sky is flat and as large as over the other coast, whatever the lens is
  const scale = wide ? Math.min(hero * 0.58, vw * 0.265) : Math.min(vw * 0.51, hero * 0.42);
  const top = cam.project(arch.x, arch.crown + 0.11, arch.z).y;
  // no disc touches the arch or leaves the page: `clear` lifts it over the crown
  const at = (point, radius, clear) => {
    const { x, y } = cam.project(...point), size = radius * scale, free = Math.min(y, y + (top - 1.35 * size - y) * clear);
    return [Math.max(0.115, x / vw), 1 - free / vh, size / vh];
  };
  // the arc of the day runs through the three places, and past the first and the last one it
  // goes on down behind the land. a phone has no room beside the arch, so there the low sun
  // stands over it too
  const sun = (h, y = 0) => at(HIGH.map((v, i) => v + (h * (LOW[i] - GLOW[i])) / 2 + h * h * ((LOW[i] + GLOW[i]) / 2 - v) - (i === 1 ? y : 0)),
    0.056, wide || h < 0 ? Math.max(0, 1 - h * h) : 1 - smooth(1, 1.15, h));
  // near the ground the disc hurries, so the land takes it while it is bright. the glow does not
  const uBody = sun(hour, 6 * Math.max(0, Math.abs(hour) - 1) ** 2);
  const uMoon = at([HIGH[0] - 0.24 * lunar, HIGH[1] - 0.62 * lunar * lunar, HIGH[2]], 0.082, 1 - smooth(0.4, 0.78, Math.abs(lunar)));
  // through the night the glow walks back to the place of the dawn
  const set = sun(hour), rise = dusk ? sun(FIRST) : set, glow = set.map((v, i) => v + (rise[i] - v) * dusk);
  return {
    uBody, uMoon, uGlow: [0, 1].map((i) => glow[i] + (uMoon[i] - glow[i]) * moon),
    uStage: [(cx + 0.3 * scale) / vw, 1 - (cy + 0.36 * scale) / vh, scale / vh],
  };
}

// rain, snow and splashes fill the view of a camera that stands low and close: the same
// number of drops falls through every distance, and none of them near the eye
export const RAINFIELD = `
const float SKEW = 0.05;
float depthOf(float layer) { return mix(2.3, 0.62, layer); }
vec3 inView(float across, float up, float d) {
  vec2 p = EYE + AHEAD * d + vec2(-AHEAD.y, AHEAD.x) * across;
  return vec3(p.x, up, p.y);
}
float fallHeight(float layer) { return 0.21 + 0.34 * depthOf(layer); }
vec3 drop(float x, float layer, float h, float drift, float fall) {
  float d = depthOf(layer), wide = 1.15 * d;
  x = fract(x + fall * drift / wide) * wide - 0.52 * d;
  return inView(x, fallHeight(layer) * (1.0 - h) - 0.03, d + h * SKEW);
}
vec3 flake(float x, float t, float nearEye) {
  float d = depthOf(nearEye);
  return inView((1.15 * x - 0.52) * d, 0.16 + 0.34 * d - (0.2 + 0.36 * d) * fract(t), d);
}
vec2 splashAt(vec2 uv) {
  bool wide = uHero.x >= 760.0;
  uv.x = wide ? 0.36 + 0.64 * uv.x : uv.x;
  uv.y = 1.0 - (uHero.z * ((wide ? 0.60 : 0.48) + 0.38 * uv.y) - uHero.w) / uHero.y;
  return uv;
}
float splashMask(vec3 p) { return p.y > -0.05 && p.z > -0.35 ? fade(p.xz) : 0.0; }
float rainMask(float x) { return 1.0 - smoothstep(1.35, 1.95, abs(x - 0.2)); }
`;

// the bridge as one thick curve: 'bridge' in scene-shore.js, without its noise
export const VAULT = `
float vault(vec3 p) {
  float z = p.z - uArch.y;
  float x = (p.x - uArch.x + uBend * z) / uArch.z;
  // the shoulders beside it are land, but thinner than a step of the ray: they belong to it
  float above = uArch.w + 0.083 - 0.2 * max(0.0, abs(x) - 1.0);
  float under = uArch.w * pow(max(0.0, 1.0 - x * x), 0.35);
  // its ends lie in the rock of the land, and its feet in moving water: both are wide and
  // soft, or each would stand in the mirror of the wet sand as a straight upright line
  float end = 0.2 * ((abs(x) - 1.0) * uArch.z - 0.13);
  float foot = (1.0 - abs(x)) * uArch.z * mix(0.25, 1.0, smoothstep(0.10, 0.24, p.y));
  return max(max(abs(z + 0.062) - 0.068, end), max(0.4 * (p.y - above), min(foot, under - p.y)));
}
float crossing(vec3 p, vec3 d) {
  float dz = uArch.y - 0.062 - p.z;
  if (abs(d.z) > 0.001 && dz / d.z > 0.0) return dz / d.z;
  return (uArch.w + 0.03 - p.y) / (abs(d.y) < 0.001 ? 0.001 : d.y);
}
`;

export const COAST = `
uniform vec4 uArch;       // x, z, half the width of the opening, its height
uniform float uBend;      // how far the opening turns from the axis
uniform sampler2D uMap;   // height, distance to the shore (sea +), fog level, tone
uniform vec4 uBox;
const vec2 EYE = vec2(${EYE[0]}, ${EYE[2]}), AHEAD = vec2(${ahead.join(", ")});
uniform vec3 uHeights;    // the lowest ground, the span of the land, the top of the forest
uniform vec2 uLane;        // the water under the sun or the moon: x = uLane.x + uLane.y * z
float moonLane(vec2 p) { return p.x - uLane.x - uLane.y * p.y; }
// the same for the glitter on the sea, in widths of it
float lightLane(vec2 p) { return moonLane(p) / (uArch.z * 0.79); }
vec4 land(vec2 p) { return textureLod(uMap, (p - uBox.xy) * uBox.zw, 0.0); }
// the sides of the slab melt into the page
float fade(vec2 p) {
  // the near corners go first, and the noise keeps the shore of the dark uneven
  float x = p.x + (nz(vec3(p * 0.8, 0.6)).r - 0.5) * 0.5, near = 0.35 * max(p.y, 0.0);
  // far to the left of the arch is only the dark of the page, and no water is spent on it
  vec2 d = p - EYE;
  float side = dot(d, vec2(-AHEAD.y, AHEAD.x)) / max(0.05, dot(d, AHEAD));
  // nothing comes close to the eye: there the page takes over, on the left sooner,
  // because the title is read there
  float left = 0.42 * smoothstep(0.05, 0.60, EYE.x - p.x);
  return smoothstep(0.24 + left, 0.46 + 1.5 * left, distance(p, EYE)) * smoothstep(-0.56, -0.40, side) * smoothstep(-1.3, -0.6, x - near) * (1.0 - smoothstep(1.24, 1.68, x + near));
}
float acrossArch(vec2 q) { return (q.x + q.y * uBend) / uArch.z; }
`;

export const SKY = `
uniform vec3 uBody, uMoon, uStage;
uniform vec2 uGlow;
uniform float uAspect;
in vec2 vUv;
// where the middle beam goes on the stage, and the angle to the next one. further left the arch hides them
const vec3 FAN = vec3(0.55, -0.1, 0.45);
vec2 stage(vec2 uv) { return (uv - uStage.xy) * vec2(uAspect, 1.0) / uStage.z; }
vec2 disc(vec2 uv) {
  vec3 body = uSky.w > 0.0 ? uMoon : uBody;
  return (uv - body.xy) * vec2(uAspect, 1.0) / body.z;
}
uniform sampler2D uDepth;
// the clouds and the beams hang at the range, and the arch stands before them. there is no
// sky where the depth pass saw something closer, one texel inside its edge
float skyWindow(vec2 p) {
  vec2 q = (p - vec2(0.06, 0.91)) / vec2(2.05, 1.02);
  return 1.0 - smoothstep(0.43, 1.0, dot(q, q));
}
float skyMask(vec2 p) {
  float mask = skyWindow(p);
  if (mask <= 0.0) return 0.0;
  // the way back from the stage: a pass may cover only a part of the screen with its vUv
  vec2 uv = uStage.xy + p * uStage.z / vec2(uAspect, 1.0), e = 1.0 / vec2(textureSize(uDepth, 0));
  float far = max(max(textureLod(uDepth, uv + e, 0.0).r, textureLod(uDepth, uv - e, 0.0).r),
    max(textureLod(uDepth, uv + vec2(e.x, -e.y), 0.0).r, textureLod(uDepth, uv + vec2(-e.x, e.y), 0.0).r));
  return far < ${CLOUDS.toFixed(5)} ? 0.0 : mask;
}
float ceiling(vec2 p) { return p.y - 0.037 * p.x + 0.19 * uCloud.w; }
`;

export const FLOOR = `
const vec2 LO = vec2(-0.03, -0.80), HI = vec2(0.24, -0.18);
const vec2 BOX_MIN = vec2(-1.55, -1.3), BOX_MAX = vec2(1.85, 1.2);
const float BASIN_LIP = 0.72;
float spillEntry(vec3 eye, vec2 dir) { return 0.22 - distance(eye.xz, EYE); }
bool outsideBasin(vec2 p) { return p.x < -1.5 || p.x > 1.8 || p.y > BASIN_LIP; }
// the range and the forest are the picture in the opening, so little vapour hangs in it
float inlet(vec2 q) {
  vec2 d = vec2(acrossArch(q) / 1.12, (q.y + 0.25) / 0.235);
  return 0.35 * exp(-dot(d, d));
}
// it lies in the hollows of the land and thins out over the sea and before the arch.
// the thickest fog covers the feet of the arch and leaves its top and the beach
float poolLimit(vec4 m) { return m.b + 0.08; }
vec3 floorAt(vec2 xz, vec2 roll, float flood, vec4 m) {
  float band = 0.0;
  float behind = 1.0 - smoothstep(0.10, 0.40, xz.y + 0.2 * (roll.g - 0.5));
  float open = max(smoothstep(0.0, 0.26, m.g), 1.0 - smoothstep(-1.15, -0.55, xz.x));
  float surface = m.b + (roll.r - 0.5) * 0.07, depth = 0.15 * behind * (1.0 - open);
  if (flood > 0.0) {
    float field = 1.0 - smoothstep(0.06, 0.60, xz.y + 0.35 * (roll.g - 0.5));
    float high = max(m.b, 0.05 + 0.09 * field);
    // long folds arrive through the arch together and stretch over the water
    float flow = smoothstep(0.24, 0.91, flood);
    if (flow > 0.0) {
      vec2 q = xz - uArch.xy;
      float lane = q.y + 0.17 * q.x - 0.025 * uTime;
      band = flow * mix(sin(25.0 * (lane - 0.31 * q.x) + 3.1 * roll.g), sin(15.7 * lane + 2.6 * roll.r), 0.21 + 0.69 * roll.g);
      high += 0.013 * band;
    }
    surface = mix(surface, high + (roll.r - 0.5) * 0.09, flood);
    depth = mix(depth, 0.17 * field, flood);
  }
  return vec3(surface, depth * smoothstep(-1.5, -0.95, xz.x) * (1.0 - smoothstep(1.4, 1.8, xz.x)), band);
}
float bankRadius(vec2 p) { return length((p - vec2(0.15, 0.0)) * vec2(0.72, 0.9)); }
`;
