# Webcam Pulse

Estimates your heart rate with an ordinary webcam. Each heartbeat pushes a little more blood into your skin and changes its color very slightly: too little to see, but enough for a camera to pick up. The technique is called remote photoplethysmography (rPPG).

## Run it

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python pulse.py
```

| Command | What it does |
|---|---|
| `python pulse.py` | Live reading from camera 0 |
| `python pulse.py 1` | Use a different camera |
| `python pulse.py video.mp4` | Read from a video file |
| `python pulse.py --selftest` | Check the math on a simulated pulse |

Sit still with light on your face. The first reading takes about 8 seconds. Click the video window and press `q` or `Esc` to quit. On macOS, allow your terminal to use the camera when asked. Video is processed on your computer and never saved.

## How it works

1. **Find the face** in each frame and smooth its position.
2. **Sample skin** on the forehead and both cheeks, and average the color.
3. **Extract the pulse** from the last 10 seconds of color with the POS method, which combines red, green and blue so lighting changes mostly cancel out.
4. **Find the rhythm:** the strongest frequency between 42 and 240 beats per minute is the heart rate.

The window also shows the pulse wave, the frame rate, and a quality score: the share of the signal that sits at the detected rhythm. If no face is seen for a second, the reading resets.

## Accuracy and limits

- On a simulated 72 bpm pulse with noise and a lighting drift about 20 times stronger than the pulse, it reads 71 bpm.
- It runs on a live webcam, but has **not been checked against a heart-rate monitor**, so real-world accuracy is unknown.
- Head movement, dim or flickering light, and video compression all weaken the signal. Signal strength also varies with skin tone, which hasn't been tested here.

This is a learning project, not a medical device.

The [build log](BUILD_LOG.md) tells the story of how it was made and what went wrong.

## Credits

The signal processing is implemented here from the POS method in Wang et al., *Algorithmic Principles of Remote PPG* (2017). OpenCV provides camera access, drawing and the pretrained face detector; NumPy provides the array math.

[MIT License](LICENSE)
