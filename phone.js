// Phone page for the guided session (index.html?r=ROOM). No microphone, no camera.
// The phone rests flat against the upper belly while sitting upright and feels each breath from its tilt.
// Flow: Start (motion access, on a tap) -> sit upright (posture check) -> setup: one guided breath in + out, which
// learns the breathing direction and size -> stream "how full are my lungs" + posture to the laptop.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const C = window.CONFIG, M = window.Motion;
  const q = new URLSearchParams(location.search);
  const link = new PhoneLink("motion");
  const bm = new M.BreathMotion();
  let ref = null;
  try { ref = JSON.parse(localStorage.getItem("bt.upright") || "null"); } catch {}
  const posture = new M.Posture(C, ref);

  // state codes sent to the laptop (numbers only): 0 joined, 1 setting up, 2 ready, 3 no motion readings
  let st = 0, started = false, cal = null, calRun = null, lastMotion = 0, audio = null, flashUntil = 0;
  let dg = [0, 0, 0], b = 0, po = null;
  window.__phone = { get b() { return b; }, get st() { return st; }, get cal() { return cal; }, get po() { return po; }, target: () => target() };

  $("name").value = link.name || "";
  $("name").addEventListener("input", () => { link.name = $("name").value.trim().slice(0, 24); try { localStorage.setItem("bt.name", link.name); } catch {} });

  // ---------- motion ----------
  function onMotion(e) {
    const a = e.accelerationIncludingGravity, w = e.rotationRate;
    if (!a || a.x == null) return;
    const t = performance.now(); lastMotion = t;
    const acc = [a.x, a.y, a.z];
    const out = bm.push(t, acc, w && w.alpha != null ? [w.alpha, w.beta, w.gamma] : null);
    dg = out.dg;
    po = posture.push(t, acc);
    if (po.ping) ping();
    if (calRun) calRun.samples.push({ dg: dg.slice(), g: calRun.g });
    if (cal) b = Math.max(-C.BREATH_CLAMP, Math.min(C.BREATH_CLAMP, (dg[0] * cal.axis[0] + dg[1] * cal.axis[1] + dg[2] * cal.axis[2]) / cal.amp));
  }
  const motionOK = () => performance.now() - lastMotion < 1000;

  $("start").addEventListener("click", async () => {
    try {
      if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
        const p = await DeviceMotionEvent.requestPermission();
        if (p !== "granted") { alert("Motion access was not allowed. Reload the page and allow it."); return; }
      }
    } catch (err) { alert("Could not ask for motion access: " + err.message); return; }
    window.addEventListener("devicemotion", onMotion);
    try { audio = new (window.AudioContext || window.webkitAudioContext)(); await audio.resume(); } catch {}   // posture chime (needs this tap)
    try { if ("wakeLock" in navigator) await navigator.wakeLock.request("screen"); } catch {}
    started = true;
    $("intro").classList.add("hidden"); $("postureBox").classList.remove("hidden"); $("postureStep").classList.remove("hidden");
    setTimeout(() => { if (!lastMotion) $("poDetail").textContent = "No motion readings. On iPhone: allow Motion & Orientation access; reload and tap Start again."; }, 2000);
  });
  if (q.has("auto")) setTimeout(() => $("start").click(), 300);   // tests only

  // ---------- posture ----------
  function ping() {   // soft two-note chime, vibration where allowed (not iPhone), red flash
    try { if (navigator.vibrate) navigator.vibrate([120, 80, 120]); } catch {}
    if (audio && audio.state === "running") {
      const t = audio.currentTime;
      [[660, 0], [880, 0.18]].forEach(([f, d]) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = f; g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.25, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.5);
        o.connect(g); g.connect(audio.destination); o.start(t + d); o.stop(t + d + 0.55);
      });
    }
    flashUntil = performance.now() + 1600;
  }
  $("setUpright").addEventListener("click", () => { const r = posture.setUpright(); try { localStorage.setItem("bt.upright", JSON.stringify(r)); } catch {} });
  $("clearUpright").addEventListener("click", () => { posture.clearUpright(); try { localStorage.removeItem("bt.upright"); } catch {} });

  // ---------- setup: one guided breath (IN_S in, OUT_S out) ----------
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  async function setup() {
    if (calRun) return;
    st = 1; cal = null;
    $("overlay").classList.remove("hidden"); $("ovFail").classList.add("hidden");
    calRun = { samples: [], g: 0.5 };
    $("ovPrompt").textContent = "Get ready"; $("ovHint").textContent = "Phone flat on your upper belly, sitting upright. Breathe out a little."; $("ovBarFill").style.width = "0%";
    await sleep(2000);
    calRun.samples = [];
    for (const [ph, secs, word, hint, color] of [["in", C.IN_S, "Breathe in slowly…", "Let your belly push the phone out.", "var(--in)"],
                                                  ["out", C.OUT_S, "Breathe out slowly…", "Let your belly fall back.", "var(--out)"]]) {
      $("ovPrompt").textContent = word; $("ovHint").textContent = hint; $("ovBarFill").style.background = color;
      const t0 = performance.now(), ms = secs * 1000;
      while (performance.now() - t0 < ms) {
        const w = (performance.now() - t0) / ms;
        calRun.g = M.guideFull(ph, w); calRun.ph = ph; calRun.w = w;
        $("ovBarFill").style.width = (w * 100).toFixed(0) + "%";
        await sleep(30);
      }
    }
    const c = M.calibrateBreath(calRun.samples, C);
    calRun = null;
    if (!c.ok) {
      st = 0;
      $("ovPrompt").textContent = c.why === "still" ? "Couldn't feel that breath" : "That breath didn't follow the cue";
      $("ovHint").textContent = c.why === "still"
        ? `The phone only tipped ${c.swing.toFixed(2)}° (need ${C.CAL_MIN_SWING_DEG}°). Press it flat against your upper belly and breathe into your belly, then try again.`
        : "Breathe in while it says in, and out while it says out. Try again.";
      $("ovFail").classList.remove("hidden");
      return;
    }
    cal = c; st = 2;
    $("info").textContent = `Setup: your breath tips the phone ${c.swing.toFixed(1)}° · followed the cue ${Math.round(c.corr * 100)}%`;
    $("overlay").classList.add("hidden"); $("postureStep").classList.add("hidden"); $("main").classList.remove("hidden");
  }
  $("ready").addEventListener("click", setup);
  $("ovRetry").addEventListener("click", () => { calRun = null; setup(); });
  $("recal").addEventListener("click", setup);

  // ---------- stream to the laptop: a few numbers, SEND_HZ times a second ----------
  setInterval(() => {
    const code = !started ? 0 : !motionOK() ? 3 : st;
    link.send({ t: "s", b: code === 2 ? Math.round(b * 100) / 100 : 0, st: code, rt: link.rtt,
      po: po ? [po.ok ? 1 : 0, po.warn ? 1 : 0, Math.round(po.tilt)] : null });
  }, 1000 / C.SEND_HZ);

  // ---------- cues from the laptop ----------
  let phase = { ph: "idle", endAt: 0, cyc: 0, of: 0 };
  link.onmsg = (m) => {
    if (m.t === "hello" && m.ph) {
      phase = { ph: m.ph, endAt: performance.now() + (m.left || 0), cyc: m.cyc || 0, of: m.of || 0, len: m.ph === "in" ? C.IN_S * 1000 : C.OUT_S * 1000 };
      if (m.ph === "in" || m.ph === "out") $("resultCard").classList.add("hidden");
    }
    if (m.t === "result") {
      $("resultCard").classList.remove("hidden");
      $("resultNum").textContent = m.sync == null ? "–" : m.sync;
      $("resultTxt").textContent = `${m.done} of ${m.of} cycles in sync · group score ${m.group}`;
    }
  };
  // what the lungs should be doing right now (setup or session); for tests
  function target() {
    if (calRun && calRun.ph) return calRun.g;
    if (phase.ph === "in" || phase.ph === "out") return M.guideFull(phase.ph, 1 - Math.max(0, phase.endAt - performance.now()) / phase.len);
    return 0.5;
  }

  function draw() {
    const s = link.status();
    $("link").className = "link " + s.state; $("linkTxt").textContent = s.text;
    const live = phase.ph === "in" || phase.ph === "out", now = performance.now();
    document.body.classList.toggle("ph-in", phase.ph === "in"); document.body.classList.toggle("ph-out", phase.ph === "out");
    $("cue").classList.toggle("idle", !live);
    $("cueWord").textContent = phase.ph === "in" ? "Breathe in" : phase.ph === "out" ? "Breathe out" : phase.ph === "done" ? "Session over" : "Waiting for the laptop";
    $("cueCount").innerHTML = live ? Math.ceil(Math.max(0, phase.endAt - now) / 1000) : "&nbsp;";
    $("cueCyc").textContent = live ? `Cycle ${phase.cyc} of ${phase.of}` : phase.ph === "done" ? "Look at the big screen for the group score." : "The session starts when the laptop presses Begin.";
    $("fill").style.width = ((0.5 + 0.5 * Math.max(-1, Math.min(1, b))) * 100).toFixed(0) + "%";
    $("breathTxt").textContent = !motionOK() ? "no motion readings: keep this page open and the screen on" : "lungs: empty ← → full";
    if (po) {
      const guided = live && po.warn;
      $("posture").className = "card posture " + (po.ok ? "ok" : po.warn ? "warn" : "off") + (now < flashUntil ? " flash" : "");
      $("poWord").textContent = po.ok ? "Sitting upright ✓" : (guided ? "Sit upright first. " : "") + M.postureText(po);
      $("poDetail").textContent = `${Math.round(po.tilt)}° from upright (limit ${C.POSTURE_MAX_TILT_DEG}°)` + (po.ok ? "" : ` · off for ${Math.floor(po.badS)} s`) +
        (posture.ref ? " · using your saved upright" : "");
      $("clearUpright").classList.toggle("hidden", !posture.ref);
      $("ready").disabled = !po.ok || !!calRun;
      $("ready").textContent = po.ok ? `I'm ready: set up my breath (${C.IN_S + C.OUT_S} s)` : "Sit upright first";
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
})();
