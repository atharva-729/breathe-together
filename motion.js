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

  const api = { BreathMotion, mainAxis };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Motion = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
