// Motion probe, laptop side (index.html, the default view). Makes a room + QR; each phone that joins gets a live
// trace of its breathing signal (gravity and gyroscope versions, recomputed here from the raw samples). An optional
// 4 s in / 6 s out guide is shown here and on the phones and drawn as bands behind the traces.
// Recordings ("takes") keep every raw sample with timing; Download saves them all as one JSON file.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const R = window.Relay, C = window.CONFIG;
  const COLORS = ["#5aa8ff", "#ff8a5a", "#3dd6a3", "#c792ff", "#ffc23d", "#ff6b9a"];
  const CYC = C.IN_S + C.OUT_S;

  // ---------- room + relay (as in host.js, from desk-band) ----------
  const q = new URLSearchParams(location.search);
  let room = R.cleanRoom(location.hash.slice(1));
  if (!room) { room = R.newRoom(); history.replaceState(null, "", location.search + "#" + room); }
  const T = R.topics(room);
  let client = null, brokerIx = Math.max(0, Math.min(R.BROKERS.length - 1, +q.get("b") || 0));
  function showJoin() {
    const u = new URL("./", location.href);
    u.hash = ""; u.search = `?r=${room}&b=${brokerIx}&m=probe`;
    $("code").textContent = room; $("joinUrl").textContent = u.href;
    try { const qr = qrcode(0, "M"); qr.addData(u.href); qr.make(); $("qr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); }
    catch { $("qr").textContent = "(QR code didn't load: open the address below on the phone)"; }
  }
  showJoin();
  async function connect() {
    $("relayPill").textContent = "connecting…"; $("relayPill").className = "pill";
    try {
      const { client: c, index } = await R.connectAny(brokerIx, {}, (b) => { $("relayPill").textContent = "connecting to " + b.name + "…"; });
      client = c;
      if (index !== brokerIx) { brokerIx = index; showJoin(); }
      c.subscribe(T.phones); c.onmessage = onMessage;
      c.onclose = () => { client = null; $("relayPill").textContent = "relay lost: reconnecting…"; $("relayPill").className = "pill bad"; setTimeout(connect, 1000); };
      $("relayPill").textContent = "relay connected · " + R.BROKERS[brokerIx].name; $("relayPill").className = "pill on";
    } catch { $("relayPill").textContent = "no relay reachable: retrying"; $("relayPill").className = "pill bad"; setTimeout(connect, 3000); }
  }

  // ---------- guide (optional) ----------
  const guide = { on: false, t0: 0 };
  function phaseNow(now = performance.now()) {
    if (!guide.on) return { ph: "idle", left: 0, cyc: 0 };
    const e = (now - guide.t0) / 1000, k = Math.floor(e / CYC), w = e - k * CYC;
    return w < C.IN_S ? { ph: "in", left: (C.IN_S - w) * 1000, cyc: k + 1 } : { ph: "out", left: (CYC - w) * 1000, cyc: k + 1 };
  }
  let lastPh = null;
  function hello() { if (client && client.open) { const p = phaseNow(); client.publish(T.stage, { t: "hello", ph: p.ph, left: Math.round(p.left), cyc: p.cyc, of: 0 }); } }
  setInterval(hello, 1000);
  setInterval(() => {
    const p = phaseNow();
    if (p.ph !== lastPh) { lastPh = p.ph; hello(); if (take) take.phases.push([Math.round(performance.now()), p.ph]); }
  }, 50);
  $("guideBtn").onclick = () => {
    guide.on = !guide.on; guide.t0 = performance.now();
    $("guideBtn").textContent = guide.on ? "Guide on (4 s in / 6 s out): click to stop" : "Start guide (4 s in / 6 s out)";
    $("guideBtn").classList.toggle("on", guide.on);
  };
  // guide bands for the plot: every in/out window that overlaps the last 30 s (laptop time)
  function bands(now) {
    if (!guide.on) return [];
    const out = [], first = Math.max(0, Math.floor((now - 30000 - guide.t0) / (CYC * 1000)));
    for (let k = first; guide.t0 + k * CYC * 1000 < now; k++) {
      const a = guide.t0 + k * CYC * 1000, b = a + C.IN_S * 1000, c = a + CYC * 1000;
      out.push([a, Math.min(b, now), "rgba(90,168,255,.13)"]); if (b < now) out.push([b, Math.min(c, now), "rgba(255,154,90,.13)"]);
    }
    return out;
  }

  // ---------- phones ----------
  const phones = new Map();
  let joined = 0;
  function getPhone(id) {
    let p = phones.get(id); if (p) return p;
    joined++;
    p = { id, num: joined, color: COLORS[(joined - 1) % COLORS.length], bm: new Motion.BreathMotion(), ptsG: [], ptsY: [], offset: null,
          last: null, info: null, seen: 0, rx: 0, rate: 0, rateT: performance.now() };
    p.el = document.createElement("div"); p.el.className = "pcard"; p.el.style.setProperty("--c", p.color);
    p.el.innerHTML = `<div class="ph"><b class="nm"></b><span class="po"></span><span class="meta"></span></div><canvas></canvas>`;
    p.cv = p.el.querySelector("canvas");
    $("phones").appendChild(p.el); phones.set(id, p); $("empty").style.display = "none";
    return p;
  }
  function onMessage(topic, s) {
    const id = topic.slice(topic.lastIndexOf("/") + 1);
    let m; try { m = JSON.parse(s); } catch { return; }
    if (m.t === "ping") { if (client) client.publish(T.to(id), { t: "pong", ts: m.ts }); return; }
    if (m.t === "bye") { const p = phones.get(id); if (p) p.seen = 0; return; }
    if (m.i !== "probe") return;
    const p = getPhone(id), now = performance.now();
    p.seen = now; p.last = m;
    if (m.t === "info") { p.info = { ua: m.ua, iv: m.iv, gyro: m.gyro, upright: m.upright || null }; if (take) (take.phones[id] = take.phones[id] || newTakePhone(p)).info = p.info; return; }
    if (m.t !== "m" || !m.s || !m.s.length) return;
    // phone time -> laptop time: smallest (arrival - phone send) seen, i.e. clock offset + fastest delivery
    const lastT = m.s[m.s.length - 1][0], off = now - lastT;
    p.offset = p.offset === null ? off : Math.min(p.offset + 0.02, off);   // creeps up slowly in case clocks drift
    const lag = m.rt ? m.rt / 2 : 0;
    for (const x of m.s) {
      const out = p.bm.push(x[0], [x[1], x[2], x[3]], x[4] == null ? null : [x[4], x[5], x[6]]);
      const tl = x[0] + p.offset - lag;   // when it happened, on the laptop's clock (roughly)
      p.ptsG.push([tl, out.grav]); p.ptsY.push([tl, out.gyro]);
    }
    while (p.ptsG.length && p.ptsG[0][0] < now - 32000) { p.ptsG.shift(); p.ptsY.shift(); }
    p.rx += m.s.length;
    if (m.po) { p.po = m.po; if (m.po[4] && !p.wasWarn) p.warnings = (p.warnings || 0) + 1; p.wasWarn = !!m.po[4]; }
    if (take) {
      const tp = (take.phones[id] = take.phones[id] || newTakePhone(p));
      tp.name = m.n || tp.name;
      tp.batches.push([Math.round(now), m.rt == null ? null : m.rt, m.s, m.po || null]);
    }
  }

  // ---------- recording ----------
  let take = null;
  const takes = [];
  const newTakePhone = (p) => ({ name: (p.last && p.last.n) || `Phone ${p.num}`, info: p.info, batches: [] });
  $("recBtn").onclick = () => {
    if (take) {   // stop
      take.endLaptopMs = Math.round(performance.now()); take.durationS = Math.round((take.endLaptopMs - take.startLaptopMs) / 100) / 10;
      takes.push(take); take = null;
    } else {
      take = { label: $("label").value.trim() || `take ${takes.length + 1}`, startedAt: new Date().toISOString(),
               startLaptopMs: Math.round(performance.now()), guide: guide.on ? { inS: C.IN_S, outS: C.OUT_S, t0LaptopMs: Math.round(guide.t0) } : null,
               phases: guide.on ? [[Math.round(performance.now()), phaseNow().ph]] : [], phones: {} };
    }
    showTakes();
  };
  document.querySelectorAll("[data-label]").forEach((b) => (b.onclick = () => { $("label").value = b.dataset.label; }));
  function showTakes() {
    $("recBtn").textContent = take ? "Stop recording" : "Record a take";
    $("recBtn").classList.toggle("rec", !!take);
    $("takes").innerHTML = takes.map((t, i) => {
      const n = Object.values(t.phones).reduce((a, p) => a + p.batches.reduce((b, x) => b + x[2].length, 0), 0);
      return `<li>${i + 1}. ${esc(t.label)} · ${t.durationS} s · ${Object.keys(t.phones).length} phone(s) · ${n} samples${t.guide ? " · guided" : ""}</li>`;
    }).join("") || `<li class="dim">No takes yet.</li>`;
    $("dlBtn").disabled = !takes.length && !take;
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  $("dlBtn").onclick = () => {
    if (take) $("recBtn").onclick();   // finish the take in progress first
    const data = {
      what: "Breathe Together motion probe: raw phone motion while breathing",
      format: { sample: "[phoneMs, accX, accY, accZ (m/s², incl. gravity), rotAlpha, rotBeta, rotGamma (deg/s)]",
                batch: "[laptopArrivalMs, roundTripMs, samples[], posture [tiltDeg, backDeg (+ = leaning back), sideDeg, upright 1/0, warned 1/0]]",
                posture: { maxTiltDeg: C.POSTURE_MAX_TILT_DEG, warnAfterS: C.POSTURE_WARN_S }, phases: "[laptopMs, 'in'|'out'|'idle']" },
      motion: { lpS: C.MOTION_LP_S, levelS: C.MOTION_LEVEL_S, trendS: C.MOTION_TREND_S, snapDeg: C.MOTION_SNAP_DEG, axisWinS: C.MOTION_AXIS_WIN_S }, savedAt: new Date().toISOString(), takes,
    };
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `breath-probe-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  showTakes();

  // ---------- drawing ----------
  function draw() {
    const now = performance.now(), p0 = phaseNow(now);
    $("cue").textContent = p0.ph === "in" ? `Breathe in ${Math.ceil(p0.left / 1000)}` : p0.ph === "out" ? `Breathe out ${Math.ceil(p0.left / 1000)}` : "";
    $("cue").className = "cue " + p0.ph;
    $("recInfo").textContent = take ? `Recording "${take.label}": ${((now - take.startLaptopMs) / 1000).toFixed(0)} s` : "";
    const b = bands(now);
    for (const p of phones.values()) {
      if (now - p.rateT > 1000) { p.rate = Math.round((p.rx * 1000) / (now - p.rateT)); p.rx = 0; p.rateT = now; }
      p.el.querySelector(".nm").textContent = (p.last && p.last.n) || `Phone ${p.num}`;
      const stale = now - p.seen > 2000;
      p.el.classList.toggle("stale", stale);
      p.el.querySelector(".meta").textContent = stale ? "not sending" : `${p.rate} samples/s` + (p.info ? (p.info.gyro ? " · gyro" : " · no gyro") : "") +
        (p.last && p.last.rt ? ` · lag ≈ ${Math.round(p.last.rt / 2)} ms` : "");
      const po = p.po, pe = p.el.querySelector(".po");
      if (po && !stale) {
        pe.className = "po " + (po[3] ? "ok" : po[4] ? "warn" : "off");
        pe.textContent = (po[3] ? `upright ✓ (${po[0]}°)` : Motion.postureText({ ok: false, back: po[1], side: po[2] }).replace(": sit up straight", "") + (po[4] ? " · warned" : "")) +
          (p.warnings ? ` · ${p.warnings} posture warning${p.warnings > 1 ? "s" : ""}` : "");
      } else pe.textContent = "";
      plotStrips(p.cv, [{ label: "gravity (tilt)", color: "#5aa8ff", pts: p.ptsG }, { label: "gyroscope", color: "#ff9a5a", pts: p.ptsY }], { now, winMs: 30000, bands: b });
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  connect();
})();
