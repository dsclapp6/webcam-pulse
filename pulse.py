"""Webcam pulse (rPPG): face -> skin color over time -> POS -> BPM.

Usage:
  python pulse.py              # live webcam (click the window, then q/Esc to quit)
  python pulse.py 1            # use camera 1 if camera 0 is the wrong one
  python pulse.py video.mp4    # uploaded video
  python pulse.py --selftest   # check the math on a synthetic pulse
"""
import sys
import time
from collections import deque

import cv2
import numpy as np

WINDOW_S = 10    # seconds of signal used for each BPM estimate
LO, HI = 0.7, 4.0  # Hz band = 42-240 bpm


def pos(rgb, fs):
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


def bpm(signal, fs):
    """Strongest frequency in the heart-rate band -> (bpm, quality 0-1)."""
    sig = (signal - signal.mean()) * np.hanning(len(signal))
    nfft = max(len(sig), int(fs * 60))  # zero-pad so peaks land between 6-bpm FFT bins
    power = np.abs(np.fft.rfft(sig, nfft)) ** 2
    freqs = np.fft.rfftfreq(nfft, 1 / fs)
    band = (freqs >= LO) & (freqs <= HI)
    i = np.argmax(power[band])
    peak = freqs[band][i]
    # quality: share of band power within +-0.15 Hz of the peak
    quality = power[band & (np.abs(freqs - peak) < 0.15)].sum() / power[band].sum()
    return peak * 60, quality


def skin_rois(x, y, w, h):
    """Forehead + both cheeks as fractions of the face box (avoids eyes, mouth, hair)."""
    return [
        (x + 0.30 * w, y + 0.08 * h, x + 0.70 * w, y + 0.25 * h),
        (x + 0.15 * w, y + 0.55 * h, x + 0.35 * w, y + 0.75 * h),
        (x + 0.65 * w, y + 0.55 * h, x + 0.85 * w, y + 0.75 * h),
    ]


def run(source):
    cap = cv2.VideoCapture(source)
    if not cap.isOpened():
        sys.exit(f"Could not open {source!r} (on macOS, give your terminal Camera access in System Settings).")
    is_file = isinstance(source, str)
    if not is_file:
        # frames are timed when processed, so falling behind the camera could skew the BPM; small frames keep up
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
    file_fs = cap.get(cv2.CAP_PROP_FPS) or 30
    faces = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    colors, times = deque(), deque()
    box, last, frame_i, seen = None, (None, 0.0), 0, 0.0

    while True:
        ok, frame = cap.read()
        if not ok:
            break
        frame_i += 1
        t = frame_i / file_fs if is_file else time.time()
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        found = faces.detectMultiScale(gray, 1.2, 5, minSize=(80, 80))
        if len(found):
            new = np.array(max(found, key=lambda f: f[2] * f[3]), float)
            box = new if box is None else 0.9 * box + 0.1 * new  # smooth jitter; jumping boxes add fake signal
            seen = t
        elif box is not None and t - seen > 1:
            # face gone for 1s: stop sampling the old spot (it's background now) and start fresh
            box, last = None, (None, 0.0)
            colors.clear(); times.clear()

        if box is not None:
            pixels = []
            for x0, y0, x1, y1 in (map(int, r) for r in skin_rois(*box)):
                pixels.append(frame[y0:y1, x0:x1].reshape(-1, 3))
                cv2.rectangle(frame, (x0, y0), (x1, y1), (0, 255, 0), 1)
            colors.append(np.concatenate(pixels).mean(axis=0)[::-1])  # BGR -> RGB
            times.append(t)
            while times[-1] - times[0] > WINDOW_S:
                colors.popleft(); times.popleft()

        span = times[-1] - times[0] if times else 0
        if span > WINDOW_S * 0.8:
            # shortcut: assumes evenly spaced frames; resample on timestamps if webcam fps is very uneven
            fs = (len(times) - 1) / span
            wave = pos(np.array(colors), fs)
            last = bpm(wave, fs)
            pts = wave[-150:]
            pts = (pts - pts.min()) / (np.ptp(pts) + 1e-9)
            poly = np.array([(10 + 2 * i, frame.shape[0] - 10 - int(60 * v)) for i, v in enumerate(pts)], np.int32)
            cv2.polylines(frame, [poly], False, (0, 0, 255), 2)

        value, quality = last
        if box is None:
            text = "no face found - face the camera, add light"
        elif value:
            text = f"{value:.0f} bpm  quality {quality:.0%}  {fs:.0f} fps"  # fps should be ~30; lower = frames dropping
        else:
            text = f"measuring... {span:.0f}/{WINDOW_S}s - hold still"
        cv2.putText(frame, text, (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 255, 0) if quality > 0.3 else (0, 200, 255), 2)
        cv2.imshow("pulse", frame)
        key = cv2.waitKey(1) & 0xFF
        if key in (ord("q"), 27) or cv2.getWindowProperty("pulse", cv2.WND_PROP_VISIBLE) < 1:  # q, Esc, or red close button
            break
    cap.release()
    cv2.destroyAllWindows()


def selftest():
    """Synthetic skin: 72 bpm pulse (mostly green) + slow lighting drift + noise. POS must recover 72."""
    fs, true_bpm = 30, 72
    t = np.arange(WINDOW_S * fs) / fs
    rng = np.random.default_rng(0)
    pulse = np.sin(2 * np.pi * true_bpm / 60 * t)
    light = 1 + 0.05 * np.sin(2 * np.pi * 0.1 * t)  # lighting change, same on all channels, 20x bigger than pulse
    skin = np.array([180, 120, 100]) * (1 + np.outer(pulse, [0.0007, 0.0025, 0.0010]))
    rgb = skin * light[:, None] + rng.normal(0, 0.3, (len(t), 3))
    est, quality = bpm(pos(rgb, fs), fs)
    assert abs(est - true_bpm) < 3, est
    print(f"selftest ok: true {true_bpm} bpm, estimated {est:.1f} bpm, quality {quality:.0%}")


if __name__ == "__main__":
    arg = sys.argv[1] if len(sys.argv) > 1 else None
    if arg == "--selftest":
        selftest()
    else:
        # digits = camera index (an iPhone via Continuity Camera can take slot 0); otherwise a video path
        source = int(arg) if arg and arg.isdigit() else (arg or 0)
        try:
            run(source)
        except KeyboardInterrupt:  # Ctrl+C in the terminal
            pass
