// the passes of the fluid: a flow over the ground of the diorama, in x and z, in world units.
// bed: the ground, how thick the fog lies at rest, its density, what stands in the way.
// flow: velocity, curl, how much higher the push of the air lifts the top. press: pressure and
// divergence. wisp: thickness of the fog less that at rest, the way it has gone, how torn it is.
import { QUAD_VS } from "./scene-gl.js";
import { AIR, HEAD } from "./scene-glsl.js";
import { DRAIN } from "./scene-air-glsl.js";
import { SHADOW } from "./scene-rays-glsl.js";
import { AWAY } from "./scene-away.js";
import { FLOOR } from "./scene-coast.js";

export const LIFE = 17; // seconds after the last move of the hand
export const SHOVES = 6; // passes at most: no more than two fifths of a cell may leave by one side in one

const PLOT = `
uniform vec4 uPlot;  // the corner of the map and its size
in vec2 vUv;
out vec4 o;
`;

// what lies there before anybody comes
const BED = `${HEAD}${AIR}${FLOOR}${SHADOW}${DRAIN}${PLOT}
void main() {
  vec2 p = uPlot.xy + vUv * uPlot.zw;
  vec4 m = drainAt(p);
  float gone = away(p), g = max(m.r, 0.0) * (1.0 - gone);
  vec3 pool = outsideBasin(p) ? vec3(0.0) : floorAt(p, vec2(0.5), uLayer.y, m);
  float top = pool.y > 0.01 ? pool.x : 0.0;
  float rest = max(max(0.0, top - g) * smoothstep(0.0, 0.08, pool.y), 0.05 * smoothstep(0.02, 0.2, m.a));
  // the feet of the arch, and the land that stands above the fog
  float solid = max(step(vault(vec3(p.x, 0.05, p.y)), 0.0), smoothstep(-0.02, 0.03, g - max(top, 0.08) + 0.01));
  o = vec4(g, rest, pool.y, solid * (1.0 - gone));
}`;

const BASE = `${HEAD}${PLOT}
uniform sampler2D uBed, uDraft, uPress, uWisp;
uniform vec4 uPath;  // where the hand was and where it is
uniform vec4 uDrive; // its speed in the fog, its radius, seconds of this pass
uniform vec4 uGrip;  // how firmly the body stands in the flow, the speed it has just lost, its way so far
uniform vec4 uHeavy; // the weight of the fog, its highest heap, the wind

vec2 here() { return uPlot.xy + vUv * uPlot.zw; }
// from the way of the hand in this frame, in radii of it. far away when there is none
float away(vec2 p) {
  vec2 d = p - uPath.xy, way = uPath.zw - uPath.xy;
  return uDrive.z > 0.0 ? length(d - way * clamp(dot(d, way) / max(dot(way, way), 1e-9), 0.0, 1.0)) / uDrive.z : 1e3;
}
vec4 at(sampler2D map, vec2 uv) { return textureLod(map, uv, 0.0); }
// catmull-rom in five reads: a curl survives hundreds of these, and not of plain ones
vec4 crisp(sampler2D map, vec2 uv) {
  vec2 size = vec2(textureSize(map, 0)), p = uv * size, c = floor(p - 0.5) + 0.5, f = p - c;
  vec2 a = f * (-0.5 + f * (1.0 - 0.5 * f)), d = f * f * (-0.5 + 0.5 * f);
  vec2 b = 1.0 + f * f * (-2.5 + 1.5 * f), e = f * (0.5 + f * (2.0 - 1.5 * f)), m = b + e;
  vec2 lo = (c - 1.0) / size, hi = (c + 2.0) / size, mid = (c + e / m) / size;
  vec4 s = at(map, vec2(mid.x, lo.y)) * m.x * a.y + at(map, vec2(lo.x, mid.y)) * a.x * m.y
    + at(map, mid) * m.x * m.y + at(map, vec2(hi.x, mid.y)) * d.x * m.y + at(map, vec2(mid.x, hi.y)) * m.x * d.y;
  return s / (m.x * a.y + a.x * m.y + m.x * m.y + d.x * m.y + m.x * d.y);
}
`;
const NEAR = map => `
  vec2 h = 1.0 / vec2(textureSize(${map}, 0)), cell = uPlot.zw * h;
  vec4 e = at(${map}, vUv + vec2(h.x, 0.0)), w = at(${map}, vUv - vec2(h.x, 0.0));
  vec4 n = at(${map}, vUv + vec2(0.0, h.y)), s = at(${map}, vUv - vec2(0.0, h.y));`;

