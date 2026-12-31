import { exposure, sampler, strikeSites, FIR, PEAK, ARCH, SEA, SAND } from "./scene-coast.js";
import { firTip } from "./scene-wind.js";

const bin = (x) => Math.floor(x * 16);
const key = (i, j) => i + 65536 * j;

// index once, including the vault and the pebbles missing from the
// height map. a sight line then crosses only a few occupied bins.
function indexSurface({ pos, index }) {
  const cells = new Map(), lower = new Uint8Array(pos.length >> 2);
  for (let k = 0; k < index.length; k += 3) {
    const a = 4 * index[k], b = 4 * index[k + 1], c = 4 * index[k + 2];
    const y = Math.max(pos[a + 1], pos[b + 1], pos[c + 1]);
    if (y < 0) continue;
    if (pos[a + 1] < y) lower[a / 4] = 1;
    if (pos[b + 1] < y) lower[b / 4] = 1;
    if (pos[c + 1] < y) lower[c / 4] = 1;
    const min = (i) => bin(Math.min(pos[a + i], pos[b + i], pos[c + i]));
    const max = (i) => bin(Math.max(pos[a + i], pos[b + i], pos[c + i]));
    const right = max(0), last = max(2);
    for (let j = min(2); j <= last; j++) for (let i = min(0); i <= right; i++) {
      const id = key(i, j);
      let cell = cells.get(id);
      if (!cell) cells.set(id, cell = { top: y, triangles: [] });
      cell.top = Math.max(cell.top, y);
      cell.triangles.push(a, b, c);
    }
  }
  return { cells, lower };
}

// match a site to one of the triangles which actually owns its vertex.
// the storm only needs the original surface, never the moving texels.
function attach(lists, corners) {
  const byX = new Map();
  for (const list of lists) for (const site of list) {
    if (site.kind === FIR) continue;
    const x = site.p[0];
    if (!byX.has(x)) byX.set(x, []);
    byX.get(x).push(site);
  }
  for (let i = 0; i < corners.length; i += 4) {
    const row = byX.get(corners[i]);
    if (!row) continue;
    for (const site of row) {
      if (site.p[1] === corners[i + 1] && site.p[2] === corners[i + 2]) site.piece = Math.floor(i / 12);
    }
  }
}

/** what the storm asks of a coast before its first stroke, packed for the way to the page */
export function survey(mesh, land) {
  const { cells, lower } = indexSurface(mesh.solid), lists = strikeSites(mesh, land, lower);
  attach(lists, mesh.loose.land.pos.subarray(0, mesh.loose.homes.land.length * 3));
  const bins = [...cells.values()];
  let end = 0;
  return {
    lists, keys: Int32Array.from(cells.keys()), tops: Float32Array.from(bins, c => c.top),
    ends: Uint32Array.from(bins, c => end += c.triangles.length), triangles: Uint32Array.from(bins.flatMap(c => c.triangles)),
  };
}

function blocked(v, triangles, x, y, z, dx, dy, dz) {
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
    const ex = v[b] - v[a], ey = v[b + 1] - v[a + 1], ez = v[b + 2] - v[a + 2];
    const fx = v[c] - v[a], fy = v[c + 1] - v[a + 1], fz = v[c + 2] - v[a + 2];
    const px = dy * fz - dz * fy, py = dz * fx - dx * fz, pz = dx * fy - dy * fx;
    const det = ex * px + ey * py + ez * pz;
    if (Math.abs(det) < 1e-12) continue;
    const tx = x - v[a], ty = y - v[a + 1], tz = z - v[a + 2];
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = ty * ez - tz * ey, qy = tz * ex - tx * ez, qz = tx * ey - ty * ex;
    const w = (dx * qx + dy * qy + dz * qz) / det;
    const at = (fx * qx + fy * qy + fz * qz) / det;
    if (w >= 0 && u + w <= 1 && at > 0.00005 && at < 1) return true;
  }
  return false;
}

export class Sight {
  constructor(pos, { keys, tops, ends, triangles }) {
    this.pos = pos;
    this.cells = new Map();
    keys.forEach((id, i) => this.cells.set(id, { top: tops[i], triangles: triangles.subarray(i && ends[i - 1], ends[i]) }));
  }

  clear(cam, x, y, z) {
    const dx = cam.eye[0] - x, dy = cam.eye[1] - y, dz = cam.eye[2] - z;
    let col = bin(x), row = bin(z), a = 0;
    for (; a < 1;) {
      const cell = this.cells.get(key(col, row));
      if (cell && cell.top >= y + a * dy && blocked(this.pos, cell.triangles, x, y, z, dx, dy, dz)) return false;
      const tx = dx ? ((col + (dx > 0 ? 1 : 0)) / 16 - x) / dx : Infinity;
      const tz = dz ? ((row + (dz > 0 ? 1 : 0)) / 16 - z) / dz : Infinity;
      if (tx < tz) { col += Math.sign(dx); a = tx; }
      else { row += Math.sign(dz); a = tz; }
    }
    return true;
  }
}

