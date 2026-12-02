# Notes

## Reused from desk-band (copied, not imported; desk-band is unchanged)

| Here | From desk-band | What |
|---|---|---|
| `relay.js` | `docs/play/relay.js` | **Transport.** Tiny MQTT 3.1.1 client over WebSocket, no library. Free public brokers: HiveMQ (`wss://broker.hivemq.com:8884/mqtt`), fallback Mosquitto (`wss://test.mosquitto.org:8081/mqtt`). **No keys, no config, no server of ours.** Rooms = 5-letter codes; topics `<prefix><room>/stage` (host → all), `/p/<id>` (phone → host), `/to/<id>` (host → one phone). Only change: own topic prefix `breathe-tg-q4/v1/`. |
| `phonelink.js` | `docs/play/phonelink.js` | Phone side of the relay: reads `?r=ROOM&b=BROKER` from the QR link, reconnects, pings the host every 2 s for lag, sends "bye" on close (also as an MQTT will). Added an `onmsg` hook for phase cues. |
| `host.js` (room, QR, connect, ping/pong, player cards) | `docs/play/stage.js` | Room from the URL hash (reload keeps the room), QR + join link, `connectAny` broker fallback, heartbeat, drop silent phones. |
| `vendor/qrcode.js` | `docs/play/vendor/qrcode.js` | **QR generation**: qrcode-generator 1.4.4 (MIT), vendored. |
| `breath.js` (`fft`, `AudioFeatures`, `periodicity`) | `docs/play/flute-core.js` | **Mic pipeline**, unchanged: 1024-sample frames every 512 (~11 ms); per frame the 50–1000 Hz band level (dB) and a voice-pitch periodicity score. |
| `breath.js` voice rejection | `flute-core.js` `BreathDetector` | desk-band's "blow vs talking" test: a frame is voice-like when periodicity > 0.85 (desk-band measured breath ≈ 0.45, talking 0.94–1.0), vote 3 of 5 frames. Kept, plus a 400 ms hold. |
| `phone.js` mic start + mic-health restart | `docs/play/flute.html` | getUserMedia with echo cancel / noise suppression / auto gain **off**, ScriptProcessor, iPhone "mic went silent" detection and restart on tap, wake lock. |
| `phone.css` | `docs/play/phone.css` | Phone look. |
| `serve.py` | `server.py` (`lan_ip`, cert) | Local HTTPS for phones on the same Wi-Fi. |

New here: calibrated breath meter (`breath.js` `calibrate`, `BreathMeter`), session state machine, scoring, visual and pad (`host.js`), all tunables in `config.js`.

Host sound: desk-band's sounds are a flute and a theremin, so not reused. The pad is new: detuned saws + sine + triangle through one low-pass filter, plus a harmony group (fifth + octave).

## How the breath level works

- Setup: breathe in 3 s (silent) → `quietDb` = median band level and the room's spectrum. Then breathe out 3 s → `breathDb` = 70th percentile, plus the breath's **sound fingerprint**: the shape of its 16-band spectrum above the room. Asks again if the breath is less than 6 dB above the room, or too short to learn from.
- Level = (band dB − quiet − 3 dB) / ((breath − quiet − 3 dB) / sensitivity), clamped 0..1, × **match** (how well this frame's spectral shape correlates with the fingerprint, scaled against the setup breath's own match), smoothed (80 ms up, 250 ms down). Voice-like sound reads 0.
- Phone has a live sensitivity slider (0.25×–4×, remembered per phone) and shows loudness over the room and the match %, for tuning.
- Headless check: a loud broadband rustle (energy in every band, but flat) read ~0, and breath still read full. Before the fingerprint, that rustle read as breath.
- Breathing out = level > 0.3 for more than 300 ms (released below 0.24).
- Phone sends `{lv, o}` (+ a state code and its lag) 12 times a second. No audio ever leaves it.
- Scoring on the host: each sample is shifted back by the phone's one-way lag. The first 0.6 s of each window is skipped (reaction time). Then sync = share of the breathe-out window breathing out − share of the breathe-in window breathing out, clamped 0..1.