// the optical centre of the fog at rest on the ray of the pointer: the fog that the eye points
// at. a rock, a fir or the arch in front ends the ray. gives its distance and the light it takes
const PICK = `${BASE}
uniform sampler2D uDepth;
uniform mat4 uInv;
uniform vec3 uEye;
uniform vec2 uAim;
uniform vec3 uLayer;
vec3 world(float z) { vec4 p = uInv * vec4(uAim, z, 1.0); return p.xyz / p.w; }
void main() {
  vec3 rd = normalize(world(1.0) - uEye);
  float z = at(uDepth, uAim * 0.5 + 0.5).r, wall = z < 1.0 ? distance(uEye, world(z * 2.0 - 1.0)) : 9.0;
  float T = 1.0, sum = 0.0, moment = 0.0;
  // counted in whole numbers: the rehearsal has no camera, and a wall that is no number ends nothing
  for (int i = 0; i < 288; i++) {
    float t = 0.25 + 0.02 * float(i);
    if (t > wall) break;
    vec3 p = uEye + rd * t;
    vec2 uv = (p.xz - uPlot.xy) / uPlot.zw;
    if (any(greaterThan(abs(uv - 0.5), vec2(0.5)))) continue;
    vec4 bed = at(uBed, uv);
    float high = p.y - bed.r;
    float pool = 32.4 * bed.b * smoothstep(-0.016, 0.043, bed.g - high);
    float sheet = 4.5 * smoothstep(0.0, 0.04, bed.g) * (1.0 - smoothstep(0.03, 0.055, high));
    float a = T * (1.0 - exp(-uLayer.x * max(pool, sheet) * 0.02));
    sum += a;
    moment += a * t;
    T -= a;
  }
  o = vec4(moment / max(sum, 1e-4), sum, 0.0, 1.0);
}`;

// the ground has flown off and the thickness of the fog has not changed. it stood against stone
// that is gone now, so it slumps into the hole from all sides. uPress is the bed of the last frame
const SINK = `${HEAD}${AWAY}${PLOT}
uniform sampler2D uBed, uPress, uWisp;
uniform float uSlump; // how much of the way it goes in this frame
void main() {
  vec2 h = 4.0 / vec2(textureSize(uWisp, 0));
  float sum = 0.0, all = 1e-4;
  for (int i = 0; i < 9; i++) {
    vec2 uv = vUv + h * vec2(float(i % 3) - 1.0, float(i / 3) - 1.0);
    vec4 old = textureLod(uPress, uv, 0.0);
    sum += (old.g + textureLod(uWisp, uv, 0.0).x) * (1.0 - old.a);
    all += 1.0 - old.a;
  }
  o = textureLod(uWisp, vUv, 0.0);
  vec4 old = textureLod(uPress, vUv, 0.0);
  // inside a stone there never was any fog, and nobody could see that the bed has some there
  float gone = away(uPlot.xy + vUv * uPlot.zw), thick = (old.g + o.x) * (1.0 - old.a * smoothstep(0.0, 0.05, gone));
  o.x = mix(thick, sum / all, gone * uSlump) - textureLod(uBed, vUv, 0.0).g;
}`;

// carried by itself, its small eddies kept turning, and the hand as a solid body in it
const MOVE = `${BASE}
void main() {${NEAR("uDraft")}
  float dt = uDrive.w, r = max(uDrive.z, 1e-3);
  vec4 bed = at(uBed, vUv), old = at(uDraft, vUv);
  vec2 from = vUv - (old.xy + uHeavy.zw) * dt / uPlot.zw, p = here(), v = crisp(uDraft, from).xy;
  float curl = at(uDraft, from).z;
  vec2 rim = vec2(abs(e.z) - abs(w.z), abs(n.z) - abs(s.z));
  v += vec2(rim.y, -rim.x) / (length(rim) + 0.4) * curl * cell.x * 1.1 * dt;
  v += 2.5 * dt * (e.xy + w.xy + n.xy + s.xy - 4.0 * old.xy);
  // the ground holds a thin layer
  v *= exp(-(0.28 + 0.0006 / max(bed.g * bed.g, 4e-4)) * dt);
  // the air that the body pushed goes on for a moment when it stops
  vec2 ahead = (p - uPath.zw) / r - 1.3 * uGrip.yz / max(length(uGrip.yz), 1e-4);
  v += 1.1 * uGrip.yz * exp(-dot(ahead, ahead) * 1.7);
  // no hand is a disc: a round one leaves a round hole in the heart of its eddy
  vec2 side = p - uPath.zw;
  float round = atan(side.y, side.x), rough = 1.0 + 0.13 * sin(3.0 * round + 1.7 * uGrip.w) + 0.09 * sin(5.0 * round - 2.3 * uGrip.w);
  float body = 1.0 - smoothstep(-1.5, 1.5, (away(p) - rough) * uDrive.z / cell.x);
  v += (uDrive.xy - uHeavy.zw - v) * body * (1.0 - exp(-34.0 * uGrip.x * dt));
  vec2 edge = smoothstep(vec2(0.0), vec2(0.05), min(vUv, 1.0 - vUv));
  o = vec4(clamp(v, -5.0, 5.0) * edge.x * edge.y * (1.0 - bed.a), 0.0, old.w);
}`;

