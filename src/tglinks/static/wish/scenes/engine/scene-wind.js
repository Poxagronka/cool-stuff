// the derivative of the travel clock is the gust speed. integrating
// analytically keeps clouds moving forward even as a gust subsides.
export function windAt(t) {
  const a = 1.24 * t, b = 2.17 * t + 0.6, c = 0.57 * t;
  return [
    0.92 + 0.31 * Math.sin(a) + 0.17 * Math.sin(b) + 0.21 * Math.sin(c),
    0.92 * t - 0.31 / 1.24 * Math.cos(a) - 0.17 / 2.17 * Math.cos(b) - 0.21 / 0.57 * Math.cos(c),
  ];
}

// the trunk of a fir: where it splits, how far each half leans out, how much of the bow goes
// back. the script and the shader share it, or the flames leave the wood.
export const TRUNK = { split: 0.38, left: -0.021, right: 0.62, drop: 0.34, out: 0.13, back: 0.32 };

// the same bending law as the vertex shader, so that a moving tip
// and its electrode coincide throughout the return stroke
export function firTip({ roots, forms }, i, t, wind) {
  const x = roots[i], z = roots[i + 2], h = roots[i + 3];
  const phase = 4.7 * t - 9 * x + 3.1 * z + 2 * forms[i + 3];
  const bow = h * (0.046 + wind * (0.129 + 0.045 * Math.sin(phase) + 0.024 * Math.sin(1.71 * phase)));
  return [x + forms[i + 2] + bow, roots[i + 1] + h, z - TRUNK.back * bow];
}
