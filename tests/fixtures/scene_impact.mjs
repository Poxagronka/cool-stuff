// sample the same rows the gpu receives, including the last instant before each tail is retired
import assert from "node:assert/strict";
import { build } from "./scene-build.js";
import { ARCH, FIR, PEAK, SAND, SEA } from "./scene-coast.js";
import { LEADER } from "./scene-discharge.js";
import { CHIPS, CLOD, FUME, GRIT, STEAM, Sprites } from "./scene-impact.js";
import { Moods } from "./scene-moods.js";
import { Storm } from "./scene-storm.js";
import { windAt } from "./scene-wind.js";

const { mesh, land } = await build({ seed: "live", small: true, flying: true });
const mood = new Moods({ weather: "storm" }).frame(0);
const storm = () => new Storm("live", mesh, land, null, false, mood);
const batch = new Sprites();
function strike(s, kind, i = 0) {
  s.pending = { target: s.targets.lists[kind][i], source: [0, 1, 0], power: 1 };
  s.start();
}
function frame(s, dt, time, extra = 1) {
  s.wind = windAt(40 + time);
  s.aftermath(dt, 40 + time);
  batch.count = 0;
  batch.extra = extra;
  for (const e of s.events) e.draw(batch, s.wind, s.targets);
  assert.ok(batch.count < CHIPS);
  return batch.data.slice(0, batch.count * 12);
}

function particles(rows, shape) {
  const list = [];
  for (let k = 0; k < rows.length; k += 12) if (rows[k + 7] === shape) list.push(rows.subarray(k, k + 12));
  return list;
}

const eps = 1e-5;
for (const [kind, end] of [25, 9.5, 9, 5.5, 8].entries()) {
  const s = storm();
  strike(s, kind);
  let prev = -LEADER;
  const last = kind === SEA ? end : Math.max(19, end);
  for (const t of [-eps, eps, 1, 7, end - 1, end - eps, end + eps, 15, last - eps, last + eps].sort((a, b) => a - b)) {
    const rows = frame(s, t - prev, t);
    prev = t;
    assert.ok(rows.every(Number.isFinite));
    const max = (...shapes) => rows.reduce((a, v, i) =>
      i % 12 === 3 && (!shapes.length || shapes.includes(rows[i + 4])) ? Math.max(a, v) : a, 0);
    if (t < 0 || t >= last) assert.equal(rows.length, 0);
    if (t === eps || t === last - eps) assert.ok(max() < 1e-5);
    if (t === 1 || t === 7) assert.equal(max(3) > 0, kind === FIR);
    if (t === 1) assert.equal(max(6) > 0, kind === FIR || kind === ARCH);
    if (t === 15) assert.equal(max(0, CLOD) > 0, kind !== SEA);
    if (t === end - 1) assert.ok(max(2, 5, STEAM, FUME, GRIT) > 0);
    if (t >= end - eps) assert.ok(max(2, 5, STEAM, FUME, GRIT) < 1e-5);
  }
}

// cast down through the original triangles, independently of the height map and the bins
function surface(x, z) {
  const { pos: p, index } = mesh.solid;
  let top = -Infinity;
  for (let k = 0; k < index.length; k += 3) {
    const a = 4 * index[k], b = 4 * index[k + 1], c = 4 * index[k + 2];
    if (x < Math.min(p[a], p[b], p[c]) || x > Math.max(p[a], p[b], p[c])) continue;
    const side = (i, j) => (p[i] - x) * (p[j + 2] - z) - (p[j] - x) * (p[i + 2] - z);
    const u = side(b, c), v = side(c, a), w = side(a, b), sum = u + v + w;
    if (Math.abs(sum) < 1e-12 || (Math.min(u, v, w) < 0 && Math.max(u, v, w) > 0)) continue;
    top = Math.max(top, (u * p[a + 1] + v * p[b + 1] + w * p[c + 1]) / sum);
  }
  return top;
}

for (const kind of [FIR, PEAK, ARCH, SAND]) {
  const s = storm();
  let checked = 0;
  for (let i = 0; i < Math.min(8, s.targets.lists[kind].length); i++) {
    const run = storm();
    strike(run, kind, i);
    frame(run, LEADER, 0);
    const moving = frame(run, 1.3, 1.3), landed = frame(run, 5.7, 7);
    for (const rows of kind === PEAK ? [moving, landed] : [landed]) {
      for (let k = 0; k < rows.length; k += 12) {
        if (rows[k + 7] !== (kind === SAND ? CLOD : 0)) continue;
        const top = surface(rows[k], rows[k + 2]);
        if (top < 0) continue;
        const gap = rows[k + 1] - top;
        assert.ok(gap >= -0.0001 && gap < (rows === moving ? 0.031 : 0.004), [kind, i, gap]);
        checked++;
      }
    }
  }
  assert.ok(checked > 0);
}

