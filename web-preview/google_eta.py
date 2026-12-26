"""Opt-in Google Routes ETA. Never persist route results or GPS coordinates."""
import json
import math
import os
import re
import urllib.request

ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes"
ETA_INTERVAL = 300
DAILY_LIMIT = 100
MONTHLY_LIMIT = 3100

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def valid_key(value):
    return value if isinstance(value,str) and re.fullmatch(r"[A-Za-z0-9_-]{20,100}",value) else ""

class GoogleETA:
    def __init__(self, store, *, routes_key=None, embed_key=None, open_url=None):
        self.store=store
        self.routes_key=valid_key(routes_key if routes_key is not None else os.getenv("PICKUP_GOOGLE_ROUTES_KEY",""))
        self.embed_key=valid_key(embed_key if embed_key is not None else os.getenv("PICKUP_GOOGLE_EMBED_KEY",""))
        self.enabled=bool(store and self.routes_key and self.embed_key and self.routes_key!=self.embed_key)
        self.open_url=open_url or urllib.request.build_opener(NoRedirect()).open

    def estimate(self, point, target, now):
        if not self.enabled:return None
        # Charge protection: count every attempted external request before it starts.
        # No retries or exceptions may bypass the transactional reservation.
        try:
            if not self.store.reserve_google_route(now, DAILY_LIMIT, MONTHLY_LIMIT):
                return None
            payload={
                "origin":{"location":{"latLng":{"latitude":point["lat"],"longitude":point["lon"]}}},
                "destination":{"address":target},
                "travelMode":"DRIVE",
                "routingPreference":"TRAFFIC_AWARE_OPTIMAL",
                "languageCode":"zh-TW","regionCode":"TW"
            }
            req=urllib.request.Request(ROUTES_URL,json.dumps(payload).encode(),headers={
                "Content-Type":"application/json",
                "X-Goog-Api-Key":self.routes_key,
                "X-Goog-FieldMask":"routes.duration"
            },method="POST")
            with self.open_url(req,timeout=5) as response:
                raw=response.read(16385)
                if len(raw)>16384:return None
            data=json.loads(raw)
            routes=data.get("routes")
            if not isinstance(routes,list) or not routes:return None
            value=routes[0].get("duration","")
            if not isinstance(value,str) or not re.fullmatch(r"[0-9]{1,5}(?:[.][0-9]{1,9})?s",value):return None
            seconds=float(value[:-1])
            if not math.isfinite(seconds) or not 0<=seconds<=21600:return None
            return {"minutes":math.ceil(seconds/60),"target":target,"embed_key":self.embed_key}
        except Exception:
            # Optional service: no details, keys, coordinates or provider errors in logs.
            return None
