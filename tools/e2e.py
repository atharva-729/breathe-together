"""End-to-end test in headless Chrome, through the real public relay. Standard library only.

    python tools/e2e.py [--session]      (out files go to tools/out/, which is gitignored)

1. Host page on http://localhost (a secure context, so the fake mic works).
2. A phone page with Chrome's fake mic playing a generated test sound (quiet, breath, softer breath, a voice-like
   tone). Checks calibration, the phone's breath level per segment, and that the host's bar follows it.
3. With --session: two fake phones (follower, random) plus the mic phone run a full guided session; prints the scores.

The test sound is synthetic and is written to tools/out/ only; it never leaves the machine.
"""
import base64, functools, urllib.parse, http.server, json, math, os, random, shutil, socket, struct, subprocess, sys, tempfile, threading, time, urllib.request, wave

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "tools", "out")
SR = 48000
# test sound timeline (seconds), loops: calibration sees quiet then breath, then test segments
SEGS = [("quiet", 4.5), ("breath", 4.5), ("quiet", 3), ("breath", 3), ("quiet", 3), ("soft", 3), ("quiet", 3), ("voice", 3), ("quiet", 3),
        ("noise", 3), ("quiet", 3)]   # noise = loud broadband rustle/fan: plenty of energy, but not breath-shaped


def make_wav(path):
    rnd = random.Random(1)
    out, lp, ph = [], 0.0, 0.0
    for kind, dur in SEGS:
        n = int(dur * SR)
        for i in range(n):
            w = rnd.uniform(-1, 1)
            lp += 0.06 * (w - lp)                       # low-passed noise ~ breath on a mic
            x = 0.0006 * w                              # room hiss
            fade = min(1, i / (0.3 * SR), (n - i) / (0.3 * SR))
            if kind == "breath": x += 0.12 * lp * fade
            if kind == "soft": x += 0.05 * lp * fade
            if kind == "noise": x += 0.25 * w * fade
            if kind == "voice":
                ph += 2 * math.pi * 140 * (1 + 0.01 * math.sin(2 * math.pi * 5 * i / SR)) / SR   # ~140 Hz voice, gentle vibrato
                x += 0.06 * fade * sum(math.sin(h * ph) / h for h in range(1, 9))
            out.append(max(-1, min(1, x)))
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(b"".join(struct.pack("<h", int(v * 32767)) for v in out))


# ---- a tiny Chrome DevTools Protocol client over a raw WebSocket ----
class Page:
    def __init__(self, ws_url):
        host, rest = ws_url[len("ws://"):].split("/", 1)
        h, p = host.split(":")
        self.s = socket.create_connection((h, int(p)))
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.send(f"GET /{rest} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
        buf = b""
        while b"\r\n\r\n" not in buf: buf += self.s.recv(4096)
        self.buf = buf.split(b"\r\n\r\n", 1)[1]
        self.id = 0

    def _recv(self, n):
        while len(self.buf) < n: self.buf += self.s.recv(65536)
        d, self.buf = self.buf[:n], self.buf[n:]
        return d

    def _frame(self):
        b0, b1 = self._recv(2)
        n = b1 & 127
        if n == 126: n = struct.unpack(">H", self._recv(2))[0]
        elif n == 127: n = struct.unpack(">Q", self._recv(8))[0]
        return b0, self._recv(n)

    def call(self, method, **params):
        self.id += 1
        data = json.dumps({"id": self.id, "method": method, "params": params}).encode()
        mask = os.urandom(4)
        n = len(data)
        head = bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + struct.pack(">H", n) if n < 65536 else bytes([0x80 | 127]) + struct.pack(">Q", n))
        self.s.send(head + mask + bytes(c ^ mask[i % 4] for i, c in enumerate(data)))
        msg = b""
        while True:
            b0, payload = self._frame()
            msg += payload
            if not b0 & 0x80: continue
            m = json.loads(msg); msg = b""
            if m.get("id") == self.id:
                if "error" in m: raise RuntimeError(m["error"])
                return m.get("result", {})

    def js(self, expr):
        r = self.call("Runtime.evaluate", expression=expr, returnByValue=True, awaitPromise=True)
        if "exceptionDetails" in r: raise RuntimeError(r["exceptionDetails"])
        return r["result"].get("value")

    def shot(self, path):
        with open(path, "wb") as f: f.write(base64.b64decode(self.call("Page.captureScreenshot", format="png")["data"]))


def chrome_exe():
    for p in [r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
              shutil.which("google-chrome") or "", shutil.which("chromium") or ""]:
        if p and os.path.exists(p): return p
    sys.exit("No Chrome or Edge found")


def open_page(port, url, w=1280, h=800):
    req = urllib.request.Request(f"http://127.0.0.1:{port}/json/new?" + urllib.parse.quote(url, safe=""), method="PUT")
    t = json.loads(urllib.request.urlopen(req).read())
    p = Page(t["webSocketDebuggerUrl"])
    p.call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=False)
    return p


