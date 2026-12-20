import { Reader, RATE, WINDOW, START, MIN_FPS, pos, resample, spectrum, patches, patchColor, simulate } from "./pulse.js";

const $ = (id) => document.getElementById(id);
const video = $("video"), view = $("view"), draw = view.getContext("2d");
const work = document.createElement("canvas"), pixels = work.getContext("2d", { willReadFrequently: true });
const small = document.createElement("canvas"), input = small.getContext("2d", { willReadFrequently: true });
small.width = small.height = 128;
const css = getComputedStyle(document.documentElement);
const INK = css.getPropertyValue("--ink"), MUTE = css.getPropertyValue("--mute"), LINE = css.getPropertyValue("--line"), ACCENT = css.getPropertyValue("--accent");
const stillness = matchMedia("(prefers-reduced-motion: reduce)");

let mode = "sim";            // "sim", "camera", "file" or "done"
let run = 0;                 // goes up whenever the source changes, so old callbacks know to stop
let reader = new Reader(), reading = { state: "starting", quality: 0 }, nextRead = 0, nextDraw = 0;
let good = [], lastGood = null; // readings shown in this run, and the newest one
let face = null;             // { points, seen, moved } once found
let stream = null, wakeLock = null, fileUrl = null, now = 0;

const shown = () => reading.state === "fair" || reading.state === "strong";

// ---- readings ----

function say(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text; // screen readers repeat a status whenever it is written
}

function setNumber(value, current) {
  say("number", value === null ? "--" : String(value));
  $("number").classList.toggle("none", !current);
}

function report() {
  const level = { slow: 1, weak: 1, wall: 1, fair: 2, strong: 3 }[reading.state] ?? 0;
  $("bars").dataset.level = mode === "sim" || face ? level : 0;
  if (shown()) return setNumber(reading.rate, true), sayTrust();
  const left = Math.max(1, Math.ceil(START - reader.seconds)), age = lastGood ? now - lastGood.t : Infinity;
  setNumber(age < 10 && reading.state !== "slow" ? lastGood.rate : null, false);
  if (mode !== "sim" && !face) {
    say("status", "No face in view");
    say("hint", "Look straight at the camera, with your whole face in the picture and light from in front.");
  } else if (reading.state === "starting") {
    say("status", "Hold still");
    say("hint", `First reading in ${left} second${left > 1 ? "s" : ""}. ${mode === "sim" ? "" : advice()}`);
  } else if (reading.state === "slow") {
    say("status", "No reading: too few pictures a second");
    say("hint", tooSlow());
  } else if (reading.state === "wall") {
    say("status", "No reading: the background has the same rhythm");
    say("hint", "So it comes from flickering light or video compression, not from your skin. Try daylight, or an original video file.");
  } else {
    say("status", age < 10 ? "Lost the pulse. The gray number is the last good reading." : "No reading: the pulse is too faint to trust");
    say("hint", advice());
  }
}

function sayTrust() {
  say("status", reading.state === "strong" ? "Strong signal" : "Fair signal");
  say("hint", mode === "sim" ? `The heart was set to ${$("rate").value}, and the code had to find it.`
    : reading.state === "strong" ? "In tests, 99 of 100 readings this clear were within 5 bpm." : "In tests, 96 of 100 readings like this were within 5 bpm. More light helps.");
}

function tooSlow() {
  return `It got only ${Math.floor(reader.slowest)} a second and needs at least ${MIN_FPS}, or a fast pulse looks like a slower one. `
    + (mode === "camera" ? "More light usually helps, and so does closing other programs." : "The video may have too few, or this device may be too busy.");
}

