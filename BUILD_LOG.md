# Build log: Webcam Pulse

How this project came together, what went wrong, and what it taught. For what it does and how to run it, see the [README](README.md).

## The idea

Your face changes color with every heartbeat. Blood absorbs green light, so each beat makes your skin very slightly darker. You can't see it, but a webcam records it. Follow that tiny flicker for ten seconds, count how fast it repeats, and you have a heart rate.

The hard part is that everything else in the picture is louder. A passing shadow or a small head movement changes the color far more than a heartbeat does.

## How it finds a whisper in a noisy room

### Average a lot of skin

One pixel is mostly noise. Thousands of them averaged together are much steadier, so the program samples the forehead and both cheeks and skips the eyes, mouth and hair, which move too much.

### Compare the colors

When a light dims, red, green and blue all drop together. When blood arrives, they change by different amounts. A published method called POS uses that difference to cancel most of the lighting and keep the pulse.

### Look for a rhythm

The last step asks which steady beat best explains the signal, using a Fourier transform, a way of splitting a signal into the rhythms that make it up. Only rhythms a heart could produce, 42 to 240 beats per minute, are considered.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/steps-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/steps-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/steps-dark.svg">
  <img alt="The four steps on a simulated pulse: find skin, track its color, cancel the light, pick the rhythm at 71 bpm." src="docs/steps-light.svg" width="100%">
</picture>

*The steps, run on a simulated pulse. The face is a drawing.*

## What went wrong

### The face finder vanished

The first live run crashed because the newest version of OpenCV, the library that handles the camera, had dropped the face detector this uses. Going back to version 4 fixed it, and the version is now pinned.

### A grey window that wouldn't close

The Mac had two cameras, and choosing the other one fixed the picture. The window also ignored the `q` key unless it had been clicked first, so `Esc`, the close button and `Ctrl+C` now work too.

### Readings that seemed low (still open)

Compared with a pulse counted by hand, the number looked 10 to 20 beats too low. One suspect was timing: if the program can't keep up with the camera, it misjudges how much time has passed. The video was made smaller so each frame is quicker to handle, and the frame rate now shows on screen. The hand count was rough too, and the comparison hasn't been repeated, so this one is still open.

### Measuring the wall

If you left the picture, the program kept sampling the spot where your face had been. It now resets after one second without a face.

## What it taught

- **A believable number isn't a correct one.** The wall would have had a heart rate too.
- **Passing a test only proves what the test covers.** The simulated pulse comes out right, 71 against a true 72, but that says nothing about a real face in a real room.
- **Timing matters as much as color.** If the clock is off by 10%, so is the heart rate.

## What's next

The missing piece is a side-by-side check against a real heart-rate monitor. Until then, treat the reading as an estimate.
