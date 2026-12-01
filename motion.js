// Breathing from motion: the phone rests against the belly and tips slightly with every breath.
// Two independent estimates of that tip, in degrees, from the same raw samples:
//   grav  gravity direction (accelerometer incl. gravity), low-passed; its drift from a slow baseline
//   gyro  rotation rate (gyroscope) integrated into an angle, with a slow leak so it can't drift away
// Each is a 3-D wobble; the breathing axis is found automatically as the main direction of that wobble over the last
// AXIS_WIN_S seconds (PCA), and the signal is the wobble along that axis. No calibration needed for the probe.
// Used by the phone (its own trace) and the laptop (recomputed from the raw samples it receives). No dependencies.
(function (root) {
  "use strict";
  const DEF = { lpS: 0.3, baseS: 20, axisWinS: 20, axisEveryS: 0.5, decimS: 0.05 };
  const DEG = 180 / Math.PI;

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
    constructor(o) { this.o = o; this.hist = []; this.axis = null; this.lastAxisT = -1e9; this.lastDecT = -1e9; }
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
      this.t = null; this.g = null; this.gb = null; this.ang = [0, 0, 0]; this.angLp = [0, 0, 0];
      this.tg = new Track(this.o); this.ty = new Track(this.o);
    }
    // t: ms; acc: accelerationIncludingGravity [x,y,z] m/s²; rot: rotationRate [alpha,beta,gamma] deg/s (about z,x,y)
    // -> { grav, gyro } degrees along the breathing axis (sign arbitrary)
    push(t, acc, rot) {
      const o = this.o, dt = this.t === null ? 0 : Math.min(0.2, Math.max(0, (t - this.t) / 1000)); this.t = t;
      const k = (tau) => (dt ? 1 - Math.exp(-dt / tau) : 1);
      // gravity: low-pass, unit vector, minus its slow baseline -> small tilt vector (degrees)
      const n = Math.hypot(acc[0], acc[1], acc[2]) || 1, u = acc.map((x) => x / n);
      if (!this.g) { this.g = u.slice(); this.gb = u.slice(); }
      for (let i = 0; i < 3; i++) { this.g[i] += k(o.lpS) * (u[i] - this.g[i]); this.gb[i] += k(o.baseS) * (this.g[i] - this.gb[i]); }
      const dg = [0, 1, 2].map((i) => (this.g[i] - this.gb[i]) * DEG);
      // gyro: integrate (deg/s -> deg) about the device x, y, z axes, leak back to 0 slowly, low-pass the jitter
      if (rot) {
        const w = [rot[1] || 0, rot[2] || 0, rot[0] || 0];   // beta (x), gamma (y), alpha (z)
        for (let i = 0; i < 3; i++) {
          this.ang[i] += w[i] * dt; this.ang[i] -= this.ang[i] * k(o.baseS);
          this.angLp[i] += k(o.lpS) * (this.ang[i] - this.angLp[i]);
        }
      }
      return { grav: this.tg.push(t, dg), gyro: rot ? this.ty.push(t, this.angLp.slice()) : 0 };
    }
  }

  // ---------- Posture ----------
  // Phone flat against the belly, top edge up, sitting upright -> gravity lies (almost) along the phone's long axis.
  // Upright = that, or a saved "this is my upright" gravity direction (bellies tilt phones). Angles in degrees:
  //   tilt  total angle away from upright;  back  + leaning back (screen tips to the ceiling), - hunched forward;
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
      const back = (Math.asin(g[2]) - Math.asin(r[2])) * DEG * sy, side = (Math.asin(g[0]) - Math.asin(r[0])) * DEG;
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

  const api = { BreathMotion, mainAxis, Posture, postureText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Motion = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