export class Targets extends Sight {
  constructor(mesh, land, sea) {
    super(mesh.solid.pos, mesh.survey);
    this.trees = mesh.trees;
    this.lists = mesh.survey.lists;
    this.exposed = exposure(land, sea);
    this.ground = sampler(land);
  }

  // even a small rock missing from the height map can bury a whole splinter
  floor(x, z) {
    const v = this.pos, row = this.cells.get(key(bin(x), bin(z)))?.triangles;
    if (!row) return this.ground(x, z, 0);
    let y = -Infinity;
    for (let i = 0; i < row.length; i += 3) {
      const a = row[i], b = row[i + 1], c = row[i + 2];
      // a bin on a beach holds thousands of small faces
      if (x < Math.min(v[a], v[b], v[c]) || x > Math.max(v[a], v[b], v[c])) continue;
      if (z < Math.min(v[a + 2], v[b + 2], v[c + 2]) || z > Math.max(v[a + 2], v[b + 2], v[c + 2])) continue;
      const dx = x - v[a], dz = z - v[a + 2];
      const bx = v[b] - v[a], bz = v[b + 2] - v[a + 2], cx = v[c] - v[a], cz = v[c + 2] - v[a + 2];
      const area = bx * cz - bz * cx;
      if (Math.abs(area) < 1e-12) continue;
      const u = (dx * cz - dz * cx) / area, w = (dz * bx - dx * bz) / area;
      if (u >= 0 && w >= 0 && u + w <= 1) y = Math.max(y, v[a + 1] * (1 - u - w) + v[b + 1] * u + v[c + 1] * w);
    }
    return y === -Infinity ? this.ground(x, z, 0) : y;
  }

  point(target, t, wind) {
    return target.kind === FIR ? firTip(this.trees, target.i, t, wind) : target.p;
  }

  safe(target, cam, count, t, wind, squall) {
    const { kind, i } = target;
    // no more than four split firs stand in one storm. one of them can be struck again
    if (kind === FIR) {
      const cut = this.stumps.find(s => s.tree === i / 4);
      if (i >= count * 4 || (cut ? cut.age < cut.life : this.stumps.length >= 4)) return false;
    }
    const [x, y, z] = this.point(target, t, wind);
    if (!this.exposed(kind, [x, y, z], cam, t, squall)) return false;
    const dx = cam.eye[0] - x, dy = cam.eye[1] - y, dz = cam.eye[2] - z;
    if (!this.clear(cam, x, y, z)) return false;
    // test the whole cone above the line of sight, including its lean
    const { roots, forms } = this.trees;
    for (let j = 0; j < count * 4; j += 4) {
      if (kind === FIR && j === i) continue;
      const h = roots[j + 3], front = roots[j + 2] - z;
      if (front < -0.35 * h || roots[j + 1] + h < y) continue;
      const k = Math.max(0, (front - h * 0.33) / dz);
      const above = roots[j + 1] + h - y - dy * k;
      if (above <= 0 || Math.abs(roots[j] - x - dx * k) > h) continue;
      const tip = firTip(this.trees, j, t, wind);
      const radius = Math.hypot(forms[j], forms[j + 1]) * 1.28;
      if (Math.abs(tip[0] - x - dx * front / dz) < 0.005 + radius + Math.abs(tip[0] - roots[j])) return false;
    }
    return true;
  }

  choose(prev, cam, count, t, wind, squall, rnd) {
    const kinds = prev < 0 ? [FIR] : [FIR, PEAK, ARCH, SEA, SAND].filter((k) => k !== prev);
    while (kinds.length) {
      const k = kinds.splice(Math.floor(rnd() * kinds.length), 1)[0], list = this.lists[k];
      // when the canopy thins a target should already be in the prefix
      const first = prev < 0 ? 0 : Math.floor(rnd() * (k === FIR ? Math.min(list.length, 10) : list.length));
      // one wash can hide hundreds of adjacent beach vertices.
      // sample across the strand before trying another kind of target.
      const tests = k === SAND ? Math.min(24, list.length) : list.length;
      for (let j = 0; j < tests; j++) {
        const site = list[(first + Math.floor(j * list.length / tests)) % list.length];
        if (this.safe(site, cam, count, t, wind, squall)) return site;
      }
    }
    return null;
  }
}
