// one linear atlas, with a row of ridge depths between the wind and the drainage
import { BOX, Camera, RIDGE } from "./scene-coast.js";
import { blur, drain } from "./scene-drain.js";

const width = 385, step = 0.01, left = BOX.x0 - 0.2;
const zero = 52, rows = 165, { split, plane } = RIDGE;
const floor = rows + 1, ground = Math.round((width - 1) * BOX.d / BOX.w) + 1;
const height = floor + ground, under = 0.32;
export const atlas = { ...BOX, width, height, floor, ground, zero, rows, left, step, split, plane, under };

const clamp = t => t > 0 ? t < 1 ? t : 1 : 0;

async function ridge({ pos, index }, eye, rest) {
  const high = new Float32Array(width), depth = new Float32Array(width).fill(plane);
  const x = new Float32Array(pos.length / 4), h = new Float32Array(x.length).fill(-1);
  for (let i = 0; i < pos.length; i += 4) {
    if (i % 16384 === 0) await rest();
    const z = pos[i + 2];
    if (z > RIDGE.front || pos[i + 3] !== 0) continue;
    // the outside edge of the mesh dips below the height map
    const t = clamp(1.9 - Math.hypot(pos[i] - 0.2, z) * 0.55);
    const y = (pos[i + 1] + 0.5) * t * t * (3 - 2 * t) - 0.5;
    const k = (plane - eye[2]) / (z - eye[2]);
    x[i / 4] = (eye[0] + k * (pos[i] - eye[0]) - left) / step;
    h[i / 4] = eye[1] + k * (y - eye[1]) - split;
  }

  // a filtered sample touches both ends of a column. give both the
  // highest point of the projected edge anywhere inside that column.
  function edge(a, b) {
    if ((h[a] <= 0 && h[b] <= 0) || h[a] === -1 || h[b] === -1) return;
    if (x[a] > x[b]) [a, b] = [b, a];
    for (let i = Math.max(0, Math.floor(x[a])); i <= x[b] && i < width - 1; i++) {
      const t = x[a] === x[b] ? Number(h[b] > h[a]) :
        clamp((i + Number(h[b] > h[a]) - x[a]) / (x[b] - x[a]));
      const r = h[a] + (h[b] - h[a]) * t;
      for (let k = i; k <= i + 1; k++) if (r > high[k]) {
        high[k] = r;
        depth[k] = pos[a * 4 + 2] * (1 - t) + pos[b * 4 + 2] * t;
      }
    }
  }
  for (let i = 0; i < index.length; i += 3) {
    if (i % 12000 === 0) await rest();
    const a = index[i], b = index[i + 1], c = index[i + 2];
    if (h[a] <= 0 && h[b] <= 0 && h[c] <= 0) continue;
    edge(a, b);
    edge(b, c);
    edge(c, a);
  }

  // round individual needles into a windbreak. limit the slope so even
  // the narrowest tube between two peaks has positive width.
  const rock = new Float32Array(width), z = new Float32Array(width);
  for (let i = 0; i < width; i++) {
    let h = 0, sum = 0, weight = 0;
    for (let j = Math.max(i - 44, 0); j <= Math.min(i + 44, width - 1); j++) {
      if (high[j] === 0) continue;
      const d = (i - j) * step;
      h = Math.max(h, Math.ceil(high[j] / step) * step + 0.00001 - 1.69 * (Math.sqrt(d * d + 0.000144) - 0.012));
      const w = high[j] * Math.exp(-145 * d * d);
      weight += w;
      sum += w * depth[j];
    }
    rock[i] = h;
    z[i] = (sum + plane * 0.035) / (weight + 0.035);
  }
  return { rock, z, high };
}

// label a streamline by its height s far upwind. spread the profile
// over a wider fan as s increases. the same taps give both height Y
// and travel T, with dY/ds = dT/dx, so the flow conserves area.
async function wind(data, rock, rest) {
  const fan = 12, reach = 1.025, scale = 1 / (2 * fan);
  const taps = new Float32Array(fan);
  for (let i = 0; i < fan; i++) taps[i] = reach * (i + 0.5) / fan;
  const samples = new Float32Array(2 * (rows + 1));
  const at = u => {
    if (u < 0 || u >= width - 1) return 0;
    const j = Math.floor(u);
    return rock[j] + (rock[j + 1] - rock[j]) * (u - j);
  };
  function column(x) {
    for (let s = 0; s <= rows; s++) {
      let rise = 0, travel = 0;
      for (let k = 0; k < fan; k++) {
        const a = taps[k], l = at(x - a * s), r = at(x + a * s);
        rise += l + r;
        travel += (r - l) * a;
      }
      samples[2 * s] = step * s + rise * scale;
      samples[2 * s + 1] = travel * scale;
    }
    for (const sign of [-1, 1]) {
      const stretch = sign > 0 ? 1 : -under;
      let s = 0;
      for (let y = zero; y >= 0 && y < rows; y += sign) {
        const i = 4 * (y * width + x), h = (y - zero) * step / stretch;
        if (h <= rock[x]) continue;
        while (samples[2 * s + 2] < h) s++;
        const a = 2 * s, f = (h - samples[a]) / (samples[a + 2] - samples[a]);
        data[i] = samples[a + 1] + f * (samples[a + 3] - samples[a + 1]);
        data[i + 1] = (s + f) * step * stretch;
      }
    }
  }
  for (let x = 0; x < width; x++) {
    if (x % 8 === 0) await rest();
    column(x);
  }
}

