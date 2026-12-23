# Webcam Pulse

**Deprecated (December 2026).** I have stopped working on this. The website still shows the last version.

Reads a person's heart rate from ordinary video, because skin changes color very slightly with every heartbeat.

**See it at [pulse.darioushclapp.com](https://pulse.darioushclapp.com)**, on a real face or on your own through your camera. Your video never leaves your device.

![The website's demo: a man's face with the measured skin outlined and the same picture with the color change magnified, above a strip of red and pale bands and beside his pulse wave and heart rate.](docs/demo.jpg)

Drag a box over any part of the clip and the page reads the pulse from that patch alone. Over the whole 20 seconds, 96% of boxes of 40 by 40 measured pixels on skin gave the same rate as the whole face, within 4 beats a minute. Of the boxes with no measured skin in them, 21% did, partly because the ears and neck count as "no measured skin".

There are two versions of the same idea:

- **Live:** [`pulse.py`](pulse.py) reads a webcam on your computer. The website's camera mode does the same steps in plain JavaScript.
- **Finished clips:** [`demo/make.py`](demo/make.py) is slower and steadier. It reads a whole clip, and also magnifies the color change on the face so you can see it.

## How it works

| | |
|---|---|
| <img src="web/clips/step1.jpg" width="360" alt="A face with small dots on the points being followed."> | **1. Hold the face still.** A small neural network finds the eyes, nose, mouth and ears. The code then follows about 250 points of skin texture, so each spot on the face stays in the same place. |
| <img src="web/clips/step2.jpg" width="360" alt="The same face covered in small squares, except the eyes and mouth."> | **2. Choose the skin.** The face is cut into small squares. Only bare skin is kept, and each square's average color is measured in every frame. |
| <img src="web/clips/step3.svg" width="360" alt="Red and green over time, and the green change that red doesn't explain."> | **3. Take the light away.** A change of light moves red and green together. Blood mostly changes green. What is left after subtracting the shared part is the pulse. |
| <img src="web/clips/step4.svg" width="360" alt="How strongly the skin beats together at each heart rate, with one tall peak."> | **4. Find the beat the skin shares.** Noise differs from square to square, but a heartbeat reaches all of them. The rate at which the skin moves together most strongly is the heart rate. |

The live version is simpler, so it can keep up with a camera. It averages three patches, on the forehead and cheeks, over the last 15 seconds, and cancels the light with a published method called POS, which compares red, green and blue. If the rhythm is faint, or the background beside the head has the same one, it says so instead of showing a number.

The technique is called remote photoplethysmography, or rPPG.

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
| Repeat the comparison with a finger sensor | `tests/benchmark.py` (its header explains the download) |
| Make the website's clips again (needs ffmpeg) | `demo/make.py folder` (see [the clips](#the-clips)) |
| Check the clips' method on made-up skin | `demo/make.py --selftest` |
| Score the clips' method against a finger sensor | `demo/check.py folder` |
| Save the signal behind every box a visitor can draw | `demo/spots.py path/to/43790.mp4` |
| Check the page's box reading (needs Node) | `node tests/spots.mjs` |
| Draw the website's two sensor charts | `demo/sensor.py` |

To run the website on your computer, serve the `web` folder: `python3 -m http.server -d web`, then open `localhost:8000`.

## Accuracy and limits

### The live program

Tested on 40 people from [MCD-rPPG](https://huggingface.co/datasets/kyegorov/mcd_rppg), a public dataset of webcam videos recorded with a finger pulse sensor. Each person was filmed at rest and after exercise. None of them were used while choosing the settings.

| What the program showed | Share of the time | Average error | Within 5 bpm |
|---|---|---|---|
| **A number** | 41% | **0.9 bpm** | **97%** |
| of those, "strong signal" | 17% | 0.4 bpm | 99% |
| of those, "fair signal" | 23% | 1.2 bpm | 96% |
| No number, because the signal was unclear | 59% | | |

It gave at least one number in 72 of the 80 videos and for all 40 people. The middle reading of a video was within 5 bpm in 64 of the 70 videos that could be scored, so a whole video can still be wrong. The first number came after 15 seconds in a typical video.

The website is stricter. The face must have kept still for the whole 15 seconds, and three readings in a row must agree. On the same videos it shows a number 30% of the time, with an average error of 0.5 bpm and 99% within 5 bpm. The three-in-a-row rule was added after these videos had been seen, so expect slightly less on new people. The movement limit was chosen on other videos.

The website charts two of these videos against the sensor. [`demo/sensor.py`](demo/sensor.py) picks them: all 64 videos with a number to check are ranked by average error, and it draws the middle one and the worst one.

The average error counts every reading equally, so videos that were easy to read weigh more. Counting each of those 70 videos equally, it is 1.7 bpm.

### The demo clips

The slower method was scored on 52 videos of the same people that weren't used while building it, over the first 20 seconds of each, with a reading every half second.

| Share of the skin in step | How often that happened | Average error | Within 5 bpm |
|---|---|---|---|
| **At least 15%, so a number is shown** | 68% | **1.3 bpm** | **97%** |
| At least 30% | 36% | 0.5 bpm | 100% |

In 6 of the 52 videos the face couldn't be followed to the end, so there was no reading at all. Counting those, it gave a number about 60% of the time.

These videos were scored twice. The first version gave a number for 91% of readings with 90% within 5 bpm. A test on made-up skin then showed that flickering light could pass for a pulse, and fixing that gave the figures above. The 15% limit was set before either score.

### Limits

**The live program answers less often when the heart is faster:**

| True heart rate | How often it showed a number |
|---|---|
| 60 to 89 bpm | 50% |
| 90 to 99 bpm | 21% |
| 100 to 119 bpm | 5% |

- **Fast hearts are barely tested.** The true rates behind those numbers ran from 57 to 110 bpm. Above that there are only simulated pulses.
- **The camera version can still be fooled.** A video that repeats every few seconds gives a number that belongs to the loop. A real camera doesn't repeat. Of 71 other clips without a sensor, one still got numbers that can't both be right: 57, then 46 four seconds later.
- **Simulated pulses:** all 280, from 50 to 180 bpm with pauses, frame rate changes and flickering light, read within 1 bpm. Of 100 simulated signals with no pulse, 3 got a number.
- **Same answer in both versions:** on 84 test signals, 100 patches and 3 pictures, the website and `pulse.py` agree.
- **Not tested:** skin tone. The signal is fainter on darker skin, so expect fewer readings there, and possibly worse ones.
- **Not tested:** a live webcam next to a heart-rate monitor. The test videos are webcam recordings of people sitting still in one lab.
- **It needs at least 8 frames a second.** With fewer, a fast pulse can look like a slower one, so it shows no number and says why.
- **What weakens it:** head movement, dim or flickering light, and video compression. Clips sent through messaging apps may give no reading at all.

This is a learning project, not a medical device.

## The clips

The website shows one stock clip, [a man meditating outdoors](https://mixkit.co/free-stock-video/portrait-of-a-man-meditating-in-nature-43790/). About 70 free stock clips of faces were tried, and this was the only one that passed every check:

- The license allows showing it on a website, checked on the clip's own page.
- At least 15% of the skin beats in step, and every part of the face gives the same rate.
- The background doesn't have the same rhythm.
- The rate isn't the one at which the video file stores its full pictures, which leaves a false beat of its own.
- Green changes most, as it does with blood. When the light changes, red changes about as much.

So the clip is a favorable example and not a typical one. Most stock footage is compressed too hard, or moves too much, for a pulse to survive. Nobody took this man's pulse, so his rate can't be checked.

## The story

The [build log](BUILD_LOG.md) covers how it was made and what went wrong, including the time it tried to take the pulse of a wall.

## Credits

**Built here:** holding the face still, choosing and measuring the skin, the signal processing around POS, the heart-rate and quality estimates, the background check, the magnifying, the website, the JavaScript that runs the face network, and the tests.

**Built on:** the POS method from Wang et al., *Algorithmic Principles of Remote PPG* (2017); Google's [BlazeFace](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector) face network (`face.tflite`, and `web/face.bin` with the same weights; [Apache 2.0](web/licenses.txt)); [OpenCV](https://opencv.org) and [NumPy](https://numpy.org); the [Mona Sans](https://github.com/github/mona-sans) typeface ([SIL Open Font License](web/licenses.txt)).

**Footage:** [Mixkit](https://mixkit.co), under the [Mixkit Stock Video Free License](https://mixkit.co/license/). It isn't covered by this repository's license.

**Tested with:** [MCD-rPPG](https://huggingface.co/datasets/kyegorov/mcd_rppg) by Egorov et al. (CC BY 4.0). No video or picture from it is in this repository.

The code is released under the [MIT License](LICENSE).
