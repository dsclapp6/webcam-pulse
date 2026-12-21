"""Webcam pulse (rPPG): face -> skin color over time -> POS -> heart rate.

  python pulse.py              live webcam (click the window, then q or Esc to quit)
  python pulse.py 1            use camera 1 if camera 0 is the wrong one
  python pulse.py video.mp4    read a video file
  python pulse.py --selftest   check the math on simulated pulses
"""
import argparse
import sys
import tempfile
import time
from pathlib import Path
from unittest import mock

import cv2
import numpy as np

FS = 30            # samples per second after evening out the frame times
WINDOW_S = 15      # seconds of signal behind each reading
START_S = 10       # seconds needed before the first reading
MAX_GAP_S = 1      # a longer pause between frames restarts the window
MIN_FPS = 8        # with fewer frames, a fast pulse looks like a slower one
LO, HI = 0.7, 4.0  # Hz band = 42-240 bpm
SHOW = 0.35        # least quality worth a number, chosen on real faces (see BUILD_LOG.md)
STRONG = 0.5       # quality of a strong signal
WALL = 0.2         # a background rhythm this clear, at the same rate, means the pulse isn't from skin

# ---- signal: the same steps as web/pulse.js; tests/parity.py compares them ----


def resample(times, colors):
    """Camera frames arrive unevenly. Work out the color at evenly spaced times instead."""
    times, colors = np.asarray(times), np.asarray(colors)
    grid = times[0] + np.arange(int((times[-1] - times[0]) * FS + 1e-9) + 1) / FS
    return np.column_stack([np.interp(grid, times, c) for c in colors.T])


def pos(rgb, fs=FS):
    """POS (Wang et al. 2017): rgb is (N, 3) mean skin color per frame -> pulse signal (N,)."""
    n, l = len(rgb), int(1.6 * fs)
    h = np.zeros(n)
    for m in range(n - l + 1):
        c = rgb[m:m + l] / rgb[m:m + l].mean(axis=0)  # normalize away brightness level
        s1 = c[:, 1] - c[:, 2]                         # G - B
        s2 = c[:, 1] + c[:, 2] - 2 * c[:, 0]           # G + B - 2R
        p = s1 + (s1.std() / (s2.std() + 1e-9)) * s2   # mix so lighting/motion cancel
        h[m:m + l] += p - p.mean()
    return h


def spectrum(wave, fs=FS):
    """Strength of every rhythm a heart could have, one per beat per minute -> (rates, power)."""
    sig = (wave - wave.mean()) * np.hanning(len(wave))
    rates = np.arange(np.ceil(LO * 60 - 1e-9), HI * 60 + 1e-9)
    power = np.abs(np.exp(-2j * np.pi * np.outer(rates / 60, np.arange(len(sig)) / fs)) @ sig) ** 2
    return rates, power * np.sqrt(rates)  # small head movements are strongest at slow rhythms and drag readings low


def bpm(wave, fs=FS):
    """Strongest rhythm -> (bpm, quality 0-1), where quality is the share of the signal at that rhythm."""
    rates, power = spectrum(wave, fs)
    peak = rates[np.argmax(power)]
    total = power.sum()
    return peak, power[np.abs(rates - peak) < 9].sum() / total if total else 0.0


class Reader:
    """Collects colors with their times and turns the last WINDOW_S seconds into a reading."""

    def __init__(self):
        self.times, self.skin, self.walls = [], [], []

    def add(self, t, skin, walls=()):
        """skin: mean color of the skin patches. walls: color beside the head, left and right (None if out of frame)."""
        if self.times and not 0 < t - self.times[-1] <= MAX_GAP_S:
            self.__init__()
        self.times.append(t)
        self.skin.append(skin)
        self.walls.append([w if w is not None else [np.nan] * 3 for w in walls])
        while t - self.times[0] > WINDOW_S:
            del self.times[0], self.skin[0], self.walls[0]

    @property
    def seconds(self):
        return self.times[-1] - self.times[0] if self.times else 0

    @property
    def slowest(self):
        """Lowest frame rate over any 5 seconds' worth of frames. An average would hide a camera that slows down partway."""
        n, times = 5 * MIN_FPS, np.array(self.times)
        return n / (times[n:] - times[:-n]).max() if len(times) > n else (len(times) - 1) / self.seconds

    def read(self):
        """-> (state, bpm, quality, wave); state is 'starting', 'slow', 'weak', 'wall', 'fair' or 'strong'."""
        if self.seconds < START_S:
            return "starting", None, 0.0, None
        if self.slowest < MIN_FPS - 1e-6:
            return "slow", None, 0.0, None
        wave = pos(resample(self.times, self.skin))
        rate, quality = bpm(wave)
        if quality <= SHOW:
            return "weak", rate, quality, wave
        for wall in np.moveaxis(np.array(self.walls), 1, 0):
            if np.isfinite(wall).all():
                wall_rate, wall_quality = bpm(pos(resample(self.times, wall)))
                if abs(wall_rate - rate) <= 5 and wall_quality > WALL:
                    return "wall", rate, quality, wave
        return "strong" if quality > STRONG else "fair", rate, quality, wave


