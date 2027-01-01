// a coast supplies these exports. x runs right, z towards the eye, sea level is y = 0.
// buildCoast(seed, small) resolves {land, mesh}. land has W, H, cell, map (rgba
// height, signed shore distance positive offshore, basin, tone) and shore.
// mesh has indexed solid and water (xyzw, w tags skirt/arch/stone/wood, solid
// relief in rgba8), rock and sea (xyz, rgba8 meta, count, rock normals),
// trees (vec4 mesh, tips, roots, forms, count), rgba8 field and 48 xz spray sites
// with outward normals. FIELD.pixels is the square field width.
// the Camera exposes update(width,height,scroll,time), project(x,y,z) -> {x,y},
// ground(px,py) -> [x,z] or null, tilt, eye, vp, inv, unit, bottom, vw, vh.
// heroHeight(vh) and CELL locate the hero and the landing in world space.
// geography(land) returns uBox, uFieldBox, uArch (x,z,radius,clearance), uBend,
// uBeach, uCell, uShelter, uDownhill and uHeights (minimum y, terrain span, canopy ceiling).
// sky(cam,land,light) returns uBody (sun), uMoon, uStage as uv and radius
// in viewport heights, plus uGlow (horizon uv). hour runs -1 to 1 from
// dawn to sunset and a little past both, lunar from the rise to the set of the moon. moon is
// its strength, dusk goes 0 to 1 through the night. uLane comes from the engine.
// the grid BOX has x0, z0, w, d. land.grit is sand coverage in bytes.
// the VAULT chunk supplies vault(worldPoint) signed clearance and crossing(point,dir)
// in world units. RAINFIELD places precipitation and clips splashes.
// the windward fir is trees.roots[0..3]. tag the right half of each crown
// with +2 on twig.w and put the tip first in tips. keep leaders at the front.
// strikeSites(mesh,land,lower) returns lists of places, indexed by the exported
// FIR, PEAK, ARCH, SEA (stack), SAND constants in that order. each site is {kind,i,p}.
// exposure(land,sea) returns the test (kind,xyz,cam,time,squallAge) of the frame and
// the wash. canStrike(cam) checks whether enough of the scene is visible.
// i is a float offset in roots or solid.pos. lower marks non-summit vertices.
// p is xyz, omitted on moving firs. origin(kind,hit,rnd) and retry(source,
// hit,attempt,rnd) return xyz above the site. sea?.height(x,z,time) is in world units.
// glsl exports are COAST (land, fade, acrossArch, moonLane), SHORE (sandy,
// beach, reef, shoreDistance, beat, wash), SKY (stage, FAN, disc, skyMask, skyWindow, ceiling)
// and FLOOR (LO, HI, BOX_MIN, BOX_MAX, BASIN_LIP, spillEntry, outsideBasin, inlet, poolLimit, floorAt, bankRadius).
// weather uses rngOf(seed) and sampler(land)(x,z,channel).
// TITLE bounds the dark under the title. a bridge with relief normals has the w tag -2.25.
// lightLane(xz) in COAST is the distance from the glitter on the sea in its widths.
// disc(uv) returns disc-relative coordinates. floorAt(xz, roll, flood, map)
// returns surface height, density and swell lighting.
// the MOVE settings give Stir its scale, hand and hover/drag radii. SHAPE
// supplies loosen with skirt drop, piece and strip limits and smoke opacity
// seen(x,z), and night: how much paler a night without a moon is, clear and overcast.
// land.shore.arch gives the x,z,crown of the gate, if present.
// tide(land) tells the baked sea which way the swell runs, how much deeper than
// drawn the ground is for it, the seconds between two breakers, a place at the
// waterline and the second at which a crest is there, in step with beat.
import { BOX, buildLand } from "./scene-land.js";
import { FIRST } from "./scene-day.js";
import { buildMesh } from "./scene-mesh.js";
import { FIELD } from "./scene-strand.js";
import { strand } from "./scene-shore.js";
import { pause } from "./scene-gl.js";

export { BOX, FIELD };
export { canStrike, exposure, strikeSites, origin, retry, FIR, PEAK, ARCH, SEA, SAND } from "./scene-sites.js";
export { Camera, heroHeight } from "./scene-camera.js";
export { rngOf } from "./scene-land.js";
export { sampler } from "./scene-mesh.js";
export { SHORE } from "./scene-shore-glsl.js";

