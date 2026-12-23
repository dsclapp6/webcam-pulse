import { makePlayer } from "./player.js";
import { fit, line, say, BEAT, RAW } from "./draw.js";
import { ROWS, COLS, TILE, map, rate, signal } from "./spots.js";

const $ = (id) => document.getElementById(id);
const over = $("over").getContext("2d"), wave = $("wave").getContext("2d"), strip = $("strip").getContext("2d");
const SPAN = 8, FS = 30;     // seconds of wave on show, and its samples per second
let clip = null, spots = null, box = null, heat = null, showHeat = false, boxWave = null, whole = 0, drag = null, move = null;

function draw(t) {
  if (!clip) return;
  const [w, h] = fit(over), frame = Math.min(clip.moves.length - 1, Math.floor(t * clip.fps + 0.01));
  move = clip.moves[frame];
  const place = (x, y) => [(move[0] * x + move[1] * y + move[2]) * h, (move[3] * x + move[4] * y + move[5]) * h];
  if (showHeat && heat) heat.forEach((v, i) => {
    if (v < 0.2) return;
    const x = (i % COLS) * TILE, y = Math.floor(i / COLS) * TILE;
    over.beginPath();
    for (const [a, b] of [[0, 0], [TILE, 0], [TILE, TILE], [0, TILE]]) over.lineTo(...place(x + a, y + b));
    over.fillStyle = `rgb(255 ${Math.round(210 - 190 * v)} ${Math.round(90 - 60 * v)} / ${Math.min(0.8, v)})`;
    over.fill();
  });
  over.beginPath();
  for (const shape of clip.outline) { // on the picture as filmed only, so nothing covers the magnified skin
    shape.forEach(([x, y], i) => over[i ? "lineTo" : "moveTo"](...place(x, y)));
    over.closePath();
  }
  over.lineWidth = 1.5;
  over.strokeStyle = "rgb(255 255 255 / .75)";
  over.stroke();
  if (box) {
    over.beginPath();
    for (const [x, y] of [[box.left, box.top], [box.right + 1, box.top], [box.right + 1, box.bottom + 1], [box.left, box.bottom + 1]]) over.lineTo(...place(x * TILE, y * TILE));
    over.closePath();
    over.lineWidth = 5; over.strokeStyle = "#17090b"; over.stroke();
    over.lineWidth = 2.5; over.strokeStyle = BEAT; over.stroke();
  }
  over.fillStyle = "#fff";
  over.fillRect(w / 2 - 1, 0, 2, h);

  const [long, tall] = fit(strip), n = clip.colors.length;
  clip.colors.forEach((c, i) => {
    strip.fillStyle = `rgb(${c})`;
    strip.fillRect(Math.floor((i / n) * long), 0, Math.ceil(long / n) + 1, tall);
  });
  const at = Math.max(1.5, Math.min(long - 1.5, (t * clip.fps / n) * long));
  strip.fillStyle = "#fff";
  strip.fillRect(at - 1.5, 0, 3, tall);

  const [width, height] = fit(wave), now = Math.min(clip.wave.length - 1, t * FS), from = Math.max(0, now - SPAN * FS);
  const frameOf = { width: width - 8, middle: height / 2, tall: height * 0.38, from, many: SPAN * FS };
  line(wave, boxWave ?? clip.raw, now, frameOf, RAW, 1.5);
  line(wave, clip.wave, now, frameOf, BEAT, 2.5);
  wave.beginPath();
  wave.arc(((now - from) / frameOf.many) * frameOf.width, frameOf.middle - clip.wave[Math.floor(now)] * frameOf.tall, 5, 0, 7);
  wave.fillStyle = BEAT;
  wave.fill();

  const first = clip.readings[0][0], said = clip.readings.findLast(([second]) => second <= t);
  const clock = `0:${String(Math.floor(t)).padStart(2, "0")}`;
  say($("rate"), said ? String(said[1] ?? "–") : "");
  say($("unit"), said ? `beats a minute at ${clock}` : "Measuring his pulse");
  say($("note"), !said ? `First number in ${Math.ceil(first - t)} s` : !said[1] ? "Signal: too weak for a number" : `Signal: ${said[2] >= 0.3 ? "strong" : "fair"}`);
}

