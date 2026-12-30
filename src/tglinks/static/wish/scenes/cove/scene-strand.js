import { rngOf } from "./scene-land.js";
import { strand } from "./scene-shore.js";

export const FIELD = { x: 0.12, z: -0.34, size: 1.28, pixels: 256 };

// red holds back the tongue of water behind a stone, green is the bow
// and two seams of foam, blue marks stones to exclude from strikes on the sand.
function imprint(field, x, z, rx, rz, c, s, wood) {
  const { pixels, size } = FIELD, k = size / pixels;
  const r = Math.max(rx, rz) * 2.8 + 0.01;
  const start = (v) => Math.max(0, Math.floor((v - r) / k));
  const stop = (v) => Math.min(pixels, Math.ceil((v + r) / k));
  x -= FIELD.x;
  z -= FIELD.z;
  for (let j = start(z); j < stop(z); j++) {
    for (let i = start(x); i < stop(x); i++) {
      const dx = (i + 0.5) * k - x, dz = (j + 0.5) * k - z;
      const u = (dx * c + dz * s) / rx, v = (dz * c - dx * s) / rz;
      const d = Math.sqrt(u * u + v * v);
      const q = (j * pixels + i) * 4, reach = Math.min(1, rx / 0.032);
      const xx = dx / rx, zz = dz / rz;
      if (d < 1.5) field[q + 2] = 255;
      if (wood) continue;
      const delay = Math.exp(-1.35 * xx * xx - 0.32 * (zz + 0.93) ** 2);
      const bow = Math.exp(-18 * (d - 1.08) ** 2);
      const sides = Math.exp(-16 * (Math.abs(xx) - 0.85 - zz * 0.14) ** 2 - 0.53 * (zz + 1.22) ** 2);
      field[q] = Math.max(field[q], 255 * delay * reach);
      field[q + 1] = Math.max(field[q + 1], 255 * Math.max(bow, sides * 0.7) * reach);
    }
  }
}

