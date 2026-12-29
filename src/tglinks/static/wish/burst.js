// a card's picture breaks into voxels which stream up to the clouds,
// or fall back into the frame when the reservation is undone.

const TIME = 1500; // ms
const clamp = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** a puff of vapour: overlapping soft discs, drawn once and stamped */
function puffSprite() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4, r = 5 + i * 1.5, x = 64 + Math.cos(a) * r, y = 64 + Math.sin(a) * r * 0.8;
    const soft = g.createRadialGradient(x, y, 0, x, y, 34);
    soft.addColorStop(0, "rgba(226,226,232,.16)");
    soft.addColorStop(1, "rgba(226,226,232,0)");
    g.fillStyle = soft;
    g.fillRect(0, 0, 128, 128);
  }
  return c;
}

/** the picture as tiles. it is cross-origin, so the greys are made up */
function tiles(w, h) {
  const size = Math.max(9, Math.sqrt((w * h) / 420));
  const nx = Math.max(1, Math.round(w / size)), ny = Math.max(1, Math.round(h / size));
  const out = [], sx = w / nx, sy = h / ny, seed = Math.random() * 9;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const u = i / nx, v = j / ny;
      const tone = 0.42 + 0.2 * Math.sin(u * 5 + seed) * Math.cos(v * 4 - seed) + 0.34 * (Math.random() - 0.5);
      out.push({
        x: (i + 0.5) * sx, y: (j + 0.5) * sy, w: sx, h: sy, grey: Math.round(70 + 175 * clamp(tone)),
        // the top goes first, ragged, as if a gust caught it
        wait: 0.03 + 0.2 * v + 0.13 * Math.random(), a: Math.random() * 6.28, r: Math.random(),
      });
    }
  }
  return out;
}

/** where a tile is at 0..1 of its own flight; a closed form, so it also runs backwards */
function flight(p, k, x0, y0, to) {
  const t = k * 1.15, drag = (1 - Math.exp(-2.6 * t)) / 2.6;
  // thrown up and out, slowed by the air, bent by two octaves of curl
  const swing = 46 * t;
  const x = x0 + Math.cos(p.a) * 150 * drag + swing * Math.sin(y0 * 0.021 + t * 5 + p.a * 0.3);
  const y = y0 - (190 + 240 * p.r) * drag + 60 * t * t + swing * 0.7 * Math.cos(x0 * 0.019 - t * 4);
  const pull = smooth(0.22, 1, k) ** 1.35;
  return [x + (to.x + (p.r - 0.5) * to.wide - x) * pull, y + (to.y + Math.sin(p.a) * to.wide * 0.2 - y) * pull];
}

/** falls from above, hits its place and bounces once or twice */
function landing(p, k, x0, y0, to) {
  const hit = 0.62;
  if (k < hit) {
    const s = k / hit, x = to.x + (p.r - 0.5) * Math.max(to.wide, 120);
    const side = 1 - (1 - s) * (1 - s);
    return [x + (x0 - x) * side + 26 * Math.sin(s * 3.14 + p.a) * (1 - s), to.y + (y0 - to.y) * s * s];
  }
  const s = (k - hit) / (1 - hit);
  return [x0, y0 - Math.abs(Math.sin(s * 6.28)) * 16 * (1 - s) ** 2];
}

/** little cubes seen from a corner, one per shade, like the voxels of the scene */
function cubeSprites() {
  return Array.from({ length: 8 }, (_, i) => {
    const c = document.createElement("canvas"), v = 90 + i * 23;
    c.width = c.height = 40;
    const g = c.getContext("2d"), x = 17.3;
    const side = (k, ...p) => {
      g.fillStyle = `rgb(${v * k},${v * k},${v * k})`;
      g.beginPath();
      for (const [px, py] of p) g.lineTo(20 + px, 20 + py);
      g.fill();
    };
    side(1, [0, -20], [x, -10], [0, 0], [-x, -10]);
    side(0.62, [-x, -10], [0, 0], [0, 20], [-x, 10]);
    side(0.36, [x, -10], [0, 0], [0, 20], [x, 10]);
    return c;
  });
}