# ---- face: find it, then follow six landmarks ----

# where the network's 896 candidate faces sit: 2 per cell on a 16x16 grid, 6 per cell on an 8x8 grid
ANCHORS = np.array([((x + .5) / g, (y + .5) / g) for g, k in ((16, 2), (8, 6)) for y in range(g) for x in range(g) for _ in range(k)])


def find_face(net, frame, near=None):
    """Most likely face -> (score, 6 points: two eyes, nose, mouth, two ears). `near`: last points, to search closely."""
    h, w = frame.shape[:2]
    (cx, cy), side = ((w / 2, h / 2), max(w, h)) if near is None else (near[:4].mean(0), 5 * np.hypot(*(near[1] - near[0])))
    scale = 128 / side
    if side > 256:
        frame = cv2.blur(frame, (int(side / 128),) * 2)  # average before shrinking, or fine detail turns to noise
    crop = cv2.warpAffine(frame, np.float32([[scale, 0, 64 - cx * scale], [0, scale, 64 - cy * scale]]), (128, 128))
    net.setInput(cv2.dnn.blobFromImage(crop, 1 / 127.5, (128, 128), (127.5,) * 3, swapRB=True))
    score, shape = sorted((o[0] for o in net.forward(net.getUnconnectedOutLayersNames())), key=lambda o: o.shape[1])
    i = score[:, 0].argmax()
    points = shape[i].reshape(8, 2)[2:] / 128 + ANCHORS[i]
    return 1 / (1 + np.exp(-score[i, 0])), points * side + (cx - side / 2, cy - side / 2)


def patches(points):
    """Landmarks -> the face's own axes, 3 skin patches (forehead, cheeks), 2 wall patches. Patch: (center, half w, half h)."""
    eyes, mouth = (points[0] + points[1]) / 2, points[3]
    across = points[1] - points[0]
    d = np.hypot(*across)
    across = across / d
    down = np.array([-across[1], across[0]])
    m = (mouth - eyes) @ down
    skin = [(eyes - .62 * d * down, .5 * d, .2 * d)]
    skin += [(eyes + .55 * m * down + side * .6 * d * across, .2 * d, .25 * m) for side in (-1, 1)]
    walls = [(eyes + side * 2.3 * d * across, .4 * d, .4 * d) for side in (-1, 1)]
    return across, down, skin, walls


def average(frame, across, down, patch):
    """Mean RGB inside a tilted rectangle, or None if it is outside the frame."""
    center, a, b = patch
    reach = np.abs(across) * a + np.abs(down) * b
    x0, y0 = np.maximum(np.floor(center - reach), 0).astype(int)
    x1, y1 = np.maximum(np.ceil(center + reach) + 1, 0).astype(int)
    part = frame[y0:y1, x0:x1]
    y, x = np.mgrid[y0:y0 + part.shape[0], x0:x0 + part.shape[1]]
    x, y = x - center[0], y - center[1]
    inside = (np.abs(x * across[0] + y * across[1]) <= a) & (np.abs(x * down[0] + y * down[1]) <= b)
    return part[inside].mean(axis=0)[::-1] if inside.any() else None  # BGR -> RGB