export const RIDGE = { plane: -0.82, front: -0.46, split: 0.493 };
export const CELL = [0.05, 0.88, -0.5];

// the dark under the title of a wide page: full up to the first share of the width, gone at
// the second, and it grows between two heights of the hero
export const TITLE = [0.47, 0.78, 0.27, 0.51];

// the fog as a fluid: the plot of land it moves over (corner x z, size), the radius of the hand,
// the weight of the fog and its highest heap, half the box in which the march takes shorter steps,
// how dense the fog is that was carried to a place without any, how fast a heap creeps apart and
// what the air has lifted falls, how little the strands bend
export const FOG = { plot: [-1.55, -1, 3.2, 2.1], radius: 0.115, weight: 2.5, high: 0.1, box: 0.6, dense: 0.5, creep: 0.00588, fall: 5.35, stiff: 2.5 };
export const MOVE = { scale: 2, hand: 2, hover: 0.12, drag: 0.17 };
// the eddy of the opening: its centre and its size
export const EDDY = [0.2, 0.275, -0.08, 1];
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const SHAPE = {
  hem: 0.42, piece: 0.05, strip: 0.16, night: [1, 3.2],
  seen(x, z) {
    const near = 0.35 * Math.max(z, 0) + 0.16 * Math.max(-z, 0) ** 2;
    return smooth(-1.23, -0.6, x - near) * (1 - smooth(1.1, 1.55, x + near))
      * (1 - smooth(0.71, 1.075, z + 0.132 * (x - 0.15) ** 2));
  },
};

export async function buildCoast(seed, small, rest = pause) {
  const land = await buildLand(seed, small ? 0.0085 : 0.0055, rest);
  await pause();
  const budget = small ? { land: 60000, sea: 30000, side: 6000 } : { land: 145000, sea: 84000, side: 14000 };
  return { land, mesh: await buildMesh(land, budget, !small, rest) };
}

export function geography({ cell, W, H, shore: { arch, beach } }) {
  return {
    uBox: [BOX.x0 - cell * 0.5, BOX.z0 - cell * 0.5, 1 / (W * cell), 1 / (H * cell)],
    uFieldBox: [FIELD.x, FIELD.z, 1 / FIELD.size],
    uArch: [arch.x, arch.z, arch.a, arch.crown],
    uBend: arch.bend,
    uBeach: [beach.x, beach.half, 5.6, beach.phase],
    uShelter: [0.41, 0.54, 0.27, 0.51],
    uDownhill: [beach.slope, 1],
    uCell: CELL,
    uHeights: [-0.36, 255 / 195, 255 / 420],
  };
}

// two breakers feed one wash of the sand
export const tide = ({ shore }) => ({
  heading: [0.385, -0.923], deeper: 2.1, period: 2.8,
  at: [shore.beach.x, strand(shore, shore.beach.x)], start: -5.6 * (0.14 + 0.036 * Math.sin(shore.beach.phase)),
});

export function sky(cam, { shore: { arch } }, { hour, lunar, dusk, moon }) {
  const at = (point, scale) => {
    const { x, y } = cam.project(...point);
    return [Math.max(0.115, x / cam.vw), 1 - y / cam.vh, scale * cam.unit / cam.vh];
  };
  // both bodies climb from behind the range and go down behind it without a stop. under the
  // horizon the hour stands, and the glow walks back from the place of the sunset to that of the dawn
  const sun = (h, y = 0) => at([-0.22 - Math.min(1, h) * (0.2 + 0.3 * Math.min(1, h)), 0.793 - (h < 0 ? 0.248 : 0.21) * h * h - y, -0.83 + 0.23 * Math.max(0, h) ** 2], 0.056);
  // near the ground the disc hurries, so the land takes it while it is bright. the glow does not.
  // at the sunset itself it stands clear of the range on every seed, and from there it goes straight down
  const uBody = sun(hour, 11 * Math.max(0, Math.abs(hour) - 1) ** 2), uMoon = at([arch.x - 0.2 - 0.2 * lunar, 0.805 - 0.5 * lunar ** 2 - 0.45 * lunar ** 4, -0.65], 0.082);
  const set = sun(hour), rise = dusk ? sun(FIRST) : set;
  return {
    uBody, uMoon, uGlow: [0, 1].map((i) => { const v = set[i] + (rise[i] - set[i]) * dusk; return v + (uMoon[i] - v) * moon; }),
    uStage: at([0.13, 0, 0], 1),
  };
}

