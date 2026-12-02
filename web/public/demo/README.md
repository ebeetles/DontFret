# Demo clip slot

Demo mode looks for two files here:

- `demo.mp4`: a short recording (~720p, < 15 MB) of the guitar neck from the webcam's point of view.
- `calibration.json`: the 4 calibration taps for that clip, in normalized video coordinates
  (0..1, unmirrored), plus the guitar preset and which bundled song the clip plays:

```json
{
  "taps": [
    { "x": 0.06, "y": 0.64 },
    { "x": 0.075, "y": 0.40 },
    { "x": 0.93, "y": 0.70 },
    { "x": 0.915, "y": 0.33 }
  ],
  "preset": "acoustic",
  "mirror": false,
  "song": "ode-to-joy",
  "strums": [2.96, 5.15, 7.6]
}
```

`strums` (optional) lists when each beat of the song is played in the clip, in seconds. With it,
the demo starts on "When I play it" and steps through the tab at those moments, with the clip's
sound on, starting over each loop.

Tap order: nut low-E edge, nut high-E edge, 12th-fret low-E edge, 12th-fret high-E edge.
The taps must describe the clip's **first frame**: live fretboard tracking starts from that frame
(and restarts there each time the clip loops), so the guitar can move freely after it.
Getting the numbers: the simplest way is to read the four corners off the clip's first frame
(`ffmpeg -i demo.mp4 -frames:v 1 first.png`) and divide each pixel position by the frame's width
and height. Calibrating inside the demo doesn't save anything, so there's nothing to copy from it.

Until both files exist, demo mode falls back to a simulated fretboard and hand.
