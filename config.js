// Every tunable value in Breathe Together lives in this one block. Phone and laptop both load this file.
(function (root) {
  "use strict";
  root.CONFIG = Object.freeze({
    // ---- rhythm --------------------------------------------------------------------------------------------
    IN_S: 4,                  // breathe in
    OUT_S: 6,                 // breathe out
    SESSION_S: 120,           // default session length; the laptop has a slider (SESSION_MIN_S..SESSION_MAX_S)
    SESSION_MIN_S: 15,
    SESSION_MAX_S: 300,       // cycles = round(length / (IN_S + OUT_S)), at least 1

    // ---- motion: breathing signal from the phone resting on the belly (motion.js) --------------------------
    MOTION_LP_S: 0.3,         // smooth sensor jitter and hand tremor
    MOTION_LEVEL_S: 4,        // baseline (level + trend) that removes slow creep but keeps 6-15 s breaths ...
    MOTION_TREND_S: 8,        // ... measured on a real take: midline wander ~2 deg vs 9-24 deg with a 20 s average
    MOTION_SNAP_DEG: 20,      // phone moved further than this from its settled direction: restart the baseline
    MOTION_AXIS_WIN_S: 20,    // probe only: breathing direction = main direction of the wobble over this long

    // ---- phone: setup (one guided breath, IN_S in + OUT_S out) ---------------------------------------------
    CAL_MIN_SWING_DEG: 0.4,   // the setup breath must tip the phone at least this much, or setup asks again
    CAL_MIN_CORR: 0.3,        // ... and follow the in/out cue at least this well (correlation)
    CAL_LENIENT_FROM_TRY: 3,  // from this try on, setup takes any breath that clears the lenient bar below ...
    CAL_LENIENT_SWING_DEG: 0.15, //  ... a smaller tip (weak sensors, firm bellies) ...
    CAL_LENIENT_CORR: 0.15,   // ... that follows the cue at least a little. Such a phone is "ready (weak signal)".
    CAL_GIVE_UP_TRY: 4,       // after this many tries setup stops asking: the person is ready with the best breath it got
    CAL_AMP_FLOOR_DEG: 0.12,  // never scale the breath by less than this, so sensor noise on a weak phone stays small
    BREATH_CLAMP: 1.5,        // breath value sent = tilt / (half the setup breath's swing), clamped to +-this

    // ---- posture (phone flat against the belly, sitting upright) ------------------------------------------
    POSTURE_SCREEN_IN: true,  // phone held screen towards the belly (the natural grip): flips "leaning back" vs "forward"
    POSTURE_SMOOTH_S: 1,      // gravity smoothing for posture, so the breathing wobble (1-3 deg) doesn't matter
    POSTURE_MAX_TILT_DEG: 15, // further than this from upright counts as "not sitting upright" ...
    POSTURE_HYST_DEG: 3,      // ... and it's upright again only below POSTURE_MAX_TILT_DEG - this
    POSTURE_WARN_S: 5,        // ping after posture has been off this long
    POSTURE_REPEAT_S: 15,     // ping again this often while it stays off
    POSTURE_ADOPT_S: 12,      // setup: not upright after this long -> take the current position as this person's upright
    NO_MOTION_HELP_S: 2.5,    // no motion readings this long after Start -> full-screen help on the phone

    // ---- network -------------------------------------------------------------------------------------------
    SEND_HZ: 12,              // phone -> laptop messages a second (each is a few numbers)
    HELLO_MS: 1000,           // laptop heartbeat (carries the current phase)
    SILENT_MS: 1500,          // a phone silent this long is shown faded
    GONE_MS: 20000,           // ... and is dropped after this long (between sessions)

    // ---- laptop: scoring -----------------------------------------------------------------------------------
    // Player sync for one cycle = correlation between their breath curve and the guide curve (rise over IN_S,
    // fall over OUT_S), allowing them to be up to SYNC_MAX_LAG_S late, clamped to 0..1. How deep you breathe
    // doesn't matter, only the timing; a cycle where the breath barely moved scores 0.
    LAG_COMP: true,           // shift each phone's samples back by its measured one-way lag
    SYNC_MAX_LAG_S: 0.8,      // forgive reacting this late to the cue
    SYNC_MIN_RANGE: 0.3,      // breath must move at least this much in a cycle (1 = half the setup breath's swing)
    CYCLE_DONE_MIN: 0.7,      // a cycle counts as "in sync" when that player's sync is at least this (chance matches ~0.5)
    SCORE_DELAY_MS: 1200,     // wait this long after a cycle ends before scoring it (late messages + lag window)

    // ---- laptop: "with the guide" right now (for the harmony) ----------------------------------------------
    WITH_WINDOW_S: 0.8,       // compare a player's breath now with this long ago ...
    WITH_MIN_CHANGE: 0.12,    // ... rising by this much during "in" (falling during "out") = breathing with the guide

    // ---- laptop: sound -------------------------------------------------------------------------------------
    PAD_ROOT_HZ: 110,         // A2
    PAD_GAIN_MIN: 0.03,       // drone level with lungs empty ...
    PAD_GAIN_MAX: 0.32,       // ... and full (group average)
    CUTOFF_MIN_HZ: 250,       // low-pass cutoff, empty ...
    CUTOFF_MAX_HZ: 2600,      // ... and full
    HARMONY_FRACTION: 0.7,    // add the fifth + octave when at least this share of players breathes with the guide
    HARMONY_MIN_PLAYERS: 2,   // ... and at least this many of them
    HARMONY_MIX: 0.5,         // harmony loudness relative to the drone
  });
})(typeof window !== "undefined" ? window : globalThis);
