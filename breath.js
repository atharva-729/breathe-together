// Breath level on the phone: mic features (copied unchanged from desk-band's flute, docs/play/flute-core.js:
// fft, AudioFeatures, periodicity) plus a calibrated breath meter. Loudness + calibration only, no ML.
// Nothing here keeps or sends audio: each ~11 ms frame becomes a few numbers and is dropped.
// Runs in the phone browser and in Node. No dependencies.
(function (root) {
  "use strict";

  // ---------- FFT (in-place radix-2, copied from Desk Band's core.js) ----------
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2;
          const xr = re[b] * cr - im[b] * ci;
          const xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
          const ncr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }

  // ---------- Microphone features ----------
  // Frames of 1024 samples every 512 (about 21 ms long, every 11 ms at 48 kHz). Per frame:
  //   rms     whole-frame level, dBFS
  //   band    level in 50-1000 Hz, where blowing on a mic is strongest, dB
  //   flat    spectral flatness over 100-4000 Hz: near 0 for tones (voice, flute), higher for hiss (breath)
  //   period  how strongly the frame repeats itself at a voice-like pitch (80-500 Hz): high for voice and tones
  const N = 1024, HOP = 512;
  class AudioFeatures {
    constructor(sampleRate) {
      this.sr = sampleRate;
      this.ring = new Float32Array(N); this.w = 0; this.fill = 0; this.since = 0; this.buf = new Float32Array(N);
      this.win = new Float32Array(N); let w2 = 0;
      for (let i = 0; i < N; i++) { this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)); w2 += this.win[i] ** 2; }
      this.w2 = w2;
      this.re = new Float64Array(N); this.im = new Float64Array(N);
      const bin = (hz) => Math.max(1, Math.round((hz * N) / sampleRate));
      this.band = [bin(50), bin(1000)]; this.flatBand = [bin(100), bin(4000)];
      this.hopMs = (HOP / sampleRate) * 1000;
    }
    // block: Float32Array of new samples; tMs: time of the block's last sample; onFrame(features)
    push(block, tMs, onFrame) {
      for (let i = 0; i < block.length; i++) {
        this.ring[this.w] = block[i]; this.w = (this.w + 1) % N;
        if (this.fill < N) this.fill++;
        if (this.fill === N && ++this.since >= HOP) {
          this.since = 0;
          this.buf.set(this.ring.subarray(this.w), 0); this.buf.set(this.ring.subarray(0, this.w), N - this.w); // oldest first
          const f = this.frame();
          f.t = tMs - ((block.length - 1 - i) / this.sr) * 1000;
          onFrame(f);
        }
      }
    }
    frame() {
      const x = this.buf, re = this.re, im = this.im;
      let ms = 0;
      for (let i = 0; i < N; i++) { ms += x[i] * x[i]; re[i] = x[i] * this.win[i]; im[i] = 0; }
      fft(re, im);
      const p = (k) => re[k] * re[k] + im[k] * im[k];
      let bandP = 0;
      for (let k = this.band[0]; k <= this.band[1]; k++) bandP += p(k);
      let lsum = 0, sum = 0, cnt = 0;
      for (let k = this.flatBand[0]; k <= this.flatBand[1]; k++) { const v = p(k) + 1e-20; lsum += Math.log(v); sum += v; cnt++; }
      return {
        rms: 10 * Math.log10(ms / N + 1e-12),
        band: 10 * Math.log10((2 * bandP) / (N * this.w2) + 1e-12),
        flat: Math.exp(lsum / cnt) / (sum / cnt),
        period: periodicity(x, this.sr),
      };
    }
  }

  // Highest normalised autocorrelation for pitches 80-500 Hz, on a 2x-decimated copy to keep it cheap
  function periodicity(x, sr) {
    const n = x.length >> 1, y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = 0.5 * (x[2 * i] + x[2 * i + 1]);
    const r = sr / 2, lo = Math.floor(r / 500), hi = Math.min(n - 64, Math.ceil(r / 80));
    let best = 0;
    for (let lag = lo; lag <= hi; lag++) {
      let xy = 0, xx = 0, yy = 0;
      for (let i = 0; i + lag < n; i++) { const a = y[i], b = y[i + lag]; xy += a * b; xx += a * a; yy += b * b; }
      const c = xy / Math.sqrt(xx * yy + 1e-20);
      if (c > best) best = c;
    }
    return best;
  }

  // ---------- Calibration ----------
  // quiet: band dB values from the quiet window; breath: from the breath window.
  // -> { quietDb, breathDb, span, ok }
  function calibrate(quiet, breath, cfg) {
    const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };
    const quietDb = pct(quiet, 0.5), breathDb = pct(breath, cfg.CAL_BREATH_PCTL);
    const span = quietDb == null || breathDb == null ? 0 : breathDb - quietDb;
    return { quietDb, breathDb, span, ok: span >= cfg.CAL_MIN_SPAN_DB };
  }

  // ---------- Breath meter ----------
  // level = band loudness above the calibrated quiet level, scaled so the calibrated breath reads 1, smoothed.
  // Voice-like frames (desk-band's periodicity test, with a frame vote) read as 0, so talking doesn't count.
  // out = level above OUT_THRESHOLD for longer than OUT_HOLD_MS (released below OUT_THRESHOLD * OUT_RELEASE).
  class BreathMeter {
    constructor(cal, cfg) {
      this.cal = cal; this.c = cfg;
      this.level = 0; this.out = false; this.voice = false; this.t = null; this.aboveSince = null; this.votes = []; this.voiceAt = null;
    }
    // f: features from AudioFeatures -> { level, out, voice, raw }
    push(f) {
      const c = this.c, cal = this.cal;
      const dt = this.t === null ? 0 : Math.max(0, f.t - this.t); this.t = f.t;
      this.votes.push(f.period > c.VOICE_PERIOD_MAX ? 1 : 0); if (this.votes.length > c.VOICE_VOTE_K) this.votes.shift();
      if (this.votes.reduce((a, b) => a + b, 0) >= c.VOICE_VOTE_M) this.voiceAt = f.t;
      this.voice = this.voiceAt != null && f.t - this.voiceAt < c.VOICE_HOLD_MS;
      const lo = cal.quietDb + c.FLOOR_MARGIN_DB, hi = Math.max(lo + 1, cal.breathDb);
      const raw = Math.max(0, Math.min(1, (f.band - lo) / (hi - lo)));
      const reject = c.REJECT_VOICE && this.voice;
      const target = reject ? 0 : raw;
      const tau = reject ? c.ATTACK_MS : target > this.level ? c.ATTACK_MS : c.RELEASE_MS;   // voice: drop fast
      this.level += (target - this.level) * (dt ? 1 - Math.exp(-dt / tau) : 1);
      if (this.out) {
        if (this.level < c.OUT_THRESHOLD * c.OUT_RELEASE) { this.out = false; this.aboveSince = null; }
      } else if (this.level > c.OUT_THRESHOLD) {
        if (this.aboveSince === null) this.aboveSince = f.t;
        if (f.t - this.aboveSince > c.OUT_HOLD_MS) this.out = true;
      } else this.aboveSince = null;
      return { level: this.level, out: this.out, voice: this.voice, raw };
    }
  }

  const api = { fft, AudioFeatures, periodicity, calibrate, BreathMeter, FRAME: N, HOP };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Breath = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
