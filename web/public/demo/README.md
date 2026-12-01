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
  "song": "ode-to-joy"
}
```

Tap order: nut low-E edge, nut high-E edge, 12th-fret low-E edge, 12th-fret high-E edge.
The taps must describe the clip's **first frame**: live fretboard tracking starts from that frame
(and restarts there each time the clip loops), so the guitar can move freely after it.
An easy way to get the numbers: play the clip in the app's webcam calibration flow, or open the
demo, press `C`, tap the corners, then copy `localStorage['df.calibration.webcam']` from a
webcam session with the same framing.

Until both files exist, demo mode falls back to a simulated fretboard and hand.
