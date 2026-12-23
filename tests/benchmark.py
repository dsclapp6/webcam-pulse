"""Compare pulse.py with a finger pulse sensor, on real faces from the MCD-rPPG dataset (CC BY 4.0).

  python tests/benchmark.py --download DIR     about 2.5 GB: the first minute of 80 clips
  python tests/benchmark.py DIR                writes tests/results.json and prints the scores

40 people, at rest and after exercise, front webcam, one reading a second as in the live program.
These people were picked at random and kept out of all tuning. The dataset shows faces, so nothing from it is kept here.
"""
import csv
import json
import random
import ssl
import sys
import urllib.request
from datetime import datetime
from multiprocessing import Pool
from pathlib import Path

import certifi
import cv2
import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
import pulse

URL = "https://huggingface.co/datasets/kyegorov/mcd_rppg/resolve/main/"
STILL = .15  # as in web/camera.js: movement behind a reading, in eye distances a second
SSL = ssl.create_default_context(cafile=certifi.where())  # python.org's Mac build comes without certificates


def people(folder):
    ids = sorted({r["patient_id"] for r in csv.DictReader(open(folder / "db.csv"))} - {"1020"})
    random.Random(6).shuffle(ids)
    return ids[20:60]  # the first 20 were used for tuning


def download(folder):
    def get(path, limit=None):
        out = folder / path
        if not out.exists():
            out.parent.mkdir(parents=True, exist_ok=True)
            request = urllib.request.Request(URL + path, headers={"Range": f"bytes=0-{limit - 1}"} if limit else {})
            out.write_bytes(urllib.request.urlopen(request, context=SSL).read())

    get("db.csv")
    for person in people(folder):
        for step in ("before", "after"):
            get(f"meta/{person}_FullHDwebcam_{step}.txt")
            get(f"ppg/{person}_{step}.PW")
            get(f"video/{person}_FullHDwebcam_{step}.avi", 30_000_000)
            print(person, step, flush=True)


def seconds(text):
    return datetime.fromisoformat(text.strip()).timestamp()


def sensor_rate(times, values, start, end):
    """Heart rate from the finger sensor. Two methods must agree within 4 bpm, or the stretch isn't scored."""
    inside = (times > start - .5) & (times < end + .5)
    if inside.sum() < 500:
        return None
    grid = np.arange(start, end, .01)
    wave = np.interp(grid, times[inside], values[inside])
    f, freqs = np.fft.rfft(wave - wave.mean()), np.fft.rfftfreq(len(wave), .01)
    f[(freqs < .6) | (freqs > 6)] = 0
    wave = np.fft.irfft(f, len(wave))
    sig = wave * np.hanning(len(wave))
    rates = np.arange(42, 241)
    by_rhythm = rates[np.argmax(np.abs(np.exp(-2j * np.pi * np.outer(rates / 60, grid - start)) @ sig))]
    lags = np.arange(25, 150)  # time between beats, from how well the wave matches itself shifted
    match = np.array([np.corrcoef(wave[:-k], wave[k:])[0, 1] for k in lags])
    peaks = [i for i in range(1, len(lags) - 1) if match[i - 1] <= match[i] >= match[i + 1] and match[i] > .8 * match.max()]
    if not peaks or match.max() < .5 or abs(6000 / lags[peaks[0]] - by_rhythm) >= 4:
        return None
    return int(by_rhythm)


def clip(job):
    """Runs the program's own face finding, sampling and reading on one clip."""
    folder, person, step = job
    cv2.setNumThreads(1)
    times = [seconds(line.split("  ")[1]) for line in open(folder / f"meta/{person}_FullHDwebcam_{step}.txt") if line.strip()]
    ppg = np.array([(seconds(b), float(a)) for a, b in (line.split("   ") for line in open(folder / f"ppg/{person}_{step}.PW") if line.strip())])
    cap = cv2.VideoCapture(str(folder / f"video/{person}_FullHDwebcam_{step}.avi"))
    face, reader, rows, next_read, path, last = pulse.Face(), pulse.Reader(), [], 0.0, [], None
    for t in times[:1740]:
        ok, frame = cap.read()
        if not ok:
            break
        points = face.update(t, frame)
        if points is None:
            reader, path, last = pulse.Reader(), [], None
            continue
        path.append((t, 0 if last is None else np.hypot(*(points[2] - last)) / np.hypot(*(points[1] - points[0]))))
        path, last = [p for p in path if t - p[0] <= pulse.WINDOW_S], points[2].copy()
        skin, walls = pulse.sample(frame, points)
        if skin is not None:
            reader.add(t, skin, walls)
        if t >= next_read:
            state, rate, quality, _ = reader.read()
            next_read = t + 1
            if state != "starting":
                true = sensor_rate(ppg[:, 0], ppg[:, 1], reader.times[0], t)
                rows.append([round(t - times[0], 1), state, int(rate), round(float(quality), 3), true, round(sum(p[1] for p in path) / max(5, t - path[0][0]), 3)])
    print(person, step, len(rows), flush=True)
    return rows


def score(rows, name):
    e = np.array([r[2] - r[4] for r in rows])
    print(f"{name:28} {len(e):5} readings   average error {np.abs(e).mean():4.1f} bpm   within 5 bpm {np.mean(np.abs(e) <= 5):6.1%}"
          f"   too low {np.mean(e < -5):5.1%}   too high {np.mean(e > 5):5.1%}")


if __name__ == "__main__":
    folder = Path(sys.argv[-1])
    if "--download" in sys.argv:
        sys.exit(download(folder))
    jobs = [(folder, p, s) for p in people(folder) for s in ("before", "after")]
    with Pool(4) as pool:
        clips = pool.map(clip, jobs, chunksize=1)
    # People are numbered in the order people() gives. Its seed is fixed, so a number can be matched to a subject in the public dataset.
    (HERE / "results.json").write_text("[\n" + ",\n".join(json.dumps([i // 2 + 1, jobs[i][2], c]) for i, c in enumerate(clips)) + "\n]\n")
    rows = [r for c in clips for r in c if r[4]]
    score(rows, "every reading")
    score([r for r in rows if r[1] in ("fair", "strong")], "shown")
    for state in ("fair", "strong", "weak", "wall"):
        score([r for r in rows if r[1] == state], state)
    # The website also needs a still face, and three readings in a row that agree within 3 beats.
    held = [r for c in clips for a, b, r in zip(c, c[1:], c[2:])
            if r[4] and all(x[1] in ("fair", "strong") and x[5] <= STILL for x in (a, b, r)) and max(a[2], b[2], r[2]) - min(a[2], b[2], r[2]) <= 3]
    score(held, f"held for three ({len(held) / len(rows):.0%})")
    shown = [any(r[1] in ("fair", "strong") for r in c) for c in clips]
    print(f"clips with a reading: {sum(shown)} of {len(clips)}")
