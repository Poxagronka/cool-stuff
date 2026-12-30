// the worker and the cooperative fallback produce the same render data.
import { bakeShore, bakeTiles } from "./scene-ocean.js";
import { ground } from "./scene-waves.js";
import { buildCoast, rngOf, SHAPE } from "./scene-coast.js";
import { noiseData, pause } from "./scene-gl.js";
import { loosen, paired } from "./scene-pieces.js";
import { bakeAir } from "./scene-air.js";
import { bakeLight } from "./scene-bake.js";
import { survey } from "./scene-targets.js";

// only the main-thread fallback needs to subdivide the work. feed the
// unmodified cutter disjoint ranges in its usual order with one random stream.
async function batches(mesh, rnd, shape, signal) {
  const none = { pos: [], index: [], mesh: [], tips: [], count: 0 };
  const blank = { solid: none, water: none, rock: none, sea: none, trees: none };
  async function cut(name, part) {
    signal.throwIfAborted();
    return loosen({ ...blank, [name]: part }, rnd, shape);
  }
  async function sheet(name) {
    const source = mesh[name], parts = [], from = [], { arch } = shape;
    let key, best = Infinity, length = 0;
    for (let i = 0; i < source.index.length; i += 9000) {
      const index = source.index.slice(i, i + 9000);
      let lo = Infinity, hi = 0;
      for (let j = 0; j < index.length; j++) {
        lo = Math.min(lo, index[j]);
        hi = Math.max(hi, index[j]);
      }
      for (let j = 0; j < index.length; j++) index[j] -= lo;
      const span = a => a?.subarray(4 * lo, 4 * hi + 4);
      const slice = await cut(name, { index, pos: span(source.pos), relief: span(source.relief) });
      const part = name === "solid" ? slice.land : slice.waves, h = part.homes;
      if (h.key != null) {
        const j = h.key * 4;
        const d = Math.hypot(h[j] - arch.x, h[j + 1] - arch.crown, h[j + 2] - arch.z);
        if (d < best) { best = d; key = length + h.key; }
      }
      parts.push(part);
      for (const t of part.from) from.push(t + i / 3);
      length += h.length / 4;
    }
    const result = {
      pos: new Float32Array(length * 12), homes: new Float32Array(length * 4),
      relief: source.relief && new Uint8Array(length * 12), from,
    };
    let at = 0;
    for (const part of parts) {
      result.pos.set(part.pos, at * 3);
      result.relief?.set(part.relief, at * 3);
      result.homes.set(part.homes, at);
      at += part.homes.length;
    }
    if (key != null) result.homes.key = key;
    return result;
  }
  const land = await sheet("solid"), waves = await sheet("water");
  const homes = { land: land.homes, water: waves.homes };
  for (const name of ["rock", "sea", "trees"]) {
    const source = mesh[name], fir = name === "trees", label = fir ? "fir" : name;
    const stride = fir ? source.mesh.length / 3 + source.tips.length : 4;
    const step = Math.max(1, Math.floor(24000 / stride));
    homes[label] = new Float32Array(source.count * stride);
    for (let i = 0; i < source.count; i += step) {
      const part = { ...source, count: Math.min(step, source.count - i) };
      for (const k of fir ? ["roots", "forms"] : ["pos", "meta"]) {
        part[k] = source[k].subarray(i * (k === "pos" ? 3 : 4));
      }
      const slice = await cut(name, part);
      homes[label].set(slice.homes[label], i * stride);
    }
  }
  return { land, waves, homes };
}

export async function build({ seed, small, flying }, signal) {
  let start = performance.now();
  const rest = async () => {
    if (!signal || performance.now() - start < 2) return;
    await pause();
    signal.throwIfAborted();
    start = performance.now();
  };
  const { land, mesh } = await buildCoast(seed, small, rest);
  signal?.throwIfAborted();
  let sea = await bakeShore(ground(land));
  // without a worker there is no second one for the waves either
  if (signal) sea = { ...sea, ...await bakeTiles(small) };
  signal?.throwIfAborted();
  mesh.cache = await bakeLight(land, mesh, rest);
  mesh.air = await bakeAir(land, mesh, rest);
  // the sampler and the mesh builders no longer need their scratch fields
  delete land.grit;
  delete land.weight;
  const noise = await noiseData();
  if (flying) {
    const cut = signal ? batches : loosen;
    const loose = await cut(mesh, rngOf(seed + "/pieces"), { ...SHAPE, arch: land.shore.arch }, signal);
    mesh.loose = await paired(mesh, loose);
    await rest();
    mesh.survey = survey(mesh, land);
  }
  return { land, mesh, sea, noise, key: mesh.loose?.homes.land.key };
}

// functions like land.n and Points.rnd exist only during construction
export function transfers(data) {
  const buffers = new Set();
  function visit(o) {
    if (ArrayBuffer.isView(o)) buffers.add(o.buffer);
    else if (o instanceof ArrayBuffer) buffers.add(o);
    else if (o && typeof o === "object") {
      for (const k of Object.keys(o)) {
        if (typeof o[k] === "function") delete o[k];
        else visit(o[k]);
      }
    }
  }
  visit(data);
  return [...buffers];
}

/**
 * the coast, and the worker that made it: in a storm it goes on to solve the lightning.
 * a second one makes the waves meanwhile
 */
export async function loadCoast(request, signal) {
  const workers = [];
  const ask = (request) => {
    const worker = new Worker(new URL("./scene-worker.js", import.meta.url), { type: "module" });
    workers.push(worker);
    return new Promise((resolve, reject) => {
      const fail = e => { e.preventDefault(); reject(e); };
      worker.onerror = worker.onmessageerror = fail;
      worker.onmessage = ({ data }) => data?.error ? reject(data.error) : resolve(data);
      signal.addEventListener("abort", reject, { once: true });
      worker.postMessage(request);
    });
  };
  try {
    const [result, tiles] = await Promise.all([ask(request), ask({ tiles: true, small: request.small })]);
    workers.pop().terminate();
    Object.assign(result.sea, tiles);
    // structured clone drops properties added to typed arrays
    if (result.key != null) result.mesh.loose.homes.land.key = result.key;
    return { ...result, worker: workers[0] };
  } catch {
    for (const worker of workers) worker.terminate();
    signal.throwIfAborted();
  }
  const data = await build(request, signal);
  transfers(data);
  return data;
}
