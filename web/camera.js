// Reads the visitor's own pulse from their camera. Nothing leaves the page.
import { Reader, RATE, START, WINDOW, pos, resample, patches, patchColor } from "./pulse.js";
import { fit, line, say, BEAT, RAW } from "./draw.js";

const $ = (id) => document.getElementById(id), canvas = () => document.createElement("canvas");
const video = $("camera"), mirror = $("mirror").getContext("2d"), chart = $("own-wave").getContext("2d");
const work = canvas(), pixels = work.getContext("2d", { willReadFrequently: true });
const small = canvas(), input = small.getContext("2d", { willReadFrequently: true });
small.width = small.height = 128;

let run = 0;                 // goes up whenever the camera starts or stops, so old callbacks know to end
let on = false, stream = null, wakeLock = null;
let reader, reading, nextRead, recent, shown, last, face, crop, path;
const HOLD = 3;              // readings in a row that must agree before a number is shown
const STILL = 0.15;        // most movement allowed behind a reading, in eye distances a second. See BUILD_LOG.md

export const toggle = () => (on ? stop() : start());

/** What the panel says: a number or a dash, a sentence, words over the picture, and words in place of it. */
function show(rate, note, { tag = "", wait = "" } = {}) {
  say($("own-rate"), String(rate ?? "–"));
  say($("own-note"), note);
  say($("own-tag"), tag);
  say($("mirror-wait"), wait);
  $("own-tag").hidden = !tag;
  $("mirror-wait").hidden = !wait;
}

async function start() {
  const id = ++run;
  on = true;
  reader = new Reader();
  reading = { state: "starting" };
  recent = [];               // the newest readings, null where there was none
  shown = [];
  path = [];
  nextRead = 0;
  last = face = crop = null;
  fit(chart);
  say($("open"), "Stop the camera");
  show(null, "Your browser will ask to use the camera. Choose Allow.", { wait: "Waiting for your camera" });
  $("own").scrollIntoView({ block: "center" });
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't open a camera here. Try an up-to-date Chrome, Safari or Firefox.");
    const finder = faceFinder();
    finder.catch(() => {}); // reported below, unless the camera fails first
    const opened = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
    if (id !== run) return opened.getTracks().forEach((track) => track.stop()); // stopped while the question was open
    stream = opened;
    stream.getVideoTracks()[0].onended = () => id === run && stop("The camera was disconnected. Connect it and start again.");
    show(null, "The camera is on. The face finder is loading.", { wait: "Getting ready" });
    video.srcObject = stream;
    navigator.wakeLock?.request("screen").then((lock) => { if (id === run) wakeLock = lock; else lock.release(); }, () => {});
    const worker = await finder;
    await video.play();
    if (id !== run) return;
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    work.width = Math.round(video.videoWidth * scale);
    work.height = Math.round(video.videoHeight * scale);
    follow(worker, id);
  } catch (error) {
    if (id === run) stop(explain(error));
  }
}

function explain({ name, message }) {
  if (name === "NotAllowedError") return "The camera is blocked. Allow it for this page in your browser's settings, then start again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found. Connect one and start again.";
  if (name === "NotReadableError") return "Another app is using your camera. Close it and start again.";
  return name === "Error" ? message : "The camera didn't start. Reload the page and try again.";
}

export function stop(problem) {
  if (!on) return;
  run++;
  on = false;
  stream?.getTracks().forEach((track) => track.stop());
  stream = video.srcObject = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  say($("open"), "Measure yours with your camera");
  const wait = { wait: "The camera is off" };
  if (problem) return show(null, problem, wait);
  const middle = [...shown].sort((a, b) => a - b)[shown.length >> 1];
  show(middle ?? null, middle ? "This is the middle of all your readings." : "There was no clear reading. Try again in bright, steady light, close to the camera.", wait);
}

// ---- readings ----

const isGood = () => recent.length === HOLD && !recent.includes(null) && Math.max(...recent) - Math.min(...recent) <= 3;

/** How far the face moved over the seconds behind a reading, in eye distances a second. */
const movement = () => path.reduce((sum, step) => sum + step.far, 0) / Math.max(5, path.length ? path.at(-1).t - path[0].t : 0);

