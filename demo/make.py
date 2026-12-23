"""Make the website's demo clips: hold the face still, read its pulse, and magnify the color change on the skin.

  python demo/make.py path/to/folder [name ...]     the folder holds the source clips listed in CLIPS
  python demo/make.py --selftest                    check the reading on made-up skin

Writes web/clips/NAME.mp4 (the plain picture beside the magnified one, so they can't drift apart), NAME.json and
the page's step pictures. This is slower and steadier than pulse.py, because a finished clip can be read as a whole. How the clips
were chosen is in the README. Needs ffmpeg with libx264.
"""
import itertools
import json
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
import pulse

CLIPS = {  # name -> source file, the seconds used, and how many times to magnify the color change
    "outdoors": ("43790.mp4", 0, 19.8, 200),  # mixkit.co/free-stock-video/portrait-of-a-man-meditating-in-nature-43790
}
W, H, TILE = 240, 300, 10          # the upright face all measurements are made on, in pixels
FS = 30                            # samples per second
RATES = np.arange(42, 181)         # beats per minute
START, WINDOW = 8, 12              # seconds before the first reading, and behind each reading
STEP = 0.15                        # least share of skin beating together that is worth a number
STEPS = "outdoors"                 # the clip the page's four step pictures come from
SIZE = 720                         # pixels along each side of the picture shown
BLOOD = np.array([0.53, 0.77, 0.33]) / 0.77  # how much more blood changes blue, green and red (de Haan 2014), green = 1


# ---- hold the face still ----

def upright(points):
    """Matrix that turns a picture so the eyes are level and always in the same place."""
    middle, a = (points[0] + points[1]) / 2, points[1] - points[0]
    c, s = a / np.hypot(*a) ** 2 * W * 0.36
    m = np.array([[c, s, 0], [-s, c, 0]])
    m[:, 2] = np.array([W / 2, H * 0.42]) - m[:, :2] @ middle
    return m


def hold_still(frames, fps):
    """Follow the texture of the skin from the first frame on. Returns the upright faces, the matrix for each, the spots
    that were followed, and an oval over the face."""
    face, faces, matrices, reference = pulse.Face(), [], [], None
    for n, frame in enumerate(frames):
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        if reference is None:
            points = face.update(n / fps, frame)
            if points is None:
                raise ValueError("no face in the first frame")
            m = upright(np.asarray(points, float))
            reference = cv2.warpAffine(gray, m, (W, H))
            # The last two points are the ears. When the head is turned, they show where the face ends on each side.
            ears = np.clip(m[0, :2] @ np.asarray(points[4:6], float).T + m[0, 2], W * .04, W * .96)
            oval = np.zeros((H, W), np.uint8)
            cv2.ellipse(oval, (int(ears.mean()), int(H * .51)), (int(np.ptp(ears) * .47), int(H * .44)), 0, 0, 360, 255, -1)
            spots = cv2.goodFeaturesToTrack(reference, 250, .004, 6, mask=oval).reshape(-1, 1, 2)
        for _ in range(2):  # the second pass starts from the first one's answer
            now = cv2.warpAffine(gray, m, (W, H))
            look = dict(winSize=(25, 25), maxLevel=3)
            there, a, _ = cv2.calcOpticalFlowPyrLK(reference, now, spots, None, **look)
            back, b, _ = cv2.calcOpticalFlowPyrLK(now, reference, there, None, **look)
            ok = (a & b).ravel().astype(bool) & (np.linalg.norm((back - spots)[:, 0], axis=1) < 1)
            fix = cv2.estimateAffinePartial2D(there[ok], spots[ok], ransacReprojThreshold=2.5)[0] if ok.sum() >= 12 else None
            if fix is None:
                raise ValueError(f"lost the face at {n / fps:.1f} s")
            m = fix @ np.vstack([m, [0, 0, 1]])
        shrink = int(1 / np.hypot(m[0, 0], m[0, 1]))
        faces.append(cv2.warpAffine(cv2.blur(frame, (shrink, shrink)) if shrink > 1 else frame, m, (W, H)))
        matrices.append(m)
    return np.array(faces), np.array(matrices), spots[:, 0], oval > 0


