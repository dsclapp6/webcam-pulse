// Face finder: runs Google's BlazeFace network (weights in face.bin, Apache 2.0) with plain arrays.
// The network is one 5x5 convolution, then 16 small blocks, then two output layers at two scales.

const CHANNELS = [24, 28, 32, 36, 42, 48, 56, 64, 72, 80, 88, 96, 96, 96, 96, 96];
const HALVES = new Set([2, 5, 11]); // blocks that halve the picture size
const SIZE = 128;

/** Stored as 16-bit floats to halve the download. */
function unpack(buffer) {
  const half = new Uint16Array(buffer), out = new Float32Array(half.length);
  for (let i = 0; i < half.length; i++) {
    const h = half[i], e = (h >> 10) & 31, m = h & 1023;
    out[i] = (h & 0x8000 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : 2 ** -24 * m);
  }
  return out;
}

export function makeDetector(buffer) {
  const weights = unpack(buffer);
  let at = 0;
  const take = (n) => weights.subarray(at, (at += n));
  const layer = (n, outputs) => ({ w: take(n * outputs), b: take(outputs) });

  const first = layer(5 * 5 * 3, 24);
  const blocks = [];
  let from = 24;
  for (const to of CHANNELS) {
    blocks.push({ depth: layer(9, from), point: layer(from, to), from, to });
    from = to;
  }
  const heads = [layer(88, 2), layer(96, 6), layer(88, 32), layer(96, 96)];
  if (at !== weights.length) throw new Error("face.bin has the wrong size");

  /** input: 128x128 RGB, interleaved, scaled to -1..1. Returns the best face as fractions of the input square. */
  return function detect(input) {
    let size = SIZE / 2, x = firstConv(input, first), middle;
    blocks.forEach(({ depth, point, from, to }, i) => {
      const step = HALVES.has(i) ? 2 : 1;
      const skip = step === 2 ? maxPool(x, size, from) : x;
      const y = pointwise(depthwise(x, size, from, step, depth), from, to, point);
      size /= step;
      for (let p = 0, n = size * size; p < n; p++) {
        for (let c = 0; c < to; c++) {
          const v = y[p * to + c] + (c < from ? skip[p * from + c] : 0);
          y[p * to + c] = v > 0 ? v : 0;
        }
      }
      x = y;
      if (i === 10) middle = x;
    });
    const scores = [pointwise(middle, 88, 2, heads[0]), pointwise(x, 96, 6, heads[1])];
    const shapes = [pointwise(middle, 88, 32, heads[2]), pointwise(x, 96, 96, heads[3])];

    let best = -Infinity, scale = 0, index = 0;
    scores.forEach((s, k) => s.forEach((v, i) => { if (v > best) { best = v; scale = k; index = i; } }));
    const grid = [16, 8][scale], cell = Math.floor(index / [2, 6][scale]);
    const cx = ((cell % grid) + 0.5) / grid, cy = (Math.floor(cell / grid) + 0.5) / grid;
    const points = []; // two eyes, nose tip, mouth, two ears
    for (let k = 2; k < 8; k++) {
      const o = index * 16 + k * 2;
      points.push([shapes[scale][o] / SIZE + cx, shapes[scale][o + 1] / SIZE + cy]);
    }
    return { score: 1 / (1 + Math.exp(-best)), points };
  };
}

function firstConv(x, { w, b }) {
  const out = new Float32Array(64 * 64 * 24);
  for (let oy = 0, o = 0; oy < 64; oy++) for (let ox = 0; ox < 64; ox++) for (let c = 0; c < 24; c++, o++) {
    let sum = b[c];
    for (let ky = 0; ky < 5; ky++) {
      const y = oy * 2 + ky - 1;
      if (y < 0 || y >= SIZE) continue;
      for (let kx = 0; kx < 5; kx++) {
        const xx = ox * 2 + kx - 1;
        if (xx < 0 || xx >= SIZE) continue;
        const i = (y * SIZE + xx) * 3, k = (c * 25 + ky * 5 + kx) * 3;
        sum += x[i] * w[k] + x[i + 1] * w[k + 1] + x[i + 2] * w[k + 2];
      }
    }
    out[o] = sum > 0 ? sum : 0;
  }
  return out;
}

function depthwise(x, size, channels, step, { w, b }) {
  const n = size / step, pad = step === 1 ? 1 : 0, out = new Float32Array(n * n * channels);
  for (let oy = 0; oy < n; oy++) for (let ox = 0; ox < n; ox++) {
    const o = (oy * n + ox) * channels;
    for (let c = 0; c < channels; c++) out[o + c] = b[c];
    for (let ky = 0; ky < 3; ky++) {
      const y = oy * step + ky - pad;
      if (y < 0 || y >= size) continue;
      for (let kx = 0; kx < 3; kx++) {
        const xx = ox * step + kx - pad;
        if (xx < 0 || xx >= size) continue;
        const i = (y * size + xx) * channels, k = (ky * 3 + kx) * channels;
        for (let c = 0; c < channels; c++) out[o + c] += x[i + c] * w[k + c];
      }
    }
  }
  return out;
}

function pointwise(x, from, to, { w, b }) {
  const n = x.length / from, out = new Float32Array(n * to);
  for (let p = 0; p < n; p++) for (let c = 0; c < to; c++) {
    let sum = b[c];
    for (let i = 0, a = p * from, k = c * from; i < from; i++) sum += x[a + i] * w[k + i];
    out[p * to + c] = sum;
  }
  return out;
}

function maxPool(x, size, channels) {
  const n = size / 2, out = new Float32Array(n * n * channels);
  for (let y = 0; y < n; y++) for (let xx = 0; xx < n; xx++) for (let c = 0; c < channels; c++) {
    const i = (y * 2 * size + xx * 2) * channels + c, down = size * channels;
    out[(y * n + xx) * channels + c] = Math.max(x[i], x[i + channels], x[i + down], x[i + down + channels]);
  }
  return out;
}