/** The likeliest reason there is no number yet, or none. */
function problem() {
  const samples = reader.samples.slice(-30);
  if (!face) return "Face the camera.";
  const bright = Math.max(...[0, 1, 2].map((c) => samples.reduce((a, s) => a + s.skin[c], 0) / samples.length));
  if (bright < 80) return "It's too dark to read your skin. Turn on a light or face a window.";
  if (bright > 248) return "Your face is too bright to read. Move out of the direct light.";
  if (face.size < 28) return "Move closer to the camera.";
  if (face.moved > 0.5) return "You're moving. Hold still for a few seconds.";
  if (movement() > STILL) return "There was too much movement. Keep still for about 15 seconds.";
  if (reading.state === "slow") return "The camera is too slow, which usually means dim light. Turn on a light.";
  if (reading.state === "wall") return "The light behind you is flickering at the same rhythm. Try daylight.";
}

function report(t) {
  const trouble = problem(), left = Math.ceil(START + HOLD - 1 - reader.seconds);
  if (isGood()) {
    last = { rate: reading.rate, t };
    return show(reading.rate, `Signal: ${reading.state}`);
  }
  if (face && left > 0) return show(null, trouble ?? "Hold still and keep facing the camera.", { tag: `First reading in ${left} s` });
  if (face && last && t - last.t < 5) return show(last.rate, `This is the last clear reading. ${trouble ?? "Hold still."}`);
  show(null, trouble ?? "The signal isn't clear yet. Hold still, close to a bright, steady light.");
}

function addSample(t, skin, walls) {
  reader.add(t, skin, walls);
  if (t < nextRead && nextRead - t < 2) return;
  nextRead = t + 1; // one reading a second, as in the tests
  reading = reader.read();
  // Movement and dim light can have a rhythm of their own, so a known problem rules the reading out.
  recent = [...recent, (reading.state === "fair" || reading.state === "strong") && !problem() ? reading.rate : null].slice(-HOLD);
  if (isGood()) shown.push(reading.rate);
  drawWave();
}

/** The last 15 seconds of skin color with the light taken away. Red once there is a reading, gray until then. */
function drawWave() {
  const [width, height] = fit(chart), s = reader.samples;
  if (reader.seconds < 3) return;
  const rgb = resample(s.map((v) => v.t), s.map((v) => v.skin)), n = rgb.length, l = Math.floor(1.6 * RATE);
  // The wave's ends are sums of fewer overlapping pieces, so divide by how many there were. More blood is darker skin: flip.
  let wave = Array.from(pos(rgb), (v, i) => -v / Math.min(i + 1, n - i, l, n - l + 1));
  for (let pass = 0; pass < 2; pass++) { // smooth the drawing only; the reading uses the wave as it is
    wave = wave.map((_, i) => { const part = wave.slice(Math.max(0, i - 2), i + 3); return part.reduce((a, b) => a + b) / part.length; });
  }
  const size = wave.map(Math.abs).sort((a, b) => a - b)[Math.floor(n * 0.9)] || 1;
  line(chart, wave.map((v) => v / size), n - 1, { width: width * Math.min(1, reader.seconds / 15), middle: height / 2, tall: height * 0.36 }, isGood() ? BEAT : RAW, 2.5);
}

// ---- the picture ----

function drawFace() {
  const least = Math.min(work.width, work.height), side = face ? Math.min(least, face.size * 4.6) : least;
  const [cx, cy] = face ? face.points[2] : [work.width / 2, work.height / 2];
  const aim = [Math.max(0, Math.min(work.width - side, cx - side / 2)), Math.max(0, Math.min(work.height - side, cy - side / 2)), side];
  crop = crop ? crop.map((v, i) => v + (aim[i] - v) * 0.12) : aim;
  const size = mirror.canvas.width, k = size / crop[2];
  mirror.setTransform(-k, 0, 0, k, size + crop[0] * k, -crop[1] * k);
  mirror.drawImage(work, 0, 0);
  if (!face) return;
  mirror.lineWidth = 3 / k;
  mirror.strokeStyle = "#fff";
  for (const { x, y, a, b, across, down } of patches(face.points).skin) {
    mirror.beginPath();
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) mirror.lineTo(x + i * a * across[0] + j * b * down[0], y + i * a * across[1] + j * b * down[1]);
    mirror.closePath();
    mirror.stroke();
  }
}

