"""Tell Upstride where Argus is reachable, so a new Cloudflare quick-tunnel address needs no manual update.

Every 30 seconds Argus asks the cloudflared programs running on this laptop for their public address
(cloudflared's local metrics page, http://127.0.0.1:20241-20250/quicktunnel), checks which one leads back to
THIS Argus (GET <address>/api/upstride/instance must return this process's random id), and sends it to
Upstride:

    POST <UPSTRIDE_URL>/api/argus-url  {"url": ..., "ts": <unix seconds>, "sig": ...}
    sig = base64url(HMAC-SHA256(UPSTRIDE_SECRET, "argus-url.v1." + url + "." + ts))

It sends again when the address changes, and every 10 minutes anyway.

Settings in .env:
    UPSTRIDE_SECRET=...                    already there (same value as Upstride's)
    UPSTRIDE_URL=https://<upstride>.vercel.app   where to report; default: the first https address in
                                           UPSTRIDE_ORIGIN that isn't localhost or the placeholder
    ARGUS_PUBLIC_URL=https://argus.example.com   optional: a fixed address (named tunnel); skips the search

Hooked into app.py with:  import argus_address; argus_address.register(app, setting)"""
import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

INSTANCE = secrets.token_urlsafe(16)   # proves a tunnel address leads to this very process
METRICS_PORTS = range(20241, 20251)    # where cloudflared serves its local metrics by default
CHECK_EVERY = 30
RESEND_EVERY = 10 * 60
PLACEHOLDER_ORIGIN = 'https://upstride.example.com'


def _get_json(url, timeout):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Argus'}), timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8') or '{}')


def tunnel_addresses():
    """Public https addresses of the cloudflared quick tunnels running on this laptop."""
    found = []
    for port in METRICS_PORTS:
        try:
            host = _get_json(f'http://127.0.0.1:{port}/quicktunnel', 1).get('hostname')
        except (OSError, ValueError):
            continue
        if host:
            found.append(f'https://{host}')
    return found


def leads_here(url):
    try:
        return _get_json(f'{url}/api/upstride/instance', 8).get('instance') == INSTANCE
    except (OSError, ValueError):
        return False


def sign(secret, url, ts):
    mac = hmac.new(secret.encode(), f'argus-url.v1.{url}.{ts}'.encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode().rstrip('=')


def report(upstride_url, secret, url):
    """POST the address to Upstride. Returns (ok, message)."""
    ts = int(time.time())
    body = json.dumps({'url': url, 'ts': ts, 'sig': sign(secret, url, ts)}).encode()
    req = urllib.request.Request(f'{upstride_url}/api/argus-url', data=body, method='POST',
                                 headers={'Content-Type': 'application/json', 'User-Agent': 'Argus'})
    try:
        with urllib.request.urlopen(req, timeout=15):
            return True, 'ok'
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read().decode('utf-8')).get('detail')
        except ValueError:
            detail = None
        return False, f'{e.code} {detail or e.reason}'
    except OSError as e:
        return False, str(e)


def upstride_url_from(setting):
    explicit = setting('UPSTRIDE_URL').strip().rstrip('/')
    if explicit:
        return explicit
    for o in setting('UPSTRIDE_ORIGIN').split(','):
        o = o.strip().rstrip('/')
        host = urlsplit(o).hostname or ''
        if o.startswith('https://') and o != PLACEHOLDER_ORIGIN and host not in ('localhost', '127.0.0.1'):
            return o
    return ''


def register(app, setting):
    @app.get('/api/upstride/instance')
    def upstride_instance():
        """Lets Argus recognise its own tunnel address (a random id, nothing else)."""
        return {'instance': INSTANCE}

    secret = setting('UPSTRIDE_SECRET')
    upstride = upstride_url_from(setting)
    fixed = setting('ARGUS_PUBLIC_URL').strip().rstrip('/')
    if not secret or not upstride:
        print('Argus address reporting is off: set UPSTRIDE_SECRET and UPSTRIDE_URL (Upstride\'s https address) in .env.')
        return

    def loop():
        last_url, last_sent = None, 0.0
        while True:
            try:
                url = fixed or next((u for u in tunnel_addresses() if leads_here(u)), None)
                if url and (url != last_url or time.time() - last_sent > RESEND_EVERY):
                    ok, msg = report(upstride, secret, url)
                    if ok:
                        if url != last_url:
                            print(f'Told Upstride ({upstride}) that Argus is at {url}')
                        last_url, last_sent = url, time.time()
                    else:
                        print(f'Could not tell Upstride the Argus address: {msg}')
            except Exception as e:      # never let reporting stop Argus
                print(f'Argus address reporting error: {e}')
            time.sleep(CHECK_EVERY)

    threading.Thread(target=loop, name='argus-address', daemon=True).start()
    print(f'Argus will report its tunnel address to {upstride}')
