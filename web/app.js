import { Reader, RATE, WINDOW, START, pos, resample, patches, patchColor, simulate } from "./pulse.js";
import { beat, flushEvery, paint, RISE } from "./flush.js";

const $ = (id) => document.getElementById(id);
const video = $("video"), number = $("number");
const view = $("view").getContext("2d"), band = $("skin").getContext("2d");
const canvas = () => document.createElement("canvas");
const work = canvas(), pixels = work.getContext("2d", { willReadFrequently: true });
const small = canvas(), input = small.getContext("2d", { willReadFrequently: true });
small.width = small.height = 128;
const still = matchMedia("(prefers-reduced-motion: reduce)");

const SAMPLE = 72;           // the page's own pulse, before anyone's is read
const SWEEP = WINDOW * RATE; // columns of skin color across the page

let mode = "sample";         // "sample", "camera", "file" or "done"
let state = "sample";        // what the page shows: "sample", "still", "live", "lost", "result" or "message"
let run = 0;                 // goes up whenever the source changes, so old callbacks know to stop
let reader = new Reader(), reading = { state: "starting" }, nextRead = 0, now = 0;
let good = [], lastGood = null; // readings shown in this run, and the newest one
let face = null;             // { points, size, seen, moved } once found
let crop = null;             // the square of the picture shown
let stream = null, wakeLock = null, fileUrl = null;

// ---- what the page says ----

const spoken = { text: "", at: 0 };

/** Puts the page in one state, with one number or one short sentence. */
function show(next, text, rate = null) {
  if (state !== next) document.body.dataset.state = state = next;
  if ($("say").textContent !== text) $("say").textContent = text;
  if (rate !== null && number.textContent !== String(rate)) {
    number.textContent = rate;
    number.classList.toggle("three", rate > 99);
  }
  const words = rate !== null && next !== "lost" ? `${rate} beats a minute, ${text.replace("\u00b1", "give or take").replace(" beats a minute", "")}` : text;
  const t = performance.now();
  if (words !== spoken.text && (next !== "live" || t - spoken.at > 10000)) $("spoken").textContent = Object.assign(spoken, { text: words, at: t }).text;
}

function report() {
  // The range held for 99 of 100 strong readings and 95 of 100 fair ones, against a finger sensor.
  if (isGood()) return show("live", `\u00b1 ${reading.state === "strong" ? 2 : 3} beats a minute`, reading.rate);
  const recent = face && lastGood && reading.state !== "slow" && now - lastGood.t < 5;
  show(recent ? "lost" : "still", advice(), recent ? lastGood.rate : null);
}

const isGood = () => reading.state === "fair" || reading.state === "strong";

/** One short instruction: the likeliest reason there is no reading. */
function advice() {
  const camera = mode === "camera", recent = reader.samples.slice(-30);
  if (!face) return camera ? "Face the camera." : "Looking for a face.";
  if (reading.state === "slow") return camera ? "Add light to speed up the camera." : video.playbackRate < 0.95 ? "Close other apps." : "Waiting for more frames.";
  if (recent.length > 1) {
    const bright = Math.max(...[0, 1, 2].map((c) => recent.reduce((a, s) => a + s.skin[c], 0) / recent.length));
    if (camera && face.size < 28) return "Move closer.";
    if (camera && bright < 80) return "Find more light.";
    if (camera && bright > 248) return "Move out of direct light.";
  }
  if (!camera) return reading.state === "starting" ? "Reading the video." : "Looking for a clear pulse.";
  return reading.state === "wall" ? "Try daylight." : "Hold still.";
}

/** End of a camera session or clip: the middle of all readings shown, or what to film instead. */
function finish(note = "") {
  const all = [...good].sort((a, b) => a - b), kept = reader, seen = Boolean(face), last = reading.state, file = mode === "file", behind = file && video.playbackRate < 0.95;
  reset("done");
  if (all.length) {
    reader = kept; // keeps the visitor's own skin in the band below
    return show("result", "\u00b1 5 beats a minute", all[all.length >> 1]); // held for 64 of 70 whole clips
  }
  show("message", note || (!seen ? "Film one face, close up."
    : last === "starting" ? (file ? "Film for at least 15 seconds." : "Give it 15 seconds.")
    : last === "slow" && behind ? "Close other apps and try again."
    : last === "slow" ? "Film at 15 frames a second or more."
    : last === "wall" ? "Film in daylight, and use the original file."
    : "Film a still face in good light."));
}

