// Reads the pulse from one box of the picture. The squares' signals come from demo/spots.py.
export const ROWS = 30, COLS = 24, TILE = 10, RATE = 15;
const RATES = Array.from({ length: 139 }, (_, i) => 42 + i);

/** The average signal of the squares in a box {top, left, bottom, right}, ends included. */
export function signal(spots, { top, left, bottom, right }) {
  const n = spots.length / (ROWS * COLS), out = new Float32Array(n);
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
    const at = (y * COLS + x) * n;
    for (let i = 0; i < n; i++) out[i] += spots[at + i];
  }
  const many = (bottom - top + 1) * (right - left + 1) * 42;
  return out.map((v) => v / many);
}

let waves;                                 // cosine and sine of every rate, made once
/** Strength of every rate from 42 to 180 beats a minute. */
export function power(x) {
  const n = x.length;
  waves ??= RATES.map((r) => {
    const c = new Float32Array(n), s = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)), a = (2 * Math.PI * r * i) / 60 / RATE;
      c[i] = w * Math.cos(a); s[i] = w * Math.sin(a);
    }
    return [c, s];
  });
  return waves.map(([c, s]) => { let a = 0, b = 0; for (let i = 0; i < n; i++) { a += x[i] * c[i]; b += x[i] * s[i]; } return a * a + b * b; });
}

/** The strongest rate in a signal. */
export const rate = (x) => { const p = power(x); return RATES[p.indexOf(Math.max(...p))]; };

/** For every square, with its neighbors, the share of its signal that is at the rate `beat`: 0 to 1. */
export function map(spots, beat) {
  return Float32Array.from({ length: ROWS * COLS }, (_, i) => {
    const y = Math.floor(i / COLS), x = i % COLS;
    const p = power(signal(spots, { top: Math.max(0, y - 1), left: Math.max(0, x - 1), bottom: Math.min(ROWS - 1, y + 1), right: Math.min(COLS - 1, x + 1) }));
    let near = 0, all = 0;
    p.forEach((v, k) => { all += v; if (Math.abs(RATES[k] - beat) <= 5) near += v; });
    return near / (all || 1);
  });
}
