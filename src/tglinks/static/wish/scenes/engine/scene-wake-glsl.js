// the wake of the hand as the fog reads it. it is a map of the ground, in world units: how
// much higher the fog stands than at rest, the way it has gone in x and z, how torn it is.
// so it lies in the perspective of the land by itself, and the march meets it in every step.
export const WAKE = `
uniform sampler2D uWake;
uniform vec4 uPlot; // the corner of the map and its size
uniform vec4 uNear; // centre x z of a round place about the hand, its radius, how much finer the steps are there
uniform float uSeen; // 1 while the wake lives, 0 for the untouched fog
float soft = 0.0; // half of how much a torn top may rise or fall inside one step of the march

vec4 wake(vec2 p) {
  vec2 uv = (p - uPlot.xy) / uPlot.zw;
  if (uSeen <= 0.0 || any(greaterThan(abs(uv - 0.5), vec2(0.5)))) return vec4(0.0);
  return textureLod(uWake, uv, 0.0) * uSeen;
}
// the first read bends the place of the second, in height too, so that the strands curl over.
// a strand finer than a step of the march would be sand, so it is left out as a mip would do it
float torn(vec3 p, float stride) {
  vec2 a = nz(turned(p * vec3(2.6, 3.1, 2.6)) + 0.31);
  float b = nz(turned(p * vec3(6.1, 6.3, 6.1) + 1.3 * vec3(a.r - 0.5, a.g - 0.5, 0.5 - a.r)) + 0.77).r;
  vec2 keep = 1.0 / (1.0 + stride * stride * vec2(110.0, 600.0));
  return 0.55 * (a.r - 0.5) * keep.x + 0.45 * (b - 0.5) * keep.y;
}
// the noise costs more than all the rest of the wake, and fog that is whole does without it
float ragged(vec3 p, float stride, float much) { return much > 0.02 ? much * torn(p, stride) : 0.0; }
// from an even way along the ray to one with shorter steps inside that place
float paced(float s, vec3 box) {
  return s < box.x ? s : s < box.x + box.y ? box.x + (s - box.x) / box.z : s - box.y + box.y / box.z;
}
`;
