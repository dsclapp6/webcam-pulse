// Checks the page's box reading on made-up squares and on the clip:  node tests/spots.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { COLS, RATE, ROWS, rate, signal } from "../web/spots.js";

const n = 300, made = new Int8Array(ROWS * COLS * n);
for (let s = 0; s < ROWS * COLS; s++) for (let i = 0; i < n; i++) made[s * n + i] = 40 * Math.sin((2 * Math.PI * (s % COLS < 12 ? 72 : 130) * i) / 60 / RATE);
assert.equal(rate(signal(made, { top: 2, left: 0, bottom: 6, right: 5 })), 72);
assert.equal(rate(signal(made, { top: 2, left: 14, bottom: 6, right: 20 })), 130);

const file = fs.readFileSync(new URL("../web/clips/outdoors-spots.bin", import.meta.url)), clip = new Int8Array(file.buffer, file.byteOffset, file.length);
assert(Math.abs(rate(signal(clip, { left: 5, top: 15, right: 8, bottom: 18 })) - 90) <= 4);
console.log("ok");
