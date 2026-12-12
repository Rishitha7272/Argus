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

Limits: the location comes from the student's device. Fake-GPS apps and browser developer tools can report
any position, and a web page cannot detect that. This stops casual check-ins from outside the venue.

Hooked into app.py with:  import venue_api; venue_api.register(app, globals())"""
import math
import time

from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, Field

MAX_ACCURACY = 100          # metres: refuse readings less precise than this
RADIUS_MIN, RADIUS_MAX = 10, 500
DEFAULT_RADIUS = 50
_h = {}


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


class Location(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    accuracy: float = Field(gt=0, le=100000)


def check_location(eid, loc):
    """Raise 403 unless `loc` is inside the event's venue. Returns the distance in metres (None if no venue)."""
    v = venue(eid)
    if not v:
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
    guard, event, x, log = h['guard'], h['event'], h['x'], h['log']
    x('''CREATE TABLE IF NOT EXISTS venues(
           event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
           lat REAL NOT NULL, lng REAL NOT NULL, radius_m INTEGER NOT NULL,
           accuracy_m REAL NOT NULL, samples INTEGER NOT NULL, updated_at TEXT NOT NULL)''')
    ip = lambda request: request.client.host if request.client else '-'

    def out(eid):
        v = venue(eid)
        return {'set': bool(v), 'max_accuracy': MAX_ACCURACY, 'default_radius': DEFAULT_RADIUS, **(v or {})}

    @app.get('/api/events/{eid}/venue')
    def get_venue(eid: int, sid: str = Depends(guard)):
        event(eid)
        return out(eid)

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
        return out(eid)

    class SetRadius(BaseModel):
        radius: int = Field(ge=RADIUS_MIN, le=RADIUS_MAX)

    @app.patch('/api/events/{eid}/venue')
    def set_radius(eid: int, body: SetRadius, request: Request, sid: str = Depends(guard)):
        event(eid)
        if not venue(eid):
            raise HTTPException(409, 'Set the venue first.')
        x('UPDATE venues SET radius_m=? WHERE event_id=?', body.radius, eid)
        log('venue_radius', f'{eid} r={body.radius}m', ip(request))
        return out(eid)

    @app.delete('/api/events/{eid}/venue')
    def clear_venue(eid: int, request: Request, sid: str = Depends(guard)):
        event(eid)
        x('DELETE FROM venues WHERE event_id=?', eid)
        log('venue_cleared', str(eid), ip(request))
        return out(eid)