def skin_tiles(faces, oval):
    """Which tiles are skin: close in color to the cheeks all through the clip, and away from the eyes and mouth."""
    some = np.array([cv2.cvtColor(f, cv2.COLOR_BGR2YCrCb) for f in faces[::max(1, len(faces) // 20)]], float)
    columns = np.flatnonzero(oval[int(H * .56)] & (np.abs(np.arange(W) / W - .5) > .14) & (np.abs(np.arange(W) / W - .5) < .25))
    cheeks = np.median(some, 0)[int(H * .5):int(H * .62), columns].reshape(-1, 3)
    middle, spread = np.median(cheeks, 0), cheeks.std(0) + 4
    ok = (np.abs((some - middle) / spread)[..., 1:] < 3).all(3) & (some[..., 0] > middle[0] * .55) & (some[..., 0] < 250)
    ok = (ok.mean(0) > .9) & oval
    for x in (.32, .68):
        ok[int(H * .36):int(H * .47), int(W * (x - .14)):int(W * (x + .14))] = False
    ok[int(H * .68):int(H * .82), int(W * .33):int(W * .67)] = False
    return blocks(ok[..., None].astype(np.float32))[..., 0] > .8


def blocks(pictures):
    """Average color of every tile."""
    *n, h, w, c = pictures.shape
    return pictures.reshape(*n, h // TILE, TILE, w // TILE, TILE, c).mean((-4, -2), dtype=np.float32)


# ---- read the pulse ----

def detrend(x, k=FS + 1):
    """Take away each sample's average over the second around it: slow changes of light and shade."""
    total, n = np.vstack([np.zeros((1, x.shape[1])), np.cumsum(x, 0)]), np.arange(len(x))
    a, b = np.maximum(0, n - k // 2), np.minimum(len(x), n + k // 2 + 1)
    return x - (total[b] - total[a]) / (b - a)[:, None]


def pulses(tiles, fps):
    """The green change of every tile that its red change doesn't explain. Blood barely moves red; light and motion
    move both. Blue would help too, but video compression keeps little of it. Returns times and (time, tile)."""
    t, frames = np.arange(0, (len(tiles) - 1) / fps, 1 / FS), np.arange(len(tiles)) / fps
    log = np.log(tiles + 1)
    red, green = (detrend(np.column_stack([np.interp(t, frames, x) for x in log[..., c].T])) for c in (2, 1))
    # How much green follows red is judged through the whole face's red: noise in one tile's own red would hide part
    # of a flickering light, and the rest of it would pass for a pulse.
    face = red.mean(1, keepdims=True)
    return t, green - np.clip((face * green).sum(0) / ((face * red).sum(0) + 1e-9), 0, 2) * red


def read(t, waves):
    """Heart rate, how much of the skin beats together at it (1 is all in step, 0 is every tile on its own), and the
    strength of the shared beat at every rate."""
    waves = np.clip(waves / (waves.std(0) + 1e-9), -3, 3)
    turn = np.exp(-2j * np.pi * np.outer(RATES / 60, t))
    each = turn @ ((waves - waves.mean(0)) * np.hanning(len(t))[:, None])
    together, apart = np.abs(each.sum(1)) ** 2, (np.abs(each) ** 2).sum(1)
    best = together.argmax()
    return int(RATES[best]), float(together[best] / apart[best] / waves.shape[1]), together


def band(x, rate, width):
    """Keep only rhythms within `width` beats a minute of `rate`, fading out at the edges."""
    pad = len(x) // 2
    x = np.concatenate([x[pad:0:-1], x, x[-2:-pad - 2:-1]])
    f = np.fft.rfftfreq(len(x), 1 / FS) * 60
    keep = np.clip((width - np.abs(f - rate)) / (width * .3), 0, 1)
    return np.fft.irfft(np.fft.rfft(x, axis=0) * keep.reshape(-1, *[1] * (x.ndim - 1)), len(x), axis=0)[pad:-pad]


# ---- magnify it on the face ----

def spread(waves, skin):
    """Tile waves -> a smooth picture for every sample, zero away from skin."""
    grid = np.zeros((len(waves), *skin.shape), np.float32)
    grid[:, skin] = waves
    weight = cv2.GaussianBlur(skin.astype(np.float32), (0, 0), 2)
    fade = np.clip(weight * 1.6 - .2, 0, 1)
    return np.array([cv2.GaussianBlur(g, (0, 0), 2) for g in grid]) / np.maximum(weight, .05) * fade


def magnify(frame, field, matrix, times):
    """Change the skin's color `times` as much as the pulse did, in the proportions blood changes it."""
    size = frame.shape[1], frame.shape[0]
    flat = cv2.resize(field, (W, H), interpolation=cv2.INTER_CUBIC)
    change = cv2.warpAffine(flat, matrix, size, flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    return np.clip(frame * (1 + times * change[..., None] * BLOOD), 0, 255).astype(np.uint8)


# ---- make the files ----

def load(path, start=0, end=1e6):
    """Frame rate, and the frames between two times one by one, at most 1920 pixels wide."""
    video = cv2.VideoCapture(str(path))
    fps = video.get(cv2.CAP_PROP_FPS)

    def frames():
        while (got := video.read())[0]:
            wide = 1920 / got[1].shape[1]
            yield got[1] if wide >= 1 else cv2.resize(got[1], None, fx=wide, fy=wide, interpolation=cv2.INTER_AREA)
    return fps, itertools.islice(frames(), round(start * fps), round(end * fps))


def readings(t, waves):
    """What could be said at each moment, from the seconds just before it: (second, rate, share of skin in step)."""
    for end in range(START * FS, len(t) + 1, FS // 2):
        first = max(0, end - WINDOW * FS)
        yield round(end / FS, 2), *read(t[first:end], waves[first:end])[:2]


def outline(skin):
    """The edge of the skin that is read, as closed lines on the upright face."""
    big = cv2.GaussianBlur(cv2.resize(skin.astype(np.float32), (W, H), interpolation=cv2.INTER_LINEAR), (0, 0), 3) > .5
    lines, _ = cv2.findContours(big.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    return [line[::4, 0].astype(float) for line in lines if cv2.contourArea(line) > 300]


def crop_box(matrices, shape):
    """The still square of the picture that is shown: the face with some room around it."""
    back = [cv2.invertAffineTransform(m) for m in matrices]
    x, y = np.mean([b[:, :2] @ (W / 2, H * .48) + b[:, 2] for b in back], 0)
    side = min(1.32 * H * np.mean([np.hypot(*b[:, 0]) for b in back]), *shape[:2])
    left, top = (int(np.clip(c - side / 2, 0, most - side)) for c, most in ((x, shape[1]), (y, shape[0])))
    return left, top, int(side)


def shown(picture, box):
    left, top, side = box
    return cv2.resize(picture[top:top + side, left:left + side], (SIZE, SIZE), interpolation=cv2.INTER_AREA if side > SIZE else cv2.INTER_CUBIC)


def to_page(matrix, box):
    """Matrix from the upright face to the square shown, where 1 is its whole width."""
    left, top, side = box
    m = cv2.invertAffineTransform(matrix)
    m[:, 2] -= left, top
    return m / side


def make(name, path, start, end, times, out):
    fps, frames = load(path, start, end)
    faces, matrices, spots, oval = hold_still(frames, fps)
    skin = skin_tiles(faces, oval)
    t, waves = pulses(blocks(faces)[:, skin], fps)
    rate, together, power = read(t, waves)
    beats = band(waves, rate, 30)
    field = spread(beats, skin)

    box, ffmpeg, colors = None, None, []
    for n, (frame, m) in enumerate(zip(load(path, start, end)[1], matrices)):  # read again: all the frames at once need gigabytes
        if box is None:
            box = crop_box(matrices, frame.shape)
            ffmpeg = subprocess.Popen(
                ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{2 * SIZE}x{SIZE}",
                 "-r", str(fps), "-i", "-", "-c:v", "libx264", "-preset", "slow", "-crf", "24", "-g", "10", "-pix_fmt", "yuv420p",
                 "-an", "-movflags", "+faststart", str(out / f"{name}.mp4")], stdin=subprocess.PIPE)
        plain = shown(frame, box)
        strong_full = magnify(frame, field[min(round(n / fps * FS), len(field) - 1)], m, times)
        strong = shown(strong_full, box)
        ffmpeg.stdin.write(np.hstack([plain, strong]).tobytes())
        colors.append(blocks(cv2.warpAffine(strong_full, m, (W, H), flags=cv2.INTER_AREA))[skin].mean(0)[::-1])
        if n == len(matrices) // 2 and name == STEPS:
            pictures(frame, m, skin, spots, blocks(faces)[:, skin], waves, power, t, out)
    ffmpeg.stdin.close()
    if ffmpeg.wait():
        raise RuntimeError("ffmpeg failed")

    raw, wave = -waves.mean(1), -beats.mean(1)  # more blood takes away more green, so turn it over
    top, change = np.abs(wave).max(), float(np.percentile(np.abs(beats), 90)) * 100
    said = [(second, r if share >= STEP else None, round(share, 2)) for second, r, share in readings(t, waves)]
    (out / f"{name}.json").write_text(json.dumps(dict(
        fps=round(fps, 4), times=times, readings=said, raw=np.round(raw / top, 3).tolist(), wave=np.round(wave / top, 3).tolist(),
        colors=np.round(colors).astype(int).tolist(),  # the skin in the magnified picture, frame by frame
        outline=[np.round(line).astype(int).tolist() for line in outline(skin)],
        moves=[np.round(to_page(m, box), 5).ravel().tolist() for m in matrices]), separators=(",", ":")))
    print(f"{name}: {rate} beats a minute, {together:.0%} of the skin in step, color change {change:.2f}%, readings {said}", flush=True)


# ---- one picture of each step, for the page ----

def pictures(frame, matrix, skin, spots, tiles, waves, power, t, out):
    w, h, zoom = 640, 400, 1.5
    m = matrix * zoom
    m[:, 2] += w / 2 - W / 2 * zoom, h / 2 - H * .5 * zoom
    face = cv2.warpAffine(frame, m, (w, h), flags=cv2.INTER_AREA)
    place = lambda p: tuple(int(v) for v in np.round(np.asarray(p) * zoom + (w / 2 - W / 2 * zoom, h / 2 - H * .5 * zoom)))
    dots, squares = face.copy(), face.copy()
    for spot in spots:
        cv2.circle(dots, place(spot), 3, (255, 255, 255), -1, cv2.LINE_AA)
        cv2.circle(dots, place(spot), 2, (43, 24, 163), -1, cv2.LINE_AA)
    for y, x in zip(*np.nonzero(skin)):
        cv2.rectangle(squares, place((x * TILE, y * TILE)), place(((x + 1) * TILE, (y + 1) * TILE)), (255, 255, 255), 1, cv2.LINE_AA)
    for n, picture in enumerate((dots, squares), 1):
        cv2.imwrite(str(out / f"step{n}.jpg"), picture, [cv2.IMWRITE_JPEG_QUALITY, 88])

    svg = lambda body: f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" font-family="Helvetica Neue, Arial, sans-serif" font-size="20"><rect width="{w}" height="{h}" fill="#fff"/>{body}</svg>'
    def line(x, y, color, thick):
        return f'<polyline points="{" ".join(f"{a:.1f},{b:.1f}" for a, b in zip(x, y))}" fill="none" stroke="{color}" stroke-width="{thick}" stroke-linejoin="round"/>'
    words = lambda x, y, text, color="#5b6063", at="start": f'<text x="{x}" y="{y}" fill="{color}" text-anchor="{at}">{text}</text>'
    n = min(len(t), 8 * FS)
    color = np.log(tiles[:round(n / FS * len(tiles) / t[-1])]).mean(1)
    color -= color.mean(0)
    left = waves[:n].mean(1)
    big, x = np.abs(color[:, 1:]).max(), np.linspace(24, w - 24, len(color))
    body = "".join(words(24, y, text, c) + line(x, y + 62 - color[:, i] / big * 48, c, 2.5)
                   for text, c, i, y in (("Red in the skin", "#a3182b", 2, 34), ("Green in the skin", "#1d6b3f", 1, 160)))
    body += words(24, 300, "What only green does", "#17191a") + line(np.linspace(24, w - 24, n), 348 - left / np.abs(left).max() * 36, "#17191a", 3)
    (out / "step3.svg").write_text(svg(body))
    x, best = np.linspace(30, w - 30, len(RATES)), int(power.argmax())
    body = line(x, 340 - power / power.max() * 260, "#a3182b", 3) + f'<path d="M30 342H{w - 30}" stroke="#dcdfe0" stroke-width="2"/>'
    body += "".join(words(f"{np.interp(r, RATES, x):.0f}", 374, str(r), at="middle") for r in (60, 90, 120, 150))
    body += words(30, 34, "How strongly the skin beats together, at each rate") + words(f"{x[best] + 16:.0f}", 92, f"{RATES[best]} beats a minute", "#17191a")
    (out / "step4.svg").write_text(svg(body))


def selftest():
    """Made-up skin squares with flickering light and noise: a pulse must be found, and no pulse must not be claimed."""
    rng, fps = np.random.default_rng(1), 24
    s = np.arange(20 * fps) / fps
    light = .02 * np.sin(2 * np.pi * 1.7 * s) + .01 * np.sin(2 * np.pi * .3 * s)
    for true in (55, 90, 140):
        for depth in (.003, 0):
            beat = depth * np.sin(2 * np.pi * true / 60 * s)[:, None, None] * (.3, 1, .15)
            skin = 120 * np.exp(light[:, None, None] + beat + rng.normal(0, .003, (len(s), 200, 3)))
            rate, share, _ = read(*pulses(skin, fps))
            assert (abs(rate - true) <= 2 and share > .3) if depth else share < STEP, (true, depth, rate, share)
    print("ok")


def main():
    if sys.argv[1:] == ["--selftest"]:
        return selftest()
    folder, names = Path(sys.argv[1]), sys.argv[2:] or list(CLIPS)
    out = ROOT / "web" / "clips"
    out.mkdir(exist_ok=True)
    for name in names:
        file, *how = CLIPS[name]
        make(name, folder / file, *how, out)


if __name__ == "__main__":
    main()
