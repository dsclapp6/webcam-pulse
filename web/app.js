import { makePlayer } from "./player.js";
import { fit, line, say, BEAT, RAW } from "./draw.js";

const $ = (id) => document.getElementById(id);
const over = $("over").getContext("2d"), wave = $("wave").getContext("2d");
let clip = null, strong = true;

function draw(t) {
  if (!clip) return;
  const [w] = fit(over), move = clip.moves[Math.min(clip.moves.length - 1, Math.floor(t * clip.fps + 0.01))];
  over.beginPath();
  for (const shape of clip.outline) {
    shape.forEach(([x, y], i) => over[i ? "lineTo" : "moveTo"]((move[0] * x + move[1] * y + move[2]) * w, (move[3] * x + move[4] * y + move[5]) * w));
    over.closePath();
  }
  over.lineWidth = 1.5;
  over.strokeStyle = "rgb(255 255 255 / .75)";
  over.stroke();

  const [width, height] = fit(wave), last = clip.wave.length - 1, end = Math.min(last, Math.floor(t * 30));
  const place = { width: width - 8, middle: height / 2, tall: height * 0.38 };
  line(wave, clip.raw, end, place, RAW, 1.5);
  line(wave, clip.wave, end, place, BEAT, 2.5);
  wave.beginPath();
  wave.arc((end / last) * place.width, place.middle - clip.wave[end] * place.tall, 5, 0, 7);
  wave.fillStyle = BEAT;
  wave.fill();

  const first = clip.readings[0][0], now = clip.readings.findLast(([at]) => at <= t);
  say($("rate"), String(now?.[1] ?? "–"));
  say($("note"), !now ? `The first reading needs ${first} seconds of video. ${Math.ceil(first - t)} to go.`
    : now[1] ? `The parts of the face are ${Math.round(now[2] * 100)}% in step with each other. Below 15%, no number is shown.` : `The parts of the face are only ${Math.round(now[2] * 100)}% in step with each other. A number needs 15%.`);
}

const player = makePlayer({ video: $("video"), controls: $("controls"), draw });
// Firefox keeps counting past the end of a looping video, which would freeze the drawing, so start it again by hand.
player.video.loop = false;
player.video.addEventListener("ended", () => { player.video.currentTime = 0; player.video.play(); });

function look(name) {
  strong = name === "strong";
  $("face").classList.toggle("strong", strong);
  for (const b of $("view").children) b.setAttribute("aria-pressed", b.dataset.view === name);
  if (clip) say($("tag"), strong ? `Skin color change shown ${clip.times} times stronger` : "As filmed");
}

$("view").onclick = (e) => { const b = e.target.closest("button"); if (b) look(b.dataset.view); };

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
  look(strong ? "strong" : "plain");
} catch {
  say($("wait"), "The clip didn't load. Check your connection and reload the page.");
}