/** The most likely reason for a faint pulse, from what the camera sees. */
function advice() {
  const recent = reader.samples.slice(-30);
  if (!face || recent.length < 2) return "";
  const mean = [0, 1, 2].map((c) => recent.reduce((a, s) => a + s.skin[c], 0) / recent.length);
  const rate = reader.samples.length / reader.seconds;
  if (face.size < 28) return "You look far away. Move closer to the camera.";
  if (Math.max(...mean) < 80) return "Your face is dark. Turn toward a window or a lamp.";
  if (Math.max(...mean) > 248) return "Your face is too bright for the camera. Move out of direct light.";
  if (face.moved > 0.12) return "Your head is moving. Lean back, or rest your phone against something.";
  if (mode === "camera" && rate < 15) return `The camera is only giving ${Math.round(rate)} frames a second. More light usually helps, and so does closing other programs.`;
  return "Face the light, keep your head still and don't talk.";
}

function addSample(t, skin, walls) {
  now = t;
  reader.add(t, skin, walls);
  if (t >= nextRead || nextRead - t > 2) takeReading(t); // one reading a second, as in the tests
  if (t >= nextDraw || nextDraw - t > 1) {
    nextDraw = t + 0.12;
    drawSignals();
  }
}

function takeReading(t) {
  nextRead = t + 1;
  reading = reader.read();
  if (shown()) {
    lastGood = { rate: reading.rate, t };
    good.push(reading.rate);
  }
  report();
}

function reset(newMode) {
  run++;
  mode = newMode;
  reader = new Reader();
  reading = { state: "starting", quality: 0 };
  good = [];
  lastGood = face = null;
  nextRead = nextDraw = now = 0;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  video.pause();
  video.removeAttribute("src");
  video.srcObject = null;
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = null;
  $("sim").hidden = mode !== "sim";
  $("camera").hidden = $("pick").hidden = mode === "camera" || mode === "file";
  $("stop").hidden = mode === "sim";
  $("stop").textContent = mode === "done" ? "Back to the simulation" : "Stop";
  view.setAttribute("aria-label", mode === "sim" ? "Drawing of a face with the three skin patches the reader uses: forehead and both cheeks" : "Your video, with the three skin patches being read");
  return run;
}

/** End of a camera session or clip: sum up what was shown. */
function finish(note = "") {
  const readings = [...good].sort((a, b) => a - b);
  const enough = reader.seconds >= START || reading.state !== "starting";
  const seen = Boolean(face), slow = reading.state === "slow" && tooSlow();
  reset("done");
  $("bars").dataset.level = 0;
  if (readings.length) {
    setNumber(readings[readings.length >> 1], true);
    say("status", "Middle of all your readings");
    say("hint", `${readings.length} reading${readings.length > 1 ? "s" : ""}, from ${readings[0]} to ${readings.at(-1)} beats per minute.`);
  } else {
    setNumber(null, false);
    say("status", note || "No reading");
    say("hint", note ? "" : !seen ? "No face was found. The face should look at the camera and fill a good part of the picture."
      : slow ? slow
      : !enough ? `It needs ${START} seconds of a still face in view.`
      : "The pulse was too faint to trust. More light on the face and less movement help most. So does an original file instead of a shared copy.");
  }
}

// ---- drawings ----

function fit(canvas) {
  const scale = Math.min(devicePixelRatio || 1, 2), w = Math.round(canvas.clientWidth * scale), h = Math.round(canvas.clientHeight * scale);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const c = canvas.getContext("2d");
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, w, h);
  return [c, canvas.clientWidth, canvas.clientHeight];
}

