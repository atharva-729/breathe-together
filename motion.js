// Breathing from motion: the phone rests against the belly and tips slightly with every breath.
// Two independent estimates of that tip, in degrees, from the same raw samples:
//   grav  gravity direction (accelerometer incl. gravity), low-passed
//   gyro  rotation rate (gyroscope) integrated into an angle, low-passed
// Each has its slow movement removed by a level + trend baseline: it follows a steady creep (hand settling, sinking
// into the chair) with no lag, unlike a plain average, while a breath (6-15 s) passes through almost untouched.
// Measured on a real upright take: midline wander 9-24 deg with a 20 s average, ~2 deg with this, on an ~8.5 deg breath.
// If the phone is repositioned (more than SNAP_DEG away from its settled direction) everything restarts at once.
// The breathing axis is then found automatically as the main direction of the remaining wobble over the last
// AXIS_WIN_S seconds (PCA), and the signal is the wobble along that axis. No calibration needed.
// Used by the phone (its own trace) and the laptop (recomputed from the raw samples it receives). No dependencies.
(function (root) {
  "use strict";
  const C = root.CONFIG || {};
  const DEF = { lpS: C.MOTION_LP_S || 0.3, levelS: C.MOTION_LEVEL_S || 4, trendS: C.MOTION_TREND_S || 8,
                snapDeg: C.MOTION_SNAP_DEG || 20, axisWinS: C.MOTION_AXIS_WIN_S || 20, axisEveryS: 0.5, decimS: 0.05 };
  const DEG = 180 / Math.PI;

  // level + trend baseline (Holt's double exponential smoothing), one per axis: follows a ramp with no steady lag
  class LevelTrend {
    constructor(levelS, trendS) { this.ls = levelS; this.ts = trendS; this.l = null; this.tr = null; }
    reset() { this.l = null; this.tr = null; }
    push(x, dt) {
      if (this.l === null) { this.l = x.slice(); this.tr = x.map(() => 0); return this.l; }
      const kl = dt ? 1 - Math.exp(-dt / this.ls) : 1, kt = dt ? 1 - Math.exp(-dt / this.ts) : 1;
      for (let i = 0; i < x.length; i++) {
        const pred = this.l[i] + this.tr[i] * dt, nl = pred + kl * (x[i] - pred);
        if (dt) this.tr[i] += kt * ((nl - this.l[i]) / dt - this.tr[i]);
        this.l[i] = nl;
      }
      return this.l;
    }
  }

  // main axis of a list of 3-vectors (power iteration on the covariance), sign kept close to `prev`
  function mainAxis(list, prev) {
    const n = list.length; if (n < 10) return prev;
    const m = [0, 0, 0]; for (const v of list) for (let i = 0; i < 3; i++) m[i] += v[i] / n;
    const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const v of list) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i][j] += (v[i] - m[i]) * (v[j] - m[j]);
    let a = prev ? prev.slice() : [1, 0.5, 0.25];
    for (let it = 0; it < 30; it++) {
      const b = [0, 1, 2].map((i) => c[i][0] * a[0] + c[i][1] * a[1] + c[i][2] * a[2]);
      const nb = Math.hypot(b[0], b[1], b[2]); if (nb < 1e-12) return prev;
      a = b.map((x) => x / nb);
    }
    if (prev && a[0] * prev[0] + a[1] * prev[1] + a[2] * prev[2] < 0) a = a.map((x) => -x);
    return a;
  }

  class Track {   // one 3-D wobble -> 1-D signal along its main axis
    constructor(o) { this.o = o; this.reset(); }
    reset() { this.hist = []; this.axis = null; this.lastAxisT = -1e9; this.lastDecT = -1e9; }
    push(t, v) {
      const o = this.o;
      if (t - this.lastDecT >= o.decimS * 1000) {
        this.lastDecT = t; this.hist.push([t, v]);
        while (this.hist.length && this.hist[0][0] < t - o.axisWinS * 1000) this.hist.shift();
      }
      if (t - this.lastAxisT >= o.axisEveryS * 1000) { this.lastAxisT = t; this.axis = mainAxis(this.hist.map((h) => h[1]), this.axis); }
      return this.axis ? v[0] * this.axis[0] + v[1] * this.axis[1] + v[2] * this.axis[2] : 0;
    }
  }

  class BreathMotion {
    constructor(opts) {
      this.o = Object.assign({}, DEF, opts || {});
      this.t = null; this.g = null; this.ang = [0, 0, 0]; this.angLp = [0, 0, 0]; this.snaps = 0;
      this.bg = new LevelTrend(this.o.levelS, this.o.trendS); this.by = new LevelTrend(this.o.levelS, this.o.trendS);
      this.tg = new Track(this.o); this.ty = new Track(this.o);
    }
    restart() {   // the phone was moved to a new position: forget the old baseline, axis and gyro angle
      this.bg.reset(); this.by.reset(); this.tg.reset(); this.ty.reset();
      this.ang = [0, 0, 0]; this.angLp = [0, 0, 0]; this.snaps++;
    }
    // t: ms; acc: accelerationIncludingGravity [x,y,z] m/s²; rot: rotationRate [alpha,beta,gamma] deg/s
    // -> { grav, gyro } degrees along the breathing axis (sign arbitrary), dg: the gravity tilt vector (degrees, slow
    //    creep removed) for a fixed axis from setup, snapped: true when it just restarted
    push(t, acc, rot) {
      const o = this.o, dt = this.t === null ? 0 : Math.min(0.2, Math.max(0, (t - this.t) / 1000)); this.t = t;
      const k = (tau) => (dt ? 1 - Math.exp(-dt / tau) : 1);
      // gravity: low-passed unit vector
      const n = Math.hypot(acc[0], acc[1], acc[2]) || 1, u = acc.map((x) => x / n);
      if (!this.g) this.g = u.slice();
      for (let i = 0; i < 3; i++) this.g[i] += k(o.lpS) * (u[i] - this.g[i]);
      // repositioned? (gravity far from the settled baseline)
      let snapped = false;
      if (this.bg.l) {
        const b = this.bg.l, nb = Math.hypot(b[0], b[1], b[2]) || 1, ng = Math.hypot(this.g[0], this.g[1], this.g[2]) || 1;
        const cos = (b[0] * this.g[0] + b[1] * this.g[1] + b[2] * this.g[2]) / (nb * ng);
        if (Math.acos(Math.max(-1, Math.min(1, cos))) * DEG > o.snapDeg) { this.restart(); snapped = true; }
      }
      const base = this.bg.push(this.g, dt);
      const dg = [0, 1, 2].map((i) => (this.g[i] - base[i]) * DEG);
      // gyro: integrate (deg/s -> deg) on the three axes, low-pass the jitter, remove the same kind of baseline.
      // (iPhone and Android label the axes differently; it doesn't matter, the breathing axis is found from the data)
      let dy = null;
      if (rot) {
        for (let i = 0; i < 3; i++) { this.ang[i] += (rot[i] || 0) * dt; this.angLp[i] += k(o.lpS) * (this.ang[i] - this.angLp[i]); }
        const by = this.by.push(this.angLp, dt);
        dy = [0, 1, 2].map((i) => this.angLp[i] - by[i]);
      }
      return { grav: this.tg.push(t, dg), gyro: dy ? this.ty.push(t, dy) : 0, dg, dy, snapped };
    }
  }

  // ---------- Posture ----------
  // Phone flat against the belly, top edge up, sitting upright -> gravity lies (almost) along the phone's long axis.
  // Upright = that, or a saved "this is my upright" gravity direction (bellies tilt phones). Angles in degrees:
  //   tilt  total angle away from upright;  back  + leaning back, - hunched forward (the phone's back tips up or down;
  //         which sign that is depends on whether the screen faces the belly, POSTURE_SCREEN_IN);
  //   side  rolled to one side.  The sign of y is used so iPhone's flipped axes give the same answer.
  class Posture {
    constructor(cfg, ref) { this.c = cfg; this.g = null; this.t = null; this.ref = ref || null; this.ok = true; this.badSince = null; this.lastPing = -1e12; }
    push(t, acc) {
      const c = this.c, dt = this.t === null ? 0 : Math.min(0.5, Math.max(0, (t - this.t) / 1000)); this.t = t;
      const n = Math.hypot(acc[0], acc[1], acc[2]) || 1, u = acc.map((x) => x / n);
      if (!this.g) this.g = u.slice();
      const k = dt ? 1 - Math.exp(-dt / c.POSTURE_SMOOTH_S) : 1;
      for (let i = 0; i < 3; i++) this.g[i] += k * (u[i] - this.g[i]);
      const m = Math.hypot(this.g[0], this.g[1], this.g[2]) || 1, g = this.g.map((x) => x / m);
      const sy = g[1] >= 0 ? 1 : -1;
      const r = this.ref || [0, sy, 0];
      const tilt = Math.acos(Math.max(-1, Math.min(1, g[0] * r[0] + g[1] * r[1] + g[2] * r[2]))) * DEG;
      const back = (Math.asin(g[2]) - Math.asin(r[2])) * DEG * sy * (c.POSTURE_SCREEN_IN ? -1 : 1), side = (Math.asin(g[0]) - Math.asin(r[0])) * DEG;
      this.ok = this.ok ? tilt <= c.POSTURE_MAX_TILT_DEG : tilt < c.POSTURE_MAX_TILT_DEG - c.POSTURE_HYST_DEG;
      if (this.ok) this.badSince = null; else if (this.badSince === null) this.badSince = t;
      const badS = this.badSince === null ? 0 : (t - this.badSince) / 1000;
      let ping = false;
      if (badS >= c.POSTURE_WARN_S && t - this.lastPing >= c.POSTURE_REPEAT_S * 1000) { ping = true; this.lastPing = t; }
      if (this.ok) this.lastPing = -1e12;
      return { tilt, back, side, ok: this.ok, badS, ping, warn: badS >= c.POSTURE_WARN_S };
    }
    setUpright() { if (this.g) { const m = Math.hypot(...this.g); this.ref = this.g.map((x) => x / m); } return this.ref; }
    clearUpright() { this.ref = null; }
  }
  // plain words for a posture reading
  function postureText(p) {
    if (p.ok) return "Sitting upright";
    const a = Math.abs(p.back) >= Math.abs(p.side)
      ? (p.back > 0 ? `Leaning back ${Math.round(p.back)}°` : `Hunched forward ${Math.round(-p.back)}°`)
      : `Leaning to one side ${Math.round(Math.abs(p.side))}°`;
    return a + ": sit up straight";
  }

  // ---------- Guide and setup ----------
  const ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, x)));
  // how full the lungs should be (0..1): rises over the breathe-in window, falls over the breathe-out window
  const guideFull = (ph, w) => (ph === "in" ? ease(w) : ph === "out" ? 1 - ease(w) : 0.5);
  function pearson(x, y) {
    const n = x.length; if (n < 3) return 0;
    let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += x[i] / n; my += y[i] / n; }
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
    return sxx > 1e-12 && syy > 1e-12 ? sxy / Math.sqrt(sxx * syy) : 0;
  }
  // Setup breath: samples [{ dg, g }] (tilt vector, guide fullness at that moment). The breathing axis is the main
  // direction of the tilt; its sign is chosen so that breathing in reads as rising; amp = half the swing (5th-95th pct).
  // lenient: a later try, where any breath that moves the phone a little and roughly follows the cue is accepted.
  // -> { axis, amp, swing, corr, ok, why }
  function calibrateBreath(samples, cfg, lenient) {
    const dgs = samples.map((s) => s.dg), gs = samples.map((s) => s.g);
    let axis = mainAxis(dgs, null);
    if (!axis) return { ok: false, why: "still", swing: 0, corr: 0 };
    let proj = dgs.map((v) => v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2]);
    let corr = pearson(proj, gs);
    if (corr < 0) { axis = axis.map((x) => -x); proj = proj.map((x) => -x); corr = -corr; }
    const so = proj.slice().sort((a, b) => a - b), pc = (p) => so[Math.min(so.length - 1, Math.floor(p * so.length))];
    const swing = pc(0.95) - pc(0.05);
    const out = { axis, amp: Math.max(cfg.CAL_AMP_FLOOR_DEG || 1e-3, swing / 2), swing, corr, ok: false, why: "" };
    if (swing < (lenient ? cfg.CAL_LENIENT_SWING_DEG : cfg.CAL_MIN_SWING_DEG)) out.why = "still";
    else if (corr < (lenient ? cfg.CAL_LENIENT_CORR : cfg.CAL_MIN_CORR)) out.why = "timing";
    else out.ok = true;
    return out;
  }

  // gravity as accelerationIncludingGravity would report it (m/s², device axes), from deviceorientation's beta/gamma.
  // Used when a phone sends orientation but no usable devicemotion. Upright (beta 90) -> [0, 9.81, 0], flat -> [0, 0, 9.81].
  function gravityFromOrientation(beta, gamma) {
    const b = beta / DEG, g = gamma / DEG, G = 9.81;
    return [-Math.cos(b) * Math.sin(g) * G, Math.sin(b) * G, Math.cos(b) * Math.cos(g) * G];
  }

  const api = { gravityFromOrientation, BreathMotion, LevelTrend, mainAxis, Posture, postureText, guideFull, pearson, calibrateBreath, ease };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Motion = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
