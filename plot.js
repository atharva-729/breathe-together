// Scrolling line plot on a canvas: one horizontal strip per signal, each auto-scaled (scale shown in its corner),
// optional shaded time bands (e.g. the guide's breathe-in / breathe-out windows). Used by the probe pages.
(function (root) {
  "use strict";
  // strips: [{ label, color, pts: [[tMs, value], ...], minRange }]; bands: [[t0, t1, fill], ...]
  function plot(cv, strips, { now, winMs = 30000, bands = [] } = {}) {
    const d = root.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    const g = cv.getContext("2d");
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
    const t0 = now - winMs, X = (t) => ((t - t0) / winMs) * W;
    for (const [a, b, fill] of bands) { if (b < t0) continue; g.fillStyle = fill; g.fillRect(X(Math.max(a, t0)), 0, X(b) - X(Math.max(a, t0)), H); }
    const sh = H / strips.length;
    strips.forEach((s, k) => {
      const y0 = k * sh, pts = s.pts.filter((p) => p[0] >= t0);
      g.strokeStyle = "#262a35"; g.lineWidth = 1; g.beginPath(); g.moveTo(0, y0 + sh / 2); g.lineTo(W, y0 + sh / 2); g.stroke();
      if (k) { g.strokeStyle = "#3a3f4d"; g.beginPath(); g.moveTo(0, y0); g.lineTo(W, y0); g.stroke(); }
      let lo = Infinity, hi = -Infinity;
      for (const p of pts) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
      const mid = pts.length ? (lo + hi) / 2 : 0, half = Math.max((s.minRange || 0.2) / 2, (hi - lo) / 2) * 1.15;
      const Y = (v) => y0 + sh / 2 - ((v - mid) / half) * (sh / 2 - 6);
      g.strokeStyle = s.color; g.lineWidth = 2; g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
      g.stroke();
      g.fillStyle = s.color; g.font = "600 12px -apple-system, system-ui, sans-serif"; g.textBaseline = "top"; g.textAlign = "left";
      g.fillText(s.label, 8, y0 + 6);
      g.fillStyle = "#8b90a3"; g.textAlign = "right";
      g.fillText(pts.length ? `range ${(hi - lo).toFixed(2)}°` : "no data", W - 8, y0 + 6);
    });
  }
  root.plotStrips = plot;
})(typeof window !== "undefined" ? window : globalThis);