## Checkpoints

**Checkpoint 0.** Transport = public MQTT via `relay.js`; it needs no keys. Mic detection = `flute-core.js` features + periodicity. QR/join = `stage.js` + `vendor/qrcode.js`. From this network HiveMQ answers. Mosquitto doesn't (it's only the fallback).

**Checkpoint 1 (headless Chrome with a fake mic, `python tools/e2e.py`).** Real phones not tested yet.
- Calibration OK on a synthetic quiet + breath sound.
- Phone level rises on breath and on a softer breath. The host bar follows **~200–250 ms** behind (through the real relay).
- Talking: a synthetic voice-like tone (140 Hz with harmonics, louder than the breath) reads ~0 and never counts as breathing out. **Still to check on real phones with real talking.**

**Checkpoint 2 (headless, fake phones over the real relay, `python tools/e2e.py --session`, full 2 min, 12 cycles):**
- Follower (breathes out on every cue, 0.5 s reaction): **sync 89**, 12 of 12 cycles completed.
- Random (breathes out at random 1.5–5.5 s stretches): **sync 35**, 4 of 12.
- Fake-mic phone (a looping test sound, unrelated to the rhythm): sync 25, 4 of 12. Group score 50.
- Phone and host showed the same cue and countdown.
- Real phones: follower ___ vs random ___ (to fill in).