export async function strandline({ seed, shore, sun }, look, solid, rock, roots, fine, rest) {
  const field = new Uint8Array(FIELD.pixels ** 2 * 4);
  const rnd = rngOf(seed + "/scree"), offset = (v) => (rnd() * 2 - 1) * v;
  const { pos, index } = solid, { beach } = shore;
  const shade = [], start = pos.length, chips = rngOf(seed + "/quartz");
  function stone(x, reach, r, timber = false, up) {
    const z = up ?? strand(shore, x) - reach, y = look(x, z, 0) - (up == null ? 0 : 0.2 * r);
    if (up == null && (y < -0.034 || y > 0.145 || y > 0.28 * reach + r)) return;
    const a = timber ? Math.atan(2.86 * (x - beach.x) - beach.slope) + offset(0.33) : offset(1.6);
    const c = Math.cos(a), s = Math.sin(a);
    const rx = r, rz = timber ? 0.075 * r : (0.78 + offset(0.23)) * r;
    const high = timber ? 1.65 * rz : r * (0.79 + offset(0.26));
    imprint(field, x, z, rx, rz, c, s, timber);
    const base = pos.length / 4, large = r > 0.022 && !timber;
    const rings = large ? 6 : 3, sides = large ? 16 : 9;
    const tilt = offset(0.19), shift = offset(0.19), phase = 6.28 * rnd();
    const grain = Math.floor(r * r * (fine ? 184000 : 69500) * (timber ? 0.09 : 1) + chips());
    const weights = [], normals = [];
    // the same eroded dome provides the silhouette, the shading normal
    // and samples throughout each face, including its sunken side
    for (let j = 0; j <= rings; j++) {
      const t = Math.max(0, j - 1) / rings * Math.PI * 0.5, rise = Math.sin(t);
      for (let i = 0; i < sides; i++) {
        const angle = (i + 0.11 * Math.sin(j * 1.74)) * 6.2832 / sides;
        const ca = Math.cos(angle), sa = Math.sin(angle);
        const kink = 0.09 * Math.sin(3 * angle + phase) + 0.048 * Math.cos(angle * 5 + t * 1.6);
        const radius = Math.cos(t) ** 0.83 * (1 + kink + offset(0.035));
        const u = radius * ca + rise * shift, v = radius * sa;
        const px = x + rx * u * c - rz * v * s, pz = z + rx * u * s + rz * v * c;
        const py = j === 0 ? y - 0.72 * r : (timber ? look(px, pz, 0) : y) + high * (rise + tilt * u + offset(0.033));
        pos.push(px, py, pz, timber ? -3 : -2);
        const nx = (ca * Math.cos(t) - tilt * rise) * high / rx, nz = sa * Math.cos(t) * high / rz;
        const scale = 1 / Math.hypot(nx, rise, nz), light = (nx * c - nz * s) * scale;
        const normal = [light, rise * scale, (nx * s + nz * c) * scale];
        const lit = Math.max(0, normal[0] * sun[0] + normal[1] * sun[1] + normal[2] * sun[2]);
        normals.push(normal);
        weights.push(0.06 + lit ** 1.45 * 0.73);
        shade.push(...normal.map((q) => Math.round(127.5 * (1 + q))), 255);
        if (!j) continue;
        const b = base + (j - 1) * sides + i, d = base + (j - 1) * sides + ((i + 1) % sides);
        index.push(b, d, b + sides, b + sides, d, d + sides);
      }
    }
    const peak = pos.length / 4;
    pos.push(x + rx * shift * c, y + high, z + rx * shift * s, timber ? -3 : -2);
    shade.push(128, 255, 128, 255);
    for (let i = 0; i < sides; i++) index.push(peak, peak - sides + i, peak - sides + (i + 1) % sides);
    for (let i = 0; i < grain; i++) {
      const row = 1 + Math.floor(chips() * (rings - 1)), col = Math.floor(chips() * sides);
      const b = row * sides + col, d = row * sides + (col + 1) % sides;
      const t = chips(), f = chips();
      const p = (k) => {
        const a = (base + b) * 4 + k, c = (base + d) * 4 + k;
        return (pos[a] * (1 - t) + pos[c] * t) * (1 - f) + (pos[a + sides * 4] * (1 - t) + pos[c + sides * 4] * t) * f;
      };
      const tone = (weights[b] + weights[d] + weights[b + sides]) / 3;
      rock.add(p(0), p(1) + chips() * high * 0.023, p(2), tone * (0.54 + 0.69 * chips()), 0.53 + 0.27 * tone, 0, 254, normals[b]);
    }
  }

  const group = async (x, reach, r, count) => {
    await rest();
    stone(x, reach, r);
    for (let i = 0; i < count; i++) {
      if (i % 5 === 0) await rest();
      const size = r * (0.09 + 0.44 * rnd() ** 2);
      stone(x + offset(2.05 * r), reach + offset(1.92 * r), size);
    }
  };
  const lip = beach.x - 0.29;
  await group(lip + offset(0.015), 0.145, 0.065, 18);
  await group(lip + 0.061, 0.21, 0.045, 11);
  await group(lip + 0.039, 0.044, 0.046, 9);
  await group(beach.x - 0.149 + offset(0.014), -0.024, 0.052, 6);
  await group(beach.x + 0.004 + offset(0.027), 0.108 + offset(0.027), 0.035, 5);
  await group(beach.x + 0.181 + offset(0.034), 0.033, 0.044, 6);
  await group(beach.x + 0.28, 0.245, 0.052, 14);
  for (const dx of [-0.195, -0.105, 0.166]) {
    await rest();
    const x = beach.x + dx + offset(0.021);
    stone(x, 0.321 + offset(0.014), 0.043 + offset(0.012), true);
    for (let i = 0; i < 6; i++) stone(x + offset(0.065), 0.32 + offset(0.026), 0.004 + rnd() * 0.005);
  }
  // rocks lie against the stem of the windward fir
  await rest();
  const [x, , z, h] = roots;
  for (const [dx, dz, r] of [[-0.11, 0.07, 0.085], [0.04, 0.12, 0.105], [0.16, 0.06, 0.07], [-0.19, 0.01, 0.045], [-0.04, 0.16, 0.04]])
    stone(x + dx * h, 0, r * h, false, z + dz * h);
  solid.relief = new Uint8Array(pos.length);
  solid.relief.set(shade, start);
  return field;
}
