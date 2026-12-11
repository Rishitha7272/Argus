"""Upstride check-in passes: make the shared secret, and make test passes.

    python upstride_pass.py new-secret                 # prints a new UPSTRIDE_SECRET for .env (both servers)
    python upstride_pass.py make 9924051005            # a 5-minute test pass, signed with .env's secret
    python upstride_pass.py make 9924051005 --event 3 --session 0
    python upstride_pass.py make 9924051005 --device test-phone-0001   # same --device = same phone

make_pass() below is also the reference for Upstride's server (docs/upstride/make-pass.js does
the same in Node.js). Only Upstride's SERVER may hold the secret, never its web page."""
import argparse
import base64
import hashlib
import hmac
import json
import secrets
import time
from pathlib import Path

PASS_LIFE = 5 * 60


def b64e(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b'=').decode()


def make_pass(secret, reg, device, event=None, session=None, life=PASS_LIFE):
    """Signed pass for the student signed in to Upstride.
    device: the phone's permanent id from Upstride's own cookie (16-128 characters).
    event/session: Argus ids (optional)."""
    payload = {'reg': str(reg).strip().upper(), 'device': str(device),
               'exp': int(time.time()) + life, 'nonce': secrets.token_urlsafe(16)}
    if event is not None:
        payload['event'], payload['session'] = int(event), int(session or 0)
    body = b64e(json.dumps(payload, separators=(',', ':')).encode())
    sig = hmac.new(secret.encode(), f'v1.{body}'.encode(), hashlib.sha256).digest()
    return f'v1.{body}.{b64e(sig)}'


def env_secret():
    p = Path(__file__).resolve().parent / '.env'
    for line in (p.read_text().splitlines() if p.exists() else []):
        if line.strip().startswith('UPSTRIDE_SECRET='):
            return line.split('=', 1)[1].strip()
    raise SystemExit('No UPSTRIDE_SECRET in .env. Run:  python upstride_pass.py new-secret')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    sub.add_parser('new-secret', help='print a new shared secret')
    m = sub.add_parser('make', help='make a test pass')
    m.add_argument('reg')
    m.add_argument('--event', type=int)
    m.add_argument('--session', type=int, default=0, help='0 = first session')
    m.add_argument('--device', default=None, help='phone id (16+ characters); default: a new phone each time')
    a = ap.parse_args()
    if a.cmd == 'new-secret':
        print('Add this line to .env on Argus AND to Upstride server settings (keep it secret):')
        print(f'UPSTRIDE_SECRET={secrets.token_urlsafe(32)}')
    else:
        device = a.device or 'test-' + secrets.token_urlsafe(12)
        print(make_pass(env_secret(), a.reg, device, a.event, a.session if a.event is not None else None))


if __name__ == '__main__':
    main()
