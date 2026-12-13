"""Venue geofence: a student checking in from Upstride must be at the event's venue.

The admin stands in the venue and taps "Set venue here" in the dashboard: the browser takes location readings
for a few seconds and averages them (more accurate readings count more). Argus saves that centre and a radius
for the event. When a student starts an Upstride check-in, the page sends the phone's location and Argus
refuses it if the phone is outside the venue.

Rule: allowed if  distance <= radius + min(accuracy, radius)
  - accuracy is the phone's own error estimate in metres (GPS indoors is often off by 15-50 m), so a
    student inside the hall is not refused because of a drifting reading; the extra allowance is capped at
    one radius, so nobody further than 2 x radius is ever accepted;
  - readings vaguer than MAX_ACCURACY are refused (e.g. iPhone with Precise Location off, ~1-3 km).
No venue set for an event = no location check for it (the dashboard says so).

Venue Wi-Fi (second, independent check): every device on the same router reaches the internet through the
router's one public IP. The admin, connected to the venue Wi-Fi, taps "Add this network"; Argus saves the public
IP it sees (IPv4 exactly, IPv6 by its /64 network, since each phone gets its own IPv6 address). A student's
check-in is then accepted only from one of those networks. Behind Cloudflare Tunnel the real address comes from
the CF-Connecting-IP header, trusted only when the request arrives from cloudflared on this machine.
  - Needs a venue router with its own internet connection: on campus-wide Wi-Fi everyone shares the same IPs.
  - Mobile data, VPNs and iCloud Private Relay show a different address, so those students must turn them off.
  - The router's public IP can change (restart, provider): add the network again at the start of a session.
Each check applies when it is set up: location only, Wi-Fi only, or both (then both must pass).

Limits: the location comes from the student's device. Fake-GPS apps and browser developer tools can report
any position, and a web page cannot detect that. This stops casual check-ins from outside the venue.

Hooked into app.py with:  import venue_api; venue_api.register(app, globals())"""
import ipaddress
import math
import os
import time

from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, Field

MAX_ACCURACY = 100          # metres: refuse readings less precise than this
RADIUS_MIN, RADIUS_MAX = 10, 500
MAX_NETWORKS = 5
WIFI_REFUSED = ('Connect to the venue Wi-Fi to give attendance. Mobile data, VPNs and iCloud Private Relay '
                'are not accepted: turn them off and try again.')
DEFAULT_RADIUS = 50
_h = {}
# On/off switches, read from .env at start-up (default on). Turn off for testing from anywhere:
#   CHECK_LOCATION=false   CHECK_WIFI=false
# Off = the check is skipped everywhere (events and training); saved venues and networks are kept.
CHECKS = {'location': True, 'wifi': True}


def distance_m(lat1, lng1, lat2, lng2):
    """Great-circle distance in metres (haversine)."""
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def venue(eid):
    r = _h['q']('SELECT lat, lng, radius_m, accuracy_m, samples, updated_at FROM venues WHERE event_id=?', eid)
    return dict(r[0]) if r else None


def client_ip(request):
    """The caller's real address. Through Cloudflare Tunnel, cloudflared connects from this machine and passes
    the visitor's address in CF-Connecting-IP (Cloudflare sets it; visitors cannot); trust it only then."""
    peer = request.client.host if request.client else ''
    try:
        local = ipaddress.ip_address(peer).is_loopback
    except ValueError:
        local = False
    cf = (request.headers.get('cf-connecting-ip') or '').strip()
    return cf if local and cf else peer


def network_of(ip):
    """Network key for matching: an IPv4 address as is, an IPv6 address by its /64. None if not public."""
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return None
    if a.version == 6 and a.ipv4_mapped:
        a = a.ipv4_mapped
    if not a.is_global:
        return None
    if a.version == 4:
        return str(a)
    return str(ipaddress.ip_network(f'{a}/64', strict=False))


def networks(eid):
    return [r['network'] for r in _h['q']('SELECT network FROM venue_networks WHERE event_id=? ORDER BY added_at', eid)]


def check_network(eid, request):
    """Raise 403 unless the request comes from one of the event's venue networks.
    Returns the matched network (None if no venue Wi-Fi is set)."""
    return network_in(networks(eid), request)


def network_in(allowed, request):
    """Raise 403 unless the request comes from one of `allowed` (no check if it is empty or switched off)."""
    if not allowed or not CHECKS['wifi']:
        return None
    net = network_of(client_ip(request))
    if net not in allowed:
        raise HTTPException(403, WIFI_REFUSED)
    return net


