// Phone page for the mic-based breathing session (the original design). Loaded by index.html in ?r=ROOM&m=session.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const C = window.CONFIG, B = window.Breath;
  const q = new URLSearchParams(location.search);
  const link = new PhoneLink("breath");
  window.__link = link;   // for tests

  // state codes sent to the host (numbers only): 0 joined, 1 setting up, 2 ready, 3 mic off
  let st = 0, mic = null, feats = null, meter = null, cal = null, calibrating = false;
  let lastAudioMs = 0, fixing = false, lastFrame = null;
  const r = { level: 0, out: false, voice: false };

  // ---- name ----
  $("name").value = link.name || "";
  $("name").addEventListener("input", () => {
    link.name = $("name").value.trim().slice(0, 24);
    try { localStorage.setItem("bt.name", link.name); } catch {}
  });

  // ---- mic (same pipeline as desk-band's flute: raw mic, no echo cancel / noise suppression / auto gain) ----
  async function startMic() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" });
    await ctx.resume();
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(256, 1, 1);
    feats = new B.AudioFeatures(ctx.sampleRate, C);
    lastAudioMs = performance.now();
    proc.onaudioprocess = (e) => {
      lastAudioMs = performance.now();
      feats.push(e.inputBuffer.getChannelData(0), performance.now(), onFrame);
    };
    src.connect(proc); proc.connect(ctx.destination);   // output stays silent
    mic = { stream, ctx, src, proc, label: stream.getAudioTracks()[0].label || "mic" };
  }
  const calFrames = { on: null, list: [] };
  function onFrame(f) {
    lastFrame = f;
    if (calFrames.on) calFrames.list.push({ band: f.band, spec: f.spec });
    if (meter) Object.assign(r, meter.push(f));
  }
  // The iPhone mic sometimes goes silent (screen lock, app switch). Spot it, say so, restart from a tap. (from desk-band)
  const micOK = () => !!mic && mic.ctx.state === "running" && performance.now() - lastAudioMs < 700 &&
    mic.stream.getAudioTracks().every((t) => t.readyState === "live");
  function micHealth() {
    const ok = !mic || micOK();
    $("micWarn").classList.toggle("hidden", ok);
    if (!ok && mic.ctx.state !== "running" && !fixing) mic.ctx.resume().catch(() => {});
    return ok;
  }
  async function fixMic() {
    if (fixing || !mic || micOK()) return;
    fixing = true;
    try {
      await mic.ctx.resume();
      await new Promise((res) => setTimeout(res, 400));
      if (!micOK()) { mic.stream.getTracks().forEach((t) => t.stop()); try { await mic.ctx.close(); } catch {} await startMic(); }
    } catch (err) { $("info").textContent = "Mic could not restart: " + err.message + ". Reload the page."; }
    finally { fixing = false; micHealth(); }
  }
  document.addEventListener("click", fixMic, true);

  $("start").addEventListener("click", async () => {
    $("start").disabled = true;
    try { await startMic(); } catch (err) {
      $("start").disabled = false;
      alert("Could not start the microphone: " + err.message + "\n\nAllow the microphone for this page and try again.");
      return;
    }
    try { if ("wakeLock" in navigator) await navigator.wakeLock.request("screen"); } catch {}
    $("intro").classList.add("hidden"); $("main").classList.remove("hidden");
    $("info").textContent = `${mic.label} · ${(mic.ctx.sampleRate / 1000).toFixed(1)} kHz`;
    calibrate();
  });
  if (q.has("auto")) setTimeout(() => $("start").click(), 300);   // tests only (fake mic, no tap needed)

  // ---- sensitivity (testing): log slider, middle = 1x as calibrated ----
  const posToSens = (v) => C.SENS_MIN * Math.pow(C.SENS_MAX / C.SENS_MIN, v / 100);
  const sensToPos = (x) => (100 * Math.log(x / C.SENS_MIN)) / Math.log(C.SENS_MAX / C.SENS_MIN);
  let sens = 1;
  try { sens = +localStorage.getItem("bt.sens") || 1; } catch {}
  function setSens(x) {
    sens = Math.max(C.SENS_MIN, Math.min(C.SENS_MAX, x));
    if (meter) meter.sens = sens;
    $("sens").value = sensToPos(sens).toFixed(0);
    $("sensVal").textContent = sens.toFixed(2) + "×";
    try { localStorage.setItem("bt.sens", sens); } catch {}
  }
  $("sens").addEventListener("input", () => setSens(posToSens(+$("sens").value)));
  $("sensReset").addEventListener("click", () => setSens(1));
  setSens(sens);

  // ---- calibration: breathe in (measures the quiet level), then one gentle breath out ----
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  async function window_(prompt, hint, secs, collect) {
    $("ovPrompt").textContent = prompt; $("ovHint").textContent = hint;
    calFrames.list = []; calFrames.on = collect;
    const t0 = performance.now(), ms = secs * 1000;
    while (performance.now() - t0 < ms) {
      $("ovBarFill").style.width = (((performance.now() - t0) / ms) * 100).toFixed(0) + "%";
      await sleep(30);
    }
    calFrames.on = null;
    return calFrames.list.slice();
  }
  async function calibrate() {
    if (calibrating) return;
    calibrating = true; st = 1;
    $("overlay").classList.remove("hidden"); $("ovFail").classList.add("hidden"); $("ovBarFill").style.background = "";
    $("ovBarFill").style.background = "var(--in)";
    const quiet = await window_("Breathe in…", "Slowly, through your nose. Phone a hand-span from your mouth.", C.CAL_IN_S, true);
    $("ovBarFill").style.background = "var(--out)";
    const breath = await window_("Now breathe out gently", "Slow and steady towards the phone, like fogging a mirror.", C.CAL_BREATH_S, true);
    $("ovBarFill").style.background = "";
    const c = B.calibrate(quiet, breath, C);
    calibrating = false;
    if (!c.ok) {
      st = 0;
      $("ovPrompt").textContent = "Didn't hear that breath";
      $("ovHint").textContent = c.why === "quiet"
        ? `It was only ${c.span.toFixed(1)} dB above the room while breathing in (need ${C.CAL_MIN_SPAN_DB}). Hold the phone a little closer, bottom edge towards your mouth, and try again.`
        : `The breath was too short to learn what it sounds like. Breathe out steadily for the whole 3 seconds.`;
      $("ovFail").classList.remove("hidden");
      return;
    }
    cal = c; meter = new B.BreathMeter(cal, C); meter.sens = sens; st = 2;
    $("info").textContent = `${mic.label} · ${(mic.ctx.sampleRate / 1000).toFixed(1)} kHz · quiet ${c.quietDb.toFixed(1)} dB, breath ${c.breathDb.toFixed(1)} dB (+${c.span.toFixed(1)}) · breath sound learned from ${c.nPrint} frames, self-match ${c.simRef.toFixed(2)}`;
    $("overlay").classList.add("hidden");
  }
  $("ovRetry").addEventListener("click", calibrate);
  $("recal").addEventListener("click", calibrate);

  // ---- stream to the host: two numbers, SEND_HZ times a second ----
  const send = () => {
    const ok = micOK();
    const code = !mic ? 0 : !ok ? 3 : st;
    const live = code === 2 && !calibrating;
    link.send({ t: "s", lv: live ? Math.round(r.level * 100) / 100 : 0, o: live && r.out ? 1 : 0, st: code, rt: link.rtt });
  };
  setInterval(send, 1000 / C.SEND_HZ);

  // ---- phase cues from the host ----
  let phase = { ph: "idle", endAt: 0, cyc: 0, of: 0 };
  link.onmsg = (m) => {
    if (m.t === "hello" && m.ph) {
      phase = { ph: m.ph, endAt: performance.now() + (m.left || 0), cyc: m.cyc || 0, of: m.of || 0 };
      if (m.ph === "in" || m.ph === "out") $("resultCard").classList.add("hidden");
    }
    if (m.t === "result") {
      $("resultCard").classList.remove("hidden");
      $("resultNum").textContent = m.sync;
      $("resultTxt").textContent = `${m.done} of ${m.of} cycles completed · group score ${m.group}`;
    }
  };

  function draw() {
    const ok = micHealth();
    const s = link.status();
    $("link").className = "link " + s.state; $("linkTxt").textContent = s.text;
    const live = phase.ph === "in" || phase.ph === "out";
    document.body.classList.toggle("ph-in", phase.ph === "in");
    document.body.classList.toggle("ph-out", phase.ph === "out");
    $("cue").classList.toggle("idle", !live);
    const left = Math.max(0, phase.endAt - performance.now());
    $("cueWord").textContent = phase.ph === "in" ? "Breathe in" : phase.ph === "out" ? "Breathe out" : phase.ph === "done" ? "Session over" : "Waiting for the host";
    $("cueCount").innerHTML = live ? Math.ceil(left / 1000) : "&nbsp;";
    $("cueCyc").textContent = live ? `Cycle ${phase.cyc} of ${phase.of}` + (phase.ph === "in" ? " · silent, through your nose" : " · gently towards the phone")
      : phase.ph === "done" ? "Look at the big screen for the group score." : "The session starts when the host presses Begin.";
    $("meterFill").style.width = (r.level * 100).toFixed(0) + "%";
    $("thr").style.left = (C.OUT_THRESHOLD * 100) + "%";
    $("meter").classList.toggle("isout", r.out);
    $("breathTxt").textContent = !ok ? "mic off" : !meter ? "setting up…" : r.voice && C.REJECT_VOICE ? "sounds like talking: not counted"
      : r.out ? "breathing out ✓" : "quiet";
    $("dbTxt").textContent = meter && r.above != null ? `loudness ${r.above >= 0 ? "+" : ""}${r.above.toFixed(0)} dB over the room (your setup breath: +${cal.span.toFixed(0)})` : "";
    const showMatch = meter && r.loud > 0.05;   // only meaningful when there's some sound
    $("matchVal").textContent = showMatch ? Math.round(r.match * 100) + "%" : "–";
    $("matchFill").style.width = showMatch ? (r.match * 100).toFixed(0) + "%" : "0%";
    if (meter && r.loud > 0.3 && r.match < 0.3 && !r.voice) $("breathTxt").textContent = "loud, but doesn't sound like your breath: not counted";
  }
  setInterval(draw, 50);
  setInterval(() => { const s = link.status(); $("link").className = "link " + s.state; $("linkTxt").textContent = s.text; }, 500);
  window.__phone = { r, get cal() { return cal; }, get st() { return st; }, get phase() { return phase; } };   // for tests
})();
