"""Draw the camera version against the finger sensor for two test videos: `python demo/sensor.py`.

Reads tests/results.json, which holds rates only and no pictures. All videos with at least one number to check are ranked by
average error. The middle one and the worst one are drawn, so the choice can't be made by eye.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
W, H, LEFT, RIGHT, TOP, BOTTOM = 560, 340, 52, 12, 76, 44
LOW, HIGH, END = 40, 120, 60


def numbers(rows):
    """Readings the page would show: a still face and three in a row that agree, as in web/camera.js."""
    return [c for a, b, c in zip(rows, rows[1:], rows[2:])
            if all(r[1] in ("fair", "strong") and r[5] <= .15 for r in (a, b, c)) and max(a[2], b[2], c[2]) - min(a[2], b[2], c[2]) <= 3]


def error(rows):
    known = [abs(r[2] - r[4]) for r in numbers(rows) if r[4]]
    return sum(known) / len(known) if known else None


def draw(rows, name):
    x = lambda t: LEFT + t / END * (W - LEFT - RIGHT)
    y = lambda rate: H - BOTTOM - (rate - LOW) / (HIGH - LOW) * (H - TOP - BOTTOM)
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" font-family="Helvetica Neue, Arial, sans-serif" font-size="20" fill="#5b6063">'
           f'<rect width="{W}" height="{H}" fill="#fff"/>']
    for rate in range(LOW, HIGH + 1, 20):
        out.append(f'<path d="M{LEFT} {y(rate)}H{W - RIGHT}" stroke="#dcdfe0"/><text x="{LEFT - 10}" y="{y(rate) + 7}" text-anchor="end">{rate}</text>')
    for t in range(0, END + 1, 20):
        out.append(f'<text x="{x(t)}" y="{H - 14}" text-anchor="{"end" if t == END else "middle"}">{t}{" s" if t else ""}</text>')
    pieces, previous = [], None
    for r in rows:  # the sensor's line breaks where its own two checks disagreed
        if r[4]:
            pieces.append(f'{"L" if previous else "M"}{x(r[0]):.1f} {y(r[4]):.1f}')
        previous = r[4]
    out.append(f'<path d="{"".join(pieces)}" fill="none" stroke="#17191a" stroke-width="3" stroke-linejoin="round"/>')
    shown = numbers(rows)
    out += [f'<circle cx="{x(r[0]):.1f}" cy="{y(r[2]):.1f}" r="5" fill="#a3182b"/>' for r in shown]
    out.append(f'<path d="M{LEFT} 20h28" stroke="#17191a" stroke-width="3"/><text x="{LEFT + 38}" y="27">Finger sensor</text>'
               f'<circle cx="{LEFT + 204}" cy="20" r="5" fill="#a3182b"/><text x="{LEFT + 218}" y="27">Camera version</text>'
               f'<text x="{LEFT - 42}" y="58">Beats a minute</text></svg>')
    assert all(LOW <= v <= HIGH for r in rows for v in [r[4]] if v) and all(LOW <= r[2] <= HIGH for r in shown), "off the chart"
    (ROOT / "web" / "clips" / f"{name}.svg").write_text("".join(out))


ranked = sorted((e, person, step, rows) for person, step, rows in json.loads((ROOT / "tests" / "results.json").read_text())
                if (e := error(rows)) is not None)
for name, (e, person, step, rows) in (("sensor-middle", ranked[len(ranked) // 2]), ("sensor-worst", ranked[-1])):
    draw(rows, name)
    print(f"{name}: person {person} {step} exercise, average error {e:.1f}, a number in {len(numbers(rows))} of {len(rows)} readings, {len(ranked)} videos ranked")
