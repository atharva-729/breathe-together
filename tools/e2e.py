"""End-to-end test in headless Chrome, through the real public relay. Standard library only.

    python tools/e2e.py            (screenshots go to tools/out/, which is gitignored)

A 30 s session (3 cycles) with three players:
  - a phone page fed synthetic motion events: upright, breathing that follows its own on-screen cue 0.4 s late
    (3 deg swing) plus slow creep and jitter; goes through posture, setup and streaming like a real phone
  - two fake phones: one follows the cue, one breathes at its own rhythm
Prints each player's sync; the followers should score clearly higher than the random one.
"""
import base64, functools, urllib.parse, http.server, json, os, shutil, socket, struct, subprocess, sys, tempfile, threading, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "tools", "out")

SIM = """(() => { const buf = []; const t0 = performance.now();
  setInterval(() => { const now = performance.now(); buf.push([now, window.__phone.target()]);
    while (buf.length > 1 && buf[0][0] < now - 400) buf.shift();
    const full = buf[0][1], creep = 2 * Math.sin((now - t0) / 60000 * Math.PI);
    const th = (3 * (full - 0.5) * 2 + creep + (Math.random() - 0.5) * 0.15) * Math.PI / 180;
    window.dispatchEvent(new DeviceMotionEvent("devicemotion", { accelerationIncludingGravity: { x: 0.2, y: 9.81 * Math.cos(th), z: 9.81 * Math.sin(th) },
      rotationRate: { alpha: 0, beta: 0, gamma: 0 }, interval: 16 })); }, 16); })(); true"""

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
    os.makedirs(OUT, exist_ok=True)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(type("Q", (http.server.SimpleHTTPRequestHandler,), {"log_message": lambda *a: None}), directory=ROOT))
    httpd.handle_error = lambda *a: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    web = f"http://localhost:{httpd.server_address[1]}"
    dbg = 9333
    chrome = subprocess.Popen([chrome_exe(), "--headless=new", "--mute-audio", f"--remote-debugging-port={dbg}", f"--user-data-dir={tempfile.mkdtemp(prefix='bt-chrome-')}",
        "--no-first-run", "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(f"http://127.0.0.1:{dbg}/json/version"); break
            except OSError: time.sleep(0.2)
        host = open_page(dbg, f"{web}/?secs=30&mute")
        wait(host, "document.getElementById('relayPill').className.includes('on')", 40)
        room = host.js("window.__host.room"); join = host.js("window.__host.joinUrl")
        print("host connected, room", room)
        phone = open_page(dbg, join + "&auto&mute&n=SimPhone", 390, 844)
        wait(phone, "!!window.__phone", 15)
        phone.js(SIM)
        wait(phone, "window.__phone.po && window.__phone.po.ok && !document.getElementById('ready').disabled", 15)
        print("phone: posture upright")
        time.sleep(4); host.shot(os.path.join(OUT, "host-training.png"))
        # (no tap: the training breath starts on its own once upright)
        cal = wait(phone, "window.__phone.cal ? JSON.stringify({swing: window.__phone.cal.swing, corr: window.__phone.cal.corr}) : (document.getElementById('ovFail').classList.contains('hidden') ? '' : 'FAILED')", 45)
        print("phone setup:", cal)
        if cal == "FAILED": print(phone.js("document.getElementById('ovHint').textContent")); return
        open_page(dbg, f"{web}/tools/fake-phones.html?r={room}&b=0&modes=follow,random", 600, 300)
        wait(host, "window.__host.players.size >= 3", 30)
        time.sleep(2); host.shot(os.path.join(OUT, "host-lobby.png"))
        host.js("document.getElementById('begin').click()")
        print("session started (30 s)")
        time.sleep(12); host.shot(os.path.join(OUT, "host-session.png")); phone.shot(os.path.join(OUT, "phone-session.png"))
        wait(host, "window.__host.sess.state === 'done'", 60)
        res = host.js("""JSON.stringify([...window.__host.players.values()].map(p => ({ name: p.last && p.last.n,
            syncs: p.cycles.map(c => c && Math.round(c.sync * 100)), done: p.cycles.filter(c => c && c.sync >= CONFIG.CYCLE_DONE_MIN).length })))""")
        for r in json.loads(res): print(f"  {r['name']:18s} sync per cycle {r['syncs']}  cycles in sync {r['done']}")
        print("group score:", host.js("document.getElementById('endScore').textContent"))
        time.sleep(1.5)
        host.shot(os.path.join(OUT, "host-end.png")); phone.shot(os.path.join(OUT, "phone-end.png"))
        print("screenshots in", OUT)
    finally:
        chrome.terminate(); httpd.shutdown()


if __name__ == "__main__":
    main()
