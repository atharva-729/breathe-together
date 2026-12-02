"""Hard-case phones in headless Chrome, through the real relay. Standard library only.

    python tools/e2e_hard.py

Each case is a phone page fed (or not fed) synthetic sensor events; none of them may end up stuck:
  nomotion   no motion events at all          -> full-screen help on the phone, "no motion readings" on the laptop
  reclined   leaning back 30 deg the whole time -> takes that as upright after POSTURE_ADOPT_S, then trains normally
  weak       0.25 deg breath in 0.5 deg jitter  -> fails the strict bar, then "ready (weak signal)"
  orient     only deviceorientation, no devicemotion data -> trains from the orientation reading
"""
import os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import e2e

# th0: steady lean (deg); amp: breath tilt (deg, peak to peak / 2); jit: jitter (deg); kind: devicemotion | orientation
SIM = """((th0, amp, jit, kind) => { const buf = []; setInterval(() => { const now = performance.now(); buf.push([now, window.__phone.target()]);
    while (buf.length > 1 && buf[0][0] < now - 400) buf.shift();
    const deg = th0 + amp * (buf[0][1] - 0.5) * 2 + (Math.random() - 0.5) * jit;
    if (kind === "orientation") {
      window.dispatchEvent(new DeviceMotionEvent("devicemotion", { interval: 16 }));   // empty, like a phone without accelerometer data
      window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 90 - deg, gamma: 1 }));
    } else {
      const th = deg * Math.PI / 180;
      window.dispatchEvent(new DeviceMotionEvent("devicemotion", { accelerationIncludingGravity: { x: 0.2, y: 9.81 * Math.cos(th), z: 9.81 * Math.sin(th) },
        rotationRate: { alpha: 0, beta: 0, gamma: 0 }, interval: 16 }));
    } }, 16); })(%s, %s, %s, "%s"); true"""

CASES = [("reclined", 30, 3, 0.15, "motion"), ("weak", 0, 0.12, 0.5, "motion"), ("orient", 0, 3, 0.15, "orientation")]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    import functools, http.server, subprocess, tempfile, threading, urllib.request
    os.makedirs(e2e.OUT, exist_ok=True)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(type("Q", (http.server.SimpleHTTPRequestHandler,), {"log_message": lambda *a: None}), directory=e2e.ROOT))
    httpd.handle_error = lambda *a: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    web = f"http://localhost:{httpd.server_address[1]}"
    dbg = 9334
    chrome = subprocess.Popen([e2e.chrome_exe(), "--headless=new", "--mute-audio", f"--remote-debugging-port={dbg}", f"--user-data-dir={tempfile.mkdtemp(prefix='bt-chrome-')}",
        "--no-first-run", "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ok = True
    try:
        for _ in range(50):
            try: urllib.request.urlopen(f"http://127.0.0.1:{dbg}/json/version"); break
            except OSError: time.sleep(0.2)
        host = e2e.open_page(dbg, f"{web}/?secs=30&mute")
        e2e.wait(host, "document.getElementById('relayPill').className.includes('on')", 40)
        join = host.js("window.__host.joinUrl")

        # no motion at all
        p = e2e.open_page(dbg, join + "&auto&mute&n=NoMotion", 390, 844)
        e2e.wait(p, "!document.getElementById('noMotion').classList.contains('hidden')", 15)
        st = e2e.wait(host, "(() => { const p = [...window.__host.players.values()].find(p => p.last && p.last.n === 'NoMotion'); return p && p.last.sg === 'nomotion' ? 'nomotion' : ''; })()", 15)
        print("nomotion : help screen shown on the phone, laptop sees", st)
        p.shot(os.path.join(e2e.OUT, "phone-nomotion.png"))

        # the rest: each must reach "ready"
        phones = {}
        for name, th0, amp, jit, kind in CASES:
            ph = e2e.open_page(dbg, join + f"&auto&mute&n={name}", 390, 844)
            e2e.wait(ph, "!!window.__phone", 15)
            ph.js(SIM % (th0, amp, jit, kind))
            phones[name] = ph
        t0 = time.time()
        for name, ph in phones.items():
            try:
                e2e.wait(ph, "window.__phone.st === 2", 150)
                print(f"{name:9s}: ready after {time.time() - t0:5.1f} s  {ph.js('document.getElementById(' + chr(39) + 'info' + chr(39) + ').textContent')}")
            except Exception as ex:
                ok = False
                print(f"{name:9s}: NOT READY ({ex})  last voice: {ph.js('document.getElementById(' + chr(39) + 'voiceTxt' + chr(39) + ').textContent')}")
        time.sleep(1)
        host.shot(os.path.join(e2e.OUT, "host-hard.png"))
        print("Begin enabled with the no-motion phone still here:", not host.js("document.getElementById('begin').disabled"),
              "| Begin anyway shown:", not host.js("document.getElementById('beginAnyway').classList.contains('hidden')"))
        print("screenshots in", e2e.OUT)
    finally:
        chrome.terminate(); httpd.shutdown()
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
