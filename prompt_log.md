# Prompt log

<!-- How this file was made: every prompt below was copied word for word from my Claude Code
     session logs (typos left in). The short "Result" notes and the timeline were drafted by
     Claude Code from the commit history. Times are Eastern. Replace each TODO. -->

## Tools and models

| Tool | Model | Used for |
|---|---|---|
| Claude Chat | Claude Opus 5.5 | Brainstorming the idea and writing SPEC.md |
| Claude Code (desktop app, Code tab) | Claude Opus 5.5 | Building the MVP from SPEC.md, then every fix and feature below; ran tests, lint and builds; committed in chunks |
| Claude Code built-in browser | (same session) | Checking the running app and the deployed site, timing the demo |
| Claude Code `frontend-design` skill | (same session) | The visual polish pass (prompt 15) |
| Claude Code, second session | Claude Opus 5.5 | Walking me through the code change I made myself (prompts 20–21) |
| Neon CLI (`neon init` / `neon deploy`) | n/a | Creating and linking the Postgres database (prompt 29) |

## Process, start to finish

### Before 11/30: idea and spec

[The brainstorm/spec session, the main decisions in SPEC.md, and why.](https://claude.ai/share/5e17671a-b272-40dd-89f2-5ee119bff8a6)

### 11/30: agent MVP, live tracking, hearing notes

- 6:15 PM: gave the agent SPEC.md (prompt 1). It built the MVP in chunks: core logic and
  tests, vision, frontend, backend, CI and deploy configs (`7a0cb92` → `7982126`).
- 8:15 PM: after trying it, asked for live fretboard tracking so the guitar doesn't have to
  stay still (prompt 4) → `6a3be98`, `b2eae67`.
- 8:38 PM: asked for advancing only when the note is actually played (prompt 5) →
  `9d92853`, `9310476`.

### 12/1: making the listener reliable

- Midnight: detection was inconsistent (prompts 6–7) → `97f0b53`, `dfbed16`.
- 1:04 AM: quiet unplugged electric needed very hard plucks (prompt 8) → `c3a42e8`.

### 12/2: uploads, database, polish, demo clip, deployment

- 2:32–3:05 AM: test files for uploads, tab strip layout, local database (prompts 9–13) →
  `ba19ee7`, `35d5f37`, `cf299e6`, `08346d9`.
- 2:20 PM: UI polish (prompt 15) → `7afd6cd`.
- 4:00–4:40 PM: recorded my own demo clip and fixed what it exposed (prompts 16–19) →
  `1e3932c` → `d177c6b`.
- 4:35 PM: second session to plan the code I'd change myself (prompts 20–21).
- 7:18–8:20 PM: deployment on Vercel, Render and Neon, then fixes from using the live site
  (prompts 22–36) → `8b81886` → `5da76df`.
- 10:00 PM: checked the assignment requirements and set up these docs (prompts 37–38).

## Code I wrote or substantially modified

I fixed a bug in arrival.ts where a missing fingertip counts the same as a finger that moved away, so the timer resets, meaning sometimes mediapipe will lose track of your finger for a single frame and it will reset and doesn't count your finger as on the correct fret. All we have to do instead is short circuit and return not arrived before resetting the timer if the fingertip is missing (often for only a split second due to mediapipe)

## Prompts (verbatim)

Prompts from my Claude Code sessions, in order. My answers to the agent's multiple-choice
questions are included as Q/A. One entry is left out: a terminal command I ran
(`npm run dev:server`) that the app logged as a message.

Prompts from brainstorm and spec doc drafting chat:
https://claude.ai/share/5e17671a-b272-40dd-89f2-5ee119bff8a6

### 1. Start the build (11/30, 6:15 PM)

```
Please read spec.md for details about the project. Ask me clarifying questions if there are any. If not, please begin implementation
```

### 2. Answers to the agent's setup questions (11/30, 6:17 PM)

```
Q: The folder isn't a git repo yet. Spec §9b wants agent work committed in logical chunks. How should I handle git?
A (typed my own answer): I made a repo here https://github.com/ebeetles/DontFret.git
Q: How far should I go in this session?
A (picked option): Full agent MVP (Recommended)
Q: I can't create Vercel/Render/Neon accounts or record your demo clip. OK if I add deploy configs (vercel.json, render.yaml, .env.example) and a demo-mode slot that loads /public/demo/demo.mp4 + calibration JSON once you drop them in?
A (picked option): Yes, configs + slot (Recommended)
```

Result: the MVP in eight commits, `7a0cb92` → `7982126`.

### 3. Status check (11/30, 7:59 PM)

```
can you update me on what exists, what has yet to be done, and how do we get from here to a fully working MVP
```

### 4. Live fretboard tracking (11/30, 8:15 PM)

```
The main functionality is working suprisingly well for a first implementation. High priority thing to fix is being able to live track the location of the fretboard, instead of having it completely fixed after "calibration", because then you have to hold it completely still while playing or else it wont work, which is terrible UX design
```

Result: a live fretboard tracker (optical flow + homography) that play mode follows,
`6a3be98`, `b2eae67`.

### 5. Advance only when the note is heard (11/30, 8:38 PM)

```
Its definitely working well for now. I want to add a new feature after playing around with it for a bit. I want the app to also be able to hear the user playing as well, and only move on when it hears the actual note/chord, instead of moving on immediately when the fingers are in the right position. This is because sometimes the right finger is already hovering over the next note and it moves on without the player even noticing, but if we enforce moving on only when the next note/chord has actually been played, then we guarantee a smoother experience
```

Result: a note listener and the "When I play it" advance mode, `9d92853`, `9310476`.

### 6. Detection too inconsistent (12/1, 12:00 AM)

```
Its very inconsistent, it takes several tries to get it to register and move on and that makes the whole experience bad. How is it currently detecting whats being played? Is it too strict?
```

### 7. (12/1, 12:07 AM)

```
Yes, fix it
```

Result: `97f0b53`, `dfbed16`.

### 8. Quiet guitar (12/1, 1:04 AM)

```
its a lot better now. Another issue I noticed is volume. I dont have an acoustic on me, i am using an electric with no amp for testing but its a little quiet. I have to play it extra hard for it to register, but sometimes i can see the volume bar going up but it still wont register and i have to hit like 40-50% volume on the volume bar for it to count. Im not sure whether or not to keep it as is or "fix" it because normally people would have an amp or have an acoustic
```

Result: plucks judged against the room's noise level instead of absolute loudness, `c3a42e8`.

### 9. Testing uploads (12/2, 2:32 AM)

```
yeah it works pretty well now. Is there a way to test like the tab uploading? I dont have guitar pro and i think its paid
```

Result: generated upload test files in `samples/`, `ba19ee7`.

### 10. (12/2, 2:38 AM)

```
are there any free libraries where i can download some sample .gp files?
```

### 11. Tab cut off (12/2, 2:41 AM)

```
I found a gp file to upload. However, the bottom is cut off
```

Result: `35d5f37`.

### 12. (12/2, 2:45 AM)

```
now it feels like its taking up more space than necessary
```

Result: `cf299e6`.

### 13. Keep uploaded songs (12/2, 3:05 AM)

```
its actually working pretty much how I envisioned it. Can we add the database to retain uploaded songs?
```

Result: a local Postgres for development, `08346d9`.

### 15. Ready to publish? Polish (12/2, 2:20 PM)

```
Are all the main features ready to go, is this a publishable webapp? If theres no huge gaps, can we do some polishing, definitely polish the UI with the frontend design skill, and things like that before I go through the deployment process
```

Result: `7afd6cd`.

### 16. Demo mode (12/2, 3:59 PM)

```
how does the demo thing work, what do you need me to do for that
```

Result: `1e3932c`.

### 17. My recorded clip (12/2, 4:16 PM)

```
@"/Users/elwinli/Downloads/IMG_9091.mov"
can you use it if i drop it in here
```

Result: the clip and its calibration, plus a hand-tracking crash fix, `2dd7e99`, `488a34d`.

### 18. (12/2, 4:25 PM)

```
it got stuck on the first A chord, it worked fine before that
```

Result: a finger anywhere in its fret counts as arrived, `51edbe2`.

### 19. (12/2, 4:33 PM)

```
it goes through all of it, but now it moves on after the first chord, but theres 2 each. ik its easier to use when finger arrives but it would be better for the demos sake if it could follow by playing
```

Result: the recorded demo steps on each strum in the clip, with sound, `d177c6b`.

### 20. Second session: code I change myself (12/2, 4:35 PM)

```
can you provide somewhere in the code where i can manually make some edits and you walk me through how to do that and how it works, since its one of the requirements for the assignment? im hoping to make this part quick as well since i dont have much time.
```

### 21. (12/2, 4:45 PM)

```
maybe something more interesting but just as quick? for example you can like really walk me through step by step on some sort of modification of something more important than the hero animation
```

### 22. Deployment readiness (12/2, 7:18 PM)

```
it works well now. are we in a good state to think about deployment
```

### 23. (12/2, 7:25 PM)

```
Yes, fix both
```

Result: database certificate verification and `.gitignore`, `8b81886`.

### 24. (12/2, 7:27 PM)

```
how long will it take from now till submitting the assignment
```

### 25. (12/2, 7:28 PM)

```
i need to cut it to 1 hour max i have another project due at 12 that demands more attention
```

### 26. (12/2, 7:29 PM)

```
Yes, start Vercel
```

### 27. (12/2, 7:43 PM)

```
"Verify Your Identity
Enter the current 6-digit code for Vercel from your authenticator app." I completely forgot where to see this
```

### 28. (12/2, 7:46 PM)

```
ok i got it its been deployed, how do we do the server deployment for backend real quick
```

### 29. Neon setup (12/2, 7:48 PM)

```
it told me to paste this prompt to u:

Set up this app on Neon.
1. `npm i -g neon@latest`. If that fails, use `npx neon@latest` in place of `neon`.
   If a neon command opens a browser sign-in, tell me to finish it there. If that times out or fails, ask me to run `neon login`, then retry.
2. In the project root:
   neon init -y --org-id org-purple-mode-85525254 --project-id lucky-pond-61637686 --branch production --services postgres
3. `neon deploy`. It provisions the services in neon.ts and pulls their env vars into `.env.local` (or `.env` if it exists).
4. Wire each service into the app's code using those env vars. Consult the installed Neon agent skills for best practices, e.g., what database driver to use given the app architecture and hosting runtime.
5. Prove it works: `npm run build` must pass, then start the app, each wired service must be tested to prove it works end to end.
6. Report what changed, the command output that proves step 5, and anything that failed.
```

Result: database created and seeded, API tested against it, `fe4b2e1`.

### 30. (12/2, 7:50 PM)

```
i approved it
```

### 31. (12/2, 8:00 PM, with a screenshot of Vercel's environment variable dialog)

```
like this?
```

### 32. (12/2, 8:01 PM)

```
https://dont-fret-api.onrender.com
https://dont-fret-bu8t.vercel.app/
```

### 33. (12/2, 8:03 PM)

```
looks like somethings wrong again after redeployment, recheck tho
```

### 34. Demo for other songs (12/2, 8:11 PM)

```
aight everything works and looks good, one concern. try in demo makes no sense, it just loads the existing demo video which doesnt fit any of the rest of the songs
```

Result: `f152608`.

### 35. Whole fretboard (12/2, 8:16 PM)

```
can we see the whole fretboard, the song i uploaded for example is mostly above 12th fret
```

Result: `65e3c5f`.

### 36. Demo tempo (12/2, 8:20 PM)

```
for the demo, the speeds are also wrong, it only plays notes in one tempo and its also too slow
```

Result: `5da76df`.

### 37. What's left (12/2, 10:03 PM)

```
given the project description, can you tell me what is left to do: https://www.cs.cmu.edu/~113/project3.html

If theres txt files i need to fill out manually can you create some skeletons of them and point me to them
```

### 38. (12/2, 10:05 PM)

```
you should fill out the prompt log verbatim
```
