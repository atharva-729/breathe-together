"""Serve this folder over HTTPS on the local network, so phones on the same Wi-Fi can use the mic.

    python serve.py          then open https://<laptop-ip>:8443/host.html on the laptop
                             (accept the certificate warning once on the laptop and on each phone)

Not needed for the live site: GitHub Pages already serves it over HTTPS.
Standard library only, plus the `openssl` command for a self-signed certificate (Git for Windows ships one).
The LAN IP and certificate code are copied from desk-band's server.py.
"""
import functools, http.server, os, shutil, socket, ssl, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
CERTS = os.path.join(HERE, ".certs")
PORT = int(os.environ.get("BREATHE_PORT", 8443))


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))  # no packet is sent
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def ensure_cert(ip):
    os.makedirs(CERTS, exist_ok=True)
    cert, key = os.path.join(CERTS, f"cert-{ip}.pem"), os.path.join(CERTS, f"key-{ip}.pem")
    if os.path.exists(cert) and os.path.exists(key):
        return cert, key
    exe = shutil.which("openssl") or sys.exit("Need the `openssl` command (comes with Git for Windows) to make a certificate.")
    base = [exe, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "365", "-subj", "/CN=breathe-together"]
    r = subprocess.run(base + ["-addext", f"subjectAltName=IP:{ip},DNS:localhost"], capture_output=True)
    if r.returncode != 0:
        subprocess.run(base, check=True, capture_output=True)
    return cert, key


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main():
    ip = lan_ip()
    cert, key = ensure_cert(ip)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(cert, key)
    httpd = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), functools.partial(Quiet, directory=HERE))
    httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
    print(f"\n  Host (open on the laptop):  https://{ip}:{PORT}/host.html")
    print("  Phones: scan the QR code on the host page (same Wi-Fi). Accept the certificate warning once.\n  Ctrl+C to stop.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  bye")


if __name__ == "__main__":
    main()