// ---- readings ----

function addSample(t, skin, walls) {
  now = t;
  reader.add(t, skin, walls);
  if (t >= nextRead || nextRead - t > 2) takeReading(t); // one reading a second, as in the tests
}

function takeReading(t) {
  nextRead = t + 1;
  reading = reader.read();
  if (isGood()) {
    lastGood = { rate: reading.rate, t };
    good.push(reading.rate);
    if (mode === "camera") lockBeat();
  }
  report();
}

function reset(newMode) {
  const focused = document.activeElement?.closest("#actions");
  run++;
  mode = newMode;
  reader = new Reader();
  reading = { state: "starting" };
  good = [];
  lastGood = face = crop = null;
  nextRead = now = drift = 0;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  video.pause();
  video.removeAttribute("src");
  video.srcObject = null;
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = null;
  const running = mode === "camera" || mode === "file";
  $("camera").hidden = $("pick").hidden = running;
  $("stop").hidden = !running;
  $("face").hidden = true;
  if (focused) $(running ? "stop" : "camera").focus();
  return run;
}

// ---- the beat ----

const flush = $("flush").getContext("2d"), cover = canvas().getContext("2d", { willReadFrequently: true });
let phase = 0, drift = 0;    // beats since the start, and how far that is from the visitor's own heart
let life = 1, lastFrame = 0, frameImage = null;

/** The pulse wave, in beats: where the visitor's heart is now, from the newest 5 seconds that are complete. */
function lockBeat() {
  const s = reader.samples, wave = pos(resample(s.map((v) => v.t), s.map((v) => v.skin)));
  const end = wave.length - Math.floor(1.6 * RATE), w = (2 * Math.PI * reading.rate) / 60;
  let re = 0, im = 0;
  for (let i = end - 5 * RATE; i < end; i++) { // more blood is darker skin, so flip
    const t = s[0].t + i / RATE;
    re -= wave[i] * Math.cos(w * t);
    im += wave[i] * Math.sin(w * t);
  }
  const heart = (w * (performance.now() / 1000 + RISE) + Math.atan2(im, re)) / (2 * Math.PI);
  drift = heart - phase - Math.round(heart - phase);
}

function animate(ms) {
  requestAnimationFrame(animate);
  const t = ms / 1000, dt = Math.min(0.1, t - lastFrame), alive = state === "sample" || state === "live" || state === "result";
  lastFrame = t;
  if (mode === "sample" || mode === "done") feedSample(t);
  const rate = state === "sample" ? SAMPLE : Number(number.textContent);
  if (state === "sample") phase = (SAMPLE / 60) * (t + RISE) - 0.25; // in step with simulate()
  else {
    const nudge = drift * Math.min(1, dt * 2);
    phase += (rate / 60) * dt + nudge;
    drift -= nudge;
  }
  // With the camera on, the page changes color slowly: a sudden change of light on the face would disturb the reading.
  life += ((alive ? 1 : 0) - life) * (still.matches ? 1 : 1 - Math.exp(-dt / (mode === "camera" ? 1.2 : 0.25)));
  const period = 60 / rate, age = still.matches ? 0.2 : (phase - Math.floor(phase)) * period;
  const swell = alive ? beat(age, period) : 0, weight = Math.round(720 + 180 * swell), scale = 1 + 0.04 * swell;
  number.style.fontWeight = weight;
  number.style.transform = `scale(${scale})`;
  if (scrollY < innerHeight) paintFlush(period, age, weight, scale);
  drawBand(t);
}

function paintFlush(period, age, weight, scale) {
  const h = 60, w = Math.round(Math.min(144, Math.max(26, (h * innerWidth) / innerHeight)));
  if (frameImage?.width !== w) {
    flush.canvas.width = cover.canvas.width = w;
    flush.canvas.height = cover.canvas.height = h;
    frameImage = flush.createImageData(w, h);
  }
  const every = flushEvery(60 / period), box = number.getBoundingClientRect(), shown = box.width > 0, steady = mode === "camera";
  const x = shown ? (box.left + box.width / 2) / innerWidth : 0.5, y = shown ? (box.top + box.height / 2) / innerHeight : 0.5;
  let mask = null;
  if (steady && shown) { // where the number hides the page
    cover.clearRect(0, 0, w, h);
    const size = (parseFloat(getComputedStyle(number).fontSize) * scale * h) / innerHeight;
    cover.font = `${weight} ${size}px Schibsted`;
    cover.letterSpacing = `${-0.04 * size}px`;
    cover.textAlign = "center";
    cover.fillText(number.textContent, x * w, y * h + 0.359 * size);
    mask = cover.getImageData(0, 0, w, h).data;
  }
  const since = still.matches ? age : age + (((Math.floor(phase) % every) + every) % every) * period;
  paint(frameImage.data, w, h, { x, y, aspect: innerWidth / innerHeight, age: since, period: period * every, life, steady, mask });
  flush.putImageData(frameImage, 0, 0);
}

