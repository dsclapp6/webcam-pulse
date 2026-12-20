// The same method as pulse.py. tests/parity.py checks that both give the same numbers.

export const RATE = 30;      // samples per second after evening out the frame times
export const WINDOW = 15;    // seconds of signal behind each reading
export const START = 10;     // seconds needed before the first reading
const MAX_GAP = 1;           // a longer pause between frames restarts the window, in seconds
export const MIN_FPS = 8;           // with fewer frames, a fast pulse looks like a slower one
const LOW = 42, HIGH = 240;  // beats per minute
const SHOW = 0.35, STRONG = 0.5, WALL = 0.2; // chosen on real faces, see BUILD_LOG.md

/** Camera frames arrive unevenly. Work out the color at evenly spaced times instead. */
export function resample(times, colors) {
  const n = Math.floor((times.at(-1) - times[0]) * RATE + 1e-9) + 1, out = [];
  for (let i = 0, k = 0; i < n; i++) {
    const t = times[0] + i / RATE;
    while (k < times.length - 2 && times[k + 1] <= t) k++;
    const f = Math.min(1, (t - times[k]) / (times[k + 1] - times[k]));
    out.push(colors[k].map((v, c) => v + (colors[k + 1][c] - v) * f));
  }
  return out;
}

/** POS (Wang et al. 2017): skin color over time -> pulse wave. */
export function pos(rgb) {
  const l = Math.floor(1.6 * RATE), wave = new Float64Array(rgb.length);
  const p = new Float64Array(l), s1 = new Float64Array(l), s2 = new Float64Array(l);
  for (let m = 0; m + l <= rgb.length; m++) {
    const mean = [0, 0, 0];
    for (let i = 0; i < l; i++) for (let c = 0; c < 3; c++) mean[c] += rgb[m + i][c] / l;
    for (let i = 0; i < l; i++) {
      const [r, g, b] = rgb[m + i].map((v, c) => v / mean[c]); // normalize away brightness level
      s1[i] = g - b;
      s2[i] = g + b - 2 * r;
    }
    const mix = deviation(s1) / (deviation(s2) + 1e-9); // mix so lighting and motion cancel
    for (let i = 0; i < l; i++) p[i] = s1[i] + mix * s2[i];
    const level = average(p);
    for (let i = 0; i < l; i++) wave[m + i] += p[i] - level;
  }
  return wave;
}

const average = (x) => x.reduce((a, b) => a + b, 0) / x.length;
function deviation(x) {
  const m = average(x);
  return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / x.length);
}

/** Strength of every rhythm a heart could have, one per beat per minute. */
export function spectrum(wave) {
  const n = wave.length, level = average(wave), rates = [], power = [];
  const x = wave.map((v, i) => (v - level) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))));
  for (let rate = LOW; rate <= HIGH; rate++) {
    let re = 0, im = 0;
    const step = (2 * Math.PI * rate) / 60 / RATE;
    for (let i = 0; i < n; i++) { re += x[i] * Math.cos(step * i); im -= x[i] * Math.sin(step * i); }
    rates.push(rate);
    power.push((re * re + im * im) * Math.sqrt(rate)); // small head movements are strongest at slow rhythms
  }
  return { rates, power };
}

/** Strongest rhythm, and quality: the share of the signal at that rhythm. */
export function bpm(wave) {
  const { rates, power } = spectrum(wave), rate = rates[power.indexOf(Math.max(...power))];
  const total = power.reduce((a, b) => a + b, 0);
  const near = power.reduce((a, p, i) => a + (Math.abs(rates[i] - rate) < 9 ? p : 0), 0);
  return { rate, quality: total ? near / total : 0, rates, power };
}

/** Collects colors with their times and turns the last WINDOW seconds into a reading. */
export class Reader {
  samples = [];

  /** skin: mean color of the skin patches. walls: color beside the head, left and right (null if out of frame). */
  add(t, skin, walls = []) {
    const gap = this.samples.length ? t - this.samples.at(-1).t : 0.001;
    if (gap <= 0 || gap > MAX_GAP) this.samples = [];
    this.samples.push({ t, skin, walls });
    while (t - this.samples[0].t > WINDOW) this.samples.shift();
  }

  get seconds() {
    return this.samples.length ? this.samples.at(-1).t - this.samples[0].t : 0;
  }