class Face:
    """Follows one face. Smooths its landmarks, because jumping patches would add a signal of their own."""

    def __init__(self):
        self.net = cv2.dnn.readNetFromTFLite(str(Path(__file__).with_name("face.tflite")))
        self.points, self.seen, self.i = None, 0.0, 0

    def update(self, t, frame):
        self.i += 1
        if self.i % 3 == 1:  # every third frame is often enough, and leaves time to keep up with the camera
            score, points = find_face(self.net, frame, self.points)
            if score > .5:
                self.points = points if self.points is None else .73 * self.points + .27 * points
                self.seen = t
        if self.points is not None and t - self.seen > 1:
            self.points = None  # face gone: those patches are wall now
        return self.points


def sample(frame, points):
    """-> (mean skin color or None, [wall colors])"""
    across, down, skin, walls = patches(points)
    colors = [c for c in (average(frame, across, down, p) for p in skin) if c is not None]
    return np.mean(colors, axis=0) if len(colors) == 3 else None, [average(frame, across, down, p) for p in walls]


# ---- program ----

MESSAGES = {"slow": ("Too few frames", f"It needs {MIN_FPS} a second"), "weak": ("Signal too weak", "Hold still and face the light"),
            "wall": ("The background has this rhythm too", "Try other light")}


PAPER, INK, GREY, BLOOD = (248, 248, 255), (26, 23, 53), (90, 87, 102), (28, 12, 160)  # blue, green, red


def draw(frame, points, reader, reading):
    """-> the picture 640 wide, with the reading and the pulse wave below it."""
    state, rate, quality, wave = reading
    shown = state in ("fair", "strong")
    scale = 640 / frame.shape[1]
    picture = cv2.resize(frame, (640, round(frame.shape[0] * scale)))
    if points is not None:
        across, down, skin, _ = patches(points * scale)
        for c, a, b in skin:
            corners = np.int32([[c + i * a * across + j * b * down for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]])
            for color, width in (((255, 255, 255), 4), (BLOOD, 2)):
                cv2.polylines(picture, corners, True, color, width, cv2.LINE_AA)
    panel = np.full((150, 640, 3), PAPER, np.uint8)
    def write(text, x, y, size, color, width): cv2.putText(panel, text, (x, y), cv2.FONT_HERSHEY_SIMPLEX, size, color, width, cv2.LINE_AA)
    if shown:
        write(f"{rate:.0f}", 16, 92, 3, BLOOD, 9)
        write("beats a minute", 20, 130, .6, INK, 1)
        write(f"{state} signal, {quality:.0%}, {len(reader.times) / reader.seconds:.0f} fps", 250, 130, .6, GREY, 1)
        pts = -wave[-150 - 48:-48]  # more blood is darker skin, so flip; the newest 1.6 s isn't complete yet
        pts = (pts - pts.min()) / (np.ptp(pts) + 1e-9)
        line = np.int32([(250 + 370 * i / (len(pts) - 1), 92 - 64 * v) for i, v in enumerate(pts)])
        cv2.polylines(panel, [line], False, BLOOD, 2, cv2.LINE_AA)
    else:
        title, hint = ("No face found", "Face the camera and add light") if points is None else \
                      (f"Measuring, {reader.seconds:.0f} of {START_S} s", "Hold still") if state == "starting" else MESSAGES[state]
        write(title, 20, 68, 1, INK, 2)
        write(hint, 20, 108, .7, GREY, 1)
    return np.vstack([picture, panel])


