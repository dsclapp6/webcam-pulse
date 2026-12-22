"""Score the method in make.py against a finger pulse sensor, on the test people of tests/benchmark.py.

  python tests/benchmark.py --download DIR     about 2.5 GB, once
  python demo/check.py DIR

Uses the first 20 seconds of each video, with a reading every half second as in the demo.
"""
import itertools
import sys
from multiprocessing import Pool
from pathlib import Path

import cv2
import numpy as np

import make
sys.path.insert(0, str(make.ROOT / "tests"))
import benchmark

SEEN = {0, 2, 5, 6, 11, 13, 16, 19, 20, 22, 25, 27, 28, 34, 43, 45, 47, 49, 52, 54, 57, 58, 60, 62, 67, 70, 75, 79}  # places in the list of videos that were looked at while building the method, so they don't count


def clip(job):
    folder, person, step = job
    cv2.setNumThreads(1)
    times = [benchmark.seconds(line.split("  ")[1]) for line in open(folder / f"meta/{person}_FullHDwebcam_{step}.txt") if line.strip()]
    ppg = np.array([(benchmark.seconds(b), float(a)) for a, b in (line.split("   ") for line in open(folder / f"ppg/{person}_{step}.PW") if line.strip())])
    n = sum(t - times[0] < 20 for t in times)
    fps = (n - 1) / (times[n - 1] - times[0])
    try:
        faces, _, _, oval = make.hold_still(itertools.islice(make.load(folder / f"video/{person}_FullHDwebcam_{step}.avi")[1], n), fps)
    except ValueError as problem:
        print(person, step, problem, flush=True)
        return []
    rows = []
    for end, rate, share in make.readings(*make.pulses(make.blocks(faces)[:, make.skin_tiles(faces, oval)], fps)):
        true = benchmark.sensor_rate(ppg[:, 0], ppg[:, 1], times[0] + max(0, end - make.WINDOW), times[0] + end)
        rows.append((rate, share, true))
    print(person, step, len(rows), flush=True)
    return rows


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    jobs = [(folder, p, s) for p in benchmark.people(folder) for s in ("before", "after")]
    with Pool(2) as pool:
        clips = pool.map(clip, [job for i, job in enumerate(jobs) if i not in SEEN], chunksize=1)
    rows = [r for c in clips for r in c if r[2]]
    print(f"{len(clips)} videos, {sum(not c for c in clips)} where the face couldn't be held still, {len(rows)} readings that could be scored")
    for least in (0, .1, make.STEP, .2, .3):
        error = np.array([abs(rate - true) for rate, share, true in rows if share >= least])
        print(f"at least {least:.0%} in step: shown {len(error) / len(rows):.0%}, average error {error.mean():.1f}, within 5 bpm {np.mean(error <= 5):.0%}")