  /** Lowest frame rate over any 5 seconds' worth of frames. An average would hide a camera that slows down partway. */
  get slowest() {
    const n = 5 * MIN_FPS, s = this.samples;
    if (s.length <= n) return (s.length - 1) / this.seconds;
    return n / s.slice(n).reduce((most, { t }, i) => Math.max(most, t - s[i].t), 0);
  }

  /** state is "starting", "slow", "weak", "wall", "fair" or "strong"; only the last two are worth a number. */
  read() {
    if (this.seconds < START) return { state: "starting", quality: 0 };
    if (this.slowest < MIN_FPS - 1e-6) return { state: "slow", quality: 0 };
    const times = this.samples.map((s) => s.t);
    const skin = bpm(pos(resample(times, this.samples.map((s) => s.skin))));
    let state = skin.quality > STRONG ? "strong" : skin.quality > SHOW ? "fair" : "weak";
    if (state !== "weak") {
      for (let k = 0; k < this.samples[0].walls.length; k++) {
        const colors = this.samples.map((s) => s.walls[k]);
        if (!colors.every(Boolean)) continue;
        const wall = bpm(pos(resample(times, colors)));
        if (Math.abs(wall.rate - skin.rate) <= 5 && wall.quality > WALL) state = "wall";
      }
    }
    return { state, ...skin };
  }
}

/** Landmarks -> 3 skin patches (forehead, cheeks) and 2 wall patches, tilted with the face. */
export function patches(points) {
  const [left, right, , mouth] = points, eyes = [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2];
  const d = Math.hypot(right[0] - left[0], right[1] - left[1]);
  const across = [(right[0] - left[0]) / d, (right[1] - left[1]) / d], down = [-across[1], across[0]];
  const m = (mouth[0] - eyes[0]) * down[0] + (mouth[1] - eyes[1]) * down[1];
  const at = (x, y, a, b) => ({ x: eyes[0] + x * across[0] + y * down[0], y: eyes[1] + x * across[1] + y * down[1], a, b, across, down });
  return {
    skin: [at(0, -0.62 * d, 0.5 * d, 0.2 * d), at(-0.6 * d, 0.55 * m, 0.2 * d, 0.25 * m), at(0.6 * d, 0.55 * m, 0.2 * d, 0.25 * m)],
    walls: [at(-2.3 * d, 0, 0.4 * d, 0.4 * d), at(2.3 * d, 0, 0.4 * d, 0.4 * d)],
  };
}

/** Mean RGB inside a tilted rectangle, or null if it is outside the picture. `read(x, y, w, h)` returns RGBA pixels. */
export function patchColor(read, width, height, { x, y, a, b, across, down }) {
  const rx = Math.abs(across[0]) * a + Math.abs(down[0]) * b, ry = Math.abs(across[1]) * a + Math.abs(down[1]) * b;
  const x0 = Math.max(Math.floor(x - rx), 0), y0 = Math.max(Math.floor(y - ry), 0);
  const w = Math.min(Math.ceil(x + rx) + 1, width) - x0, h = Math.min(Math.ceil(y + ry) + 1, height) - y0;
  if (w <= 0 || h <= 0) return null;
  const pixels = read(x0, y0, w, h), sum = [0, 0, 0];
  let n = 0;
  for (let j = 0, i = 0; j < h; j++) for (let k = 0; k < w; k++, i += 4) {
    const px = x0 + k - x, py = y0 + j - y;
    if (Math.abs(px * across[0] + py * across[1]) > a || Math.abs(px * down[0] + py * down[1]) > b) continue;
    sum[0] += pixels[i]; sum[1] += pixels[i + 1]; sum[2] += pixels[i + 2];
    n++;
  }
  return n ? sum.map((v) => v / n) : null;
}

/** Simulated skin color at time t: a faint pulse, light swinging 20 times harder, and noise. */
export function simulate(t, rate, phase = 0) {
  const beat = Math.sin(2 * Math.PI * (rate / 60) * t + phase), light = 1 + 0.05 * Math.sin(2 * Math.PI * 0.1 * t);
  return [[180, 0.0007], [120, 0.0025], [100, 0.001]].map(([level, depth]) =>
    level * (1 - depth * beat) * light + 0.15 * Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()));
}