// bound each partial derivative of the visible displacement. the lower
// and upper envelopes are both slope limited, as is their blurred mean.
// the stream function in green stays exact, even on a narrow saddle.
async function limit(data, channel, dx, dy, rest) {
  const size = width * rows, lo = new Float32Array(size), hi = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const h = (Math.floor(i / width) - zero) * step;
    const tail = clamp((0.94 - Math.abs(h)) / 0.53);
    const bend = channel ? 0.77 * (data[i * 4 + 1] - h) : data[i * 4];
    hi[i] = lo[i] = bend * tail;
  }
  // cells from..to, each against the one `back` before it
  function lean(from, to, back, delta) {
    for (let i = from, way = Math.sign(back); i !== to; i += way) {
      lo[i] = Math.min(lo[i], lo[i - back] + delta);
      hi[i] = Math.max(hi[i], hi[i - back] - delta);
    }
  }
  for (let i = 0; i < size; i += width) {
    if (i % (24 * width) === 0) await rest();
    lean(i + 1, i + width, 1, step * dx);
    lean(i + width - 2, i - 1, -1, step * dx);
  }
  // the columns side by side, a row at a time
  await rest();
  lean(width, size, width, step * dy);
  lean(size - width - 1, -1, -width, step * dy);
  for (let i = 0; i < size; i++) lo[i] = (lo[i] + hi[i]) * 0.5;
  const smooth = await blur(await blur(lo, width, rows, 3, rest), width, rows, 4, rest);
  for (let i = 0; i < size; i++) data[i * 4 + channel] = smooth[i];
}

// the plume trails from exposed tips. a continuous wind shadow sets
// its strength, while the travelling noise supplies its changing edges.
async function wake(data, rock, tips, rest) {
  const shade = new Float32Array(width * rows);
  const up = new Float64Array(rows), lee = new Float64Array(rows);
  function column(x) {
    up.fill(0);
    lee.fill(0);
    for (let j = Math.max(0, x - 47); j <= Math.min(width - 1, x + 23); j++) {
      const r = rock[j];
      if (r < 0.001) continue;
      const dx = (x - j) * step, size = clamp(r * 7);
      // only visit rows inside this column's pressure or wake footprint
      if (dx < 0) {
        const head = 1 + 4.2 * dx, span = head / 7;
        const first = Math.max(0, zero - Math.ceil((under * r + span) / step));
        const last = Math.min(rows - 1, zero + Math.ceil((r + span) / step));
        for (let y = first; y <= last; y++) {
          const h = (y - zero) * step, gap = Math.max(0, h - r, -h - under * r);
          up[y] = Math.max(up[y], size * (head - 7 * gap));
        }
      } else {
        const start = r - 0.09 * dx, tail = 1 - 2.1 * dx;
        const first = Math.max(0, zero + Math.floor((start - tail / 9) / step));
        const last = Math.min(rows - 1, zero + Math.ceil((start + tail / 9) / step));
        for (let y = first; y <= last; y++) {
          const trail = Math.abs((y - zero) * step - r + 0.09 * dx);
          lee[y] = Math.max(lee[y], size * tips[j] * (tail - 9 * trail) * clamp(dx * 18));
        }
      }
    }
    for (let y = 0; y < rows; y++) shade[y * width + x] = up[y] - lee[y];
  }
  for (let x = 0; x < width; x++) {
    if (x % 12 === 0) await rest();
    column(x);
  }
  const soft = await blur(shade, width, rows, 3, rest);
  for (let i = 0; i < soft.length; i++) data[i * 4 + 3] = soft[i];
}

export async function bakeAir(land, mesh, rest) {
  // only the eye is needed. the lens, viewport and drift are live at draw time.
  const camera = new Camera();
  camera.update(1440, 900, 0, 40);
  const { rock, z, high } = await ridge(mesh.solid, camera.eye, rest);
  const data = new Float32Array(width * height * 4);
  await wind(data, rock, rest);
  await limit(data, 0, 0.19, 0.16, rest);
  await limit(data, 2, 0.49, 0.32, rest);
  const tips = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const i = 4 * (rows * width + x);
    const shoulders = 0.5 * (rock[Math.max(0, x - 9)] + rock[Math.min(width - 1, x + 9)]);
    tips[x] = clamp(0.12 + 8.5 * (rock[x] - shoulders));
    data[i] = z[x];
    data[i + 1] = high[x];
    data[i + 2] = rock[x];
    data[i + 3] = tips[x];
  }
  await wake(data, rock, tips, rest);
  await drain(land, mesh, data.subarray(floor * width * 4), width, ground, rest);
  return { data, width, height, eye: [...camera.eye, plane] };
}
