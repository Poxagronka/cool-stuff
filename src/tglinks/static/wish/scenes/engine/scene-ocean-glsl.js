// the sea for any shader: `sea(p)` moves a resting place of the water, says how it
// slopes and how white it is. scene-ocean.js answers the same in js. it reads uTime,
// uSea and uSquall, so they have to stand before it. the rest are its own constants.
import { CASCADES } from "./scene-ocean-bake.js";
import { GREAT, HIGH, SURF } from "./scene-ocean.js";

const [A, B] = CASCADES;

// enough for a shore that only asks when a wave arrives
export const TRAVEL = `
uniform sampler2D uSeaCoast;
uniform vec4 uSeaBox;    // the grid of the coast
uniform vec3 uSeaTide;   // seconds between two breakers, when they set out, their way to the beach

// two maps in one texture, the first is under the second
vec4 seaMap(vec2 p, float k) {
  vec2 u = (p - uSeaBox.xy) * uSeaBox.zw;
  return textureLod(uSeaCoast, vec2(u.x, 0.5 * (k + clamp(u.y, 0.006, 0.994))), 0.0);
}
// seconds from the entry, depth, and the way of the swell
vec4 seaCoast(vec2 p) { return seaMap(p, 0.0); }
float seaClock() { return uTime + uSeaTide.y; }
`;

