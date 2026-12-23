import { makePlayer } from "./player.js";
import { fit, line, say, BEAT, RAW } from "./draw.js";

const $ = (id) => document.getElementById(id);
const over = $("over").getContext("2d"), wave = $("wave").getContext("2d"), strip = $("strip").getContext("2d");
const SPAN = 8, FS = 30;     // seconds of wave on show, and its samples per second
let clip = null;

function draw(t) {
  if (!clip) return;
  const [w, h] = fit(over), frame = Math.min(clip.moves.length - 1, Math.floor(t * clip.fps + 0.01)), move = clip.moves[frame];
  over.beginPath();
  for (const shape of clip.outline) { // on the picture as filmed only, so nothing covers the magnified skin
    shape.forEach(([x, y], i) => over[i ? "lineTo" : "moveTo"]((move[0] * x + move[1] * y + move[2]) * h, (move[3] * x + move[4] * y + move[5]) * h));
    over.closePath();
  }
  over.lineWidth = 1.5;
  over.strokeStyle = "rgb(255 255 255 / .75)";
  over.stroke();
  over.fillStyle = "#fff";
  over.fillRect(w / 2 - 1, 0, 2, h);

  const [long, tall] = fit(strip), n = clip.colors.length;
  clip.colors.forEach((c, i) => {
    strip.fillStyle = `rgb(${c})`;
    strip.fillRect(Math.floor((i / n) * long), 0, Math.ceil(long / n) + 1, tall);
  });
  const at = Math.max(1.5, Math.min(long - 1.5, (t * clip.fps / n) * long));
  strip.fillStyle = "#17191a";
  strip.fillRect(at - 1.5, 0, 3, tall);

  const [width, height] = fit(wave), now = Math.min(clip.wave.length - 1, t * FS), from = Math.max(0, now - SPAN * FS);
  const place = { width: width - 8, middle: height / 2, tall: height * 0.38, from, many: SPAN * FS };
  line(wave, clip.raw, now, place, RAW, 1.5);
  line(wave, clip.wave, now, place, BEAT, 2.5);
  wave.beginPath();
  wave.arc(((now - from) / place.many) * place.width, place.middle - clip.wave[Math.floor(now)] * place.tall, 5, 0, 7);
  wave.fillStyle = BEAT;
  wave.fill();

  const first = clip.readings[0][0], said = clip.readings.findLast(([second]) => second <= t);
  const clock = `0:${String(Math.floor(t)).padStart(2, "0")}`;
  say($("rate"), said ? String(said[1] ?? "–") : "");
  say($("unit"), said ? `beats a minute at ${clock}` : "Measuring his pulse");
  say($("note"), !said ? `First number in ${Math.ceil(first - t)} s` : !said[1] ? "Signal: too weak for a number" : `Signal: ${said[2] >= 0.3 ? "strong" : "fair"}`);
}

const player = makePlayer({ video: $("video"), controls: $("controls"), draw });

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
} catch {
  say($("wait"), "The clip didn't load. Check your connection and reload the page.");
}
