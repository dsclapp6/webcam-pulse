# Build log: Webcam Pulse

How this project came together, what went wrong, and what it taught. For what it does and how to run it, see the [README](README.md).

## The idea

Your face changes color with every heartbeat. Blood absorbs green light, so each beat makes your skin very slightly darker. You can't see it, but a webcam records it. Follow that tiny flicker for fifteen seconds, count how fast it repeats, and you have a heart rate.

The hard part is that everything else in the picture is louder. A passing shadow or a small head movement changes the color far more than a heartbeat does.

## How it finds a whisper in a noisy room

### Average a lot of skin

One pixel is mostly noise. Thousands of them averaged together are much steadier, so the program samples the forehead and both cheeks and skips the eyes and mouth, which move too much.

### Compare the colors

When a light dims, red, green and blue all drop together. When blood arrives, they change by different amounts. A published method called POS uses that difference to cancel most of the lighting and keep the pulse.

### Look for a rhythm

The last step asks which steady beat best explains the signal, using a Fourier transform, a way of splitting a signal into the rhythms that make it up. Only rhythms a heart could produce, 42 to 240 beats per minute, are considered.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/steps-phone-dark.svg">
  <source media="(max-width: 600px)" srcset="docs/steps-phone-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/steps-dark.svg">
  <img alt="The four steps on a simulated pulse: find skin, track its color, cancel the light, pick the rhythm at 72 bpm." src="docs/steps-light.svg" width="100%">
</picture>

*The steps, run on a simulated pulse. The face is a drawing.*

## What went wrong

### The face finder vanished

The first live run crashed because the newest version of OpenCV, the library that handles the camera, had dropped the face detector this uses. Going back to version 4 fixed it, and the version is now pinned.

### A grey window that wouldn't close

The Mac had two cameras, and choosing the other one fixed the picture. The window also ignored the `q` key unless it had been clicked first, so `Esc`, the close button and `Ctrl+C` now work too.

### Readings that were too low

Compared with a pulse counted by hand, the live number looked 10 to 20 beats too low. There turned out to be two causes.

**The clock.** The program worked out one average frame rate and treated every frame as evenly spaced. If the camera paused for one second in ten, the heart rate came out about 11 beats low. Now each color keeps the time its frame was taken, and the code works out the color at even steps between them. A pause longer than a second starts the measurement again.

**Small head movements.** This one only showed on real faces. A public dataset has webcam videos recorded with a finger pulse sensor, so the old version could be checked against the truth: 29% of its numbers were more than 5 beats too low, and only 5% too high. Heads sway slowly, and the program sometimes locked onto the sway instead of the pulse. Four changes fixed most of it:

- The patches now follow the eyes and mouth. Before, they sat at fixed places in a box around the face, and the box wobbled.
- Slow rhythms count for a little less, because that is where movement is strongest.
- It listens for 15 seconds instead of 10.
- It shows no number when the rhythm is unclear. Before, it showed one anyway, in yellow.

On 40 people kept out of all the tuning, the average error of the numbers shown fell from 11.9 to 0.9 beats per minute. Part of that is refusing to answer: the new version shows a number 41% of the time. But even the old version's clearest 41% were 3.3 off.

Whether the camera behind that first hand count was pausing, or the head was swaying, can't be known now.

The same simulated signals, put through the old and new versions, show what the clock fix did. The true rates ran from 50 to 160 beats per minute.

| What the camera did | Old: typical error | Old: more than 5 too low | New: worst error | New: gave a number |
| --- | --- | --- | --- | --- |
| Paused for half a second | 6 low | 56% | 1 | 75% |
| Paused for 1 second | 11 low | 88% | 1 | 24% |
| Paused for 2 seconds | 20 low | 97% | 1 | 18% |
| Slowed from 30 to 15 frames a second | 25 low | 94% | 1 | 49% |

The new version often has no number soon after a long pause, because it needs 10 fresh seconds first.

The live camera code was also fed a simulated pulse of 90. After a 1 second pause the old version showed 76, after 2 seconds 72, and after the frame rate halved 73, all in green. The new one showed 90 each time.

Three errors remain in simulation. A pulse with an extra bump as strong as the main beat can be read at double its rate. And when the heart rate is changing, the number trails behind, because it describes the last 15 seconds. And one heavily compressed test clip, under a light flickering 100 times a minute, was read as 200 instead of 72.