export const OCEAN = `${TRAVEL}
uniform sampler3D uSeaMoveA, uSeaMoveB, uSeaFaceA, uSeaFaceB;
uniform sampler2D uSeaLace;
uniform vec4 uSeaTurn;   // cosine and sine of both tiles
uniform vec4 uSeaRange;  // height and slope that a full texel means, for both tiles

struct Sea { vec3 move; vec2 slope, open; float foam, fresh; };

// height of the swell and of the chop now. a low sea keeps more of its chop
vec2 seaHigh() { return uSea.x * float(${HIGH}) * vec2(1.0, 1.3 - 0.3 * min(1.0, uSea.x)); }
// only a storm has the great crests, a wind stops short of them
float seaStorm() { return smoothstep(0.72, 1.0, uSea.x); }
float seaSpeed(float h) {
  float w = 6.2832 / uSeaTide.x;
  return 0.85 / w * sqrt(tanh(w * w / 0.85 * max(h, 0.012)));
}
vec3 seaA(vec2 p) { return vec3(mat2(uSeaTurn.x, -uSeaTurn.y, uSeaTurn.y, uSeaTurn.x) * p / float(${A.size}), fract(uTime / float(${A.loop}))); }
vec3 seaB(vec2 p) { return vec3(mat2(uSeaTurn.z, -uSeaTurn.w, uSeaTurn.w, uSeaTurn.z) * p / float(${B.size}), fract(uTime / float(${B.loop}))); }
vec2 seaBack(vec2 v, vec2 r) { return vec2(v.x * r.x - v.y * r.y, v.x * r.y + v.y * r.x); }

// waves come in sets, and no wave is as high all along its crest
float seaSet(vec2 p, float n) {
  float uneven = textureLod(uSeaLace, p * 0.115 + vec2(n * 0.377, n * 0.619), 0.0).g;
  return (0.74 + 0.26 * cos(n * 0.9 + 1.1 * sin(n * 2.3))) * (0.72 + 0.56 * uneven);
}
// a great crest always has humps and gaps along it, and no two of them alike
float seaHump(vec2 p, float n) {
  float uneven = textureLod(uSeaLace, p * 0.22 + vec2(n * 0.377, n * 0.619), 0.0).g;
  float along = p.y * uSeaTurn.x - p.x * uSeaTurn.y;
  return 0.74 + 0.12 * cos(n * 2.3) + 0.6 * (uneven - 0.5) + 0.2 * sin(6.5 * along + 5.3 * n + 5.0 * uneven);
}

// where the foam asks for the shares: a little beside its place, or it would end in
// a line with the beach. the last number tears it into rags as long as the crests
vec4 seaRag(vec2 p) {
  vec2 q = vec2(dot(p, uSeaTurn.xy) * 1.1, 0.42 * (p.y * uSeaTurn.x - p.x * uSeaTurn.y));
  float a = textureLod(uSeaLace, q, 0.0).g - 0.5, b = textureLod(uSeaLace, p.yx * 1.6, 0.0).g - 0.5;
  return vec4(seaMap(p + vec2(0.8 * b, 0.0), 1.0).xyz, a + b);
}
// how much of a wave has fallen over, by its height against the highest one the
// softened ground can hold
float seaBroke(float high, vec4 rag) { return smoothstep(0.7, 1.3, high / max(0.78 * rag.z, 0.001) + rag.w); }

// one wave of height \`high\`, \`a\` seconds after its crest went by. \`steep\` makes it
// narrow and leans it forward before the ground does it
void seaWave(float a, float high, float h, float broke, float steep, vec2 way, float speed, inout Sea w) {
  float P = uSeaTide.x, most = 0.78 * max(h, 0.0), r = high / max(most, 0.001);
  float lean = max(smoothstep(0.55, 1.0, r), 0.6 * steep), bore = smoothstep(1.0, 1.8, r);
  // it cannot stand higher than the ground lets it: the rest falls over as foam
  float H = high * most / max(sqrt(sqrt(high * high * high * high + most * most * most * most)), 0.0001);
  float wide = P * (a < 0.0 ? mix(0.18, 0.06, lean) : mix(0.18 - 0.09 * steep, 0.21, bore));
  // some drivers answer a large tanh or cosh with nan
  float at = clamp(a / wide, -9.0, 9.0), s = 1.0 / cosh(at), hill = s * s;
  // the trough is gone where the next wave takes over, or their two depths make a step
  float y = H * (hill - 0.2 + 0.2 * smoothstep(0.3 * P, 0.5 * P, abs(a)));
  w.slope += way * (H * 2.0 * hill * tanh(at) / (wide * speed));
  // the top runs ahead of its foot and becomes the lip that falls
  w.move += vec3(way.x, 0.0, way.y) * (H * 0.7 * hill * hill * hill * smoothstep(0.8, 1.05, r) * (1.0 - 0.7 * bore));
  w.move.y += y;
  float age = max(a, 0.0) / P;
  float left = a < 0.0 ? exp(at * 1.3) : exp(-2.4 * age);
  w.foam = max(w.foam, broke * left * 1.1);
  w.fresh = max(w.fresh, broke * exp(-a * a * 90.0));
}

Sea sea(vec2 p) {
  Sea w = Sea(vec3(0.0), vec2(0.0), vec2(0.0), 0.0, 0.0);
  vec4 c = seaCoast(p);
  vec2 way = normalize(c.zw + vec2(0.0, 0.00001));
  vec4 share = seaMap(p, 1.0); // of the swell and of the breakers
  // the chop lives on where the swell has broken
  float storm = seaStorm();
  w.open = vec2(share.x * (1.0 - 0.55 * storm), smoothstep(0.0, 0.13, c.y) * (0.4 + 0.6 * share.x));
  float speed = seaSpeed(c.y);
  if (w.open.y > 0.0) {
    vec2 high = seaHigh();
    vec3 a = seaA(p), b = seaB(p);
    vec3 m = (textureLod(uSeaMoveA, a, 0.0).xyz * 2.0 - 1.0) * uSeaRange.x * high.x, k = (textureLod(uSeaMoveB, b, 0.0).xyz * 2.0 - 1.0) * uSeaRange.z * high.y;
    w.move = vec3(seaBack(m.yz, uSeaTurn.xy), m.x).xzy * w.open.x + vec3(seaBack(k.yz, uSeaTurn.zw), k.x).xzy * w.open.y;
    // where two crests meet the top falls over, it does not grow into a tower. a trough
    // is flatter than a crest, and it stays above the lower end of the cliffs
    float over = w.move.y / max((w.move.y > 0.0 ? 0.7 : 0.29) * high.x, 0.001), kept = inversesqrt(1.0 + over * over);
    w.move.y *= kept;
    w.open.x *= kept;
  }
  float great = share.x * storm;
  vec4 rag = share.y + great > 0.0 || uSquall.y >= 0.0 ? seaRag(p) : vec4(0.0);
  if (share.y + great > 0.0) {
    float P = uSeaTide.x, surf = uSea.x * float(${SURF}), beat = (seaClock() - c.x) / P, n = floor(beat + 0.5), a = (beat - n) * P;
    // in a storm the same waves are great ones long before the beach. their
    // sets leave two or three far above the others, and only those have a white top
    vec2 even = vec2(seaSet(p, n), seaSet(p, n - 1.0)), hump = vec2(0.0);
    if (great > 0.0) hump = vec2(seaHump(p, n), seaHump(p, n - 1.0));
    vec2 cap = great * smoothstep(0.3, 1.2, hump + 1.1 * rag.w);
    a += great * 0.5 * (hump.x - 0.74); // where it is high it is early, so its crest is no straight line
    vec2 broke = max(cap, vec2(seaBroke(rag.y * surf * even.x, rag), seaBroke(rag.y * surf * even.y, rag)));
    seaWave(a, share.y * surf * even.x + great * float(${GREAT}) * pow(hump.x, 1.2), c.y, broke.x, great, way, speed, w);
    // the wave before this one has left its foam
    w.foam = max(w.foam, broke.y * 1.1 * exp(-2.4 * (a / P + 1.0)));
  }
  // a reservation sends one great wave. it is on the sand after 1.77 s, whatever the weather
  float a = uSquall.y - 1.77 - (c.x - uSeaTide.z) * 0.8;
  if (uSquall.y >= 0.0 && abs(a) < 6.0) {
    Sea g = Sea(vec3(0.0), vec2(0.0), vec2(0.0), 0.0, 0.0);
    // over softened ground, or it would stand up like a tower where a beach ends
    seaWave(a, 0.27 * max(0.6 * share.x, share.y), min(c.y, 0.7 * share.z) * 1.15, seaBroke(0.42 * max(0.55 * rag.x, rag.y), rag), 0.0, way, speed / 0.8, g);
    float near = 1.0 / cosh(clamp(a * 1.6, -9.0, 9.0));
    w.move = mix(w.move, g.move, near);
    w.slope = mix(w.slope, g.slope, near);
    w.foam = max(w.foam, max(g.foam, 0.8 * share.x * exp(-2.0 * abs(a))));
    w.fresh = max(w.fresh, g.fresh);
  }
  return w;
}

// slopes, lasting foam and breaking crests of the open sea out of both tiles
vec4 seaFace(vec4 a, vec4 b, vec2 open) {
  vec2 high = seaHigh();
  float white = smoothstep(0.24, 0.84, uSea.x) * open.x;
  vec2 s = seaBack(a.xy * 2.0 - 1.0, uSeaTurn.xy) * uSeaRange.y * high.x * open.x + seaBack(b.xy * 2.0 - 1.0, uSeaTurn.zw) * uSeaRange.w * high.y * open.y;
  // only the chop on top of a swell turns white, or its long crests would wear a fringe
  float storm = seaStorm();
  white *= 1.0 - 0.6 * storm; // there the great crests carry the foam
  return vec4(s, a.z * 2.4 * b.z * white, a.w * 1.6 * b.w * white);
}
// per pixel, finer than any mesh, and as fine as a mesh can show
#define seaFine(p, open) seaFace(texture(uSeaFaceA, seaA(p)), texture(uSeaFaceB, seaB(p)), open)
#define seaRough(p, open) seaFace(textureLod(uSeaFaceA, seaA(p), 0.0), textureLod(uSeaFaceB, seaB(p), 2.0), open)

// foam covers all when it is fresh. then holes open in it, and at last only the
// threads between the bubbles are left
float seaLace(vec2 p, float foam) {
  if (foam < 0.02) return 0.0;
  vec2 a = texture(uSeaLace, p * 1.7).rg, b = texture(uSeaLace, vec2(p.y - 0.6 * p.x, p.x + 0.6 * p.y) * 4.3).rg;
  float web = 0.44 * a.r + 0.26 * b.r + 0.3 * b.g, torn = 0.5 + a.g;
  // fresh foam has holes and hollows too, or a breaker is a white slab
  float f = min(0.68, foam * torn), thick = smoothstep(0.45, 0.68, f);
  return smoothstep(0.86 - 0.86 * f, 1.12 - 0.62 * f, web) * smoothstep(0.02, 0.3, f) * mix(1.0, 0.42 + 0.85 * web, thick);
}
// in the open the wind draws the foam of a crest out into streaks
float seaStreaks(vec2 p, float foam) {
  if (foam < 0.02) return 0.0;
  vec2 q = vec2(dot(p, uSeaTurn.xy), p.y * uSeaTurn.x - p.x * uSeaTurn.y);
  // never quite full, or the soft edge of the foam itself would show and not its threads
  float web = 0.5 * texture(uSeaLace, q * vec2(0.9, 5.7)).g + dot(texture(uSeaLace, q * vec2(2.6, 9.7)).rg, vec2(0.28, 0.22)), f = min(0.57, foam);
  return smoothstep(0.8 - 0.7 * f, 1.0 - 0.7 * f, web) * (0.4 + 0.9 * web);
}
`;
