// chance that a seed repeats, and the two curves used everywhere.
export function rngOf(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** gradient noise, about -0.7..0.7 */
export function noiseOf(rnd) {
  const perm = new Uint8Array(512), gx = new Float32Array(256), gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    const a = rnd() * 6.2832;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  perm.copyWithin(256, 0, 256);
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = i & 255, b = j & 255;
    const p = perm[a] + b, q = perm[a + 1] + b;
    const k0 = perm[p], k1 = perm[q], k2 = perm[p + 1], k3 = perm[q + 1];
    const fu = u * u * u * (u * (u * 6 - 15) + 10), fv = v * v * v * (v * (v * 6 - 15) + 10);
    const n0 = gx[k0] * u + gy[k0] * v, n1 = gx[k1] * (u - 1) + gy[k1] * v;
    const n2 = gx[k2] * u + gy[k2] * (v - 1), n3 = gx[k3] * (u - 1) + gy[k3] * (v - 1);
    const top = n0 + (n1 - n0) * fu;
    return top + (n2 + (n3 - n2) * fu - top) * fv;
  };
}
