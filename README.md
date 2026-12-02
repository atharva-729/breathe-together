# Breathe Together

A group breathing break. Everyone sits upright with their phone resting flat on their belly and follows the same rhythm. Each phone feels its owner's breathing from its own tilt and sends only a few numbers: how full the lungs are right now, and whether the person is sitting upright. **No microphone, no camera, nothing recorded.** A shared laptop screen turns the whole group's breathing into one visual and one sound, and shows how in sync the group was.

One page for everything: **https://atharva-729.github.io/breathe-together/**

## How to run it

1. **Laptop:** open the page. Click **Start sound**. A room code and QR code appear.
2. **Each person** scans the QR code with their phone's camera. The same page opens in phone mode.
   - Optionally type a name, tap **Start**, and allow motion access. Volume up (iPhone: silent mode off).
   - From here on **the phone talks you through everything**, since it sits on your belly where you can't see it.
   - **Sit upright** and hold the phone with your **right hand, flat on your upper belly**: screen facing your belly, top edge just below the ribs. A picture showing exactly how is on the phone's start screen and on the laptop.
   - It tells you how to fix your posture ("You're leaning back. Sit up straight.") until you're upright, then says "You're upright now. Let's do the training breath."
   - **Training breath (10 s):** it says "Breathe in…" (4 s) and "Breathe out…" (6 s). The phone learns which way and how far your breath tips it. If it couldn't feel the breath, it says so and tries again on its own.
   - If posture reads wrong for someone (phones sit tilted on some bellies), they can tap **I'm sitting upright now: use this**.
   - The person appears on the laptop screen as a bubble, with their name, ready/posture status and a live trace of their belly moving.
3. **Laptop:** the screen shows the exact step each person is on (hasn't tapped Start, fixing posture and how, training breath in / out, retrying, training done). The line at the top says how many are done with training and who you're still waiting for; it turns green ("Everyone's training is done") when it's time to start.
4. **Laptop:** set the **Session** slider (15 s to 5 min, 30 s by default) and press **Begin**. The session is a run of breaths: **breathe in 4 s, breathe out 6 s**, so the length rounds to whole 10 s breaths (the slider shows how many). Every phone says "Breathe in" / "Breathe out" at each change; the cue and countdown also show on the laptop.
5. **During the session:**
   - The central shape fills as the group breathes in and empties as it breathes out. A dashed ring shows where it should be.
   - Each person has a bubble around the shape. Its size is how full their lungs are, and it gets a thick ring when they're breathing with the guide.
   - Their stats sit right under the bubble: name, posture, sync so far ("sync 94 · 2 of 3 cycles in sync"), and a 15 s trace of their belly moving, drawn over the dashed guide curve.
   - A soft drone swells and brightens with the group's breath. When most people breathe with the guide, a harmony joins in.
   - If someone's posture stays off for more than 5 s, their phone tells them how to fix it (and vibrates on Android).
6. **End:** a group sync score (0–100), and for each player how many cycles they were in sync. Each phone also says its own score.

Works on iPhone (Safari/Chrome) and Android Chrome. Phones can be on any network; mobile data is fine. Keep the phone screen on.

## How it works

- **Breathing from motion.**
  - The phone tips slightly as the belly rises and falls.
  - The gravity direction from the accelerometer is smoothed. A level-plus-trend baseline removes slow creep (hand settling, sinking into the chair) but keeps breaths.
  - Setup finds the direction a breath tips the phone and how far. After that, the phone sends `b` = how full the lungs are, scaled to that person's own breath. So gentle breathers count as much as deep ones.
- **Posture:** sitting upright with the phone flat on the belly means gravity lies along the phone's long axis. Leaning back, hunching forward or sideways shows up as a steady tilt (more than 15° counts as off).
- **Player sync for one cycle:** how closely their breath curve follows the guide curve (rise over 4 s, fall over 6 s), measured as a correlation. Being up to 0.8 s late is forgiven. Only timing matters, not depth. A cycle where the breath barely moved scores 0.
- **Group sync score:** the mean of all player syncs over all cycles, × 100.
- **Transport:** phones and laptop meet through a free public MQTT broker over WebSocket, on topics named after the room code. No server of our own. Each phone sends about 12 small messages a second.

Every tunable value (rhythm, session length, motion filters, setup, posture, scoring, sound) is in [config.js](config.js).

## Motion probe

The **Motion probe** tab on the laptop page is the testing tool. It shows each phone's raw breathing traces (from gravity and from the gyroscope), runs an optional guide, records labelled takes, and has a **Download** button that saves every raw motion sample as JSON.

## Files

| File | What |
|---|---|
| `index.html` | The only page: picks the laptop or phone view (and session or probe) from the address |
| `host.js`, `phone.js` | Guided session: laptop (room, QR, players, session, scoring, visual, Web Audio sound) and phone (posture, setup, streaming) |
| `motion.js` | Breathing signal from motion, setup calibration, posture, guide curve |
| `probe-host.js`, `probe-phone.js`, `plot.js` | Motion probe: live traces, recording, download |
| `config.js` | All tunable values |
| `relay.js`, `phonelink.js` | Tiny MQTT-over-WebSocket client and room helpers |
| `img/hold.svg` | Picture of how to hold the phone: front view (right hand, below the ribs, screen facing the belly) and an animated side view |
| `vendor/qrcode.js` | qrcode-generator 1.4.4 (MIT) |
| `serve.py` | Optional: serve over HTTPS on a local network |
| `tools/e2e.py` | Headless Chrome test through the real relay: a simulated phone (synthetic motion) plus fake phones run a short session |
| `tools/fake-phones.html` | Simulated players for trying the laptop screen without many phones |

The relay, QR code and room handling are adapted from my earlier project [desk-band](https://github.com/atharva-729/desk-band). See [NOTES.md](NOTES.md) for how it got here and test results.

Plain static files, no build step, no dependencies.
