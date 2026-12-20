"""Draws the README figures from what pulse.py really outputs on its simulated test signal.

Run from the repository root:  python docs/figures.py
"""
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
from pulse import HI, LO, WINDOW_S, bpm, pos, skin_rois

FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"
THEMES = {
    "light": dict(bg="#ffffff", ink="#1f2328", mute="#59636e", line="#d1d9e0", faint="#afb8c1", accent="#cf222e",
                  r="#cf222e", g="#1a7f37", b="#0969da"),
    "dark": dict(bg="#0d1117", ink="#f0f6fc", mute="#9198a1", line="#3d444d", faint="#545d68", accent="#ff7b72",
                 r="#ff7b72", g="#3fb950", b="#58a6ff"),
}


def test_signal():
    """The same simulated skin that `pulse.py --selftest` uses."""
    fs, true_bpm = 30, 72
    t = np.arange(WINDOW_S * fs) / fs
    rng = np.random.default_rng(0)
    pulse = np.sin(2 * np.pi * true_bpm / 60 * t)
    light = 1 + 0.05 * np.sin(2 * np.pi * 0.1 * t)
    skin = np.array([180, 120, 100]) * (1 + np.outer(pulse, [0.0007, 0.0025, 0.0010]))
    return fs, true_bpm, skin * light[:, None] + rng.normal(0, 0.3, (len(t), 3))


FS, TRUE, RGB = test_signal()
WAVE = pos(RGB, FS)
RATE, _ = bpm(WAVE, FS)
# the picked rhythm on its own: the wave at RATE that fits the recovered signal best
_angle = 2 * np.pi * RATE / 60 * np.arange(len(WAVE)) / FS
_basis = np.column_stack([np.sin(_angle), np.cos(_angle)])
RHYTHM = _basis @ np.linalg.lstsq(_basis, WAVE, rcond=None)[0]
assert round(RATE) == 71, "pulse.py's result changed: update the README and the alt text too"


def points(y, x0, x1, top, bottom, scale=None):
    """Scale a signal into a box on the page. `scale` is the signal that fills the box (default: y itself)."""
    scale = y if scale is None else scale
    x = np.linspace(x0, x1, len(y))
    return np.column_stack([x, bottom - (y - scale.min()) / np.ptp(scale) * (bottom - top)])


def line(p, color, width=2):
    d = " ".join(f"{x:.1f},{y:.1f}" for x, y in p)
    return f'<polyline points="{d}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linejoin="round" stroke-linecap="round"/>'


def text(x, y, s, color, size, weight=400, anchor="start"):
    return f'<text x="{x}" y="{y}" fill="{color}" font-size="{size}" font-weight="{weight}" text-anchor="{anchor}">{s}</text>'


def svg(w, h, theme, title, body, style=""):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 0 {w + 4} {h}" width="{w + 4}" height="{h}" '
            f'font-family="{FONT}"><title>{title}</title><style>{style}</style>'
            f'<rect x="-2" width="{w + 4}" height="{h}" fill="{theme["bg"]}"/>{body}</svg>\n')


def hero(c, w, band, wave_h, size):
    """Skin color per frame on top, the pulse found in it below, on one shared time axis."""
    y0 = size * 2                       # top of the color band
    head = y0 + band + size * 3.6       # baseline of the second heading
    top, bottom = head + size * 1.6, head + size * 1.6 + wave_h
    axis = bottom + size * 2
    out = [text(0, size * 1.1, "What the camera records", c["ink"], size, 600),
           text(w, size * 1.1, "simulated skin", c["mute"], size, anchor="end"),
           f'<clipPath id="r"><rect y="{y0}" width="{w}" height="{band}" rx="8"/></clipPath><g clip-path="url(#r)" shape-rendering="crispEdges">']
    previous = None
    for i, (r, g, b) in enumerate(np.rint(RGB).astype(int)):
        if (r, g, b) != previous:       # each stripe runs to the right edge, so there are no seams
            x = i / len(RGB) * w
            out.append(f'<rect x="{x:.1f}" y="{y0}" width="{w - x:.1f}" height="{band}" fill="#{r:02x}{g:02x}{b:02x}"/>')
        previous = (r, g, b)
    p = points(RHYTHM, 4, w - 4, top, bottom, scale=WAVE)
    out += ["</g>",
            text(0, head, "What the code finds", c["ink"], size, 600),
            f'<text x="{w}" y="{head}" text-anchor="end" fill="{c["mute"]}" font-size="{size}">'
            f'<tspan fill="{c["ink"]}" font-size="{size * 2.6}" font-weight="700">{RATE:.0f}</tspan> bpm (true: {TRUE})</text>',
            line(points(WAVE, 4, w - 4, top, bottom), c["faint"], 1.5), line(p, c["accent"], 3)]
    for s, anchor in ((0, "start"), (5, "middle"), (10, "end")):
        out.append(text(w * s / WINDOW_S, axis, f"{s} s", c["mute"], size * .85, anchor=anchor))
    out.append(f'<g class="m"><path d="M0 {y0}V{y0 + band}" stroke="#fff" stroke-width="2" opacity=".8"/></g>'
               f'<circle class="m y" r="6" fill="{c["accent"]}" stroke="{c["bg"]}" stroke-width="2"/>')
    # the marker crosses the 10-second recording in 10 seconds, so it beats at the measured rate
    steps = range(0, len(p), 2)
    frames = "".join(f"{i / (len(p) - 1):.2%}{{transform:translate({p[i][0]:.1f}px,{p[i][1]:.1f}px)}}" for i in steps)
    style = (f"@keyframes x{{to{{transform:translateX({w}px)}}}}@keyframes y{{{frames}to{{transform:translate({p[-1][0]:.1f}px,{p[-1][1]:.1f}px)}}}}"
             f".m{{animation:x {WINDOW_S}s linear infinite}}.y{{animation-name:y}}"
             "@media(prefers-reduced-motion:reduce){.m{display:none}}")
    title = f"Ten seconds of simulated skin color, and the {RATE:.0f} bpm pulse recovered from it"
    return svg(w, round(axis + size * .6), c, title, "".join(out), style)