**Checkpoint 3:** to do on real phones (sound can't be judged headless).

## Testing tools

- `python tools/e2e.py [--session]`: headless Chrome, fake mic from a generated sound (written only to `tools/out/`, gitignored), through the real relay.
- `tools/fake-phones.html?r=ROOM&b=0&modes=follow,random`: simulated players, handy for trying the host with fewer real phones.

## Motion probe (why, and what to look for)

The mic version could not catch quiet breathers and cannot hear breathing in at all. The probe tests a different sensor: the phone held flat against the upper belly while sitting upright, tipping slightly with each breath.

- `motion.js` makes two independent estimates of that tip, in degrees:
  - **gravity**: low-passed gravity direction minus a 20 s baseline;
  - **gyroscope**: rotation rate integrated into an angle, slowly leaking back to 0.
  - Each is a 3-D wobble. The breathing axis is found automatically (main direction of the wobble over the last 20 s), so the probe needs no setup.
- The phone streams raw samples (`[ms, acc x y z, rot alpha beta gamma]`, ~60-100 a second, batched 10 times a second). The laptop recomputes the same signals, so recorded raw data can be reprocessed later with other filters.
- What to look for in each take: one clear wave per breath, including very quiet breaths; how big a breath is compared with "holding breath" (the hand-drift noise floor); whether gravity or gyro is cleaner; whether talking looks like breathing.

## Posture check (probe)

- Phone flat against the belly, top edge up, sitting upright → gravity lies along the phone's long axis.
  - Leaning back tips the screen towards the ceiling; hunching forward tips it towards the floor; leaning sideways rolls it.
  - These are big, steady angles (10–30°). Gravity is smoothed over ~1 s, so the breathing wobble (1–3°) doesn't count.
- "Upright" is the phone standing vertical by default. "I'm sitting upright now: use this" saves the person's own upright, since a rounder belly tilts the phone. It's saved on that phone.
- More than 15° from upright counts as off. It pings after 5 s off (chime, vibration on Android, red flash) and again every 15 s while still off. All tunable in `config.js` (`POSTURE_*`).
- The laptop shows each phone's posture and counts warnings. Recorded takes include posture per batch.

## Drift fix (from a real upright take, iPhone, 88 s)

- What the data showed:
  - Breathing is clear: the phone tips ~6–10° per breath, about every 6 s.
  - The middle of those swings crept ~5° up/down and ~4° sideways over a minute. The gyroscope, integrated on its own, shows the same creep, so the phone really moved (hand or body settling). It's not sensor drift.
- Why the trace drifted:
  - The 20 s average used as a baseline lags behind a steady creep.
  - It also took about a minute to recover from placing the phone (a 70° move).
- Fix (`motion.js`, values in `config.js` `MOTION_*`):
  - A level + trend baseline (4 s / 8 s), which follows a steady creep without lag.
  - A restart whenever the phone moves more than 20° from where it settled.
- Measured on that take, from 45 s on: midline wander went from 9.4° to 1.7°, with an ~8.5° breath swing. A 6, 10 or 15 s breath keeps 98–100% of its size.

## Final version: motion session (replaces the mic session)

- Why: the mic missed quiet breathers and can't hear breathing in at all. The probe showed the belly tilt is clear (~6–10° per breath on an iPhone, sitting upright), so the session now uses motion only. The mic code is removed.
- Phone flow: Start → posture check (must be upright) → setup, one guided breath. The setup fixes the breathing direction (main direction of the tilt, signed so that breathing in reads as rising) and its size → the phone sends `b` (lungs, scaled to that person's setup breath) + posture, 12 times a second.
- Scoring: per cycle, the correlation of `b` with the guide curve. The best lag within 0.8 s wins, clamped to 0..1. Below 0.3 movement scores 0. A cycle counts as in sync at ≥ 0.7.
- Harmony: when ≥ 70% of players (and at least 2) are breathing with the guide, i.e. rising during "in" and falling during "out" over the last 0.8 s.
- Headless test (`python tools/e2e.py`, 30 s / 3 cycles, real relay):
  - simulated phone fed synthetic motion (3° breath, 2° creep, jitter): setup swing 5.7°, followed the cue 94%; sync per cycle 95 / 100 / 100;
  - fake follower: 99 / 99 / 97;
  - fake random breather (own 5–9 s rhythm): 51 / 0 / 59. Chance matches stay below the 0.7 "in sync" line in most cycles.
- Still to check on real phones: setup success rate across people, and posture readings on different bodies.

## Voice guidance (phone)

- The phone sits on the belly where nobody can see it, so after the Start tap everything is spoken (Web Speech API, the browser's built-in voice; nothing is sent anywhere):
  - posture advice until upright;
  - "You're upright now. Let's do the training breath.", which then starts on its own;
  - the training breath's in/out;
  - success, or why it failed, with an automatic retry;
  - every "Breathe in / Breathe out" of the session, posture reminders, and the score at the end.
- On iPhone, speech has to start inside a tap, so Start speaks a short "Okay." first. The ringer switch must be off.
- Headless test: the simulated phone went from upright to setup with no tap; sync per cycle 94 / 100 / 100, follower 100 / 100 / 97, random 80 / 0 / 63.

## People screen (laptop)

- Feedback: show only the screen with the people, with each person's stats in and around their circle, and show the belly moving.
- Changes:
  - The side list is gone. The screen is the centre shape with one bubble per person around it.
  - Under each bubble: name, ready/posture, sync so far, and a 15 s trace of their breathing (`b`) over the dashed guide.
  - Begin is in the header. The QR card is small, in the bottom-left corner.
  - Before anyone begins, a "How to join" box sits at the bottom of the screen.
- Headless test: SimPhone 94 / 100 / 100, follower 99 / 99 / 97, random 84 / 0 / 80.

## After the first group demo (6 people)

- What went wrong:
  - Begin was pressed before anyone had trained.
  - Phones with motion blocked showed only small text, and nobody looks at a phone that's on their belly.
  - One phone never felt the breath.
  - Sessions were too short.
  - The QR card and the picture covered a person's bubble.
  - Names were missing ("Player 4").
- No step can get stuck now:
  - **Sensors**: the phone reads the accelerometer tilt, the gyroscope angle and the browser's own orientation (`deviceorientation`) side by side. Setup uses whichever shows the training breath best. Orientation also takes over when a phone sends empty motion events.
  - **Posture**: not upright after 12 s (`POSTURE_ADOPT_S`), for example a reclining chair? That position becomes the person's upright for today.
  - **Setup**: the normal bar on tries 1–2. A lower bar from try 3 (`CAL_LENIENT_*`). After try 4 the phone takes the best breath it has. A phone that passes like this is "ready · weak signal" on both screens.
  - **No motion readings**: after 2.5 s, a full-screen page on the phone says it out loud and shows the fix for that phone. iPhone: close the tab and rescan; a reload doesn't ask again after a "Don't allow". Android: allow Motion sensors in site settings. In-app browsers: copy the link into Chrome or Safari. The laptop shows "no motion readings · help is on their phone".
- Laptop:
  - Begin stays off until everyone here is trained. "Begin anyway" covers a phone that never gets there.
  - The default session is 2 min.
  - The QR code and the picture sit in their own left column.
  - The phone asks for a name once before Start.
- Headless (`python tools/e2e_hard.py`):
  - no-motion phone: help page shown;
  - reclined 30°: ready after 24 s;
  - 0.25° breath in 0.5° jitter: ready (weak signal), followed the cue 87%;
  - orientation-only phone: ready, followed the cue 94%.
- `tools/e2e.py` still gives SimPhone 94 / 100 / 100.

## Explaining it on the page itself

- `img/how-to-hold.svg` replaces the still picture. It's an animated side view at the app's rhythm (4 s in, 6 s out): the belly pushes the phone out and the phone tips. It has numbered labels (sit upright; phone flat on the upper belly; palm on it) and "not on the chest". The movement is exaggerated, and the picture says so. SMIL only, so it also animates inside `<img>`.
- Phone start screen, top to bottom:
  - name;
  - the animation;
  - what happens after Start;
  - a bold "iPhone: tap Allow" box (iPhones only; on Android a one-line note instead);
  - a big Start button;
  - a "How does my phone feel my breathing?" section.
- Laptop: a "How it works" panel with three parts: the animation plus why the phone has to sit like that; how the breathing is measured; steps for the presenter. It's open while nobody has joined and closes by itself when the first person joins. The "How it works" button opens it again.
- Tests are silent: `?mute` on the host and `&mute` on phones turn off all sound (speech, chime, drone), and the test browser also runs with `--mute-audio`.

## One-screen start page, screen facing the belly

- People hold a phone with the screen towards them. Pressed on the belly, that means the **screen faces the belly**, with the right palm on its back. Every instruction, the speech and the pictures now say this.
- With the screen turned in, the phone's z axis points the other way. So "leaning back" would have read as "hunched forward". `POSTURE_SCREEN_IN` flips that sign.
- `img/hold.svg` replaces `img/how-to-hold.svg`:
  - front view: right hand on the back of the phone, top edge just below the ribs, a pulsing highlight, "RIGHT HAND";
  - small animated side view: flat on the belly, tipping with the breath.
- The phone's start screen fits on one screen with no scrolling (checked at 390×664 and 375×548), with as few words as possible:
  - name;
  - the picture (it takes whatever height is left);
  - three numbered lines (right hand, flat on your belly / just below the ribs, top edge up / screen facing your belly);
  - "iPhone: tap Allow" (iPhones only);
  - Start.
- The explanations stay on the laptop's "How it works" panel, for the presenter.

## Up to 20 people; a laptop screen for whoever runs it

- Measured with `python tools/e2e_crowd.py` (fake phones, each on its own relay connection at 12 messages a second, silent):
  - 8, 12, 16 and 20 people: every phone arrived at the full 12 messages a second, and everyone was scored (sync 92–99).
  - The relay is not the limit; the screen was. The ring of bubbles already overlapped at 8 people on a 1366×650 laptop screen.
- The people area is now a grid of tiles: bubble, name, step, sync, live trace. The tiles shrink to fit, and the group's shape sits in a column on the left. 20 people stay readable at 1366×650. Past 8 people, colours are spread around the colour wheel.
- The laptop's first screen is for whoever runs the session. It fits without scrolling at 1366×650:
  - four short steps;
  - a "Tell everyone" box (right hand, flat on the upper belly; screen facing the belly; sit upright; iPhone: Allow);
  - "up to 20 people".
- "How it works" is folded underneath. The header is one row.