### Confident and wrong at 4 frames a second

With very few frames, a fast pulse looks like a slower one, the way a wheel can seem to turn backward on film. At about 3 frames a second the program read a true 90 as 70 and called it a fair signal.

Both versions now show no number below 8 frames a second, and say why. The average over the 15 seconds wasn't a safe test: a camera that slowed from 30 frames a second to 4 for the last 12 seconds still averaged 9, and in simulation 40% of its numbers were wrong. So the rule looks at the slowest stretch of about 5 seconds. The slowest stretch in the face videos behind the accuracy figures is 20 frames a second, so those results don't change.

### A self-check that passed broken code

The first self-check tried one pulse, at 72, with perfect timing. When 16 faults were put into the program on purpose, it noticed 4. It now covers rates from 50 to 180, pauses, frame rate changes, too few frames, flickering light and signals with no pulse. It also draws a face, makes short videos of it with a pulse in the skin, and runs the whole program on them.

Of 22 deliberate faults in the newest version, it catches 19. The other three don't change the answers on these simulated signals, but the test that compares Python with the website catches them.

### A heartbeat made by the video file

Some test videos had a steady rhythm of about 149 beats a minute, on skin and wall alike. It came from the video compression, which stores a full picture every 12 frames and only changes in between. Each full picture shifts the colors slightly, and that looks like a pulse. So the program now also measures the background on both sides of the head. If the same rhythm is there, it isn't a heartbeat, and no number is shown.

### Measuring the wall

If you left the picture, the program kept sampling the spot where your face had been. It now resets after one second without a face.

### A slow computer looked like a missing face

The website runs its face finder beside the page, so the camera isn't held up. On a very busy computer the answers came back more than a second late, and the page decided the face had gone. Now only an answer that says "no face" counts. Video files also play slower when the computer can't keep up, because a file can wait and a camera can't.

### Firefox and the clock that ran backward

Firefox skips about one picture in five of any video, however slowly it plays. The page took that for a slow computer and dropped to a quarter of normal speed. With that fixed, clips that had worked gave no number. Firefox sometimes hands over a picture stamped too late, then goes back, and the page treated each step back as a new recording. It now ignores pictures that aren't newer than the last one.

## The website

The same steps run in the browser at [pulse.darioushclapp.com](https://pulse.darioushclapp.com), so nothing is uploaded and nothing is installed. It is about 280 KB in all. The face network is run by about 140 lines of plain JavaScript instead of a machine-learning library of several megabytes.

It opens already beating, at an example rate of 72. Once it has a reading, one number fills the screen and red spreads from it on every beat. Further down, fifteen seconds of skin color run across the page, and a handle turns plain skin into magnified heartbeats. The page stays light even in dark mode, because the screen helps light the face.

### A page that could take its own pulse

That light is also a trap. A screen that flushes red at 72 beats a minute lights the face at 72 beats a minute, and the camera sees it. In simulation, with a screen giving 60% of the light on the face, a face with no pulse at all got a number every time, and a true 84 was read correctly only 1 time in 60.

So while the camera is on, the page gives off the same amount of red, green and blue light in every frame. As the middle reddens, the edges clear by exactly as much, and the size of the number counts too. The same test then read the true 84 every time, and gave the face with no pulse a number at most 1 time in 60. It also covers the page turning from grey to red during a reading.

The flush never comes more than twice a second, because faster flashing can harm some people. Above 120 beats a minute, every second beat flushes. With reduced motion turned on, it stays still.

A test feeds the same signals and pictures to the Python and JavaScript versions and checks that the answers match. Some of those signals have pauses and frame rate changes, because browsers drop frames often, and for those it checks that the heart rate is right too.

## What it taught

- **A believable number isn't a correct one.** The wall would have had a heart rate too. Refusing to answer did more for accuracy than any better formula.
- **Passing a test only proves what the test covers.** The simulated pulse always came out right. Real faces showed a fault it could never have found.
- **Timing matters as much as color.** If the clock is off by 10%, so is the heart rate.
- **Choose settings on one group, score on another.** Settings were picked on 20 people. The accuracy in the README comes from 40 different ones.

## What's next

Skin tone is the biggest gap. The signal is fainter on darker skin, and the dataset used here can't show by how much. A test on people with many skin tones comes before any claim that it works for everyone.