def steps(c, w, columns, size):
    """The four steps. Panel 1 is a drawing; panels 2 to 4 are the test signal going through pulse.py."""
    gap, art = 28, 130
    pw = (w - gap * (columns - 1)) / columns
    row = art + size * 4

    def face(x, y):
        s = art / 1.25                                  # a face box, and the patches pulse.py samples inside it
        bx, by = x + (pw - s) / 2, y + art * .1
        cx = bx + s / 2
        parts = [f'<ellipse cx="{cx}" cy="{by + s * .5}" rx="{s * .42}" ry="{s * .56}" fill="none" stroke="{c["mute"]}" stroke-width="2"/>',
                 f'<path d="M{cx - s * .22} {by + s * .42}h{s * .12}M{cx + s * .1} {by + s * .42}h{s * .12}M{cx - s * .11} {by + s * .86}h{s * .22}" stroke="{c["mute"]}" stroke-width="2" stroke-linecap="round"/>']
        for x0, y0, x1, y1 in skin_rois(bx, by, s, s):
            parts.append(f'<rect x="{x0:.1f}" y="{y0:.1f}" width="{x1 - x0:.1f}" height="{y1 - y0:.1f}" rx="2" fill="{c["accent"]}" fill-opacity=".25" stroke="{c["accent"]}" stroke-width="2"/>')
        return "".join(parts)

    def colors(x, y):
        lane = art / 3
        return "".join(text(x, y + lane * (i + .62), n, c["mute"], size * .9)
                       + line(points(RGB[:, i], x + 18, x + pw, y + lane * i + 5, y + lane * (i + 1) - 5), c[n.lower()], 1.5)
                       for i, n in enumerate("RGB"))

    def pulse(x, y):
        return line(points(WAVE, x, x + pw, y + 25, y + art - 25), c["mute"], 1.5)

    def rhythm(x, y):
        nfft = FS * 60                                  # same spectrum as bpm()
        power = np.abs(np.fft.rfft((WAVE - WAVE.mean()) * np.hanning(len(WAVE)), nfft)) ** 2
        freqs = np.fft.rfftfreq(nfft, 1 / FS)
        band = (freqs >= LO) & (freqs <= HI)
        p = points(power[band], x, x + pw, y + 24, y + art - 20)
        px, py = p[np.argmax(power[band])]
        return (f'<path d="M{x} {y + art - 20}H{x + pw}" stroke="{c["line"]}"/>' + line(p, c["accent"])
                + text(round(px + 10, 1), round(py + 8, 1), f"{RATE:.0f} bpm", c["ink"], size, 600)
                + text(x, y + art - 2, f"{LO * 60:.0f}", c["mute"], size * .85)
                + text(x + pw, y + art - 2, f"{HI * 60:.0f} bpm", c["mute"], size * .85, anchor="end"))

    out = []
    for i, (name, draw) in enumerate((("Find skin", face), ("Track its color", colors), ("Cancel the light", pulse), ("Pick the rhythm", rhythm))):
        x, y = i % columns * (pw + gap), i // columns * row
        out += [text(x, y + size * 1.1, f"{i + 1}. {name}", c["ink"], size, 600), draw(x, y + size * 2)]
    return svg(w, round(row * (4 // columns) - size), c, "Find skin, track its color, cancel the light, pick the rhythm", "".join(out))


if __name__ == "__main__":
    for name, c in THEMES.items():
        (HERE / f"hero-{name}.svg").write_text(hero(c, 880, 110, 110, 18))
        (HERE / f"hero-phone-{name}.svg").write_text(hero(c, 360, 80, 80, 14))
        (HERE / f"steps-{name}.svg").write_text(steps(c, 880, 4, 16))
        (HERE / f"steps-phone-{name}.svg").write_text(steps(c, 360, 2, 14))