// ---- fifteen seconds of skin across the page ----

const plain = canvas().getContext("2d"), strong = canvas().getContext("2d"), wipe = $("wipe");
plain.canvas.width = strong.canvas.width = SWEEP;
plain.canvas.height = strong.canvas.height = 3; // only the middle row is stretched, so its edges don't blend into nothing
const sample = new Reader(), column = (i) => ((i % SWEEP) + SWEEP) % SWEEP;
let nextBand = 0;

function feedSample(t) {
  const last = sample.samples.at(-1)?.t ?? t - WINDOW;
  for (let s = Math.max(last, t - WINDOW) + 1 / RATE; s <= t; s += 1 / RATE) sample.add(s, simulate(s, SAMPLE));
}

/** New color overwrites old in place, like a hospital monitor. Scrolling would make the whole band flicker. */
function drawBand(t) {
  if (t < nextBand || scrollY < 10) return;
  nextBand = t + (still.matches ? 1 : 0.1);
  const own = mode === "camera" || mode === "file" || reader.samples.length > 2 * RATE, from = own ? reader : sample;
  const width = $("skin").clientWidth, height = $("skin").clientHeight;
  if (band.canvas.width !== width || band.canvas.height !== height) { band.canvas.width = width; band.canvas.height = height; }
  if (from.seconds < 2) return band.clearRect(0, 0, width, height);
  const rgb = resample(from.samples.map((s) => s.t), from.samples.map((s) => s.skin)), n = rgb.length, l = Math.floor(1.6 * RATE);
  // The wave's ends are sums of fewer overlapping pieces, so divide by how many there were. More blood is darker skin: flip.
  let wave = Array.from(pos(rgb), (v, i) => -v / Math.min(i + 1, n - i, l, n - l + 1));
  for (let pass = 0; pass < 2; pass++) { // smooth the drawing only; the reading uses the raw wave
    wave = wave.map((_, i) => { const part = wave.slice(Math.max(0, i - 2), i + 3); return part.reduce((a, b) => a + b) / part.length; });
  }
  const size = wave.map(Math.abs).sort((a, b) => a - b)[Math.floor(n * 0.88)] || 1; // ignores spikes
  const beating = !own || state === "live" || state === "lost" || state === "result"; // only magnify a heartbeat that was really found
  const mean = [0, 1, 2].map((c) => rgb.reduce((a, v) => a + v[c], 0) / n), first = Math.round(from.samples[0].t * RATE);
  for (const c of [plain, strong]) { c.fillStyle = `rgb(${mean})`; c.fillRect(0, 0, SWEEP, 3); }
  rgb.forEach((v, i) => {
    const x = column(first + i), blood = beating ? Math.max(0, Math.min(1, wave[i] / size)) : 0;
    plain.fillStyle = `rgb(${v})`;
    strong.fillStyle = `rgb(${v.map((color, c) => color * (1 + blood * [0.05, -0.62, -0.5][c]))})`;
    plain.fillRect(x, 0, 1, 3);
    strong.fillRect(x, 0, 1, 3);
  });
  const at = 44 + (wipe.value / 100) * (width - 88);
  band.imageSmoothingEnabled = true;
  band.drawImage(plain.canvas, 0, 1, SWEEP, 1, 0, 0, width, height);
  band.save();
  band.beginPath();
  band.rect(at, 0, width, height);
  band.clip();
  band.drawImage(strong.canvas, 0, 1, SWEEP, 1, 0, 0, width, height);
  band.restore();
  if (state === "result") return;
  band.fillStyle = "rgb(255 255 255 / 0.4)"; // where the newest color lands
  band.fillRect((column(first + n) / SWEEP) * width, 0, 1, height);
}

function moveWipe(value) {
  if (value !== undefined) wipe.value = value;
  $("band").style.setProperty("--at", `${44 + (wipe.value / 100) * ($("band").clientWidth - 88)}px`);
  nextBand = 0;
}

