"""Make an HTTPS certificate so phones on the Wi-Fi can open Argus and use the camera.
Phone browsers only allow the camera on https:// pages.

    python make_cert.py            # uses this laptop's current Wi-Fi address
    python make_cert.py 10.0.4.17  # or name the address yourself

Writes certs/cert.pem and certs/key.pem. Run it again if the laptop's Wi-Fi address changes.
The certificate is self-signed, so phones show a "not private" warning the first time:
tap Advanced -> Proceed (Chrome) or Show Details -> visit this website (Safari)."""
import ipaddress
import socket
import subprocess
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent / 'certs'


def wifi_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))      # sends nothing; only picks the outgoing interface
        return s.getsockname()[0]
    except OSError:
        return None
    finally:
        s.close()


def main():
    ip = sys.argv[1] if len(sys.argv) > 1 else wifi_ip()
    try:
        ipaddress.ip_address(ip or '')
    except ValueError:
        raise SystemExit('Could not find the Wi-Fi address. Run:  python make_cert.py <laptop Wi-Fi IP>')
    OUT.mkdir(exist_ok=True)
    san = f'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:{ip}'
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '825',
                    '-keyout', str(OUT / 'key.pem'), '-out', str(OUT / 'cert.pem'),
                    '-subj', '/CN=Argus attendance', '-addext', san], check=True, capture_output=True)
    (OUT / 'key.pem').chmod(0o600)
    print(f'Certificate written to {OUT} for {ip}.')
    print('Start the server with:  python app.py')
    print(f'Phones open:            https://{ip}:8443')


if __name__ == '__main__':
    main()