// the lower rung can drop alternate folds but must still span the gap back to the source
for (const extra of [1, 0.16]) {
  for (const kind of [SEA, ARCH, PEAK, SAND]) {
    const s = storm();
    strike(s, kind);
    let prev = 0;
    for (const t of [0.35, 0.8, 1.6, 3, 5]) {
      const rows = frame(s, t - prev, t, extra), hit = s.events[0].hit;
      const of = shape => particles(rows, shape);
      prev = t;
      if (kind === SEA || kind === ARCH) {
        const folds = of(kind === SEA ? STEAM : FUME);
        assert.ok(folds.length >= 2 && folds.every(r => hit.every((v, i) => Math.abs(r[i] - v) < eps)));
        if (t >= 0.8) assert.ok(folds.some(r => r[5] > 1.5 * r[4] && r[3] > 0));
      } else if (kind === PEAK && t >= 1.6) {
        const bank = of(5);
        assert.ok(bank.length >= 3 && bank.every(r => r[5] < 0.5 * r[4] && r[2] > hit[2] + 0.15));
        assert.ok(Math.max(...bank.map(r => r[1])) - Math.min(...bank.map(r => r[1])) < Math.min(...bank.map(r => r[5])));
      } else if (kind === SAND && t === 0.35) {
        const clods = of(CLOD), sparks = of(6);
        assert.ok(clods.some(r => r[1] > hit[1]) && clods.every(r => r[8] <= 0.11));
        assert.ok(sparks.length >= 3 && sparks.length <= 6 && sparks.every(r => r[8] === 1));
        assert.ok(of(GRIT).some(r => r[3] > 0.25 && r[1] > hit[1]));
      } else if (kind === SAND && t >= 3) {
        assert.equal(of(6).length, 0);
        assert.ok(of(GRIT).some(r => r[0] > hit[0] && r[5] < 0.4 * r[4]));
      }
    }
  }
}

// the quick spray of white wood gives way to narrow flames and two glowing cuts
for (const extra of [1, 0.16]) {
  const s = storm();
  strike(s, FIR);
  const h = mesh.trees.roots[s.target.i + 3];
  for (let j = 0; j <= 2000; j++) {
    const rows = frame(s, j ? 0.01 : LEADER, j / 100, extra);
    const of = shape => particles(rows, shape);
    if (j === 55) assert.ok(of(6).filter(r => r[8] > 0.8 && Math.hypot(r[5], r[6], r[10]) > 0).length >= (extra === 1 ? 130 : 19));
    if (j === 140) assert.ok(of(6).some(r => r[8] < 0.6));
    if (j === 500 || j === 800) {
      const fire = of(3), smoke = of(2);
      assert.ok(fire.length >= 8 && fire.some(r => r[3] > 0.7 && r[5] > r[4] * 2));
      assert.ok(smoke.some(r => r[1] > s.events[0].hit[1] + 1.1 * h && r[3] > 0.08));
    }
    if (j === 1200 || j === 2000) {
      assert.equal(of(3).length, 0);
      assert.equal(of(7).length, 4);
      assert.ok(of(2).some(r => r[3] > 0.035));
    }
  }
}

// both kinds of fire die away before their embers. a break in the rain cannot restart one.
for (const rain of [0, 1]) {
  const s = storm(), end = 11.5 / (1 + 0.3 * rain);
  s.rain = rain;
  strike(s, FIR);
  frame(s, LEADER + end - eps, end - eps);
  assert.ok(s.fires[3] > 0 && s.fires[3] < 1e-5);
  frame(s, 2 * eps, end + eps);
  assert.equal(s.fires[3], 0);
  s.rain = 0;
  frame(s, 0.1, end + eps + 0.1);
  assert.ok(!s.fires[3] && s.embers[0] > 0);
}

// the fastest storm on both rungs. a new leader must leave every earlier row intact.
for (const extra of [1, 0.16]) {
  const s = storm();
  for (let i = 0; i < 1800; i++) {
    const rows = frame(s, 0.03, i * 0.03, extra);
    if (i % 102 === 0 && i < 900) {
      const n = i / 102;
      strike(s, [2, 0, 4, 0, 1, 0, 2, 0, 3][n], n % 2 ? (n - 1) / 2 : 0);
      assert.deepEqual(frame(s, 0, i * 0.03, extra), rows);
    }
    assert.ok(s.events.filter(e => e.light > 0).length <= 2);
    assert.ok(s.events.length <= 9);
  }
  assert.equal(s.events.length, 0);
  assert.equal(batch.count, 0);
}

// the storm goes off over a burning fir. the split may close only after the fire.
{
  const s = storm();
  strike(s, FIR);
  frame(s, LEADER + 1, 1);
  s.requested = false;
  for (let t = 2; t < 25; t++) {
    frame(s, 1, t);
    assert.equal(s.mend, 1);
  }
  frame(s, 1 - eps, 25 - eps);
  assert.ok(s.events.length === 1 && s.mend === 1);
  frame(s, 2 * eps, 25 + eps);
  assert.ok(s.events.length === 0 && s.mend < 1);
  frame(s, 2.9, 27.9);
  assert.ok(s.stumps.length === 1 && s.mend > 0 && s.cuts[1] === 1);
  frame(s, 0.2, 28.1);
  assert.ok(s.stumps.length === 0 && s.cuts.every(v => v === -1));
}

// a second strike finds the same fir already split. it must not close and open again.
{
  const s = storm();
  strike(s, FIR);
  frame(s, LEADER + 1, 1);
  frame(s, 24.5, 25.5);
  assert.equal(s.events.length, 0);
  strike(s, FIR);
  for (const dt of [0, LEADER - eps, 2 * eps, 0.1, 1]) {
    frame(s, dt, 26);
    assert.ok(s.stumps.length === 1 && s.events[0].open === 1 && s.cuts[1] === 1);
  }
}

// without a fir between them the traces overlap the most. the shaders have room for three.
{
  const s = storm(), chain = [ARCH, SAND, SEA, ARCH], gap = 3.06;
  let most = 0;
  for (let i = 0; i < 2400; i++) {
    if (i % 306 === 0 && i / 306 < chain.length) strike(s, chain[i / 306]);
    frame(s, gap / 306, i * gap / 306);
    const live = s.events.filter(e => e.age >= 0 && e.age < e.haze).length;
    assert.equal(s.kinds.filter(k => k >= 0).length, live);
    most = Math.max(most, live);
  }
  assert.equal(most, 3);
}
