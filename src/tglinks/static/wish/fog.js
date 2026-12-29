// one soft tileable fog texture, white with alpha, made on the first call.

const N = 256;
let made;

export function fogUrl() {
  if (made) return made;
  let s = 20261229;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = N;
  const g = canvas.getContext("2d");
  // heaps of soft discs. a disc over an edge is drawn again on the other side,
  // so the tile has no seam
  for (let heap = 0; heap < 11; heap++) {
    const cx = next() * N, cy = next() * N, spread = 25 + 35 * next();
    for (let i = 0; i < 22; i++) {
      const a = next() * 6.28, d = spread * Math.sqrt(next());
      const x = (cx + Math.cos(a) * d * 1.6 + N) % N, y = (cy + Math.sin(a) * d * 0.7 + N) % N;
      const r = 13 + 37 * next() ** 2, alpha = 0.05 + 0.08 * next();
      for (const ox of [-N, 0, N]) {
        for (const oy of [-N, 0, N]) {
          const px = x + ox, py = y + oy;
          if (px < -r || py < -r || px > N + r || py > N + r) continue;
          const soft = g.createRadialGradient(px, py, 0, px, py, r);
          soft.addColorStop(0, `rgba(235,235,238,${alpha})`);
          soft.addColorStop(0.5, `rgba(235,235,238,${alpha * 0.45})`);
          soft.addColorStop(1, "rgba(235,235,238,0)");
          g.fillStyle = soft;
          g.fillRect(px - r, py - r, 2 * r, 2 * r);
        }
      }
    }
  }
  return (made = canvas.toDataURL("image/png"));
}
