# Webcam Pulse

Reads your heart rate from the color of your face, using an ordinary webcam.

<!-- When a real recording exists, put it here, above the figure:
     [![Live reading on a real face](demo/demo.webp)](demo/demo.mp4) -->

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/hero-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/hero-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.svg">
  <img alt="Top: ten seconds of simulated skin color, which looks like one flat tone with slow shading. Bottom: the noisy signal the code recovers from it, with the steady rhythm it picks out, 71 beats per minute against a true 72." src="docs/hero-light.svg" width="100%">
</picture>

Every heartbeat pushes a little more blood into your skin and shifts its color. The top strip is ten seconds of skin color, one stripe per video frame. The slow shading is a change in the room's light. The heartbeat is in there too, about 20 times fainter. Below it, grey is the signal the code recovers and red is the heartbeat it picks out.

This is the program's output on its built-in **simulated** test. It also runs live on a webcam, but hasn't been checked against a heart-rate monitor.

## How it works

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/steps-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/steps-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/steps-dark.svg">
  <img alt="Four steps. 1: a drawn face with patches on the forehead and both cheeks. 2: the red, green and blue traces, all following the light. 3: the signal left once the light is canceled. 4: the strength of each rhythm from 42 to 240 bpm, with one clear peak at 71." src="docs/steps-light.svg" width="100%">
</picture>

1. **Find skin.** A face detector finds you in each frame, and the code averages the color of your forehead and both cheeks.
2. **Track its color.** It keeps the last 10 seconds of red, green and blue.
3. **Cancel the light.** A lighting change moves all three colors together, while blood moves each by a different amount. A published method called POS uses that difference to remove most of the lighting and keep the pulse.
4. **Pick the rhythm.** The strongest rhythm between 42 and 240 beats per minute is your heart rate.

The technique is called remote photoplethysmography, or rPPG. The whole program is one short file, [`pulse.py`](pulse.py).

## Try it

```bash
git clone https://github.com/dsclapp6/webcam-pulse.git
cd webcam-pulse
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python pulse.py
```

Sit still with light on your face. The first reading takes about 8 seconds. Click the video window and press `q` or `Esc` to quit. On macOS, allow your terminal to use the camera when asked.

The window shows your heart rate, the pulse wave, the frame rate and a quality score: how much of the signal sits at the detected rhythm. Video is processed on your computer and never saved.

| To do this | Run this with `.venv/bin/python` |
|---|---|
| Use another camera | `pulse.py 1` |
| Read a video file | `pulse.py video.mp4` |
| Run the simulated test | `pulse.py --selftest` |

## Accuracy and limits

| Test | True rate | Reading |
|---|---|---|
| Simulated pulse with noise and changing light | 72 bpm | 71 bpm |
| Real face against a heart-rate monitor | | Not tested yet |

- Real-world accuracy is unknown until that second test is done. One rough pulse count by hand suggested live readings may be 10 to 20 bpm too low, and that hasn't been settled.
- Head movement, dim or flickering light, and video compression all weaken the signal.
- Signal strength also varies with skin tone, which hasn't been tested here.

This is a learning project, not a medical device.

## The story

The [build log](BUILD_LOG.md) covers how it was made and what went wrong, including the time it tried to take the pulse of a wall.

## Credits

**Built here:** the skin sampling, the POS signal processing, the heart-rate and quality estimates, the live display and the simulated test.

**Built on:** the POS method from Wang et al., *Algorithmic Principles of Remote PPG* (2017); [OpenCV](https://opencv.org) for camera access, drawing and its pretrained face detector; [NumPy](https://numpy.org) for array math.

The figures are drawn by [`docs/figures.py`](docs/figures.py) from the program's own output. The face is a drawing.

Released under the [MIT License](LICENSE).