function drawSignals() {
  const ready = reader.seconds > 2;
  const rgb = ready ? resample(reader.samples.map((s) => s.t), reader.samples.map((s) => s.skin)) : [];
  // The wave's ends are sums of fewer overlapping pieces, so divide by how many there were. More blood is darker skin: flip.
  const l = Math.floor(1.6 * RATE), n = rgb.length;
  let wave = ready ? Array.from(pos(rgb), (v, i) => -v / Math.min(i + 1, n - i, l, n - l + 1)) : [];
  for (let pass = 0; pass < 2; pass++) { // smooth the drawing only; the reading uses the raw wave
    wave = wave.map((_, i) => { const part = wave.slice(Math.max(0, i - 2), i + 3); return part.reduce((a, b) => a + b) / part.length; });
  }
  const size = wave.map(Math.abs).sort((a, b) => a - b)[Math.floor(n * 0.96)] || 1; // ignores a few spikes
  const unit = wave.map((v) => Math.max(-1.1, Math.min(1.1, v / size)));

  const [strip, w, sh] = fit($("strip")), [boost, , bh] = fit($("boost")), step = w / (WINDOW * RATE);
  const mean = [0, 1, 2].map((c) => rgb.reduce((a, v) => a + v[c], 0) / (n || 1));
  strip.fillStyle = boost.fillStyle = "#f6f8fa";
  strip.fillRect(0, 0, w, sh);
  boost.fillRect(0, 0, w, bh);
  rgb.forEach((v, i) => {
    const x = w - (n - i) * step;
    strip.fillStyle = `rgb(${v.join()})`;
    strip.fillRect(x, 0, step + 1, sh);
    const beat = shown() ? unit[i] : 0; // only exaggerate a heartbeat that was really found
    boost.fillStyle = `rgb(${mean.map((m, c) => m * (1 - beat * [0.03, 0.2, 0.1][c])).join()})`;
    boost.fillRect(x, 0, step + 1, bh);
  });

  const [c, ww, wh] = fit($("wave"));
  c.lineWidth = 3;
  c.lineJoin = "round";
  c.strokeStyle = shown() ? ACCENT : LINE;
  c.beginPath();
  unit.forEach((v, i) => c.lineTo(ww - (n - i) * step, wh / 2 - v * (wh / 2 - 8)));
  c.stroke();
  drawRhythms();
}

function drawRhythms() {
  const [c, w, h] = fit($("spectrum")), base = h - 28, x = (rate) => ((rate - 42) / (240 - 42)) * w;
  c.font = "16px Atkinson, system-ui, sans-serif";
  c.strokeStyle = LINE;
  c.fillStyle = MUTE;
  c.beginPath(); c.moveTo(0, base); c.lineTo(w, base); c.stroke();
  for (const tick of [60, 100, 150, 200]) {
    c.textAlign = "center";
    c.fillText(tick, x(tick), h - 8);
  }
  if (!reading.power) return;
  const top = Math.max(...reading.power);
  c.strokeStyle = shown() ? ACCENT : MUTE;
  c.lineWidth = 2.5;
  c.lineJoin = "round";
  c.beginPath();
  reading.power.forEach((p, i) => c.lineTo(x(reading.rates[i]), base - 2 - (p / top) * (base - 36)));
  c.stroke();
  if (!shown()) return;
  c.fillStyle = INK;
  c.font = "700 18px Atkinson, system-ui, sans-serif";
  const right = x(reading.rate) < w * 0.7;
  c.textAlign = right ? "left" : "right";
  c.fillText(`${reading.rate} bpm`, x(reading.rate) + (right ? 12 : -12), 44);
}

function outline(points, strength = 0) {
  const { skin, walls } = patches(points);
  const path = ({ x, y, a, b, across, down }) => {
    draw.beginPath();
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) draw.lineTo(x + i * a * across[0] + j * b * down[0], y + i * a * across[1] + j * b * down[1]);
    draw.closePath();
  };
  const thin = Math.max(2, view.width / 280);
  for (const patch of skin) {
    path(patch);
    if (strength) { draw.fillStyle = `rgb(207 34 46 / ${strength})`; draw.fill(); }
    draw.lineWidth = thin * 2; draw.strokeStyle = "#fff"; draw.stroke();
    draw.lineWidth = thin; draw.strokeStyle = ACCENT; draw.stroke();
  }
  if (mode === "sim") return;
  draw.setLineDash([thin * 3, thin * 2]); // where the background is checked
  for (const patch of walls) {
    path(patch);
    draw.lineWidth = thin * 2; draw.strokeStyle = "rgb(255 255 255 / 0.7)"; draw.stroke();
    draw.lineWidth = thin / 2; draw.strokeStyle = INK; draw.stroke();
  }
  draw.setLineDash([]);
}

