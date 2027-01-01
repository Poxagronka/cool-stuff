// the light that never changes, made once with the coast.
import { BOX, geography } from "./scene-coast.js";

// red holds stone and terrain, green a separate canopy so that it can
// cast partial shadows (firs, and the loose stones again), blue open sky, alpha reflected sand light.
export async function bakeLight(land, { trees, solid }, rest) {
  const { map, W, H, cell, grit } = land;
  const [base, span, top] = geography(land).uHeights;
  const size = W * H, cache = new Uint8ClampedArray(size * 4);
  const height = new Float32Array(size), crown = new Float32Array(size);
  const grid = (x, z) => Math.round((z - BOX.z0) / cell) * W + Math.round((x - BOX.x0) / cell);
  for (let i = 0; i < size; i++) height[i] = map[4 * i];
  const v = solid.pos;
  for (let i = 0; i < v.length; i += 4) {
    // -2.25 is a bridge with normals of its own, and the opening under it is empty
    if (v[i + 3] > -1.5 || v[i + 3] === -2.25) continue;
    const k = grid(v[i], v[i + 2]);
    for (const offset of [0, -1, 1, W, -W]) height[k + offset] = Math.max(height[k + offset], v[i + 1]);
  }
  await rest();
  const { roots, forms } = trees;
  for (let i = 0; i < roots.length; i += 4) {
    const h = roots[i + 3], radius = Math.max(1, Math.hypot(forms[i], forms[i + 1]) / cell);
    const k = grid(roots[i] + forms[i + 2] * 0.6 + 0.073 * h, roots[i + 2] - 0.027 * h);
    const r = Math.ceil(radius);
    for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) {
      const t = Math.sqrt(x * x + z * z) / radius;
      if (t <= 1) crown[k + x + z * W] = Math.max(crown[k + x + z * W], roots[i + 1] + h * (1 - 0.78 * t));
    }
  }
  // the solid angle left above eight local horizons. tracing the long
  // distances only at startup leaves the runtime rays for direct light.
  const steps = [];
  for (let a = 0; a < 8; a++) for (const d of [0.018, 0.052, 0.14, 0.36]) {
    const x = Math.round(Math.cos(a * Math.PI / 4) * d / cell), z = Math.round(Math.sin(a * Math.PI / 4) * d / cell);
    steps.push({ x, z, offset: x + z * W, scale: 1 / d });
  }
  for (let j = 0; j < H; j++) {
    if (j % 4 === 0) await rest();
    for (let x = 0, k = j * W; x < W; x++, k++) {
      const y = Math.max(0, height[k]);
      let sky = 0, slope = 0, sand = 0;
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i], b = k + s.offset;
        if (x + s.x >= 0 && x + s.x < W && j + s.z >= 0 && j + s.z < H) {
          slope = Math.max(slope, (Math.max(height[b], crown[b]) - y) * s.scale);
          if (height[b] > 0) sand += grit[b];
        }
        if (i % 4 === 3) {
          sky += 1 - slope / Math.sqrt(1 + slope * slope);
          slope = 0;
        }
      }
      cache[4 * k] = (height[k] - base) * (255 / span);
      cache[4 * k + 1] = crown[k] * (255 / top);
      cache[4 * k + 2] = sky * (255 / 8);
      cache[4 * k + 3] = sand / steps.length;
    }
  }
  // the march to the key steps over a stone on the sand, so a stone gets a skirt in the canopy.
  // it comes after the open sky, which would be dark under it
  const skirt = 0.025, n = Math.ceil(skirt / cell);
  for (let i = 0; i < v.length; i += 4) {
    const k = grid(v[i], v[i + 2]), up = v[i + 1] - map[4 * k];
    if (v[i + 3] !== -2 || up < 0.012 || up > 0.1) continue;
    for (let z = -n; z <= n; z++) for (let x = -n; x <= n; x++) {
      const q = 4 * (k + x + z * W) + 1, d = Math.hypot(x, z) * cell;
      if (d <= skirt) cache[q] = Math.max(cache[q], (v[i + 1] + 0.015 - 1.5 * d) * (255 / top));
    }
  }
  return new Uint8Array(cache.buffer);
}
