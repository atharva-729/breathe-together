// Every tunable value in Breathe Together lives in this one block. Phone and host both load this file.
(function (root) {
  "use strict";
  root.CONFIG = Object.freeze({
    // ---- rhythm --------------------------------------------------------------------------------------------
    IN_S: 4,                  // breathe in (silent)
    OUT_S: 6,                 // breathe out (gently, into the phone)
    SESSION_S: 120,           // whole guided session; cycles = floor(SESSION_S / (IN_S + OUT_S))

    // ---- phone: calibration --------------------------------------------------------------------------------
    CAL_IN_S: 3,              // breathe in (silent): measures the quiet level
    CAL_BREATH_S: 3,          // then one gentle breath out
    CAL_BREATH_PCTL: 0.7,     // calibrated breath-out level = this percentile of the breath window (dB)
    CAL_MIN_SPAN_DB: 6,       // breath must be at least this many dB above quiet, or calibration asks again
    CAL_MIN_BREATH_FRAMES: 30,// clearly-breathing frames needed to learn the breath's sound (~0.35 s)

    // ---- phone: breath level (0..1) ------------------------------------------------------------------------
    FLOOR_MARGIN_DB: 3,       // level stays 0 until this many dB above the calibrated quiet level
    ATTACK_MS: 80,            // smoothing when the level rises
    RELEASE_MS: 250,          // smoothing when it falls
    OUT_THRESHOLD: 0.3,       // breath level above this counts towards "breathing out" ...
    OUT_HOLD_MS: 300,         // ... once held this long
    OUT_RELEASE: 0.8,         // stays "out" until the level drops below OUT_THRESHOLD * OUT_RELEASE
    SENS_MIN: 0.25,           // phone sensitivity slider (testing): 1 = as calibrated, 2 = a breath half as far
    SENS_MAX: 4,              //   above quiet (in dB) already reads full
    // What a breath sounds like: during setup the phone learns the breath's spectrum above the quiet room
    // (SHAPE_BANDS log-spaced bands). Each frame's level is multiplied by how well its shape matches (correlation).
    USE_SHAPE: true,
    SHAPE_BANDS: 16, SHAPE_LO_HZ: 60, SHAPE_HI_HZ: 6000,
    SHAPE_FULL: 0.05,         // full credit within this much of the setup breath's own match ...
    SHAPE_DROP: 0.25,         // ... none at this much below it
    // Talking vs breath (from desk-band's flute): a frame is voice-like when it repeats at a voice pitch.
    REJECT_VOICE: true,       // voice-like sound reads as 0
    VOICE_PERIOD_MAX: 0.85,   // periodicity above this = voice-like (breath ~0.45, talking 0.94-1.0 in desk-band)
    VOICE_VOTE_K: 5,          // voice if at least M of the last K frames were voice-like (~54 ms)
    VOICE_VOTE_M: 3,
    VOICE_HOLD_MS: 400,       // stay "voice" this long after the last voice-like vote (speech has gaps)

    // ---- motion: breathing signal from the phone against the belly (motion.js) ------------------------------
    MOTION_LP_S: 0.3,         // smooth sensor jitter and hand tremor
    MOTION_LEVEL_S: 4,        // baseline (level + trend) that removes slow creep but keeps 6-15 s breaths ...
    MOTION_TREND_S: 8,        // ... measured on a real take: midline wander ~2 deg vs 9-24 deg with a 20 s average
    MOTION_SNAP_DEG: 20,      // phone moved further than this from its settled direction: restart the baseline
    MOTION_AXIS_WIN_S: 20,    // breathing direction = main direction of the wobble over this long

    // ---- posture (phone flat against the belly, sitting upright) ------------------------------------------
    POSTURE_SMOOTH_S: 1,      // gravity smoothing for posture, so the breathing wobble (1-3 deg) doesn't matter
    POSTURE_MAX_TILT_DEG: 15, // further than this from upright counts as "not sitting upright" ...
    POSTURE_HYST_DEG: 3,      // ... and it's upright again only below POSTURE_MAX_TILT_DEG - this
    POSTURE_WARN_S: 5,        // ping after posture has been off this long
    POSTURE_REPEAT_S: 15,     // ping again this often while it stays off

    // ---- network -------------------------------------------------------------------------------------------
    SEND_HZ: 12,              // phone -> host messages a second (each is just two numbers)
    HELLO_MS: 1000,           // host heartbeat (carries the current phase)
    SILENT_MS: 1500,          // a phone silent this long is shown faded and counts as not breathing
    GONE_MS: 20000,           // ... and is dropped after this long

    // ---- host: scoring -------------------------------------------------------------------------------------
    GRACE_S: 0.6,             // skip the first part of each window: reaction time plus relay lag
    LAG_COMP: true,           // shift each phone's samples back by its measured one-way lag
    IN_PENALTY: 1.0,          // weight of breathing out during the breathe-in window
    CYCLE_DONE_MIN: 0.5,      // a cycle counts as "completed" when that player's sync is at least this
    SCORE_DELAY_MS: 600,      // wait this long after a cycle ends before scoring it (late messages)

    // ---- host: sound ---------------------------------------------------------------------------------------
    PAD_ROOT_HZ: 110,         // A2
    PAD_GAIN_MIN: 0.03,       // drone level with no one breathing
    PAD_GAIN_MAX: 0.32,
    CUTOFF_MIN_HZ: 250,       // low-pass cutoff with no one breathing ...
    CUTOFF_MAX_HZ: 2600,      // ... and with everyone at full breath
    HARMONY_FRACTION: 0.7,    // add the fifth + octave when at least this share of players is breathing out
    HARMONY_MIN_PLAYERS: 2,   // ... and at least this many of them
    HARMONY_MIX: 0.5,         // harmony loudness relative to the drone
  });
})(typeof window !== "undefined" ? window : globalThis);