let touched = false;
wipe.oninput = () => { touched = true; moveWipe(); };
new IntersectionObserver(([entry], watch) => { // slides open once, to show what dragging does
  if (!entry.isIntersecting || touched) return;
  watch.disconnect();
  const begin = performance.now();
  const slide = (ms) => {
    if (touched) return;
    const x = still.matches ? 1 : Math.min(1, Math.max(0, (ms - begin) / 1800));
    moveWipe(100 - 64 * (1 - (1 - x) ** 3));
    if (x < 1) requestAnimationFrame(slide);
  };
  requestAnimationFrame(slide);
}, { threshold: 0.5 }).observe($("band"));

// ---- the visitor's face ----

/** Draws the face, with the skin patches being read. */
function drawFace() {
  const least = Math.min(work.width, work.height), side = face ? Math.min(least, face.size * 4.6) : least;
  const [cx, cy] = face ? face.points[2] : [work.width / 2, work.height / 2];
  const aim = [Math.max(0, Math.min(work.width - side, cx - side / 2)), Math.max(0, Math.min(work.height - side, cy - side / 2)), side];
  crop = crop && !still.matches ? crop.map((v, i) => v + (aim[i] - v) * 0.12) : aim;
  const k = 480 / crop[2], flip = mode === "camera" ? -1 : 1; // mirror the camera
  view.setTransform(flip * k, 0, 0, k, flip < 0 ? 480 + crop[0] * k : -crop[0] * k, -crop[1] * k);
  view.drawImage(work, 0, 0);
  $("progress").style.strokeDasharray = `${Math.min(1, reader.seconds / START)} 2`;
  if (!face) return;
  for (const { x, y, a, b, across, down } of patches(face.points).skin) {
    view.beginPath();
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) view.lineTo(x + i * a * across[0] + j * b * down[0], y + i * a * across[1] + j * b * down[1]);
    view.closePath();
    view.lineWidth = 7 / k; view.strokeStyle = "#fff"; view.stroke();
    view.lineWidth = 3.5 / k; view.strokeStyle = "#a00c1c"; view.stroke();
  }
}

// ---- camera and video files ----

let worker, busy = false, asked = null;

/** Loads the face finder the first time it is needed. */
function faceFinder() {
  return worker ??= new Promise((resolve, reject) => {
    const w = new Worker(new URL("face-worker.js", import.meta.url), { type: "module" });
    const fail = (message) => { worker = undefined; busy = false; reject(new Error(message)); };
    w.onerror = () => fail("Open this page in an up-to-date browser.");
    w.onmessage = ({ data }) => {
      if (data.ready) return resolve(w);
      if (data.error) return fail("Check your connection and try again.");
      busy = false;
      if (data.id === run && asked) found(data);
    };
  });
}

function askForFace(w, t) {
  const { width, height } = work;
  let side = Math.max(width, height), cx = width / 2, cy = height / 2;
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
  if (mode === "file" && video.paused && !video.ended) video.play().catch(() => {});
  if (score <= 0.5) {
    if (face && asked.t - face.seen > 1) { // face gone: those patches are wall now. A late answer alone doesn't count
      face = null;
      reader = new Reader();
      reading = { state: "starting" };
    }
    return;
  }
  const { x, y, side, t } = asked, fresh = points.map(([px, py]) => [x + px * side, y + py * side]);
  // Follow smoothly: jumping patches would add a signal of their own.
  const keep = face ? 0.9 ** Math.min(30, (t - face.seen) * 30) : 0;
  const next = fresh.map((p, i) => p.map((v, c) => (face ? keep * face.points[i][c] + (1 - keep) * v : v)));
  const size = Math.hypot(next[1][0] - next[0][0], next[1][1] - next[0][1]);
  const speed = face ? Math.hypot(next[2][0] - face.points[2][0], next[2][1] - face.points[2][1]) / size / Math.max(0.03, t - face.seen) : 0;
  face = { points: next, size, seen: t, moved: face ? 0.95 * face.moved + 0.05 * speed : 0 };
}

