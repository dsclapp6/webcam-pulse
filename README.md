# Webcam Pulse

Reads your heart rate from the color of your face, using an ordinary webcam.

**Try it in your browser: [pulse.darioushclapp.com](https://pulse.darioushclapp.com).** Your video never leaves your device.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/hero-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/hero-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.svg">
  <img alt="Top: fifteen seconds of simulated skin color, which looks like one flat tone with slow shading. Bottom: the noisy signal the code recovers from it, with a smooth wave drawn at the rate it detected, 72 beats per minute against a true 72." src="docs/hero-light.svg" width="100%">
</picture>

Every heartbeat pushes a little more blood into your skin and shifts its color. The top strip is fifteen seconds of skin color, one stripe per video frame. The slow shading is a change in the room's light. The heartbeat is in there too, about 20 times fainter. Below it, gray is the signal the code recovers, and red is a smooth wave drawn at the rate it detected.

This picture uses **simulated** skin. The [accuracy figures](#accuracy-and-limits) come from real faces and a finger pulse sensor.

## How it works

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/steps-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/steps-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/steps-dark.svg">
  <img alt="Four steps. 1: a drawn face with patches on the forehead and both cheeks. 2: the red, green and blue traces, all following the light. 3: the signal left once the light is canceled. 4: the strength of each rhythm from 42 to 240 bpm, with one clear peak at 72." src="docs/steps-light.svg" width="100%">
</picture>

1. **Find skin.** A small neural network marks your eyes, nose and mouth. The code places a patch on your forehead and one on each cheek, and averages their color.
2. **Track its color.** It keeps the last 15 seconds of red, green and blue, each with the time its frame was taken.
3. **Cancel the light.** A lighting change moves all three colors together, while blood moves each by a different amount. A published method called POS uses that difference to remove most of the lighting and keep the pulse.
4. **Pick the rhythm.** The strongest rhythm between 42 and 240 beats per minute is your heart rate.

Then it doubts itself. If the rhythm is faint, or the background beside your head has the same one, it says so instead of showing a number.

The technique is called remote photoplethysmography, or rPPG. The Python version is one file, [`pulse.py`](pulse.py). The website in [`web/`](web) does the same steps in plain JavaScript, with no libraries.

## Try it

```bash
git clone https://github.com/dsclapp6/webcam-pulse.git
cd webcam-pulse
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python pulse.py
```

Sit still with light on your face. The first reading takes 10 seconds or more. Click the video window and press `q` or `Esc` to quit. On macOS, allow your terminal to use the camera when asked.

The window shows your heart rate, the pulse wave, the frame rate and a quality score: how much of the signal sits at the detected rhythm. Video is processed on your computer and never saved. Given a video file, it also prints the middle reading at the end.

| To do this | Run this with `.venv/bin/python` |
|---|---|
| Use another camera | `pulse.py 1` |
| Read a video file | `pulse.py video.mp4` |
| Check the math on simulated pulses | `pulse.py --selftest` |
| Check that Python and the website agree (needs [Node](https://nodejs.org)) | `tests/parity.py` |
| Check that the website's own flashes are slow and don't disturb the reading | `node tests/flush.mjs` (without `.venv/bin/python`) |
| Repeat the comparison with a finger sensor | `tests/benchmark.py` (its header explains the download) |

To run the website on your computer, serve the `web` folder: `python3 -m http.server -d web`, then open `localhost:8000`.

## Accuracy and limits

Tested on 40 people from [MCD-rPPG](https://huggingface.co/datasets/kyegorov/mcd_rppg), a public dataset of webcam videos recorded with a finger pulse sensor. Each person was filmed at rest and after exercise. None of them were used while choosing the settings.

| What the program showed | Share of the time | Average error | Within 5 bpm |
|---|---|---|---|
| **A number** | 41% | **0.9 bpm** | **97%** |
| of those, "strong signal" | 17% | 0.4 bpm | 99% |
| of those, "fair signal" | 23% | 1.2 bpm | 96% |
| No number, because the signal was unclear | 59% | | |

It gave at least one number in 72 of the 80 videos and for all 40 people. The middle reading of a video was within 5 bpm in 64 of the 70 videos that could be scored, so a whole video can still be wrong. The first number came after 15 seconds in a typical video.

The average error counts every reading equally, so videos that were easy to read weigh more. Counting each of those 70 videos equally, it is 1.7 bpm.

**It answers less often when the heart is faster:**

| True heart rate | How often it showed a number |
|---|---|
| 60 to 89 bpm | 50% |
| 90 to 99 bpm | 21% |
| 100 to 119 bpm | 5% |

- **Fast hearts are barely tested.** The true rates behind those numbers ran from 57 to 110 bpm. Above that there are only simulated pulses.
- **Simulated pulses:** all 280, from 50 to 180 bpm with pauses, frame rate changes and flickering light, read within 1 bpm. Of 100 simulated signals with no pulse, 3 got a number.
- **Same answer in both versions:** on 84 test signals, 100 patches and 3 pictures, the website and `pulse.py` agree.
- **Not tested:** skin tone. The signal is fainter on darker skin, so expect fewer readings there, and possibly worse ones.
- **Not tested:** a live webcam next to a heart-rate monitor. The test videos are webcam recordings of people sitting still in one lab.
- **It needs at least 8 frames a second.** With fewer, a fast pulse can look like a slower one, so it shows no number and says why.
- **What weakens it:** head movement, dim or flickering light, and video compression. Clips sent through messaging apps may give no reading at all.

This is a learning project, not a medical device.

## The story

The [build log](BUILD_LOG.md) covers how it was made and what went wrong, including why it used to read too low and the time it tried to take the pulse of a wall.

## Credits

**Built here:** the skin patches, the signal processing, the heart-rate and quality estimates, the background check, the website, the JavaScript that runs the face network, and the tests.

**Built on:** the POS method from Wang et al., *Algorithmic Principles of Remote PPG* (2017); Google's [BlazeFace](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector) face network (`face.tflite`, and `web/face.bin` with the same weights; [Apache 2.0](web/licenses.txt)); [OpenCV](https://opencv.org) and [NumPy](https://numpy.org); the [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk) and [Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/) typefaces ([SIL Open Font License](web/licenses.txt)).

**Tested with:** [MCD-rPPG](https://huggingface.co/datasets/kyegorov/mcd_rppg) by Egorov et al. (CC BY 4.0). No video or picture from it is in this repository.

The figures are drawn by [`docs/figures.py`](docs/figures.py) from the program's own output. The face is a drawing.

Released under the [MIT License](LICENSE).
