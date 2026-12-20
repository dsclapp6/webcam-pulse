// The page's heartbeat: red that flushes outward from the number.
// The camera reads tiny color changes on a face that the screen is lighting. So while it is on (`steady`), the whole
// page gives off the same light all the time: the edges clear exactly as much as the middle reddens.

export const RISE = 0.09; // seconds: blood arrives fast
const FALL = 0.24;        // and drains slowly
const SPREAD = 0.42;      // seconds for the flush to cross one page height
const RED = [0.9, 0.015, 0.02]; // linear light
const GREY = [0.86, 0.83, 0.83];
const NUMBER = [0.195, 0.002, 0.007];
const TOTAL = [0.2, 0.42, 0.42]; // light a steady page always holds back

const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const SCREEN = Float32Array.from({ length: 4097 }, (_, i) => 255 * (i / 4096 <= 0.0031308 ? (i / 4096) * 12.92 : 1.055 * (i / 4096) ** (1 / 2.4) - 0.055));

/** Strength of a beat, 0 to 1, `age` seconds after it starts, when beats are `period` seconds apart. */
export function beat(age, period) {
  age -= Math.floor(age / period) * period;
  if (age >= RISE) return Math.exp((RISE - age) / FALL);
  const left = Math.exp((RISE - period) / FALL), x = age / RISE;
  return left + (1 - left) * x * x * (3 - 2 * x);
}

/** Big areas change at most twice a second, because fast flashing can harm. Above 120 bpm every second beat flushes. */
export function flushEvery(rate) {
  return Math.ceil(rate / 120);
}

/**
 * Paints one frame into RGBA `pixels`.
 * x, y: the number's center, 0 to 1. aspect: page width / height. age, period: seconds. life: 0 grey to 1 alive.
 * steady: hold the total light constant. mask: how much of each pixel the number covers, 0 to 255, every fourth value.
 */
export function paint(pixels, w, h, { x, y, aspect, age, period, life = 1, steady = false, mask = null }) {
  const n = w * h, red = new Float32Array(n);
  let open = 0, flushed = 0; // page not under the number, and the red on it
  for (let j = 0, i = 0; j < h; j++) for (let k = 0; k < w; k++, i++) {
    const r = Math.hypot(((k + 0.5) / w - x) * aspect, (j + 0.5) / h - y), bare = 1 - (mask ? mask[i * 4 + 3] / 255 : 0);
    red[i] = (0.14 + 0.6 * Math.exp(-((r / 0.5) ** 2))) * beat(age - r * SPREAD, period);
    open += bare;
    flushed += bare * red[i];
  }
  let base = [0, 0.06, 0.06], gain = 1;
  if (steady) {
    const spare = TOTAL.map((v, c) => Math.max(0, v * n - (n - open) * (1 - NUMBER[c])));
    if (flushed) gain = Math.min(1, ...spare.map((v, c) => v / (flushed * (1 - RED[c])))); // on a small page the number leaves less to spare
    base = spare.map((v, c) => (v - gain * flushed * (1 - RED[c])) / open);
  }
  for (let i = 0; i < n; i++) {
    const grain = ((i * 0.7548776662466927) % 1 + (Math.floor(i / w) * 0.5698402909980532) % 1) % 1; // fixed pattern: finer steps than the screen's 256
    for (let c = 0; c < 3; c++) {
      const light = life * (1 - base[c] - gain * red[i] * (1 - RED[c])) + (1 - life) * GREY[c];
      pixels[i * 4 + c] = Math.floor(SCREEN[Math.round(4096 * Math.max(0, Math.min(1, light)))] + grain);
    }
    pixels[i * 4 + 3] = 255;
  }
}

/** Mean linear light of a painted frame and the number on it: what reaches the visitor's face. */
export function lightOf(pixels, mask) {
  const sum = [0, 0, 0], n = pixels.length / 4;
  for (let i = 0; i < n; i++) {
    const m = mask ? mask[i * 4 + 3] / 255 : 0;
    for (let c = 0; c < 3; c++) sum[c] += (1 - m) * linear(pixels[i * 4 + c] / 255) + m * NUMBER[c];
  }
  return sum.map((v) => v / n);
}