/** a flat tile of the picture which turns into a cube as it comes loose */
function voxel(g, cubes, p, x, y, small, alpha, loose) {
  const w = p.w * small, h = p.h * small;
  if (loose < 1) {
    g.globalAlpha = alpha * (1 - loose);
    g.fillStyle = `rgb(${p.grey},${p.grey},${p.grey})`;
    g.fillRect(x - w / 2 + 0.4, y - h / 2 + 0.4, w - 0.8, h - 0.8);
  }
  if (loose > 0) {
    const size = w * 1.15;
    g.globalAlpha = alpha * loose;
    g.drawImage(cubes[Math.min(7, Math.floor((p.grey - 70) / 22))], x - size / 2, y - size / 2, size, size);
  }
}

function fog(g, puff, puffs, box, k, reverse) {
  g.save();
  g.beginPath();
  g.rect(box.left, box.top, box.width, box.height);
  g.clip();
  for (const p of puffs) {
    // in: rolls up from the bottom edge. out: is blown off to the sides
    const t = clamp((k - p.wait) / 0.62);
    const show = reverse ? (1 - smooth(0.05, 0.6, k)) : Math.max(0, Math.sin(Math.PI * t)) ** 0.8;
    if (show <= 0) continue;
    const size = box.width * p.size * (0.75 + 0.6 * (reverse ? k : t));
    const x = box.left + box.width * (reverse ? p.x + (p.x - 0.5) * 2.4 * k : p.x + p.drift * t);
    const y = box.top + box.height * (reverse ? 0.75 - p.rise * 0.6 - 0.4 * k : 1.12 - p.rise * t);
    g.globalAlpha = show * 0.62;
    g.drawImage(puff, x - size / 2, y - size * 0.4, size, size * 0.8);
  }
  g.restore();
}

export function burst(frameEl, { to = null, reverse = false, reduced = false } = {}) {
  const first = frameEl?.getBoundingClientRect();
  if (reduced || !first?.width || !first.height || first.bottom < 0 || first.top > innerHeight) {
    return Promise.resolve();
  }
  const canvas = document.createElement("canvas"), g = canvas.getContext("2d");
  if (!g) return Promise.resolve();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  // without the scrollbar, because that is the box `inset: 0` fills
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  canvas.width = vw * dpr;
  canvas.height = vh * dpr;
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:60";
  document.body.append(canvas);
  g.scale(dpr, dpr);

  const parts = tiles(first.width, first.height), puff = puffSprite(), cubes = cubeSprites();
  const puffs = Array.from({ length: 13 }, (_, i) => ({
    x: (i + 0.5) / 13 + (Math.random() - 0.5) * 0.1, drift: (Math.random() - 0.5) * 0.3, wait: 0.3 * Math.random(),
    size: 0.5 + 0.4 * Math.random(), rise: 0.3 + 0.75 * Math.random(),
  }));

  return new Promise((done) => {
    let start = 0;
    const end = () => { canvas.remove(); done(); };
    const draw = (now) => {
      start ||= now;
      const k = (now - start) / TIME;
      if (k >= 1 || !frameEl.isConnected) return end();
      // the page may scroll under the flight, so the frame is asked where it is
      const box = frameEl.getBoundingClientRect();
      const goal = to ? { x: to.x, y: to.y, wide: 14 } : { x: box.left + box.width / 2, y: -90, wide: 260 };
      g.clearRect(0, 0, vw, vh);
      fog(g, puff, puffs, box, k, reverse);
      for (const p of parts) {
        const x0 = box.left + p.x, y0 = box.top + p.y;
        const own = clamp((k - p.wait) / (reverse ? 0.6 : 0.63));
        const [x, y] = reverse ? landing(p, own, x0, y0, goal) : flight(p, own, x0, y0, goal);
        const loose = reverse ? 1 - smooth(0.4, 0.7, own) : smooth(0, 0.2, own);
        const small = reverse ? 0.35 + 0.65 * smooth(0.1, 0.62, own) : 1 - (to ? 0.8 : 0.55) * smooth(0.12, 0.95, own);
        const alpha = reverse
          ? smooth(0, 0.12, own) * (1 - smooth(0.82, 1, k))
          : smooth(0, 0.06, k) * (1 - smooth(0.93, 1, own));
        if (alpha > 0.01) voxel(g, cubes, p, x, y, small, alpha, loose);
      }
      g.globalAlpha = 1;
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  });
}
