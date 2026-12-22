import datetime as dt
import io,json,tempfile,unittest,urllib.parse,urllib.error
from pathlib import Path
from unittest.mock import patch
from server import TripFlightFeed, TDXFeed, TW, Pickup
from ride_store import RideStore

DAY='2026-12-22'
class FlightBudget(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime(2026,12,22,8,0,tzinfo=TW)
        self.calls=[]
        self.landed=False
    def load(self,k,f,d):
        self.calls.append((k,f,d))
        return dict(state='available',scheduled=DAY+'T10:00:00+08:00',estimated=DAY+'T10:00:00+08:00',
                    terminal='2',remark='已抵達' if self.landed else '', actual=DAY+'T10:15:00+08:00' if self.landed else None)
    def new(self,store=None):
        return TripFlightFeed(lambda:self.now,store,loader=self.load,background=False)
    def test_arrival_eta_and_fifteen_mins(self):
        f=self.new()
        self.assertEqual(f('arrival','BR088',DAY)['terminal'],'2')
        for _ in range(100):f('arrival','BR88',DAY)
        self.now=self.now.replace(hour=9,minute=59)
        f('arrival','BR88',DAY)
        self.assertEqual(len(self.calls),1)
        self.now=self.now.replace(hour=10,minute=0)
        f('arrival','BR88',DAY)
        self.assertEqual(len(self.calls),2)
        self.now+=dt.timedelta(minutes=14,seconds=59)
        f('arrival','BR088',DAY)
        self.assertEqual(len(self.calls),2)
        self.now+=dt.timedelta(seconds=1)
        self.landed=True
        f('arrival','BR88',DAY)
        self.assertEqual(len(self.calls),3)
        self.now+=dt.timedelta(hours=3)
        f('arrival','BR88',DAY)
        self.assertEqual(len(self.calls),3)
    def test_departure_key_and_restart(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'ride.sqlite'
            f=self.new(RideStore(path=path))
            f('departure','BR265',DAY)
            self.now+=dt.timedelta(hours=8)
            x=self.new(RideStore(path=path))
            for _ in range(20):self.assertEqual(x('departure','BR0265',DAY)['terminal'],'2')
            self.assertEqual(len(self.calls),1)
            x('arrival','BR265',DAY)
            self.assertEqual(len(self.calls),2)
            x('departure','BR265','2026-12-23')
            self.assertEqual(len(self.calls),3)
    def test_no_poll_on_idle_or_far_future(self):
        f=self.new()
        f('arrival','BR88','2026-12-25')
        f('departure','BR265',DAY,allow=False)
        self.assertFalse(self.calls)
    def test_dispatch_time_fallback_and_delayed_eta(self):
        def loader(k,f,d):
            self.calls.append((k,f,d))
            if len(self.calls)==1:return {'state':'unavailable'}
            return dict(state='available',scheduled=DAY+'T10:00:00+08:00',estimated=DAY+'T13:00:00+08:00',remark='')
        f=TripFlightFeed(lambda:self.now,loader=loader,background=False)
        f('arrival','BR88',DAY,'10:00')
        self.now=self.now.replace(hour=9,minute=59)
        f('arrival','BR88',DAY,'10:00')
        self.assertEqual(len(self.calls),1)
        self.now=self.now.replace(hour=10,minute=0)
        f('arrival','BR88',DAY,'10:00')
        self.now=self.now.replace(hour=12,minute=59)
        f('arrival','BR88',DAY,'10:00')
        self.assertEqual(len(self.calls),2)
        self.now=self.now.replace(hour=13,minute=0)
        f('arrival','BR88',DAY,'10:00')
        self.assertEqual(len(self.calls),3)
    def test_targeted_odata_request(self):
        reqs=[]
        def opener(req,timeout):
            reqs.append(req)
            return io.BytesIO(json.dumps({'access_token':'fixture-0123456789-token-ok','expires_in':300} if len(reqs)==1 else []).encode())
        f=TDXFeed('id','secret',opener)
        self.assertEqual(f('BR088'),[])
        q=urllib.parse.parse_qs(urllib.parse.urlsplit(reqs[1].full_url).query)
        self.assertIn("AirlineID eq 'BR'",q['$filter'][0])
        self.assertIn("FlightNumber eq '88'",q['$filter'][0])
        self.assertIn("FlightNumber eq '088'",q['$filter'][0])
        self.assertIn('/Arrival/TPE',reqs[1].full_url)
    def test_month_block_persisted(self):
        class Blocked:
            last_bytes=1
            def __call__(inner,f):
                self.calls.append(f)
                raise urllib.error.HTTPError('https://invalid.example',403,'blocked',{},None)
        with tempfile.TemporaryDirectory() as tmp, patch('server.fetch_airport_bytes',side_effect=TimeoutError):
            path=Path(tmp)/'ride.sqlite'
            f=TripFlightFeed(lambda:self.now,RideStore(path=path),background=False)
            f.tdx={'arrival':Blocked(),'departure':Blocked()}
            f('arrival','BR88',DAY)
            x=TripFlightFeed(lambda:self.now,RideStore(path=path),background=False)
            x.tdx=f.tdx
            x('departure','BR265',DAY)
            self.assertEqual(self.calls,['BR88'])
            self.assertTrue(x.cache['flight:meta']['blocked'])
            self.now=dt.datetime(2027,1,1,8,tzinfo=TW)
            x('arrival','BR88','2027-01-01')
            self.assertEqual(self.calls,['BR88','BR88'])
    def test_http_400_stops_all_directions_and_logs_once(self):
        class Blocked:
            last_bytes=1
            def __call__(inner,f):
                self.calls.append(f)
                raise urllib.error.HTTPError('https://invalid.example',400,'blocked',{},None)
        with tempfile.TemporaryDirectory() as tmp, patch('server.fetch_airport_bytes',side_effect=TimeoutError):
            path=Path(tmp)/'ride.sqlite'
            f=TripFlightFeed(lambda:self.now,RideStore(path=path),background=False)
            f.tdx={'arrival':Blocked(),'departure':Blocked()}
            with self.assertLogs('gunicorn.error',level='INFO') as logs:
                f('arrival','BR88',DAY,'08:00')
                self.now+=dt.timedelta(minutes=30)
                f('arrival','BR88',DAY,'08:00')
                f('departure','BR265',DAY)
            self.assertEqual(sum('lookup start' in msg for msg in logs.output),1)
            self.assertTrue(any('TDX HTTP 400; suppressing' in msg for msg in logs.output))
            x=TripFlightFeed(lambda:self.now,RideStore(path=path),background=False)
            x.tdx=f.tdx
            x('departure','BR765',DAY)
            self.assertEqual(self.calls,['BR88'])
    def test_no_network_when_pickup_idle(self):
        app=Pickup('unused',clock=lambda:self.now)
        self.assertFalse(app.trip_flights.pending)
        self.assertEqual(app.trip_flights.cache,{})
if __name__=='__main__':unittest.main()