// ---- simulation, shown before any camera ----

const MODEL = [[268, 208], [372, 208], [320, 262], [320, 318], [0, 0], [0, 0]];

function drawModel(beat) {
  view.width = 640; view.height = 480;
  draw.fillStyle = "#f6f8fa";
  draw.fillRect(0, 0, 640, 480);
  draw.strokeStyle = MUTE;
  draw.lineWidth = 4;
  draw.lineCap = "round";
  draw.fillStyle = "#fff";
  draw.beginPath(); draw.moveTo(282, 390); draw.lineTo(282, 440); draw.bezierCurveTo(230, 462, 190, 462, 170, 484);
  draw.lineTo(470, 484); draw.bezierCurveTo(450, 462, 410, 462, 358, 440); draw.lineTo(358, 390); draw.fill(); draw.stroke();
  draw.beginPath(); draw.ellipse(320, 230, 122, 172, 0, 0, 2 * Math.PI); draw.fill(); draw.stroke();
  draw.beginPath();
  for (const x of [268, 372]) { draw.moveTo(x - 17, 208); draw.quadraticCurveTo(x, 218, x + 17, 208); }
  draw.moveTo(320, 226); draw.quadraticCurveTo(312, 262, 324, 266);
  draw.moveTo(292, 318); draw.quadraticCurveTo(320, 328, 348, 318);
  draw.stroke();
  outline(MODEL, 0.14 + 0.2 * beat);
}

function startSim() {
  const id = reset("sim"), phase = 1;
  $("source").textContent = "Simulated face";
  const fill = (t) => { // enough history for an instant reading
    reader = new Reader();
    for (let i = -WINDOW * RATE; i < 0; i++) reader.add(t + i / RATE, simulate(t + i / RATE, Number($("rate").value), phase));
    takeReading(now = t);
    drawSignals();
  };
  let last = performance.now() / 1000;
  const tick = () => {
    if (id !== run) return;
    const t = performance.now() / 1000, rate = Number($("rate").value);
    if (t - last > 0.5) fill(t), last = t;
    else if (t - last >= 1 / RATE) {
      for (let s = last + 1 / RATE; s < t - 0.5 / RATE; s += 1 / RATE) reader.add(s, simulate(s, rate, phase)); // a slow screen skips some
      addSample(t, simulate(t, rate, phase), []);
      drawModel(0.5 + 0.5 * Math.sin(2 * Math.PI * (rate / 60) * t + phase));
      last = t;
    }
    requestAnimationFrame(tick);
  };
  $("rate").oninput = () => { $("rate-out").textContent = $("rate").value; fill(performance.now() / 1000); };
  fill(last);
  drawModel(0.6);
  if (!stillness.matches) requestAnimationFrame(tick);
}

// ---- camera and video files ----

let worker, busy = false, asked = null;