const player = makePlayer({ video: $("video"), controls: $("controls"), draw });

// ---- the pulse of one box, drawn by the visitor ----

function choose(next) {
  box = next;
  document.querySelectorAll("[data-box]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.box === (box?.name ?? "")));
  say($("raw-key"), box ? "Measured in your box" : "Measured skin color");
  say($("beat-key"), box ? "The strongest rhythm in it" : "The heartbeat in it");
  if (!box) { boxWave = null; say($("box-said"), `Over the whole clip his face gives ${whole} beats a minute. Drag a box on the left picture, or pick a spot, to see what that patch alone gives.`); return player.redraw?.(); }
  const x = signal(spots, box), its = rate(x), top = Math.max(...x.map(Math.abs)), same = Math.abs(its - whole) <= 4;
  boxWave = clip.wave.map((_, i) => ((x[i >> 1] + x[Math.min(x.length - 1, (i >> 1) + (i & 1))]) / 2 / top) || 0);
  say($("box-said"), same ? `Over the whole clip this box alone gives ${its} beats a minute. The whole face gives ${whole}, so the pulse shows here.`
    : `Over the whole clip the strongest rhythm in this box is ${its} a minute. The whole face gives ${whole}, so the pulse doesn't show here.`);
}
// From a point on the page to a square of the upright face, undoing the head's movement in this frame.
function square(e) {
  const r = over.canvas.getBoundingClientRect(), u = (e.clientX - r.left) / r.height - move[2], v = (e.clientY - r.top) / r.height - move[5];
  const d = move[0] * move[4] - move[1] * move[3], x = (move[4] * u - move[1] * v) / d, y = (move[0] * v - move[3] * u) / d;
  return [Math.max(0, Math.min(COLS - 1, Math.floor(x / TILE))), Math.max(0, Math.min(ROWS - 1, Math.floor(y / TILE)))];
}
const between = ([a, b], [c, d]) => ({ left: Math.min(a, c), right: Math.max(a, c), top: Math.min(b, d), bottom: Math.max(b, d) });
over.canvas.onpointerdown = (e) => {
  if (!spots || !move || e.offsetX > over.canvas.clientWidth / 2) return;
  drag = square(e); over.canvas.setPointerCapture(e.pointerId);
};
over.canvas.onpointermove = (e) => {
  over.canvas.style.cursor = e.offsetX < over.canvas.clientWidth / 2 ? "crosshair" : "default";
  if (drag) choose(between(drag, square(e)));
};
over.canvas.onpointerup = over.canvas.onpointercancel = () => { drag = null; };
$("spots").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b || !spots) return;
  if (b.id === "heat") { showHeat = !showHeat; heat ??= map(spots, whole); return b.setAttribute("aria-pressed", showHeat); }
  const [left, top, right, bottom] = b.dataset.at?.split(" ").map(Number) ?? [];
  choose(b.dataset.at ? { left, top, right, bottom, name: b.dataset.box } : null);
};

// ---- the visitor's own camera, loaded only when asked for ----

// The magnified face flashes at a heart rate, and light from the screen reaches the visitor's face, so never run both.
let camera = null;
player.video.addEventListener("play", () => camera?.stop());
$("open").onclick = async () => {
  $("own").hidden = false;
  player.video.pause();
  try {
    camera ??= await import("./camera.js");
    camera.toggle();
  } catch {
    say($("own-note"), "Part of the page didn't load. Check your connection and reload the page.");
  }
};

// ---- load the clip ----

try {
  const got = await fetch("/clips/outdoors.json");
  if (!got.ok) throw Error(got.status);
  const data = await got.json();
  await player.load("/clips/outdoors.mp4", { fps: data.fps });
  clip = data;
  $("wait").hidden = true;
  const bin = await fetch("/clips/outdoors-spots.bin");
  if (bin.ok) {
    spots = new Int8Array(await bin.arrayBuffer());
    whole = rate(signal(spots, { left: 5, right: 18, top: 5, bottom: 20 }));
    $("spots").hidden = false;
    choose(null);
  }
} catch {
  say($("wait"), "The clip didn't load. Check your connection and reload the page.");
}
