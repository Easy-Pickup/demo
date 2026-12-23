import datetime as dt
import unittest
from server import Pickup,TW,dispatch_airport
class Airport(unittest.TestCase):
    def test_songshan_never_calls_tpe_feed(self):
        calls=[]
        def lookup(f,d):calls.append((f,d));return {'state':'unavailable'}
        app=Pickup('mock-test-only-secret-20261223',lambda:dt.datetime(2026,12,23,18,tzinfo=TW),lookup,departure_lookup=lookup)
        tsa={'kind':'arrival','flight':'B7501','day':'2026-12-24','details':{'pickup':'松山機場'}}
        self.assertEqual(dispatch_airport(tsa),'TSA');self.assertEqual(app.ride_flight(tsa)['state'],'unavailable')
        legacy=dict(tsa,details={},dispatch_original='12/24 松山機場 B7501—13:10)接機\n測試')
        self.assertEqual(dispatch_airport(legacy),'TSA');self.assertEqual(app.ride_flight(legacy)['state'],'unavailable')
        self.assertEqual(calls,[])
        tpe=dict(tsa,details={'pickup':'桃園機場'})
        self.assertEqual(dispatch_airport(tpe),'TPE');app.ride_flight(tpe);self.assertEqual(calls,[('B7501','2026-12-24')])
    def test_songshan_departure(self):
        self.assertEqual(dispatch_airport({'kind':'departure','details':{'dropoff':'台北松山機場'}}),'TSA')
if __name__=='__main__':unittest.main()
