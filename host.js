// The laptop screen: makes a room, shows its QR code, lists phones, runs the guided session, scores it,
// and turns the group's breathing into one visual and one sound. Each phone rests on its owner's belly and sends
// b = how full the lungs are (-1 empty .. +1 full, scaled by that person's setup breath) and posture.
// Room, QR and relay code adapted from desk-band (docs/play/stage.js). All tunables are in config.js.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const R = window.Relay, C = window.CONFIG;
  const COLORS = ["#5aa8ff", "#ff8a5a", "#3dd6a3", "#c792ff", "#ffc23d", "#ff6b9a", "#6be0ff", "#b8e05a"];
  // past the first 8 colours: spread the rest around the colour wheel (golden angle), as #rrggbb so "+55" alpha works
  const colorFor = (k) => {
    if (k < COLORS.length) return COLORS[k];
    const h = (k * 137.5 + 20) % 360, sat = 0.7, l = 0.66;
    const f = (n) => { const a = (n + h / 30) % 12, c = l - sat * Math.min(l, 1 - l) * Math.max(-1, Math.min(a - 3, 9 - a, 1)); return Math.round(255 * c).toString(16).padStart(2, "0"); };
    return `#${f(0)}${f(8)}${f(4)}`;
  };
  const q = new URLSearchParams(location.search);
  const CYC = C.IN_S + C.OUT_S;
  let CYCLES = 1;   // set from the session-length slider (?secs= presets it, for tests)
  const ST = ["joined", "setting up", "ready", "no motion readings"];
  // what each phone's step (sg) means, and which group it counts in for the "waiting for" summary
  const WARN = "#ffc23d", BAD = "#ff5a6a", OK = "#3dd6a3", TRAIN = "#5aa8ff";
  const STAGE = {
    start: ["opened the page · hasn't tapped Start", WARN, "start"],
    nomotion: ["no motion readings · help is on their phone", BAD, "sensor"],
    denied: ["motion access turned down · help is on their phone", BAD, "sensor"],
    posture: ["fixing posture", WARN, "posture"],
    "posture-back": ["fixing posture · leaning back", WARN, "posture"],
    "posture-fwd": ["fixing posture · hunched forward", WARN, "posture"],
    "posture-side": ["fixing posture · leaning sideways", WARN, "posture"],
    upright: ["upright · training breath next", TRAIN, "training"],
    "train-get": ["training breath · getting ready", TRAIN, "training"],
    "train-in": ["training breath · breathing in", TRAIN, "training"],
    "train-out": ["training breath · breathing out", TRAIN, "training"],
    "train-retry-still": ["training: breath not felt · retrying", BAD, "training"],
    "train-retry-timing": ["training: off the cue · retrying", BAD, "training"],
    ready: ["training done ✓", OK, "ready"],
  };
  function stageOf(p) {
    const m = p.last || {};
    if (p.silent) return ["not sending", "#8b90a3", "gone"];
    const s = STAGE[m.sg] || (m.st === 2 ? STAGE.ready : m.st === 3 ? STAGE.nomotion : m.st === 1 ? STAGE["train-get"] : STAGE.start);
    if (s[2] === "ready" && m.wk) return ["training done ✓ · weak signal", OK, "ready"];
    return m.tr > 1 && s[2] === "training" ? [s[0] + ` (try ${m.tr})`, s[1], s[2]] : s;
  }
  const M = window.Motion;
  const TRACE_MS = 15000;   // breath trace shown next to each person

  // ---------- room (from desk-band) ----------
  let room = R.cleanRoom(location.hash.slice(1));
  if (!room) { room = R.newRoom(); history.replaceState(null, "", "#" + room); }   // reload keeps the same room
  const T = R.topics(room);
  let client = null, brokerIx = Math.max(0, Math.min(R.BROKERS.length - 1, +q.get("b") || 0));
  window.__host = { room, players: null, sess: null };

  function showJoin() {
    const u = new URL("./", location.href);   // the one page; ?r= makes it the phone view
    u.hash = ""; u.search = `?r=${room}&b=${brokerIx}`;
    $("code").textContent = room;
    $("joinUrl").textContent = u.href;
    try {
      const qr = qrcode(0, "M"); qr.addData(u.href); qr.make();
      $("qr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch { $("qr").textContent = "(QR code didn't load: open the address below on the phone)"; }
    $("brokerName").textContent = R.BROKERS[brokerIx].name;
    window.__host.joinUrl = u.href;
  }
  showJoin();

  async function connect() {
    $("relayPill").textContent = "connecting…"; $("relayPill").className = "pill";
    try {
      const { client: c, index } = await R.connectAny(brokerIx, {}, (b) => { $("relayPill").textContent = "connecting to " + b.name + "…"; });
      client = c;
      if (index !== brokerIx) { brokerIx = index; showJoin(); }
      c.subscribe(T.phones);
      c.onmessage = onMessage;
      c.onclose = () => { client = null; $("relayPill").textContent = "relay lost: reconnecting…"; $("relayPill").className = "pill bad"; setTimeout(connect, 1000); };
      $("relayPill").textContent = "relay connected · " + R.BROKERS[brokerIx].name; $("relayPill").className = "pill on";
      hello();
    } catch (e) {
      $("relayPill").textContent = "no relay reachable: retrying"; $("relayPill").className = "pill bad";
      setTimeout(connect, 3000);
    }
  }
  // Heartbeat to every phone, carrying the current phase so phones show the same cue and countdown.
  function hello() {
    if (!client || !client.open) return;
    const ph = phaseNow();
    client.publish(T.stage, { t: "hello", n: players.size, ph: ph.ph, left: Math.round(ph.left), cyc: ph.cyc, of: CYCLES });
  }
  setInterval(hello, C.HELLO_MS);

  // ---------- players ----------
  const players = new Map();
  window.__host.players = players;
  let joined = 0;
  function getPlayer(id) {
    let p = players.get(id);
    if (p) return p;
    joined++;
    p = { id, num: joined, color: colorFor(joined - 1), seen: 0, last: null, b: 0, full: 0.5, with: false, silent: false,
          hist: [], trace: [], samples: [], cycles: [], first: null, warnings: 0, wasWarn: false };
    p.el = document.createElement("div"); p.el.className = "pc"; p.el.style.setProperty("--c", p.color);
    p.el.innerHTML = `<div class="pc-h"><b class="nm"></b><span class="st"></span><span class="lag"></span></div>` +
      `<div class="meter"><i></i></div><div class="score"><span class="po"></span> <span class="sc"></span></div>`;
    p.q = (sel) => p.el.querySelector(sel);
    $("players").appendChild(p.el);
    players.set(id, p);
    $("empty").style.display = "none";
    return p;
  }
  function removePlayer(p) {
    p.el.remove(); players.delete(p.id);
    if (!players.size) $("empty").style.display = "";
  }
  const nameOf = (p) => (p.last && p.last.n) || `Player ${p.num}`;
  const active = (p) => !p.silent && p.last && p.last.st === 2;

  function onMessage(topic, s) {
    const id = topic.slice(topic.lastIndexOf("/") + 1);
    let m; try { m = JSON.parse(s); } catch { return; }
    if (m.t === "ping") { if (client) client.publish(T.to(id), { t: "pong", ts: m.ts }); return; }
    if (m.t === "bye") { const p = players.get(id); if (p && sess.state === "idle") removePlayer(p); else if (p) p.seen = 0; return; }
    if (m.t !== "s" || m.i !== "motion") return;
    const p = getPlayer(id), now = performance.now();
    p.last = m; p.seen = now; p.silent = false;
    const ready = m.st === 2;
    p.b = ready ? +m.b || 0 : 0; p.full = 0.5 + 0.5 * Math.max(-1, Math.min(1, p.b));
    if (m.po) { if (m.po[1] && !p.wasWarn) p.warnings++; p.wasWarn = !!m.po[1]; }
    const t = now - (C.LAG_COMP && m.rt ? m.rt / 2 : 0);   // when it happened on the phone, roughly
    // breathing with the guide right now: rising during "in", falling during "out"
    p.trace.push([t, p.b]); while (p.trace.length && p.trace[0][0] < t - TRACE_MS) p.trace.shift();
    p.hist.push([t, p.b]); while (p.hist.length && p.hist[0][0] < t - C.WITH_WINDOW_S * 1000 - 300) p.hist.shift();
    const old = p.hist.find((h) => h[0] >= t - C.WITH_WINDOW_S * 1000), ph = phaseNow(t).ph;
    const change = old ? p.b - old[1] : 0;
    p.with = ready && ((ph === "in" && change > C.WITH_MIN_CHANGE) || (ph === "out" && change < -C.WITH_MIN_CHANGE));
    if (sess.state === "running" && ready) {
      if (p.first === null) p.first = t;
      p.samples.push([t, p.b]);
    }
  }
  // fade anyone who stops sending; drop them after a while (only between sessions, so results stay)
  setInterval(() => {
    const now = performance.now();
    for (const p of players.values()) {
      p.silent = now - p.seen > C.SILENT_MS;
      if (p.silent) { p.b = 0; p.full = 0.5; p.with = false; }
      p.el.classList.toggle("stale", p.silent);
      if (now - p.seen > C.GONE_MS && sess.state === "idle") removePlayer(p);
    }
  }, 100);

  // ---------- session ----------
  // idle -> running (CYCLES x [breathe in IN_S, breathe out OUT_S]) -> done
  const sess = { state: "idle", t0: 0, scored: 0, lastPh: null };
  window.__host.sess = sess;
  function phaseNow(now = performance.now()) {
    if (sess.state === "done") return { ph: "done", left: 0, cyc: CYCLES, w: 0 };
    if (sess.state !== "running") return { ph: "idle", left: 0, cyc: 0, w: 0 };
    const e = (now - sess.t0) / 1000;
    if (e >= CYCLES * CYC) return { ph: "done", left: 0, cyc: CYCLES, w: 0 };   // last cycle over, scoring
    const k = Math.floor(e / CYC), w = e - k * CYC;
    return w < C.IN_S ? { ph: "in", left: (C.IN_S - w) * 1000, cyc: k + 1, w: w / C.IN_S }
                      : { ph: "out", left: (CYC - w) * 1000, cyc: k + 1, w: (w - C.IN_S) / C.OUT_S };
  }
  function begin() {
    if (!q.has("mute")) { ensureAudio(); ctx.resume(); }   // tests pass ?mute: no sound at all
    const t0 = performance.now();
    // players already set up count from the start; anyone else from their first message (late joiners skip a cycle)
    for (const p of players.values()) { p.samples = []; p.cycles = []; p.first = active(p) ? t0 : null; p.warnings = 0; }
    sess.state = "running"; sess.t0 = t0; sess.scored = 0; sess.lastPh = null;
    $("end").classList.add("hidden");
    $("begin").textContent = "Stop"; lenEl.disabled = true;
    $("side").classList.add("small"); $("beginAnyway").classList.add("hidden");
    hello();
  }
  // session length slider, 15 s .. 5 min; the session runs whole breaths (IN_S + OUT_S each), so it rounds to those
  const fmtS = (s) => (s < 60 ? `${s} s` : s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`);
  const lenEl = $("lenSlider");
  lenEl.min = C.SESSION_MIN_S; lenEl.max = C.SESSION_MAX_S;
  lenEl.value = +q.get("secs") || +localStorage.getItem("bt.sessionLen") || C.SESSION_S;
  function setLen() {
    const secs = +lenEl.value;
    CYCLES = Math.max(1, Math.round(secs / CYC));
    $("lenVal").textContent = `${fmtS(secs)} · ${CYCLES} breath${CYCLES > 1 ? "s" : ""}`;
    localStorage.setItem("bt.sessionLen", secs);
    if (sess.state !== "running") $("begin").textContent = `Begin (${fmtS(CYCLES * CYC)})`;
  }
  lenEl.oninput = () => { setLen(); hello(); };
  function stop() { sess.state = "idle"; lenEl.disabled = false; setLen(); $("side").classList.remove("small"); hello(); }
  stop();

  // Player sync for one cycle = correlation between their breath curve and the guide curve over the cycle, letting them
  // be up to SYNC_MAX_LAG_S late (the best lag wins), clamped to 0..1. Only timing counts, not depth; a cycle where
  // their breath barely moved (range < SYNC_MIN_RANGE) or where the phone sent almost nothing scores 0.
  const guideAt = (t) => { const e = (t - sess.t0) / 1000, w = e - Math.floor(e / CYC) * CYC;
    return w < C.IN_S ? M.guideFull("in", w / C.IN_S) : M.guideFull("out", (w - C.IN_S) / C.OUT_S); };
  function cycleSync(samples, a, b) {
    const step = 100, need = ((b - a) / step) * 0.6;
    let best = 0, range = 0;
    for (let lag = 0; lag <= C.SYNC_MAX_LAG_S * 1000 + 1; lag += 100) {
      const xs = [], gs = []; let j = 0;
      for (let t = a; t < b; t += step) {
        while (j + 1 < samples.length && samples[j + 1][0] <= t + lag) j++;
        const s = samples[j];
        if (!s || s[0] > t + lag || t + lag - s[0] > 400) continue;   // no recent sample (dropout)
        xs.push(s[1]); gs.push(guideAt(t));
      }
      if (xs.length < need) continue;
      const r = M.pearson(xs, gs);
      if (r > best) { best = r; range = Math.max(...xs) - Math.min(...xs); }
    }
    return range < C.SYNC_MIN_RANGE ? 0 : Math.max(0, Math.min(1, best));
  }
  function scoreCycle(k) {
    const a = sess.t0 + k * CYC * 1000, b = a + CYC * 1000;
    for (const p of players.values()) {
      if (p.first === null || p.first > a + 1000) continue;   // joined after this cycle started: not counted
      p.cycles[k] = { sync: cycleSync(p.samples, a, b) };
    }
  }
  function groupScore() {
    let sum = 0, n = 0;
    for (const p of players.values()) for (const c of p.cycles) if (c) { sum += c.sync; n++; }
    return n ? Math.round((sum / n) * 100) : null;
  }
  const playerStats = (p) => {
    const cs = p.cycles.filter(Boolean);
    return { done: cs.filter((c) => c.sync >= C.CYCLE_DONE_MIN).length, n: cs.length,
             sync: cs.length ? Math.round((cs.reduce((a, c) => a + c.sync, 0) / cs.length) * 100) : null };
  };
  function finish() {
    sess.state = "done";
    const g = groupScore();
    $("endScore").textContent = g == null ? "–" : g;
    const rows = [...players.values()].filter((p) => p.cycles.some(Boolean)).map((p) => ({ p, s: playerStats(p) }));
    rows.sort((a, b) => b.s.sync - a.s.sync);
    $("endRows").innerHTML = rows.map(({ p, s }) => `<tr><td><span style="color:${p.color}">●</span> ${esc(nameOf(p))}</td><td>${s.done} of ${CYCLES}</td><td>${s.sync}</td></tr>`).join("")
      || `<tr><td colspan="3" style="text-align:center;color:var(--dim)">No phone took part.</td></tr>`;
    $("end").classList.remove("hidden");
    lenEl.disabled = false; setLen();
    if (client) for (const { p, s } of rows) client.publish(T.to(p.id), { t: "result", sync: s.sync, done: s.done, of: CYCLES, group: g });
    hello();
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  $("again").onclick = () => { $("end").classList.add("hidden"); stop(); };
  $("begin").onclick = () => (sess.state === "running" ? stop() : begin());
  $("beginAnyway").onclick = () => { if (sess.state !== "running") begin(); };
  // Begin waits until everyone here has finished training; "Begin anyway" is there for a phone that never gets there
  function gateBegin() {
    const idle = sess.state !== "running";
    const here = [...players.values()].filter((p) => !p.silent), ready = here.filter((p) => stageOf(p)[2] === "ready").length;
    const allReady = here.length > 0 && ready === here.length;
    $("begin").disabled = idle && !allReady;
    $("begin").title = !idle || allReady ? "" : here.length ? `${here.length - ready} still training` : "Nobody has joined yet";
    $("beginAnyway").classList.toggle("hidden", !idle || allReady || ready === 0);
    $("beginAnyway").textContent = `Begin anyway (${ready}/${here.length} ready)`;
  }
  setInterval(gateBegin, 200);

  function tick() {
    if (sess.state !== "running") return;
    const now = performance.now(), ph = phaseNow(now);
    if (ph.ph !== sess.lastPh) { sess.lastPh = ph.ph; hello(); }   // phase change: tell phones straight away
    while (sess.scored < CYCLES && now > sess.t0 + (sess.scored + 1) * CYC * 1000 + C.SCORE_DELAY_MS) scoreCycle(sess.scored++);
    if (sess.scored >= CYCLES) finish();
  }
  setInterval(tick, 50);

  // ---------- group state (used by the visual and the sound) ----------
  // groupLv = the group's average lung fullness (0 empty .. 1 full); harmony when most breathe with the guide
  let groupLv = 0.5, harmony = false, grp = { act: [], mean: 0.5, outs: 0 };
  function group() {
    const act = [...players.values()].filter(active);
    const mean = act.length ? act.reduce((a, p) => a + p.full, 0) / act.length : 0.5;
    const outs = act.filter((p) => p.with).length;   // (named outs for the drawing code: players breathing with the guide)
    harmony = outs >= C.HARMONY_MIN_PLAYERS && outs / Math.max(1, act.length) >= C.HARMONY_FRACTION;
    groupLv += (mean - groupLv) * 0.25;   // a little smoothing on top of the phones' own
    return (grp = { act, mean, outs });
  }
  // on a timer, not the animation frame, so the sound keeps following when the tab is in the background
  setInterval(() => { group(); soundUpdate(); }, 33);

  // ---------- sound: a soft pad that swells and brightens as the group breathes in, and fades as it breathes out ----------
  let ctx = null, master = null, pad = null;
  function ensureAudio() {
    if (ctx) return ctx;
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" });
    master = ctx.createGain(); master.gain.value = volume();
    const comp = ctx.createDynamicsCompressor(); master.connect(comp); comp.connect(ctx.destination);
    const f0 = C.PAD_ROOT_HZ, t = ctx.currentTime;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = C.CUTOFF_MIN_HZ; lp.Q.value = 0.7;
    const body = ctx.createGain(); body.gain.value = C.PAD_GAIN_MIN;
    const harm = ctx.createGain(); harm.gain.value = 0;
    const osc = (type, f, det, out, g = 1) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det;
      const gg = ctx.createGain(); gg.gain.value = g; o.connect(gg); gg.connect(out); o.start(t); return o;
    };
    // drone: root and octave, two slightly detuned saws for width, a sine underneath
    osc("sawtooth", f0, -7, lp, 0.5); osc("sawtooth", f0, 7, lp, 0.5); osc("sine", f0 / 2, 0, lp, 0.8); osc("triangle", f0 * 2, 3, lp, 0.4);
    // harmony: the fifth above the octave and the next octave, through the same filter
    osc("triangle", f0 * 3, 0, harm, 0.6); osc("sine", f0 * 4, 4, harm, 0.5); osc("triangle", f0 * 1.5, -4, harm, 0.4);
    harm.connect(lp); lp.connect(body); body.connect(master);
    // slow movement in the filter so the drone breathes even when the room is still
    const lfo = ctx.createOscillator(), lfoG = ctx.createGain(); lfo.frequency.value = 0.07; lfoG.gain.value = 60;
    lfo.connect(lfoG); lfoG.connect(lp.frequency); lfo.start(t);
    pad = { lp, body, harm };
    return ctx;
  }
  const volume = () => { const v = +$("vol").value / 100; return 1.1 * v * v; };
  $("vol").oninput = () => { if (master) master.gain.setTargetAtTime(volume(), ctx.currentTime, 0.05); };
  $("soundBtn").onclick = async () => {
    const fresh = !ctx;
    ensureAudio();
    if (!fresh && ctx.state === "running") await ctx.suspend(); else await ctx.resume();
  };
  function soundUpdate() {
    if (!pad) return;
    const t = ctx.currentTime, g = Math.max(0, Math.min(1, groupLv));
    pad.body.gain.setTargetAtTime(C.PAD_GAIN_MIN + (C.PAD_GAIN_MAX - C.PAD_GAIN_MIN) * g, t, 0.12);
    pad.lp.frequency.setTargetAtTime(C.CUTOFF_MIN_HZ * Math.pow(C.CUTOFF_MAX_HZ / C.CUTOFF_MIN_HZ, g), t, 0.12);
    pad.harm.gain.setTargetAtTime(harmony ? C.HARMONY_MIX * (0.6 + 0.4 * g) : 0, t, harmony ? 0.25 : 0.4);
  }

  // ---------- visual ----------
  const cv = $("viz"), g2 = cv.getContext("2d");
  let harmGlow = 0;
  // Layout: a top band (status, cue word, group sync); under it the group's shape in a column on the left and one tile
  // per person in a grid that always fits the screen. Measured with tools/e2e_crowd.py: 20 people on a 1366 x 650
  // laptop screen stay readable, and the relay delivers every message.
  const TOP = 80;
  function gridFor(n, w, h) {   // the column count that gives the biggest tiles (about 1.75 : 1, at most 340 x 194)
    let best = { c: 1, r: n, th: 0 };
    for (let c = 1; c <= n; c++) {
      const r = Math.ceil(n / c), th = Math.min(194, h / r, w / c / 1.75);
      if (th > best.th) best = { c, r, th };
    }
    best.tw = Math.min(w / best.c, best.th * 1.75);
    return best;
  }
  const fit = (str, maxW) => {   // shorten text with "…" so it stays inside its tile
    if (g2.measureText(str).width <= maxW) return str;
    while (str.length > 1 && g2.measureText(str + "…").width > maxW) str = str.slice(0, -1);
    return str + "…";
  };
  const F = "-apple-system, system-ui, sans-serif";
  // one person: bubble (size = how full their lungs are, thick ring when breathing with the guide), name, their step,
  // sync so far, and a live trace of their breathing over the dashed guide curve
  function drawTile(p, x0, y0, tw, th, now) {
    const x = x0 + 5, y = y0 + 5, w = tw - 10, h = th - 10, m2 = p.last || {}, ready = m2.st === 2 && !p.silent;
    g2.globalAlpha = p.silent ? 0.4 : 1;
    g2.fillStyle = "rgba(255,255,255,.035)"; g2.strokeStyle = p.color; g2.lineWidth = p.with ? 3 : 1;
    g2.beginPath(); if (g2.roundRect) g2.roundRect(x, y, w, h, 12); else g2.rect(x, y, w, h); g2.fill(); g2.stroke();
    const fs = Math.round(Math.max(11, Math.min(19, h * 0.12))), fs2 = Math.round(fs * 0.82), pad = Math.max(6, h * 0.06);
    const rMax = Math.min(h * 0.17, w * 0.13), bx = x + pad + rMax, by = y + pad + rMax, rr = rMax * (0.35 + 0.65 * p.full);
    g2.fillStyle = p.color + "55"; g2.beginPath(); g2.arc(bx, by, rr, 0, Math.PI * 2); g2.fill();
    g2.lineWidth = p.with ? 4 : 1.5; g2.strokeStyle = p.color; g2.beginPath(); g2.arc(bx, by, rr, 0, Math.PI * 2); g2.stroke();
    const tx = bx + rMax + pad, tmax = x + w - pad - tx;
    const po = m2.po;
    let st = !ready ? stageOf(p) : po && !po[0] ? [`not upright (${po[2]}°)`, BAD]
      : [(sess.state === "idle" ? "training done ✓" : "upright ✓") + (m2.wk ? " · weak signal" : ""), OK];
    if (p.warnings && ready) st = [st[0] + ` · ${p.warnings} posture warning${p.warnings > 1 ? "s" : ""}`, st[1]];
    g2.textAlign = "left"; g2.textBaseline = "middle";
    g2.fillStyle = "#eef0f6"; g2.font = `700 ${fs}px ${F}`; g2.fillText(fit(nameOf(p), tmax), tx, by - fs * 0.55);
    g2.fillStyle = st[1]; g2.font = `600 ${fs2}px ${F}`; g2.fillText(fit(st[0], tmax), tx, by + fs * 0.6);
    let ty = by + rMax + pad * 0.6;
    const s = playerStats(p);
    if (s.n) { g2.textBaseline = "top"; g2.fillStyle = "#eef0f6"; g2.font = `700 ${fs2}px ${F}`; g2.fillText(fit(`sync ${s.sync} · ${s.done} of ${s.n} in sync`, w - 2 * pad), x + pad, ty); }
    ty += fs2 + 5;
    const trX = x + pad, trW = w - 2 * pad, trH = y + h - pad - ty;
    if (trH > 10) {
      g2.fillStyle = "rgba(255,255,255,.04)"; g2.fillRect(trX, ty, trW, trH);
      const X = (t) => trX + ((t - (now - TRACE_MS)) / TRACE_MS) * trW, Yb = (v) => ty + trH / 2 - (Math.max(-1.2, Math.min(1.2, v)) / 1.2) * (trH / 2 - 2);
      if (sess.state === "running") {
        g2.strokeStyle = "rgba(238,240,246,.35)"; g2.lineWidth = 1.5; g2.setLineDash([4, 4]); g2.beginPath();
        for (let k = 0; k <= 60; k++) { const t = now - TRACE_MS + (k / 60) * TRACE_MS; if (t < sess.t0) continue; const v = guideAt(t) * 2 - 1; k && t - TRACE_MS / 60 >= sess.t0 ? g2.lineTo(X(t), Yb(v)) : g2.moveTo(X(t), Yb(v)); }
        g2.stroke(); g2.setLineDash([]);
      }
      if (p.trace.length > 1) {
        g2.strokeStyle = p.color; g2.lineWidth = 2; g2.beginPath();
        p.trace.forEach(([t, v], k) => (k ? g2.lineTo(X(t), Yb(v)) : g2.moveTo(X(t), Yb(v))));
        g2.stroke();
      }
    }
    g2.globalAlpha = 1;
  }
  function draw() {
    const d = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    g2.setTransform(d, 0, 0, d, 0, 0); g2.clearRect(0, 0, W, H);
    const { act, outs } = grp;
    const list = [...players.values()], now = performance.now(), any = list.length > 0;
    const ph = phaseNow(), colW = any ? Math.min(W * 0.3, 330) : W;
    const cx = colW / 2, cy = any ? TOP + (H - TOP) / 2 : H / 2 - 20;
    const r1 = any ? Math.min(colW * 0.4, (H - TOP) * 0.36) : Math.min(Math.min(W, H) * 0.18, 150), r0 = r1 * 0.4;
    const warm = ph.ph === "out";
    harmGlow += ((harmony ? 1 : 0) - harmGlow) * 0.08;

    // guide: a thin ring that opens as everyone should breathe in, and closes as they breathe out
    if (ph.ph === "in" || ph.ph === "out") {
      const e = M.guideFull(ph.ph, ph.w);
      g2.beginPath(); g2.arc(cx, cy, r0 + (r1 - r0) * e, 0, Math.PI * 2);
      g2.strokeStyle = warm ? "rgba(255,154,90,.55)" : "rgba(90,168,255,.55)"; g2.lineWidth = 2; g2.setLineDash([6, 8]); g2.stroke(); g2.setLineDash([]);
    }
    // the group's shape: fills as the group breathes in, empties as it breathes out
    const rg = r0 + (r1 - r0) * Math.max(0, Math.min(1, groupLv));
    if (harmGlow > 0.02) {
      const glow = g2.createRadialGradient(cx, cy, rg * 0.8, cx, cy, rg * 1.7);
      glow.addColorStop(0, `rgba(61,214,163,${0.35 * harmGlow})`); glow.addColorStop(1, "rgba(61,214,163,0)");
      g2.fillStyle = glow; g2.beginPath(); g2.arc(cx, cy, rg * 1.7, 0, Math.PI * 2); g2.fill();
    }
    const grd = g2.createRadialGradient(cx, cy - rg * 0.3, rg * 0.1, cx, cy, rg);
    grd.addColorStop(0, "rgba(255,236,220,.95)"); grd.addColorStop(0.5, warm ? "rgba(255,154,90,.85)" : "rgba(120,170,255,.75)"); grd.addColorStop(1, warm ? "rgba(255,110,70,.25)" : "rgba(70,110,220,.2)");
    g2.fillStyle = grd; g2.beginPath(); g2.arc(cx, cy, rg, 0, Math.PI * 2); g2.fill();

    // cue: the word at the top, the countdown inside the shape
    if (ph.ph === "in" || ph.ph === "out") {
      g2.textAlign = "center"; g2.textBaseline = "top";
      g2.fillStyle = warm ? "#ff9a5a" : "#5aa8ff"; g2.font = `800 46px ${F}`;
      g2.fillText(ph.ph === "in" ? "Breathe in" : "Breathe out", W / 2, 8);
      g2.textBaseline = "middle";
      g2.fillStyle = "#14151a"; g2.font = `800 ${Math.round(r1 * 0.45)}px ${F}`;
      g2.fillText(String(Math.ceil(ph.left / 1000)), cx, cy);
    }
    if (any) {
      const gx = colW, gw = W - colW - 10, gh = H - TOP - 10, G = gridFor(list.length, gw, gh);
      const ox = gx + (gw - G.c * G.tw) / 2, oy = TOP + (gh - G.r * G.th) / 2;
      list.forEach((p, i) => drawTile(p, ox + (i % G.c) * G.tw, oy + Math.floor(i / G.c) * G.th, G.tw, G.th, now));
    } else { g2.textAlign = "center"; g2.textBaseline = "middle"; g2.fillStyle = "#8b90a3"; g2.font = `600 18px ${F}`; g2.fillText("No one yet: scan the code to join", cx, cy + r1 + 40); }
    // top-left status, top-right live group sync (big enough to read on a shared screen)
    g2.textAlign = "left"; g2.textBaseline = "top"; g2.fillStyle = "#8b90a3"; g2.font = `600 18px ${F}`;
    if (sess.state === "idle" && list.length) {
      // for whoever runs the laptop: is everyone's training done, and if not, who is where
      const here = list.filter((p) => !p.silent), by = { start: 0, sensor: 0, posture: 0, training: 0, ready: 0 };
      for (const p of here) by[stageOf(p)[2]]++;
      if (here.length && by.ready === here.length) {
        g2.fillStyle = OK; g2.font = `800 22px ${F}`;
        g2.fillText(`Everyone's training is done (${here.length} of ${here.length}) ✓ · press Begin`, 18, 14);
      } else {
        g2.fillStyle = "#eef0f6"; g2.font = `700 20px ${F}`;
        g2.fillText(`${by.ready} of ${here.length} done with training · wait before pressing Begin`, 18, 14);
        const wait = [[by.training, "in training"], [by.posture, "fixing posture"], [by.sensor, "without motion readings"], [by.start, "haven't tapped Start"]].filter(([n]) => n).map(([n, w]) => `${n} ${w}`);
        g2.fillStyle = WARN; g2.font = `600 17px ${F}`; g2.fillText("Still waiting: " + wait.join(" · "), 18, 42);
      }
    } else {
      const status = ph.ph === "in" || ph.ph === "out" ? `Cycle ${ph.cyc} of ${CYCLES}` : sess.state === "done" ? "Session over" : "Waiting for people to join";
      g2.fillText(status, 18, 14);
    }
    if (sess.state === "running") g2.fillText(`${outs} of ${act.length} breathing with the guide` + (harmony ? " · together ✓" : ""), 18, 40);
    if (sess.state !== "idle") {
      const gs = groupScore();
      g2.textAlign = "right"; g2.fillText("Group sync", W - 18, 14);
      g2.fillStyle = "#3dd6a3"; g2.font = `800 40px ${F}`; g2.fillText(gs == null ? "–" : gs, W - 18, 36);
    }
    const ex = explainOpen();
    $("explain").classList.toggle("hidden", !ex);
    $("explainBtn").textContent = ex ? "Hide instructions" : "Instructions";
    $("howto").classList.toggle("hidden", sess.state !== "idle" || ex);
    $("howto").classList.toggle("compact", list.length > 0);
    requestAnimationFrame(draw);
  }
  // "How it works" panel: open by itself while nobody has joined; the button (or Close) overrides that
  let explainManual = null;
  function explainOpen() { return explainManual !== null ? explainManual : players.size === 0 && sess.state === "idle"; }
  $("explainBtn").onclick = () => { explainManual = !explainOpen(); };
  $("explainClose").onclick = () => { explainManual = false; };
  requestAnimationFrame(draw);

  // player cards on a timer (keeps going when the tab is in the background)
  function cards() {
    $("count").textContent = players.size ? `(${players.size})` : "";
    for (const p of players.values()) {
      const m = p.last || {};
      p.q(".nm").textContent = nameOf(p);
      p.q(".st").textContent = p.silent ? "not sending" : ST[m.st] || "";
      p.q(".lag").textContent = m.rt == null ? "" : `lag ≈ ${Math.round(m.rt / 2)} ms`;
      p.q(".meter i").style.width = (p.full * 100).toFixed(0) + "%";
      p.q(".meter").classList.toggle("isout", p.with);
      const po = m.po, pe = p.q(".po");
      pe.className = "po " + (!po || p.silent ? "" : po[0] ? "ok" : po[1] ? "warn" : "off");
      pe.textContent = !po || p.silent ? "" : (po[0] ? "upright ✓" : `not upright (${po[2]}°)`) + (p.warnings ? ` · ${p.warnings} posture warning${p.warnings > 1 ? "s" : ""}` : "");
      const s = playerStats(p);
      p.q(".sc").textContent = sess.state === "idle" || !s.n ? "" : `· ${s.done} of ${s.n} cycles · sync ${s.sync}`;
    }
    $("soundBtn").textContent = ctx && ctx.state === "running" ? "Sound on" : ctx ? "Sound off: click to start" : "Start sound";
    $("soundBtn").classList.toggle("on", !!(ctx && ctx.state === "running"));
  }
  setInterval(cards, 66);   // ~15 a second: bars keep up with the phones
  connect();
})();