export const RAINFIELD = `
const float SKEW = 0.23;
float fallHeight(float layer) { return 1.08 + 0.69 * layer; }
vec3 drop(float x, float layer, float h, float drift, float fall) {
  x = fract(x + fall * drift / 3.78) * 3.78 - 1.71;
  return vec3(x, fallHeight(layer) * (1.0 - h) - 0.12, layer * 2.67 - 0.89 - h * SKEW);
}
vec3 flake(float x, float t, float nearEye) {
  return vec3(3.6 * x - 1.65, 1.48 - 1.71 * fract(t), 2.45 * nearEye - 0.93);
}
vec2 splashAt(vec2 uv) {
  float center = uHero.x >= 760.0 ? min(uHero.x * 0.71, 0.5 * uHero.x + 400.0) : 0.45 * uHero.x;
  uv.x = center / uHero.x + (uv.x - 0.5) * (uHero.x >= 760.0 ? 0.64 : 1.0);
  uv.y = 1.0 - (uHero.z * (0.24 + 0.67 * uv.y) - uHero.w) / uHero.y;
  return uv;
}
float splashMask(vec3 p) {
  return p.y > -0.17 && p.z > -0.11 ? fade(p.xz) : 0.0;
}
float rainMask(float x) { return 1.0 - smoothstep(0.82, 1.75, abs(x - 0.19)); }
`;

export const VAULT = `
// signed clearance at the crossing of the bridge. the piers join
// the height field, but the space under the crown must stay open.
float vault(vec3 p) {
  float z = p.z - uArch.y;
  float x = (p.x - uArch.x + uBend * z) / uArch.z;
  float lean = 0.082 + (uBend - 0.14) * 0.47;
  float above = uArch.w + 0.078 - 0.076 * (x - lean) * (x - lean);
  float under = uArch.w * (1.0 + lean * x) * sqrt(max(0.0, 1.0 - x * x));
  return max(max(abs(z + 0.062) - 0.055, abs(x) * uArch.z - uArch.z - 0.055),
             max(p.y - above, under - p.y));
}
float crossing(vec3 p, vec3 d) {
  float dz = uArch.y - 0.062 - p.z;
  if (abs(d.z) > 0.001 && dz / d.z > 0.0) return dz / d.z;
  return (uArch.w + 0.03 - p.y) / (abs(d.y) < 0.001 ? 0.001 : d.y);
}
`;

export const COAST = `
uniform vec4 uArch;
uniform vec3 uHeights;
uniform vec2 uLane;        // the water under the sun or the moon: x = uLane.x + uLane.y * z
float moonLane(vec2 p) { return p.x - uLane.x - uLane.y * p.y; }
// how far a place is from the glitter on the sea, in widths of it
float lightLane(vec2 p) {
  return moonLane(p) / (uArch.z * 0.79 + 0.24 * max(0.0, p.y - uArch.y));
}
uniform float uBend;
uniform sampler2D uMap;
uniform vec4 uBox;
vec4 land(vec2 p) { return textureLod(uMap, (p - uBox.xy) * uBox.zw, 0.0); }
float fade(vec2 p) {
  // the last possible reflection falls inside the curved front row of the mesh
  float near = 0.35 * max(p.y, 0.0) + 0.16 * min(p.y, 0.0) * min(p.y, 0.0);
  float x = p.x - 0.15;
  float z = p.y + 0.132 * x * x;
  if (z >= 1.075 || p.x - near <= -1.23 || p.x + near >= 1.55) return 0.0;
  if (z <= 0.59 && p.x - near >= -0.375 && p.x + near <= 0.92) return 1.0;
  vec2 rag = nz(vec3(p * 0.8, 0.6)) - 0.5;
  float front = 1.0 - smoothstep(0.71 + rag.g * 0.24, 1.075, z);
  return front * smoothstep(-1.23, -0.6 + rag.r * 0.45, p.x - near)
    * (1.0 - smoothstep(1.1 + rag.r * 0.36, 1.55, p.x + near));
}
float acrossArch(vec2 q) { return (q.x + q.y * uBend) / uArch.z; }
`;