class Location(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    accuracy: float = Field(gt=0, le=100000)


def check_location(eid, loc):
    """Raise 403 unless `loc` is inside the event's venue. Returns the distance in metres (None if no venue)."""
    return location_in(venue(eid), loc)


def location_in(v, loc):
    """Raise 403 unless `loc` is inside venue `v` ({lat, lng, radius_m}; no check if None or switched off)."""
    if not v or not CHECKS['location']:
        return None
    if loc is None:
        raise HTTPException(403, 'Allow location access so Argus can confirm you are at the venue, then try again.')
    if loc.accuracy > MAX_ACCURACY:
        raise HTTPException(403, f'Your location is too imprecise (about {round(loc.accuracy)} m). Turn on '
                                 'Precise Location / GPS, move near a window, and try again.')
    d = distance_m(v['lat'], v['lng'], loc.lat, loc.lng)
    if d > v['radius_m'] + min(loc.accuracy, v['radius_m']):
        raise HTTPException(403, f'You are about {round(d)} m from the venue. Attendance can only be given '
                                 f'at the venue (within {v["radius_m"]} m).')
    return d


def register(app, h):
    _h.update(h)
    env = h.get('ENV', {})
    for k in CHECKS:
        val = os.environ.get(f'CHECK_{k.upper()}') or env.get(f'CHECK_{k.upper()}') or 'true'
        CHECKS[k] = val.strip().lower() not in ('false', '0', 'no', 'off')
    off = [k for k, on in CHECKS.items() if not on]
    if off:
        print(f"Venue checks OFF for testing: {', '.join(off)} (set CHECK_LOCATION / CHECK_WIFI=true in .env to turn on).")
    guard, event, x, log = h['guard'], h['event'], h['x'], h['log']
    x('''CREATE TABLE IF NOT EXISTS venues(
           event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
           lat REAL NOT NULL, lng REAL NOT NULL, radius_m INTEGER NOT NULL,
           accuracy_m REAL NOT NULL, samples INTEGER NOT NULL, updated_at TEXT NOT NULL)''')
    x('''CREATE TABLE IF NOT EXISTS venue_networks(
           event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
           network TEXT NOT NULL, added_at TEXT NOT NULL, PRIMARY KEY(event_id, network))''')
    ip = lambda request: client_ip(request) or '-'

    def out(eid, request=None):
        v = venue(eid)
        mine = network_of(client_ip(request)) if request is not None else None
        nets = networks(eid)
        return {'set': bool(v), 'max_accuracy': MAX_ACCURACY, 'default_radius': DEFAULT_RADIUS, **(v or {}),
                'networks': nets, 'your_network': mine, 'on_venue_wifi': bool(mine and mine in nets)}

    @app.get('/api/events/{eid}/venue')
    def get_venue(eid: int, request: Request, sid: str = Depends(guard)):
        event(eid)
        return out(eid, request)

    @app.post('/api/events/{eid}/venue/networks')
    def add_network(eid: int, request: Request, sid: str = Depends(guard)):
        """Add the network this admin device is on (connect it to the venue Wi-Fi first)."""
        event(eid)
        net = network_of(client_ip(request))
        if not net:
            raise HTTPException(422, 'Argus cannot see a public internet address for this device. Open Argus '
                                     'through its Cloudflare (https) address while connected to the venue Wi-Fi.')
        nets = networks(eid)
        if net not in nets:
            if len(nets) >= MAX_NETWORKS:
                raise HTTPException(409, f'At most {MAX_NETWORKS} networks per event. Clear them and add again.')
            x('INSERT INTO venue_networks(event_id,network,added_at) VALUES(?,?,?)',
              eid, net, time.strftime('%Y-%m-%dT%H:%M:%S'))
            log('venue_wifi_added', f'{eid} {net}', ip(request))
        return out(eid, request)

    @app.delete('/api/events/{eid}/venue/networks')
    def clear_networks(eid: int, request: Request, sid: str = Depends(guard)):
        event(eid)
        x('DELETE FROM venue_networks WHERE event_id=?', eid)
        log('venue_wifi_cleared', str(eid), ip(request))
        return out(eid, request)

    class SetVenue(BaseModel):
        lat: float = Field(ge=-90, le=90)
        lng: float = Field(ge=-180, le=180)
        radius: int = Field(DEFAULT_RADIUS, ge=RADIUS_MIN, le=RADIUS_MAX)
        accuracy: float = Field(gt=0, le=10000)   # of the averaged centre
        samples: int = Field(1, ge=1, le=1000)

    @app.put('/api/events/{eid}/venue')
    def set_venue(eid: int, body: SetVenue, request: Request, sid: str = Depends(guard)):
        event(eid)
        x('''INSERT INTO venues(event_id,lat,lng,radius_m,accuracy_m,samples,updated_at) VALUES(?,?,?,?,?,?,?)
             ON CONFLICT(event_id) DO UPDATE SET lat=excluded.lat, lng=excluded.lng, radius_m=excluded.radius_m,
               accuracy_m=excluded.accuracy_m, samples=excluded.samples, updated_at=excluded.updated_at''',
          eid, round(body.lat, 7), round(body.lng, 7), body.radius, round(body.accuracy, 1), body.samples,
          time.strftime('%Y-%m-%dT%H:%M:%S'))
        log('venue_set', f'{eid} {body.lat:.6f},{body.lng:.6f} r={body.radius}m '
                         f'±{body.accuracy:.0f}m n={body.samples}', ip(request))
        return out(eid, request)

    class SetRadius(BaseModel):
        radius: int = Field(ge=RADIUS_MIN, le=RADIUS_MAX)

    @app.patch('/api/events/{eid}/venue')
    def set_radius(eid: int, body: SetRadius, request: Request, sid: str = Depends(guard)):
        event(eid)
        if not venue(eid):
            raise HTTPException(409, 'Set the venue first.')
        x('UPDATE venues SET radius_m=? WHERE event_id=?', body.radius, eid)
        log('venue_radius', f'{eid} r={body.radius}m', ip(request))
        return out(eid, request)

    @app.delete('/api/events/{eid}/venue')
    def clear_venue(eid: int, request: Request, sid: str = Depends(guard)):
        event(eid)
        x('DELETE FROM venues WHERE event_id=?', eid)
        log('venue_cleared', str(eid), ip(request))
        return out(eid, request)