const GAP = `${BASE}
void main() {${NEAR("uDraft")}
  o = vec4(at(uPress, vUv).r, 0.5 * ((e.x - w.x) / cell.x + (n.y - s.y) / cell.y), 0.0, 1.0);
}`;

// two steps of jacobi at once: on so small a grid a pass costs more than its reads
const PRESS = `${BASE}
vec2 near(ivec2 c, int x, int y) { return texelFetch(uPress, clamp(c + ivec2(x, y), ivec2(0), textureSize(uPress, 0) - 1), 0).rg; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 m = near(c, 0, 0), sides = near(c, 1, 0) + near(c, -1, 0) + near(c, 0, 1) + near(c, 0, -1);
  float far = near(c, 2, 0).r + near(c, -2, 0).r + near(c, 0, 2).r + near(c, 0, -2).r;
  float corners = near(c, 1, 1).r + near(c, -1, 1).r + near(c, 1, -1).r + near(c, -1, -1).r;
  float cell = uPlot.z / float(textureSize(uPress, 0).x);
  o = vec4((4.0 * m.r + 2.0 * corners + far - cell * cell * (sides.g + 4.0 * m.g)) / 16.0, m.g, 0.0, 1.0);
}`;

// the lid that the solver puts on the fog becomes its height: a heap ahead of the body and a
// dimple in the eye of an eddy, only where somebody stirs
const FREE = `${BASE}
void main() {${NEAR("uDraft")}
  vec2 x = vec2(h.x, 0.0), y = vec2(0.0, h.y);
  vec2 slope = 0.5 * vec2(at(uPress, vUv + x).r - at(uPress, vUv - x).r, at(uPress, vUv + y).r - at(uPress, vUv - y).r) / cell;
  vec4 old = at(uDraft, vUv), bed = at(uBed, vUv);
  float far = away(here()), stirred = min(1.0, max(1.5 * at(uWisp, vUv).w, exp(-0.25 * far * far)));
  float want = stirred * clamp(at(uPress, vUv).r / (uDrive.w * uHeavy.x), -0.75 * bed.g, 0.6 * uHeavy.y);
  o = vec4((old.xy - slope) * (1.0 - bed.a), 0.5 * ((e.y - w.y) / cell.x - (n.x - s.x) / cell.y), mix(old.w, want, 1.0 - exp(-10.0 * uDrive.w)));
}`;

const WISP = `${BASE}
void main() {
  float dt = uDrive.w;
  vec4 flow = at(uDraft, vUv), bed = at(uBed, vUv);
  vec4 q = crisp(uWisp, vUv - (flow.xy + uHeavy.zw) * dt / uPlot.zw);
  // the whole layer is carried. the map holds only what is not as at rest, so rest stays rest
  q.x = (q.x + at(uBed, vUv - flow.xy * dt / uPlot.zw).g - bed.g) * exp(-dt / 14.0);
  q.yz = (q.yz + flow.xy * dt) * exp(-dt / 4.0);
  float turning = smoothstep(0.4, 3.0, abs(flow.z)), body = 1.0 - smoothstep(0.55, 1.05, away(here()));
  float torn = max(0.8 * turning, body * min(1.0, length(uDrive.xy) / max(2.2 * uDrive.z, 1e-3)));
  q.w += max(0.0, torn - q.w) * (1.0 - exp(-3.0 * dt)) - q.w * dt / 6.0;
  o = clamp(q, vec4(-bed.g, -2.0, -2.0, 0.0), vec4(0.14, 2.0, 2.0, 1.0));
}`;