export const SKY = `
uniform vec3 uBody, uMoon, uStage;
uniform vec2 uGlow;
uniform float uAspect;
in vec2 vUv;
// where the middle beam goes on the stage, the land, and the angle to the next one
const vec3 FAN = vec3(0.0, 0.0, 0.42);
vec2 stage(vec2 uv) { return (uv - uStage.xy) * vec2(uAspect, 1.0) / uStage.z; }
vec2 disc(vec2 uv) {
  vec3 body = uSky.w > 0.0 ? uMoon : uBody;
  return (uv - body.xy) * vec2(uAspect, 1.0) / body.z;
}
uniform sampler2D uDepth;
float skyWindow(vec2 p) {
  vec2 q = (p - vec2(0.06, 0.91)) / vec2(1.91, 0.86);
  return 1.0 - smoothstep(0.43, 1.0, dot(q, q));
}
float skyMask(vec2 p) { return skyWindow(p); }
float ceiling(vec2 p) { return p.y - 0.037 * p.x + 0.19 * uCloud.w; }
`;

export const FLOOR = `
const vec2 LO = vec2(-0.026, -0.80), HI = vec2(0.264, -0.18);
const vec2 BOX_MIN = vec2(-2.18, -1.55), BOX_MAX = vec2(2.4, 1.6);
const float BASIN_LIP = 0.91;
float spillEntry(vec3 eye, vec2 dir) { return (1.09 - eye.z) / dir.y; }
bool outsideBasin(vec2 p) { return p.x < -1.78 || p.x > 1.62 || p.y > BASIN_LIP; }
float inlet(vec2 q) {
  vec2 d = vec2(acrossArch(q) / 1.12, (q.y + 0.192) / 0.235);
  return exp(-dot(d, d));
}
// one water table. the leading edge falls away over the bar, with a longer
// tongue in the channel between the feet of the arch.
float poolLimit(vec4 m) { return m.b > 0.0002 ? 0.147 + 0.137 * m.b : -1.0; }
vec3 floorAt(vec2 xz, vec2 roll, float flood, vec4 m) {
  float band = 0.0;
  float depth = m.b;
  float surface = 0.067 + 0.137 * depth + (roll.r - 0.57) * 0.114;
  float spill = (1.0 - smoothstep(-0.83, -0.39, xz.x)) * smoothstep(-0.86, -0.34, xz.y - 0.72 * (xz.x + 0.82));
  surface = mix(surface, 0.021 + depth * 0.078 + (roll.r - 0.5) * 0.051, spill);
  depth *= 1.0 - 0.58 * spill;
  if (flood > 0.0) {
    vec2 q = xz - uArch.xy;
    float channel = 1.0 - smoothstep(0.47, 1.49, abs(acrossArch(q) + 0.26 * (roll.g - 0.5)));
    float pour = smoothstep(-0.49, -0.02, q.y) * channel;
    float sea = q.y - 0.094 * pour - 0.166 * (roll.g - 0.5) + 0.19 * spill;
    float field = smoothstep(-1.14, -0.79, xz.y) * (1.0 - smoothstep(0.23, 0.50, sea));
    float high = mix(uArch.w + 0.021, 0.047, smoothstep(-0.17, 0.17, sea));
    // irregular swells break up the ledge where the pool drains
    band = flood * (1.14 * roll.r + 0.92 * roll.g - 1.03);
    surface = mix(surface, high + 0.049 * band, flood);
    depth = mix(depth, max(field, depth), flood);
  }
  depth *= smoothstep(-1.57, -0.94, xz.x + (roll.g - 0.5) * 0.42) * (1.0 - smoothstep(1.18, 1.62, xz.x));
  return vec3(surface, depth, band);
}
float bankRadius(vec2 p) { return length((p - vec2(0.15, 0.0)) * vec2(0.72, 0.9)); }
`;
