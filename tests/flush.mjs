// Checks the website's beat: it must not flash too fast, and its light must not fool the reading. Needs Node.
//   node tests/flush.mjs
import { paint, lightOf, flushEvery } from "../web/flush.js";
import { Reader, simulate } from "../web/pulse.js";

const h = 60, rates = [45, 60, 72, 95, 120, 121, 150, 180, 240];

/** A stand-in for the number: two thick bars that swell with the beat. */
function number(w, x, y, swell) {
  const mask = new Uint8ClampedArray(w * h * 4), half = 0.22 * h * Math.min(1, w / 42) * (1 + 0.1 * swell);
  for (let j = 0; j < h; j++) for (let k = 0; k < w; k++) {
    const across = Math.abs(Math.abs(k - x * w) - half * 0.8), down = Math.abs(j - y * h);
    if (across < half * 0.45 && down < half) mask[(j * w + k) * 4 + 3] = 255;
  }
  return mask;
}

/** Light given off over one flush, 60 frames a second. */
function cycle(w, aspect, rate, steady) {
  const pixels = new Uint8ClampedArray(w * h * 4), period = (60 / rate) * flushEvery(rate), out = [];
  for (let t = 0; t < period; t += 1 / 60) {
    const mask = number(w, 0.5, 0.52, Math.exp(-((t * rate) / 60 % 1) * 4));
    paint(pixels, w, h, { x: 0.5, y: 0.52, aspect, age: t, period, steady, mask });
    out.push(lightOf(pixels, mask));
  }
  return { period, light: out };
}

const GREY = [0.86, 0.83, 0.83];
let worst = 0;
const beats = {};
for (const [name, w, aspect] of [["desktop", 96, 1.6], ["phone", 28, 0.46]]) for (const rate of rates) {
  const { period, light } = cycle(w, aspect, rate, true);
  if (1 / period > 2.0001) throw new Error(`${rate} bpm flushes ${1 / period} times a second`);
  for (let c = 0; c < 3; c++) {
    const v = light.map((l) => l[c]), swing = (Math.max(...v) - Math.min(...v)) / Math.max(...v);
    worst = Math.max(worst, swing);
  }
  beats[name + rate] = { steady: light, free: cycle(w, aspect, rate, false).light, period };
}
if (worst > 0.001) throw new Error(`the page's light changes by ${worst * 100}% while the camera is on`);

/** A face lit by the room and, for 60% of its light, by a page that is already beating at `shown`. */
function read(kind, shown, heart) {
  const { [kind]: light, period } = beats["phone" + shown];
  const mean = [0, 1, 2].map((c) => light.reduce((a, l) => a + l[c], 0) / light.length), reader = new Reader();
  for (let i = 0; i < 450; i++) {
    const t = i / 30, alive = 1 - Math.exp(-Math.max(0, t - 6) / 1.2); // the page turns from grey to red on the way
    const now = light[Math.floor(((t % period) / period) * light.length)].map((v, c) => alive * v + (1 - alive) * GREY[c]);
    const skin = heart ? simulate(t, heart) : simulate(t, 60).map((v, c) => [180, 120, 100][c] + (v - [180, 120, 100][c]) * 0.02 + 0.15 * (Math.random() + Math.random() + Math.random() - 1.5) * 2);
    reader.add(t, skin.map((v, c) => v * (0.4 + (0.6 * now[c]) / mean[c])));
  }
  const { state, rate } = reader.read();
  return state === "fair" || state === "strong" ? rate : null;
}
const score = {};
for (const kind of ["free", "steady"]) {
  let fooled = 0, right = 0, n = 0;
  for (const shown of [60, 72, 95]) for (let k = 0; k < 20; k++) {
    n++;
    if (read(kind, shown, 0) !== null) fooled++;
    if (Math.abs((read(kind, shown, 84) ?? 0) - 84) <= 3) right++;
  }
  score[kind] = { fooled: fooled / n, right: right / n };
}
if (score.steady.fooled > 0.05 || score.steady.right < 0.95) throw new Error(`the page's own beat disturbs the reading: ${JSON.stringify(score)}`);
if (score.free.fooled < 0.5) throw new Error("this test can no longer tell steady light from unsteady light");
console.log(`flush ok: at most 2 a second, light steady within ${(worst * 100).toFixed(3)}%. ` +
  `With it, a face with no pulse got a number ${score.steady.fooled * 100}% of the time and a true 84 was read ${score.steady.right * 100}% of the time. ` +
  `Without steady light: ${Math.round(score.free.fooled * 100)}% and ${Math.round(score.free.right * 100)}%.`);