/** Loads the face finder the first time it is needed. */
function faceFinder() {
  return worker ??= new Promise((resolve, reject) => {
    const w = new Worker(new URL("face-worker.js", import.meta.url), { type: "module" });
    const fail = (message) => { worker = undefined; busy = false; reject(new Error(message)); };
    w.onerror = () => fail("The face finder didn't start. Reload the page, or try an up-to-date browser.");
    w.onmessage = ({ data }) => {
      if (data.ready) return resolve(w);
      if (data.error) return fail(`${data.error} Check your connection and try again.`);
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
      reading = { state: "starting", quality: 0 };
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
  draw.setTransform(mode === "camera" ? -1 : 1, 0, 0, 1, mode === "camera" ? view.width : 0, 0); // mirror the camera
  draw.drawImage(work, 0, 0);
  if (face) outline(face.points);
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Calls onFrame for every new picture, with the time it was taken rather than the time it arrived. */
function follow(w, id) {
  const isFile = mode === "file";
  let useCapture = null, lastTime = -1, lastCount = 0;
  const handle = (arrived, meta) => {
    if (id !== run) return;
    useCapture ??= meta?.captureTime !== undefined;
    const t = isFile ? meta?.mediaTime ?? video.currentTime : useCapture ? (meta.captureTime ?? arrived) / 1000 : arrived / 1000;
    if (t !== lastTime && video.videoWidth) onFrame(w, (lastTime = t));
    if (isFile) {
      $("source").textContent = `${clock(t)} of ${clock(video.duration || 0)}`;
      // A file loses nothing by playing slower, so slow down when this device skips pictures.
      if (lastCount && meta) video.playbackRate = Math.min(1, Math.max(0.25, video.playbackRate * (meta.presentedFrames - lastCount > 1 ? 0.9 : 1.005)));
      lastCount = meta?.presentedFrames;
    }
    next();
  };
  const next = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(handle) : requestAnimationFrame((time) => handle(time)));
  next();
}

async function startVideo(newMode, attach) {
  const id = reset(newMode);
  drawSignals(); // clears the charts of whatever ran before
  setNumber(null, false);
  $("bars").dataset.level = 0;
  say("status", newMode === "camera" ? "Waiting for your camera" : "Opening the video");
  say("hint", newMode === "camera" ? "Your browser will ask for permission." : "");
  try {
    const finder = faceFinder();
    finder.catch(() => {}); // reported below, unless the camera fails first
    await attach(id);
    if (id !== run) return;
    const w = await finder;
    await video.play();
    if (id !== run) return;
    if (!video.videoWidth) throw new Error("This file has no picture in it.");
    const scale = Math.min(1, (newMode === "camera" ? 640 : 960) / Math.max(video.videoWidth, video.videoHeight));
    work.width = view.width = Math.round(video.videoWidth * scale);
    work.height = view.height = Math.round(video.videoHeight * scale);
    $("source").textContent = newMode === "camera" ? "Your camera" : "Your video";
    report();
    follow(w, id);
  } catch (error) {
    if (id === run) finish(explain(error, newMode));
  }
}

function explain(error, source) {
  const name = error.name;
  if (source === "camera") {
    if (name === "NotAllowedError") return "The camera is blocked. Allow it in your browser's address bar, or open a face video instead.";
    if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera found. You can open a face video instead.";
    if (name === "NotReadableError") return "Another app is using the camera. Close it and try again.";
  }
  if (name === "NotSupportedError" || name === "AbortError") return "This browser can't play that file. An MP4 or MOV straight from a phone usually works.";
  return error.message || "Something went wrong. Reload the page and try again.";
}

function startCamera() {
  return startVideo("camera", async (id) => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser doesn't give pages a camera. You can open a face video instead.");
    const opened = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
    if (id !== run) return opened.getTracks().forEach((track) => track.stop()); // stopped while the question was open
    stream = opened;
    stream.getVideoTracks()[0].onended = () => id === run && finish("The camera was disconnected.");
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
$("stop").onclick = () => (mode === "done" ? startSim() : finish());
$("file").onchange = (event) => { openFile(event.target.files[0]); event.target.value = ""; };
addEventListener("dragover", (event) => { event.preventDefault(); document.body.classList.add("drop"); });
addEventListener("dragleave", (event) => { if (!event.relatedTarget) document.body.classList.remove("drop"); });
addEventListener("drop", (event) => { event.preventDefault(); document.body.classList.remove("drop"); openFile(event.dataTransfer.files[0]); });
addEventListener("resize", drawSignals);
document.fonts.ready.then(drawRhythms);
startSim();