function onFrame(w, t) {
  pixels.drawImage(video, 0, 0, work.width, work.height);
  if (!busy) askForFace(w, t);
  else if (mode === "file" && t - asked.t > 0.2) video.pause(); // a file can wait for a slow face finder; found() resumes it
  if (face) {
    const read = (...box) => pixels.getImageData(...box).data;
    const color = (patch) => patchColor(read, work.width, work.height, patch);
    const { skin, walls } = patches(face.points), colors = skin.map(color);
    if (colors.every(Boolean)) addSample(t, [0, 1, 2].map((c) => (colors[0][c] + colors[1][c] + colors[2][c]) / 3), walls.map(color));
  } else if (t >= nextRead || nextRead - t > 2) {
    nextRead = t + 1;
    now = t;
    report();
  }
  drawFace();
}

/** Calls onFrame for every new picture, with the time it was taken rather than the time it arrived. */
function follow(w, id) {
  const isFile = mode === "file";
  let useCapture = null, lastTime = -1, lastCount = 0;
  const handle = (arrived, meta) => {
    if (id !== run) return;
    useCapture ??= meta?.captureTime !== undefined;
    const t = isFile ? meta?.mediaTime ?? video.currentTime : useCapture ? (meta.captureTime ?? arrived) / 1000 : arrived / 1000;
    // Firefox sometimes gives a file's pictures out of order, and going back in time would restart the reading.
    if ((isFile ? t > lastTime : t !== lastTime) && video.videoWidth) onFrame(w, (lastTime = t));
    if (isFile) {
      // A file loses nothing by playing slower, so slow down when this device skips many pictures. Firefox always skips some.
      if (lastCount && meta) video.playbackRate = Math.min(1, Math.max(0.25, video.playbackRate * (meta.presentedFrames - lastCount > 1 ? 0.9 : 1.03)));
      lastCount = meta?.presentedFrames;
    }
    next();
  };
  const next = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(handle) : requestAnimationFrame((time) => handle(time)));
  next();
}

async function startVideo(newMode, attach) {
  const id = reset(newMode);
  show("still", newMode === "camera" ? "Allow your camera." : "Opening the video.");
  try {
    const finder = faceFinder();
    finder.catch(() => {}); // reported below, unless the camera fails first
    await attach(id);
    if (id !== run) return;
    const w = await finder;
    await video.play();
    if (id !== run) return;
    if (!video.videoWidth) throw new Error("Choose a file with a picture in it.");
    const scale = Math.min(1, (newMode === "camera" ? 640 : 960) / Math.max(video.videoWidth, video.videoHeight));
    work.width = Math.round(video.videoWidth * scale);
    work.height = Math.round(video.videoHeight * scale);
    $("face").hidden = false;
    report();
    follow(w, id);
  } catch (error) {
    if (id === run) finish(explain(error, newMode));
  }
}

function explain(error, source) {
  const name = error.name;
  if (source === "camera") {
    if (name === "NotAllowedError") return "Allow the camera in your browser.";
    if (name === "NotFoundError" || name === "OverconstrainedError") return "Connect a camera, or open a video.";
    if (name === "NotReadableError") return "Close the other app using your camera.";
  }
  if (name === "NotSupportedError" || name === "AbortError") return "Try an MP4 or MOV file.";
  return error.name === "Error" && error.message || "Reload the page and try again.";
}

function startCamera() {
  return startVideo("camera", async (id) => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Open a video instead.");
    const opened = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
    if (id !== run) return opened.getTracks().forEach((track) => track.stop()); // stopped while the question was open
    stream = opened;
    stream.getVideoTracks()[0].onended = () => id === run && finish("Reconnect your camera.");
    video.srcObject = stream;
    navigator.wakeLock?.request("screen").then((lock) => { if (id === run) wakeLock = lock; else lock.release(); }, () => {});
  });
}

function openFile(file) {
  if (!file) return;
  return startVideo("file", (id) => new Promise((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => id === run && reject(Object.assign(new Error(), { name: "NotSupportedError" }));
    video.onended = () => id === run && finish();
    video.src = fileUrl = URL.createObjectURL(file);
  }));
}

$("camera").onclick = startCamera;
$("stop").onclick = () => finish();
$("file").onchange = (event) => { openFile(event.target.files[0]); event.target.value = ""; };
addEventListener("dragover", (event) => { event.preventDefault(); document.body.classList.add("drop"); });
addEventListener("dragleave", (event) => { if (!event.relatedTarget) document.body.classList.remove("drop"); });
addEventListener("drop", (event) => { event.preventDefault(); document.body.classList.remove("drop"); openFile(event.dataTransfer.files[0]); });
addEventListener("resize", () => moveWipe());
moveWipe();
requestAnimationFrame(animate);
