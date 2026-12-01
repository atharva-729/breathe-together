// Motion probe, phone side (index.html?r=ROOM&m=probe). No microphone.
// Streams raw motion samples (accelerometer incl. gravity + gyroscope) to the laptop ~10 batches a second, and draws
// its own live breathing trace so the person can see whether their breaths show up.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const link = new PhoneLink("probe");
  const bm = new Motion.BreathMotion();
  const ptsG = [], ptsY = [];
  let started = false, batch = [], interval = null, nSamples = 0, lastRateT = performance.now(), rate = 0, hasGyro = false;
  window.__probe = { link, bm };

  $("name").value = link.name || "";
  $("name").addEventListener("input", () => { link.name = $("name").value.trim().slice(0, 24); try { localStorage.setItem("bt.name", link.name); } catch {} });

  const r = (v, k) => (v == null ? null : Math.round(v * k) / k);
  function onMotion(e) {
    const a = e.accelerationIncludingGravity, w = e.rotationRate;
    if (!a || a.x == null) return;
    const t = performance.now();
    interval = e.interval != null && e.interval < 1 ? e.interval * 1000 : e.interval;   // iOS gives seconds, others ms
    const rot = w && w.alpha != null ? [w.alpha, w.beta, w.gamma] : null;
    if (rot) hasGyro = true;
    const out = bm.push(t, [a.x, a.y, a.z], rot);
    ptsG.push([t, out.grav]); ptsY.push([t, out.gyro]);
    while (ptsG.length && ptsG[0][0] < t - 32000) { ptsG.shift(); ptsY.shift(); }
    // raw sample: phone time (ms), acc x y z (m/s²), rotation alpha beta gamma (deg/s)
    batch.push([Math.round(t), r(a.x, 1e4), r(a.y, 1e4), r(a.z, 1e4), rot && r(rot[0], 1e3), rot && r(rot[1], 1e3), rot && r(rot[2], 1e3)]);
    nSamples++;
  }

  $("start").addEventListener("click", async () => {
    try {
      if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
        const p = await DeviceMotionEvent.requestPermission();
        if (p !== "granted") { alert("Motion access was not allowed. Reload the page and allow it."); return; }
      }
    } catch (err) { alert("Could not ask for motion access: " + err.message); return; }
    window.addEventListener("devicemotion", onMotion);
    try { if ("wakeLock" in navigator) await navigator.wakeLock.request("screen"); } catch {}
    started = true;
    $("intro").classList.add("hidden"); $("main").classList.remove("hidden");
    setTimeout(() => { if (!nSamples) $("info").textContent = "No motion readings yet. On iPhone: allow Motion & Orientation access; reload and tap Start again."; }, 2000);
  });

  // send a batch ~10 times a second; tell the laptop what this phone is every few seconds
  setInterval(() => {
    if (!batch.length) return;
    link.send({ t: "m", s: batch, iv: interval, rt: link.rtt });
    batch = [];
  }, 100);
  const info = () => link.send({ t: "info", ua: navigator.userAgent, iv: interval, gyro: hasGyro, started });
  setInterval(info, 3000);

  // guide cue from the laptop (same messages as the session)
  let phase = { ph: "idle", endAt: 0 };
  link.onmsg = (m) => { if (m.t === "hello" && m.ph) phase = { ph: m.ph, endAt: performance.now() + (m.left || 0), cyc: m.cyc, of: m.of }; };

  function draw() {
    const s = link.status();
    $("link").className = "link " + s.state; $("linkTxt").textContent = s.text;
    const now = performance.now();
    if (now - lastRateT > 1000) { rate = Math.round((nSamples * 1000) / (now - lastRateT)); nSamples = 0; lastRateT = now; }
    const live = phase.ph === "in" || phase.ph === "out";
    document.body.classList.toggle("ph-in", phase.ph === "in"); document.body.classList.toggle("ph-out", phase.ph === "out");
    $("cueWord").textContent = phase.ph === "in" ? "Breathe in" : phase.ph === "out" ? "Breathe out" : "Breathe normally";
    $("cueCount").innerHTML = live ? Math.ceil(Math.max(0, phase.endAt - now) / 1000) : "&nbsp;";
    if (started) {
      plotStrips($("cv"), [{ label: "gravity (tilt)", color: "#5aa8ff", pts: ptsG }, { label: hasGyro ? "gyroscope" : "gyroscope: none on this phone", color: "#ff9a5a", pts: ptsY }], { now, winMs: 30000 });
      $("stats").textContent = `${rate} samples/s · ${hasGyro ? "gyro on" : "no gyro"}` + (interval ? ` · interval ${Math.round(interval)} ms` : "");
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
})();