let worker, busy = false, asked = null;

/** Loads the face finder the first time it is needed. */
function faceFinder() {
  return worker ??= new Promise((resolve, reject) => {
    const w = new Worker(new URL("face-worker.js", import.meta.url), { type: "module" });
    const fail = (message) => { worker = undefined; busy = false; reject(new Error(message)); };
    w.onerror = () => fail("The face finder can't run here. Try an up-to-date browser.");
    w.onmessage = ({ data }) => {
      if (data.ready) return resolve(w);
      if (data.error) return fail("The face finder didn't download. Check your connection and start again.");
      busy = false;
      if (data.id === run) found(data);
    };
  });
}

function askForFace(w, t) {
  let side = Math.max(work.width, work.height), cx = work.width / 2, cy = work.height / 2;
  if (face) { // search closely around the last position
    cx = face.points.slice(0, 4).reduce((a, p) => a + p[0], 0) / 4;
    cy = face.points.slice(0, 4).reduce((a, p) => a + p[1], 0) / 4;
    side = 5 * face.size;
  }
  asked = { t, side, x: cx - side / 2, y: cy - side / 2 };
  input.fillStyle = "#000";
  input.fillRect(0, 0, 128, 128);
  input.imageSmoothingQuality = "high";
  input.drawImage(work, asked.x, asked.y, side, side, 0, 0, 128, 128);
  const data = input.getImageData(0, 0, 128, 128).data;
  busy = true;
  w.postMessage({ pixels: data, id: run }, [data.buffer]);
}

function found({ score, points }) {
  if (score <= 0.5) {
    if (face && asked.t - face.seen > 1) { // face gone: those patches are wall now. A late answer alone doesn't count
      face = null;
      path = [];
      reader = new Reader();
      reading = { state: "starting" };
      recent = [];
    }
    return;
  }
  const { x, y, side, t } = asked, fresh = points.map(([px, py]) => [x + px * side, y + py * side]);
  // Follow smoothly: jumping patches would add a signal of their own.
  const keep = face ? 0.9 ** Math.min(30, (t - face.seen) * 30) : 0;
  const next = fresh.map((p, i) => p.map((v, c) => (face ? keep * face.points[i][c] + (1 - keep) * v : v)));
  const size = Math.hypot(next[1][0] - next[0][0], next[1][1] - next[0][1]);
  const far = face ? Math.hypot(next[2][0] - face.points[2][0], next[2][1] - face.points[2][1]) / size : 0;
  const speed = face ? far / Math.max(0.03, t - face.seen) : 0;
  path.push({ t, far });
  while (t - path[0].t > WINDOW) path.shift();
  face = { points: next, size, seen: t, moved: face ? 0.95 * face.moved + 0.05 * speed : 0 };
}

function onFrame(w, t) {
  pixels.drawImage(video, 0, 0, work.width, work.height);
  if (!busy) askForFace(w, t);
  if (face) {
    const read = (...box) => pixels.getImageData(...box).data;
    const color = (patch) => patchColor(read, work.width, work.height, patch);
    const { skin, walls } = patches(face.points), colors = skin.map(color);
    if (colors.every(Boolean)) addSample(t, [0, 1, 2].map((c) => (colors[0][c] + colors[1][c] + colors[2][c]) / 3), walls.map(color));
  }
  drawFace();
}

/** Calls onFrame for every new picture, with the time it was taken rather than the time it arrived. */
function follow(w, id) {
  let useCapture = null, lastTime = -1, told = 0;
  const handle = (arrived, meta) => {
    if (id !== run) return;
    useCapture ??= meta?.captureTime !== undefined;
    const t = (useCapture ? meta.captureTime ?? arrived : arrived) / 1000;
    if (t !== lastTime && video.videoWidth) onFrame(w, (lastTime = t));
    if (Math.abs(t - told) > 0.5) report((told = t)); // slow enough to read
    next();
  };
  const next = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(handle) : requestAnimationFrame((time) => handle(time)));
  next();
}
