"""How many people can one session take? Fake phones through the real relay, headless and silent.

    python tools/e2e_crowd.py [8,12,16,20]

For each group size: a fresh room, N fake phones that breathe with the cue (each with its own relay connection,
12 messages a second like a real phone), message rate received per phone, a 30 s session, average sync, and a
screenshot of the laptop screen (tools/out/crowd-N.png).
"""
import functools, http.server, os, subprocess, sys, tempfile, threading, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sizes = [int(x) for x in (sys.argv[1] if len(sys.argv) > 1 else "8,12,16,20").split(",")]
    os.makedirs(e2e.OUT, exist_ok=True)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(type("Q", (http.server.SimpleHTTPRequestHandler,), {"log_message": lambda *a: None}), directory=e2e.ROOT))
    httpd.handle_error = lambda *a: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    web = f"http://localhost:{httpd.server_address[1]}"
    dbg = 9337
    chrome = subprocess.Popen([e2e.chrome_exe(), "--headless=new", "--mute-audio", f"--remote-debugging-port={dbg}", f"--user-data-dir={tempfile.mkdtemp(prefix='bt-chrome-')}",
        "--no-first-run", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(f"http://127.0.0.1:{dbg}/json/version"); break
            except OSError: time.sleep(0.2)
        for n in sizes:
            host = e2e.open_page(dbg, f"{web}/?secs=30&mute", 1366, 650)
            e2e.wait(host, "document.getElementById('relayPill').className.includes('on')", 40)
            room = host.js("window.__host.room")
            e2e.open_page(dbg, f"{web}/tools/fake-phones.html?r={room}&b=0&modes=" + ",".join(["follow"] * n), 600, 300)
            e2e.wait(host, f"window.__host.players.size >= {n}", 90)
            seq = "JSON.stringify([...window.__host.players.values()].map(p => p.last ? p.last.seq : 0))"
            import json
            a = json.loads(host.js(seq)); time.sleep(10); b = json.loads(host.js(seq))
            rates = sorted((y - x) / 10 for x, y in zip(a, b))
            host.js("document.getElementById('begin').click(); true")
            time.sleep(14); host.shot(os.path.join(e2e.OUT, f"crowd-{n}.png"))
            e2e.wait(host, "window.__host.sess.state === 'done'", 90)
            syncs = json.loads(host.js("JSON.stringify([...window.__host.players.values()].map(p => { const c = p.cycles.filter(Boolean); return c.length ? Math.round(c.reduce((a, x) => a + x.sync, 0) / c.length * 100) : null; }))"))
            ok = [s for s in syncs if s is not None]
            print(f"{n:3d} people: received {rates[0]:.1f}-{rates[-1]:.1f} msgs/s per phone (sent 12) | sync avg {sum(ok) / max(1, len(ok)):.0f}, lowest {min(ok) if ok else '-'}, scored {len(ok)}/{n}", flush=True)
            for t in json.loads(urllib.request.urlopen(f"http://127.0.0.1:{dbg}/json").read()):
                if t.get("type") == "page" and "about:blank" not in t.get("url", ""): urllib.request.urlopen(f"http://127.0.0.1:{dbg}/json/close/{t['id']}")
            time.sleep(2)
    finally:
        chrome.terminate(); httpd.shutdown()


if __name__ == "__main__":
    main()
