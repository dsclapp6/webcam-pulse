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

## What went wrong

### The face finder vanished

The first live run crashed because the newest version of OpenCV, the library that handles the camera, had dropped the face detector this uses. Going back to version 4 fixed it, and the version is now pinned.

### A grey window that wouldn't close

A computer can have more than one camera, and the first one may show nothing, so the camera can now be chosen by number. The window also ignored the `q` key unless it had been clicked first, so `Esc`, the close button and `Ctrl+C` now work too.

### Readings that were too low

The live number could be 10 to 20 beats too low. There turned out to be two causes.

**The clock.** The program worked out one average frame rate and treated every frame as evenly spaced. If the camera paused for one second in ten, the heart rate came out about 11 beats low. Now each color keeps the time its frame was taken, and the code works out the color at even steps between them. A pause longer than a second starts the measurement again.

**Small head movements.** This one only showed on real faces. A public dataset has webcam videos recorded with a finger pulse sensor, so the old version could be checked against the truth: 29% of its numbers were more than 5 beats too low, and only 5% too high. Heads sway slowly, and the program sometimes locked onto the sway instead of the pulse. Four changes fixed most of it:

- The patches now follow the eyes and mouth. Before, they sat at fixed places in a box around the face, and the box wobbled.
- Slow rhythms count for a little less, because that is where movement is strongest.
- It listens for 15 seconds instead of 10.
- It shows no number when the rhythm is unclear. Before, it showed one anyway, in yellow.

On 40 people kept out of all the tuning, the average error of the numbers shown fell from 11.9 to 0.9 beats per minute. Part of that is refusing to answer: the new version shows a number 41% of the time. But even the old version's clearest 41% were 3.3 off.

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

[pulse.darioushclapp.com](https://pulse.darioushclapp.com) runs the live method in the browser, so nothing is uploaded and nothing is installed. The face network is run by about 140 lines of plain JavaScript instead of a machine-learning library of several megabytes. A test feeds the same signals and pictures to the Python and JavaScript versions and checks that the answers match.

### The first page showed a number that belonged to nobody

It opened already beating, with an example rate of 72 filling the screen. A stranger took that for a real result. The colored bands further down meant nothing to them, and there was no sample to try. The new page starts with a real person's face, and shows a dash until there is a reading.

### Finding faces that may be shown

The plan was to use videos recorded with a finger sensor, so the true rate could stand next to the reading. Every such dataset that was checked either forbids showing the faces or doesn't say the people agreed to it. That includes the one used for the accuracy figures. So the demo uses stock footage, and says that nobody took this man's pulse.

Stock footage has its own trap: clips on the same site can carry different licenses. Three clips had already been downloaded when their own pages turned out to say "personal use only", and they were deleted.

About 70 clips were tried and one passed. Several of the others gave a confident number for the wrong reason. A woman on a beach read 101, but the grass behind her had nearly the same rhythm. One face read 104 on the lower half and 44 on the upper half. Another clip had 70% of the skin in step at 53 beats, the strongest of all, but its red changed twice as much as its green. That is light changing, because blood mostly changes green.

### A slower method for finished clips

The live method takes three patches and compares three colors. On stock footage it struggled, because video compression throws away most of the blue. A finished clip can be read as a whole, so the demo uses something slower:

- The face is held still by following about 250 spots of skin texture, so each square of skin stays the same square.
- Several hundred small squares are measured one by one. Blue is ignored, and the part of the green change that red explains is taken away.
- The heart rate is the one at which most squares move together. How much they agree says whether to believe it.

The first version had a hole in it. A test on made-up skin, with flickering light and no pulse at all, got a confident 102. Each square's red channel is noisy, and that noise hid part of the flicker, so some of the light was left behind and every square shared it. Judging the light from the whole face's red closed the hole.

On 52 test videos that weren't used while building it, the first version gave a number for 91% of the readings where the face could be followed, and 90% of those were within 5 beats, with an average error of 4.5. After the fix it answers 68% of the time, 97% are within 5 beats, and the average error is 1.3.

### Making a heartbeat visible

The color of the skin changes by about a quarter of a percent with each beat. The demo takes the measured wave of every square, smooths it across the face, and changes the picture by 200 times as much, in the proportions blood changes red, green and blue. The first version also magnified the grass behind a turned head. The oval that marks the face now follows the ears, and a square has to stay skin-colored through the whole clip.

### A page that could take its own pulse

A screen that flashes red at 72 beats a minute lights the face at 72 beats a minute, and the camera sees it. In simulation, with a screen giving 60% of the light on the face, a face with no pulse at all got a number every time. So the magnified clip and the camera never run together: starting one stops the other.

### Confident about a swaying head

With a pretend camera showing a face that swayed 48 times a minute, the page announced a pulse of 48. In the dark it gave 65 and then 44. It already knew that the face was moving or that the light was too low, but only said so when there was no number. Now a known problem rules the number out, and three readings in a row have to agree. On the test videos, that second rule raised the share of numbers within 5 beats from 97% to 98%, and lowered how often there is a number from 41% to 32%. It was chosen after seeing those test videos, so on new people the gain may be a little smaller.

It can still be wrong. In one test, the pretend camera played this site's own outdoor clip and the live method briefly read 51, where the slower method reads 85 to 90.

## What it taught

- **A believable number isn't a correct one.** The wall would have had a heart rate too. Refusing to answer did more for accuracy than any better formula.
- **Passing a test only proves what the test covers.** The simulated pulse always came out right. Real faces showed a fault it could never have found.
- **Timing matters as much as color.** If the clock is off by 10%, so is the heart rate.
- **Choose settings on one group, score on another.** Settings were picked on 20 people. The accuracy in the README comes from 40 different ones.

## What's next

Skin tone is the biggest gap. The signal is fainter on darker skin, and the dataset used here can't show by how much. A test on people with many skin tones comes before any claim that it works for everyone.