def run(source, show=True):
    """Live camera (int) or video file (str). Returns the readings that were good enough to show."""
    is_file = isinstance(source, str)
    if is_file and not Path(source).is_file():
        sys.exit(f"No such file: {source}")
    cap = cv2.VideoCapture(source)
    if not is_file:
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)  # small frames keep up with the camera
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
    ok, frame = cap.read()
    if not ok:
        sys.exit(f"Could not read {source} as a video." if is_file else
                 f"Could not open camera {source}. On macOS, allow your terminal to use the camera in System Settings.")
    fps = cap.get(cv2.CAP_PROP_FPS) or FS
    face, reader, shown = Face(), Reader(), []
    reading, next_read, t, i = ("starting", None, 0.0, None), 0.0, -1.0, 0
    while ok:
        # real frame times, so dropped frames don't bend the result
        now = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000 if is_file else time.time()
        t = now if now > t or not is_file else t + 1 / fps  # some files carry no times
        points = face.update(t, frame)
        skin, walls = sample(frame, points) if points is not None else (None, ())
        if points is None:
            reader, reading = Reader(), ("starting", None, 0.0, None)
        elif skin is not None:
            reader.add(t, skin, walls)
        if t >= next_read:  # one reading a second
            reading, next_read = reader.read(), t + 1
            if reading[0] in ("fair", "strong"):
                shown.append(reading[1])
        if show:
            cv2.imshow("pulse", draw(frame, points, reader, reading))
            key = cv2.waitKey(1) & 0xFF
            if key in (ord("q"), 27) or cv2.getWindowProperty("pulse", cv2.WND_PROP_VISIBLE) < 1:  # q, Esc or close button
                break
        ok, frame = cap.read()
        i += 1
    cap.release()
    cv2.destroyAllWindows()
    if is_file:
        print(f"{np.median(shown):.0f} bpm (median of {len(shown)} readings, {min(shown):.0f} to {max(shown):.0f})" if shown else
              "No reading. " + ". ".join(MESSAGES.get(reading[0], (f"It needs a face in view for at least {START_S} seconds",))) + ".")
    return shown


def simulate(times, rate, rng, pulse=1.0, flicker=0.1, noise=0.15):
    """Skin color at the given times: a faint pulse, light swinging 20 times harder at `flicker` Hz, and noise."""
    beat = np.sin(2 * np.pi * rate / 60 * times + rng.uniform(0, 2 * np.pi))
    light = 1 + .05 * np.sin(2 * np.pi * flicker * times)
    skin = np.array([180, 120, 100]) * (1 - pulse * np.outer(beat, [.0007, .0025, .0010]))  # more blood, darker skin
    return skin * light[:, None] + rng.normal(0, noise, (len(times), 3))


def make_clip(path, rate, seconds, fps, rng):
    """Writes a video of a drawn face with a pulse in its skin, under light that flickers 100 times a minute."""
    face, skin = np.full((240, 320, 3), 90, np.uint8), np.zeros((240, 320), np.uint8)
    def oval(center, axes, color, on=face): cv2.ellipse(on, center, axes, 0, 0, 360, color, -1, cv2.LINE_AA)
    oval((160, 115), (62, 80), (40, 50, 60))  # hair
    oval((160, 130), (52, 70), (100, 120, 180))
    oval((160, 130), (52, 70), 1, skin)
    for x in (138, 182):
        oval((x, 120), (10, 5), (235, 235, 235))
        oval((x, 120), (5, 5), (30, 30, 40))
        cv2.line(face, (x - 12, 108), (x + 12, 108), (40, 50, 60), 3, cv2.LINE_AA)
    cv2.line(face, (160, 122), (157, 145), (75, 92, 140), 3, cv2.LINE_AA)
    oval((160, 148), (9, 4), (75, 92, 140))
    oval((160, 168), (18, 5), (70, 70, 150))
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"FFV1"), fps, (320, 240))
    for t in np.arange(0, seconds, 1 / fps):
        beat = 1 - np.sin(2 * np.pi * rate / 60 * t) * skin[..., None] * [.0010, .0025, .0007]  # blue, green, red
        light = 1 + .02 * np.sin(2 * np.pi * 100 / 60 * t)
        out.write(np.clip(face * beat * light + rng.normal(0, 1.5, face.shape), 0, 255).round().astype(np.uint8))
    out.release()


class Slowing:
    """A video file that keeps every frame for 5 seconds, then only every second one."""

    def __init__(self, path, capture=cv2.VideoCapture):
        self.file = capture(path)
        self.get, self.release = self.file.get, self.file.release

    def read(self):
        if self.get(cv2.CAP_PROP_POS_FRAMES) > 150:
            self.file.read()
        return self.file.read()


