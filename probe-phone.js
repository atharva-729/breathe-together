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
  let ref = null;
  try { ref = JSON.parse(localStorage.getItem("bt.upright") || "null"); } catch {}
  const posture = new Motion.Posture(CONFIG, ref);
  let po = null, audio = null, flashUntil = 0;
  window.__probe = { link, bm, posture };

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
    po = posture.push(t, [a.x, a.y, a.z]);
    if (po.ping) ping();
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
    try { audio = new (window.AudioContext || window.webkitAudioContext)(); await audio.resume(); } catch {}   // for the posture chime (needs this tap)
    started = true;
    $("intro").classList.add("hidden"); $("main").classList.remove("hidden");
    setTimeout(() => { if (!nSamples) $("info").textContent = "No motion readings yet. On iPhone: allow Motion & Orientation access; reload and tap Start again."; }, 2000);
  });

  // send a batch ~10 times a second; tell the laptop what this phone is every few seconds
  setInterval(() => {
    if (!batch.length) return;
    // po: posture [tilt, back, side (deg), upright 1/0, warned 1/0]
    link.send({ t: "m", s: batch, iv: interval, rt: link.rtt, po: po && [Math.round(po.tilt), Math.round(po.back), Math.round(po.side), po.ok ? 1 : 0, po.warn ? 1 : 0] });
    batch = [];
  }, 100);
  const info = () => link.send({ t: "info", ua: navigator.userAgent, iv: interval, gyro: hasGyro, started, upright: posture.ref });

  // ---------- posture ----------
  // ping: a soft two-note chime, a vibration where the phone allows it (not iPhone), and a red flash
  function ping() {
    try { if (navigator.vibrate) navigator.vibrate([120, 80, 120]); } catch {}
    if (audio && audio.state === "running") {
      const t = audio.currentTime;
      [[660, 0], [880, 0.18]].forEach(([f, d]) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = f; g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.25, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.5);
        o.connect(g); g.connect(audio.destination); o.start(t + d); o.stop(t + d + 0.55);
      });
    }
    flashUntil = performance.now() + 1600;   // draw() keeps the "flash" class on until then
  }
  $("setUpright").addEventListener("click", () => {
    const r = posture.setUpright();
    try { localStorage.setItem("bt.upright", JSON.stringify(r)); } catch {}
    info();
  });
  $("clearUpright").addEventListener("click", () => { posture.clearUpright(); try { localStorage.removeItem("bt.upright"); } catch {} info(); });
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
    if (po) {
      const guided = phase.ph === "in" || phase.ph === "out";
      $("posture").className = "card posture " + (po.ok ? "ok" : po.warn ? "warn" : "off") + (performance.now() < flashUntil ? " flash" : "");
      $("poWord").textContent = po.ok ? "Sitting upright ✓" : (guided && po.warn ? "Sit upright first. " : "") + Motion.postureText(po);
      $("poDetail").textContent = `${Math.round(po.tilt)}° from upright (limit ${CONFIG.POSTURE_MAX_TILT_DEG}°)` + (po.ok ? "" : ` · off for ${Math.floor(po.badS)} s`) +
        (posture.ref ? " · using your saved upright" : " · upright = phone vertical");
      $("clearUpright").classList.toggle("hidden", !posture.ref);
    }
    if (started) {
      plotStrips($("cv"), [{ label: "gravity (tilt)", color: "#5aa8ff", pts: ptsG }, { label: hasGyro ? "gyroscope" : "gyroscope: none on this phone", color: "#ff9a5a", pts: ptsY }], { now, winMs: 30000 });
      $("stats").textContent = `${rate} samples/s · ${hasGyro ? "gyro on" : "no gyro"}` + (interval ? ` · interval ${Math.round(interval)} ms` : "");
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
})();