def wait(page, expr, timeout=30):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try: v = page.js(expr)
        except RuntimeError: v = None   # page still loading
        if v: return v
        time.sleep(0.2)
    raise TimeoutError(expr)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    session = "--session" in sys.argv
    os.makedirs(OUT, exist_ok=True)
    wav = os.path.join(OUT, "fake-mic.wav"); make_wav(wav)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(type("Q", (http.server.SimpleHTTPRequestHandler,), {"log_message": lambda *a: None}), directory=ROOT))
    httpd.handle_error = lambda *a: None   # browsers drop connections; not interesting
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    web = f"http://localhost:{httpd.server_address[1]}"
    dbg = 9333
    prof = tempfile.mkdtemp(prefix="bt-chrome-")
    chrome = subprocess.Popen([chrome_exe(), "--headless=new", f"--remote-debugging-port={dbg}", f"--user-data-dir={prof}", "--no-first-run",
        "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", f"--use-file-for-fake-audio-capture={wav}",
        "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(f"http://127.0.0.1:{dbg}/json/version"); break
            except OSError: time.sleep(0.2)
        host = open_page(dbg, f"{web}/host.html")
        wait(host, "document.getElementById('relayPill').className.includes('on')", 40)
        room = host.js("window.__host.room"); join = host.js("window.__host.joinUrl")
        print("host connected, room", room, "join", join)
        phone = open_page(dbg, join.replace("phone.html?", "phone.html?auto&n=MicPhone&"), 390, 844)
        t_start = time.time()
        cal = wait(phone, "window.__phone.cal && JSON.stringify(window.__phone.cal)", 25)
        print("calibration:", {k: v for k, v in json.loads(cal).items() if k not in ("quietSpec", "print")}, f"after {time.time() - t_start:.1f}s")
        # sample phone and host every 50 ms for one loop of the test sound
        loop = sum(d for _, d in SEGS)
        rows = []
        t0 = time.time()
        while time.time() - t0 < loop + 1:
            r = phone.js("JSON.stringify([performance.now(), window.__phone.r.level, window.__phone.r.out, window.__phone.r.voice, window.__phone.r.match || 0])")
            h = host.js("JSON.stringify([...window.__host.players.values()].map(p => [p.lv, p.out]))")
            rows.append((time.time() - t0, json.loads(r), json.loads(h)))
            time.sleep(0.05)
        with open(os.path.join(OUT, "levels.json"), "w") as f: json.dump(rows, f)
        # summary: phone level trace as a sparkline, plus host lag by cross-correlation
        ph = [r[1][1] for r in rows]; hs = [(r[2][0][0] if r[2] else 0) for r in rows]
        blocks = " ▁▂▃▄▅▆▇█"
        print("phone level :", "".join(blocks[min(8, int(v * 8.99))] for v in ph[::4]))
        print("host  bar   :", "".join(blocks[min(8, int(v * 8.99))] for v in hs[::4]))
        print("breath match:", "".join(blocks[min(8, int(r[1][4] * 8.99))] for r in rows[::4]))
        print("phone voice :", "".join("v" if r[1][3] else "·" for r in rows[::4]))
        print("phone out   :", "".join("O" if r[1][2] else "·" for r in rows[::4]))
        best = max(range(0, 20), key=lambda k: sum(a * b for a, b in zip(ph, hs[k:])))
        print(f"host bar lags the phone by about {best * 50} ms (sampling every 50 ms, incl. relay)")
        phone.shot(os.path.join(OUT, "phone.png")); host.shot(os.path.join(OUT, "host-lobby.png"))
        if session:
            fakes = open_page(dbg, f"{web}/tools/fake-phones.html?r={room}&b=0&modes=follow,random", 600, 300)
            wait(host, "window.__host.players.size >= 3", 30)
            host.js("document.getElementById('begin').click()")
            print("session started")
            dur = host.js("CONFIG.SESSION_S")
            time.sleep(15); host.shot(os.path.join(OUT, "host-session.png")); phone.shot(os.path.join(OUT, "phone-session.png"))
            wait(host, "window.__host.sess.state === 'done'", dur + 20)
            res = host.js("""JSON.stringify([...window.__host.players.values()].map(p => ({ name: p.last && p.last.n,
                cycles: p.cycles.filter(Boolean).length, done: p.cycles.filter(c => c && c.sync >= CONFIG.CYCLE_DONE_MIN).length,
                sync: Math.round(p.cycles.filter(Boolean).reduce((a, c) => a + c.sync, 0) / Math.max(1, p.cycles.filter(Boolean).length) * 100) })))""")
            print("results:", res)
            print("group score:", host.js("document.getElementById('endScore').textContent"))
            host.shot(os.path.join(OUT, "host-end.png")); phone.shot(os.path.join(OUT, "phone-end.png"))
        print("screenshots in", OUT)
    finally:
        chrome.terminate()
        httpd.shutdown()


if __name__ == "__main__":
    main()