def selftest():
    rng = np.random.default_rng(0)
    even = np.arange(0, 16, 1 / 30)
    timings = {
        "even 30 fps": even,
        "0.9 s pause": even[(even < 6) | (even > 6.9)],
        "30 to 15 fps": np.r_[even[even < 8], np.arange(8, 16, 1 / 15)],
        "a third of frames lost": even[rng.random(len(even)) > 1 / 3],
        "jittery 24 fps": np.sort(np.arange(0, 16, 1 / 24) + rng.normal(0, .01, 384)),
    }

    def read(times, skin, wall=None):
        reader = Reader()
        for i, t in enumerate(times):
            reader.add(t, skin[i], [wall[i]] if wall is not None else [])
        return reader.read()

    errors = []
    for name, times in timings.items():
        for flicker in (.1, .8, 1.7, 2.5):  # the last three are inside the range searched for a pulse
            for rate in range(50, 181, 10):
                state, got, _, _ = read(times, simulate(times, rate, rng, flicker=flicker))
                assert state in ("fair", "strong") and abs(got - rate) <= 3, (name, flicker, rate, state, got)
                errors.append(abs(got - rate))
    for name, times in {"3 fps": np.arange(0, 16, 1 / 3), "5 fps": np.arange(0, 16, 1 / 5), "7 fps": np.arange(0, 16, 1 / 7),
                        "30 to 4 fps": np.r_[even[even < 4], np.arange(4, 16, 1 / 4)],
                        "4 to 30 fps": np.r_[np.arange(0, 11, 1 / 4), even[even >= 11]]}.items():
        for rate in (60, 90, 150):
            assert read(times, simulate(times, rate, rng))[0] == "slow", (name, rate, "has too few frames for a number")
    for rate in (60, 90, 150):
        state, got, _, _ = read(even[::3], simulate(even[::3], rate, rng, noise=.05))
        assert state in ("fair", "strong") and abs(got - rate) <= 3, ("10 fps is enough", rate, state, got)
    false = sum(read(even, simulate(even, 60, rng, pulse=0))[0] in ("fair", "strong") for _ in range(100))
    assert false <= 5, f"{false} of 100 pulse-free signals got a number"
    skin = simulate(even, 75, rng)
    assert read(even, skin, wall=skin)[0] == "wall", "a rhythm shared with the background must not be shown"
    reader = Reader()
    for t in np.r_[even, even[:150] + 18]:
        reader.add(t, [180, 120, 100])
    assert reader.times[0] == 18, "a long pause must restart the window"
    assert (spectrum(np.arange(90.0))[0][[0, -1]] == (42, 240)).all(), "the range of rates searched"
    blue = np.full((9, 9, 3), (200, 0, 10), np.uint8)  # OpenCV's order is blue, green, red
    assert (average(blue, np.array([1, 0]), np.array([0, 1]), (np.array([4, 4]), 2, 2)) == (10, 0, 200)).all(), "colors must come out red, green, blue"
    with tempfile.TemporaryDirectory() as folder:  # the whole program, from video file to answer
        clip = Path(folder) / "clip.avi"
        for rate, fps in ((72, 24), (130, 30)):
            make_clip(clip, rate, 14, fps, rng)
            shown = run(str(clip), show=False)
            assert shown and max(abs(r - rate) for r in shown) <= 3, (rate, fps, shown)
        with mock.patch("cv2.VideoCapture", Slowing):
            shown = run(str(clip), show=False)
        assert shown and max(abs(r - rate) for r in shown) <= 3, ("a file that slows down", shown)
        ok, frame = cv2.VideoCapture(str(clip)).read()
        face = Face()
        assert face.update(0, frame) is not None, "the drawn face must be found"
        assert [face.update(t, frame * 0) for t in np.arange(.1, 1.5, .1)][-1] is None, "a face that left must be forgotten"
        make_clip(clip, 90, 14, 4, rng)
        assert not run(str(clip), show=False), "4 frames a second is too few for a number"
        make_clip(clip, 72, 5, 30, rng)
        assert not run(str(clip), show=False), "a 5 second clip is too short for a number"
    print(f"selftest ok: {len(errors)} simulated pulses from 50 to 180 bpm, largest error {max(errors):.0f} bpm; "
          f"{false} of 100 signals with no pulse got a number; drawn-face clips read right")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", nargs="?", default="0", help="camera number or video file (default: camera 0)")
    parser.add_argument("--selftest", action="store_true", help="check the math on simulated pulses")
    args = parser.parse_args()
    if args.selftest:
        selftest()
    else:
        try:
            run(int(args.source) if args.source.isdigit() else args.source)
        except KeyboardInterrupt:  # Ctrl+C in the terminal
            pass
