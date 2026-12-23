"""Save how the color of every small square of the picture changes, so the page can read a pulse from any box drawn on it.

  python demo/spots.py path/to/43790.mp4

Writes web/clips/outdoors-spots.bin: ROWS x COLS squares of the upright face, each RATE samples a second as signed bytes.
The squares cover the whole upright picture, so hair, clothes and background can be tried as well as skin."""
import json
import sys
from pathlib import Path

import numpy as np

import make

RATE = 15

if __name__ == "__main__":
    _, start, end, _ = make.CLIPS["outdoors"]
    fps, frames = make.load(sys.argv[1], start, end)
    faces, _, _, oval = make.hold_still(frames, fps)
    tiles = make.blocks(faces)
    skin = make.skin_tiles(faces, oval)
    log = np.log(tiles + 1)
    t = np.arange(0, (len(tiles) - 1) / fps, 1 / make.FS)
    at = np.arange(len(tiles)) / fps
    every = tiles.reshape(len(tiles), -1, 3)
    t, inside = make.pulses(tiles[:, skin], fps)
    # The same step as make.pulses, with how much green follows red judged on the skin and used everywhere.
    red, green = (make.detrend(np.column_stack([np.interp(t, at, x) for x in np.log(every + 1)[..., c].T])) for c in (2, 1))
    r, g = red[:, skin.ravel()], green[:, skin.ravel()]
    face = r.mean(1, keepdims=True)
    k = np.clip((face * g).sum(0) / ((face * r).sum(0) + 1e-9), 0, 2)
    slope = np.full(red.shape[1], np.median(k)); slope[skin.ravel()] = k
    waves = -(green - slope * red)
    assert np.allclose(-waves[:, skin.ravel()], inside, atol=1e-6)
    pairs = waves[: len(waves) // 2 * 2].reshape(-1, 2, waves.shape[1]).mean(1)       # 30 to 15 samples a second
    pairs = np.clip(pairs / (pairs.std(0) + 1e-9), -3, 3)
    out = make.ROOT / "web" / "clips" / "outdoors-spots.bin"
    np.round(pairs.T * 42).astype(np.int8).tofile(out)

    rate, *_ = make.read(t, inside)
    turn = np.exp(-2j * np.pi * np.outer(make.RATES / 60, np.arange(len(pairs)) / RATE))
    each = np.abs(turn @ (pairs * np.hanning(len(pairs))[:, None])) ** 2
    alone = make.RATES[each.argmax(0)]
    s = skin.ravel()
    rows, cols = skin.shape
    four = [(y, x) for y in range(rows - 3) for x in range(cols - 3)]
    def box(y, x):
        p = np.abs(turn @ (pairs.reshape(len(pairs), rows, cols)[:, y:y + 4, x:x + 4].mean((1, 2)) * np.hanning(len(pairs)))) ** 2
        return make.RATES[p.argmax()]
    on = [abs(box(y, x) - rate) <= 4 for y, x in four if skin[y:y + 4, x:x + 4].all()]
    off = [abs(box(y, x) - rate) <= 4 for y, x in four if not skin[y:y + 4, x:x + 4].any()]
    print(f"{rows}x{cols}, {len(pairs)} samples, whole face {rate}; single squares right: skin {np.mean(abs(alone[s] - rate) <= 4):.0%}, other {np.mean(abs(alone[~s] - rate) <= 4):.0%}; "
          f"4x4 boxes: skin {np.mean(on):.0%} of {len(on)}, other {np.mean(off):.0%} of {len(off)}; {out.stat().st_size / 1e3:.0f} KB")
