"""Check that the website's JavaScript and pulse.py give the same answers on the same input. Needs Node.

  python tests/parity.py
"""
import json
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
import pulse

rng = np.random.default_rng(1)
cases = []
for i in range(60):  # uneven frame times, every kind of signal from strong to none, sometimes with the same rhythm on the wall
    t = np.sort(np.cumsum(rng.choice([1 / 30, 1 / 15, .3], 340, p=[.8, .19, .01])) + rng.normal(0, .003, 340))
    skin = pulse.simulate(t, rng.uniform(45, 200), rng, pulse=rng.uniform(0, 1.5), flicker=rng.uniform(.05, 3))
    walls = [skin * .8 + rng.normal(0, .1, skin.shape), None] if i % 5 == 0 else [pulse.simulate(t, 60, rng, pulse=0), None]
    cases.append((t, skin, walls))
even, known = np.arange(0, 20, 1 / 30), {}
for name, t in {"steady": even, "0.9 s pause": even[(even < 12) | (even >= 12.9)], "30 to 15 fps": np.r_[even[even < 12], np.arange(12, 20, 1 / 15)],
                "15 to 30 fps": np.r_[np.arange(0, 12, 1 / 15), even[even >= 12]], "2 s pause": np.r_[even, even + 22]}.items():
    for rate in (50, 90, 130, 170):
        known[len(cases)] = name, rate
        cases.append((t, pulse.simulate(t, rate, rng, flicker=1.7), [np.full((len(t), 3), 120.0), None]))
slow = {}
for name, t in {"3 fps": np.arange(0, 20, 1 / 3), "5 fps": np.arange(0, 20, 1 / 5), "30 to 4 fps": np.r_[even[even < 8], np.arange(8, 20, 1 / 4)],
                "4 to 30 fps": np.r_[np.arange(0, 15, 1 / 4), even[even >= 15]]}.items():
    slow[len(cases)] = name
    cases.append((t, pulse.simulate(t, 90, rng), [np.full((len(t), 3), 120.0), None]))
points = rng.uniform(0, 1, (20, 6, 2)) * 40 + [[60, 60], [110, 62], [85, 85], [86, 110], [40, 70], [130, 72]]
picture = rng.integers(0, 256, (160, 200, 3), np.uint8)  # RGB
faces = [cv2.GaussianBlur(rng.integers(0, 256, (128, 128, 3), np.uint8), (0, 0), s) for s in (1, 3, 8)]

script = """
import fs from "node:fs";
import { Reader, patches, patchColor } from "./web/pulse.js";
import { makeDetector } from "./web/face.js";
const data = JSON.parse(fs.readFileSync(0, "utf8"));
const readings = data.cases.map(({ t, skin, wall }) => {
  const reader = new Reader();
  t.forEach((time, i) => reader.add(time, skin[i], [wall[i], null]));
  const { state, rate, quality } = reader.read();
  return [state, rate ?? null, quality];
});
const { width, height, pixels } = data.picture;
const read = (x0, y0, w, h) => {
  const out = [];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) out.push(...pixels[y * width + x], 255);
  return out;
};
const colors = data.points.map((p) => { const { skin, walls } = patches(p); return [...skin, ...walls].map((q) => patchColor(read, width, height, q)); });
const weights = fs.readFileSync("web/face.bin");
const detect = makeDetector(weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.length));
const faces = data.faces.map((f) => { const { score, points } = detect(Float32Array.from(f)); return [score, points]; });
console.log(JSON.stringify({ readings, colors, faces }));
"""
message = json.dumps(dict(
    cases=[dict(t=t.tolist(), skin=s.tolist(), wall=w[0].tolist()) for t, s, w in cases], points=points.tolist(),
    picture=dict(width=200, height=160, pixels=picture.reshape(-1, 3).tolist()),
    faces=[(f[:, :, ::-1].astype(np.float32) / 127.5 - 1).ravel().tolist() for f in faces]))
done = subprocess.run(["node", "--no-warnings", "--input-type=module", "-e", script], cwd=ROOT, input=message, capture_output=True, text=True)
assert done.returncode == 0, done.stderr
js = json.loads(done.stdout)

states, worst = {}, 0
for i, ((t, skin, walls), got) in enumerate(zip(cases, js["readings"])):
    reader = pulse.Reader()
    for k in range(len(t)):
        reader.add(t[k], skin[k], [walls[0][k], None])
    state, rate, quality, _ = reader.read()
    assert got[0] == state and got[1] == rate and abs(got[2] - quality) < 1e-6, (got, state, rate, quality)
    states[state] = states.get(state, 0) + 1
    assert i not in slow or state == "slow", (slow[i], state)
    if i in known:
        name, true = known[i]
        assert state in ("fair", "strong") and abs(rate - true) <= 3, (name, true, state, rate)
for p, got in zip(points, js["colors"]):
    across, down, skin, walls = pulse.patches(p)
    for patch, color in zip(skin + walls, got):
        want = pulse.average(picture[:, :, ::-1], across, down, patch)
        assert (want is None) == (color is None) and (want is None or np.allclose(want, color)), (want, color)
net = pulse.Face().net
for f, (score, found) in zip(faces, js["faces"]):
    want_score, want = pulse.find_face(net, f)
    worst = max(worst, abs(score - want_score), np.abs(np.array(found) * 128 - want).max())
assert worst < .01, worst
print(f"parity ok: {len(cases)} signals ({states}), {len(points) * 5} patches and {len(faces)} pictures give the same answers; "
      f"{len(known)} with pauses or frame rate changes are right too, {len(slow)} with too few frames give no number")