// the body shoves fog ahead of it and to its sides, and what is heaped creeps back down its
// own slope. what leaves one cell comes into the next, so no fog is lost
const HEAP = `${BASE}
vec2 shove(vec2 p) {
  float speed = length(uDrive.xy), r = max(uDrive.z, 1e-3);
  if (speed < 1e-3) return vec2(0.0);
  vec2 e = uDrive.xy / speed, t = vec2(-e.y, e.x), way = uPath.zw - uPath.xy, d = p - uPath.xy;
  d -= way * clamp(dot(d, way) / max(dot(way, way), 1e-9), 0.0, 1.0);
  return speed * exp(-0.9 * dot(d, d) / (r * r)) * (0.6 * e + 0.42 * t * dot(d, t) / r);
}
// over the side between a and b
float over(ivec2 a, ivec2 b, float s, float cell) {
  ivec2 most = textureSize(uWisp, 0) - 1;
  a = clamp(a, ivec2(0), most);
  b = clamp(b, ivec2(0), most);
  vec4 A = texelFetch(uBed, a, 0), B = texelFetch(uBed, b, 0);
  float qa = texelFetch(uWisp, a, 0).x, qb = texelFetch(uWisp, b, 0).x, c = clamp(s, -0.4, 0.4);
  float creep = min(0.2, 0.011 * max(0.004, 0.5 * (A.g + qa + B.g + qb)) * uDrive.w / (cell * cell)
    // fog does not stand as a wall: what is steeper than one to one slumps at once
    + 8.0 * uDrive.w * smoothstep(0.6, 1.3, abs(max(qa, 0.0) - max(qb, 0.0)) / cell));
  return (c * max(0.0, c > 0.0 ? A.g + qa : B.g + qb) + creep * (qa - qb)) * (1.0 - A.a) * (1.0 - B.a);
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), x = ivec2(1, 0), y = ivec2(0, 1);
  vec2 cell = uPlot.zw / vec2(textureSize(uWisp, 0)), p = here(), h = 0.5 * cell, k = uDrive.w / cell;
  vec4 q = texelFetch(uWisp, c, 0);
  q.x += over(c - x, c, shove(p - vec2(h.x, 0.0)).x * k.x, cell.x) - over(c, c + x, shove(p + vec2(h.x, 0.0)).x * k.x, cell.x)
    + over(c - y, c, shove(p - vec2(0.0, h.y)).y * k.y, cell.y) - over(c, c + y, shove(p + vec2(0.0, h.y)).y * k.y, cell.y);
  o = q;
}`;

// what the march reads: see wake() in scene-wake-glsl.js. the top is a mean of its
// surroundings, or the side of a heap would stand upright for an eye close to the ground
const LAY = `${HEAD}${AIR}${SHADOW}${PLOT}
uniform sampler2D uBed, uDraft, uWisp;
uniform vec4 uHeavy;
void main() {
  vec2 p = uPlot.xy + vUv * uPlot.zw;
  vec4 bed = textureLod(uBed, vUv, 0.0), q = textureLod(uWisp, vUv, 0.0);
  vec2 h = 1.0 / vec2(textureSize(uWisp, 0));
  vec3 mean = vec3(0.0);
  float bare = 0.0;
  for (int i = 0; i < 9; i++) {
    vec2 uv = vUv + 2.2 * h * vec2(i % 3 - 1, i / 3 - 1);
    mean += (textureLod(uWisp, uv, 0.0).xyz + vec3(textureLod(uDraft, uv, 0.0).w, 0.0, 0.0)) / 9.0;
    // a rock or a slope stands in the heap and does not wear it
    vec4 land = textureLod(uBed, uv, 0.0);
    bare += max(land.a, smoothstep(0.03, 0.1, land.r) * (1.0 - smoothstep(0.01, 0.1, land.b))) / 9.0;
  }
  // torn fog is loose and takes more room than the layer it came from. a heap gets round
  // towards its highest place, a flat cut there would be a wall
  float lift = mean.x > 0.0 ? uHeavy.y * (1.0 - exp(-1.5 * mean.x / uHeavy.y)) : max(mean.x, -bed.g);
  vec2 way = mean.yz / (1.0 + 2.5 * length(mean.yz));
  lift = mix(lift, min(lift, 0.0), bare);
  // the stone of the arch is the lid of what goes under it
  lift = mix(min(lift, 0.0), lift, max(away(uArch.xy), smoothstep(0.0, 0.05, vault(vec3(p.x, bed.r + bed.g + lift, p.y)))));
  vec2 edge = smoothstep(vec2(0.0), vec2(0.12), min(vUv, 1.0 - vUv));
  o = vec4(lift, way * (1.0 - bare), max(q.w * (1.0 - bare), 0.8 * smoothstep(0.01, 0.07, lift))) * edge.x * edge.y;
}`;

export const FLUID = Object.fromEntries(Object.entries({
  fluidBed: BED, fluidSink: SINK, fluidPick: PICK, fluidMove: MOVE, fluidGap: GAP, fluidPress: PRESS,
  fluidFree: FREE, fluidWisp: WISP, fluidHeap: HEAP, fluidLay: LAY,
}).map(([name, source]) => [name, [QUAD_VS, source]]));
