# Breathe Together

A group breathing break. Everyone joins from their phone by scanning a QR code, follows the same breathing rhythm, and breathes out gently towards their phone's mic. Each phone sends only one number, "how much am I breathing out right now". **No audio ever leaves the phone.** A shared host screen turns the whole group's breathing into one visual and one sound, and shows how in sync the group was.

One page for everything: **https://atharva-729.github.io/breathe-together/**

- On a laptop it opens the **motion probe** (the current experiment). The **Session (mic)** button at the top switches to the guided session.
- Phones never type an address: they scan the QR code shown on the laptop, which opens the same page in phone mode.

## Motion probe (current experiment)

Can a phone held against the belly see every breath from its motion sensors, even quiet ones, with no microphone?

1. Open the page on a laptop. Scan the QR code with a phone, tap **Start**, allow motion access.
2. Sit upright and hold the phone flat against your upper belly with your palm, top edge just below the ribs.
3. The laptop shows a live trace per phone, made two ways: from the gravity direction (accelerometer) and from the gyroscope. Each breath should show as one slow wave.
4. The phone checks posture (upright from the motion sensor) and pings if it stays off for more than 5 s. "I'm sitting upright now: use this" saves your own upright.
5. Optional: **Start guide** shows a 4 s in / 6 s out cue on the laptop and the phones, drawn as bands behind the traces.
6. **Record a take** with a label (normal, very quiet, deep, guided, holding breath, talking), then **Download all takes** saves every raw motion sample with timing as one JSON file.

## Guided session (mic version)

1. On the laptop page, click **Session (mic)** at the top.
   - Click **Start sound**.
   - A room code and QR code appear.
2. Each person scans the QR code with their phone's camera.
   - The phone page opens. Optionally type a name, then tap **Start** and allow the microphone.
   - Setup takes 6 seconds: breathe in for 3 s, then one gentle breath out for 3 s. The phone learns how loud your breath is and what it sounds like.
   - Each phone appears in the host's player list with a live bar.
3. On the host, press **Begin**. That starts a 2-minute guided session: **breathe in 4 s** (silent), then **breathe out 6 s**, repeated. The cue and countdown show on the host and on every phone.
   - Hold the phone about 15 cm (a hand-span) from your mouth, bottom edge towards you.
   - Breathe out like fogging a mirror, not a hard blow.
4. While the session runs:
   - The central shape grows as the group breathes out, with one dot per player around it.
   - A soft drone gets louder and brighter with the group's breath.
   - When most people breathe out together, a harmony note joins in.
5. At the end, the host shows a group sync score (0–100) and how many cycles each player completed. Each phone also gets its own score.

Works on Android Chrome and iOS Safari/Chrome. Phones can be on any network (mobile data is fine). Keep the phone screen on, because the mic stops when the phone locks.

## How it works

- **Breath level (0–1), on the phone.**
  - The mic's loudness in the 50–1000 Hz band, above that phone's calibrated quiet level.
  - Scaled so the calibrated breath reads 1, then smoothed.
  - Multiplied by how well the sound matches this person's breath fingerprint, learned during setup: the shape of the breath's spectrum (16 bands). A loud rustle, fan or knock has a different shape and doesn't count.
  - Sound that repeats at a voice pitch (talking) reads 0.
  - A sensitivity slider on the phone adjusts it live.
  - Loudness plus a per-person sound fingerprint from calibration: no ML models, no speech models.
- **Breathing out:** the breath level stays above a threshold for more than 300 ms.
- **Player sync for one cycle:** the share of the breathe-out window spent breathing out, minus the share of the breathe-in window spent breathing out. Clamped to 0–1.
- **Group sync score:** the mean of all player syncs over all cycles, × 100.
- **Transport.** Phones and host meet through a free public MQTT broker over WebSocket, on topics named after the room code. There is no server of our own.
  - Each phone sends its breath level and a breathing-out flag about 12 times a second.
  - The host sends the current phase.

Every tunable value (rhythm, session length, thresholds, send rate, scoring, sound) is in [config.js](config.js).

## Files

| File | What |
|---|---|
| `index.html` | The only page: picks the laptop or phone view and the mode from the address |
| `probe-host.js`, `probe-phone.js` | Motion probe: laptop (traces, guide, recording, download) and phone (raw motion stream) |
| `motion.js`, `plot.js` | Breathing signal from motion (gravity and gyroscope), live trace plot |
| `host.js`, `phone.js` | Guided session (mic): laptop and phone |
| `breath.js` | Mic features and the calibrated breath meter |
| `config.js` | All tunable values |
| `relay.js`, `phonelink.js` | Tiny MQTT-over-WebSocket client and room helpers |
| `vendor/qrcode.js` | qrcode-generator 1.4.4 (MIT) |
| `serve.py` | Optional: serve over HTTPS on a local network |
| `tools/e2e.py` | Headless Chrome test with a fake mic, through the real relay (`python tools/e2e.py --session`) |
| `tools/fake-phones.html` | Simulated players for trying the host without many phones |

The relay, QR, mic pipeline and voice check are adapted from my earlier project [desk-band](https://github.com/atharva-729/desk-band). See [NOTES.md](NOTES.md) for details and test results.

Plain static files, no build step, no dependencies.
