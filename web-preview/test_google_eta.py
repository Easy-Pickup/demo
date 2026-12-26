import datetime as dt
import io
import json
import tempfile
import threading
import unittest
from pathlib import Path
from wsgiref.simple_server import make_server
from google_eta import GoogleETA, DAILY_LIMIT, MONTHLY_LIMIT, ROUTES_URL
from ride_store import RideStore
from server import Pickup, TW, Quiet, arrival_eta_target
import test_mvp as fixture
KEY=fixture.KEY
TODAY=fixture.TODAY

ROUTES='fake-route-key-with-no-real-Google-access'
EMBED='fake-embed-key-with-no-real-Google-access'
NOW=dt.datetime(2026,12,19,20,0,tzinfo=TW)
class GoogleETAUnit(unittest.TestCase):
    def test_quota_atomic_restart_and_rollover(self):
        self.assertEqual((DAILY_LIMIT,MONTHLY_LIMIT),(100,3100))
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'quota.sqlite'
            store=RideStore(path=p)
            self.assertTrue(store.reserve_google_route(NOW,2,3))
            outcomes=[]
            def attempt():
                outcomes.append(RideStore(path=p).reserve_google_route(NOW,2,3))
            threads=[threading.Thread(target=attempt) for _ in range(6)]
            for t in threads:t.start()
            for t in threads:t.join()
            self.assertEqual(outcomes.count(True),1)
            self.assertFalse(RideStore(path=p).reserve_google_route(NOW,2,3))
            self.assertTrue(store.reserve_google_route(NOW+dt.timedelta(days=1),2,3))
            self.assertFalse(store.reserve_google_route(NOW+dt.timedelta(days=1),2,3))
            with store.db() as db:
                self.assertEqual(dict(db.execute('SELECT bucket,calls FROM ep_route_usage')),{'month:2026-12':3,'day:2026-12-19':2,'day:2026-12-20':1})
            self.assertTrue(store.reserve_google_route(dt.datetime(2027,1,1,tzinfo=TW),2,3))

    def test_request_has_no_pii_key_is_server_only_and_failure_counts(self):
        with tempfile.TemporaryDirectory() as tmp:
            store=RideStore(path=Path(tmp)/'quota.sqlite')
            calls=[]
            def fake(req,timeout):calls.append(req);return io.BytesIO(b'{"routes":[{"duration":"480.1s"}]}')
            point={'lat':25.0,'lon':121.0,'accuracy':10,'name':'not sent','phone':'not sent'}
            target='桃園國際機場第二航廈'
            for eta in (GoogleETA(store,routes_key='',embed_key=EMBED,open_url=fake),GoogleETA(store,routes_key=ROUTES,embed_key=ROUTES,open_url=fake),GoogleETA(None,routes_key=ROUTES,embed_key=EMBED,open_url=fake)):
                self.assertIsNone(eta.estimate(point,target,NOW))
            self.assertEqual(len(calls),0)
            eta=GoogleETA(store,routes_key=ROUTES,embed_key=EMBED,open_url=fake)
            self.assertEqual(eta.estimate(point,target,NOW),{'minutes':9,'target':target,'embed_key':EMBED})
            req=calls[0];self.assertEqual(req.full_url,ROUTES_URL)
            self.assertEqual(json.loads(req.data),{'origin':{'location':{'latLng':{'latitude':25.0,'longitude':121.0}}},'destination':{'address':target},'travelMode':'DRIVE','routingPreference':'TRAFFIC_AWARE_OPTIMAL','languageCode':'zh-TW','regionCode':'TW'})
            self.assertEqual(req.get_header('X-goog-fieldmask'),'routes.duration')
            def failing(req,timeout):raise OSError('fake failure')
            self.assertIsNone(GoogleETA(store,routes_key=ROUTES,embed_key=EMBED,open_url=failing).estimate(point,target,NOW))
            with store.db() as db:self.assertEqual(db.execute("SELECT calls FROM ep_route_usage WHERE bucket='day:2026-12-19'").fetchone()[0],2)
    def test_terminal_requires_known_airport_and_terminal(self):
        ride={'kind':'arrival','details':{'pickup':'桃園國際機場第二航廈'}}
        self.assertEqual(arrival_eta_target(ride),'桃園國際機場第二航廈')
        self.assertEqual(arrival_eta_target({'kind':'arrival','details':{'pickup':'桃園機場'}}),'')
        self.assertEqual(arrival_eta_target({'kind':'arrival','details':{}},{'state':'available','airport':'TPE','terminal':'1'}),'桃園國際機場第一航廈')
        self.assertEqual(arrival_eta_target({'kind':'arrival','details':{'pickup':'松山機場'}},{'state':'available','airport':'TPE','terminal':'1'}),'')
        self.assertEqual(arrival_eta_target({'kind':'departure','details':{'pickup':'桃園機場第二航廈'}}),'')

class GoogleETAHTTP(unittest.TestCase):
    req=fixture.HTTP.req
    driver=fixture.HTTP.driver
    claim=fixture.HTTP.claim
    def setUp(self):
        self.clock=NOW
        self.temp=tempfile.TemporaryDirectory()
        self.store=RideStore(path=Path(self.temp.name)/'test.sqlite')
        self.calls=[]
        def fake(req,timeout):self.calls.append(req);return io.BytesIO(b'{"routes":[{"duration":"480s"}]}')
        self.eta=GoogleETA(self.store,routes_key=ROUTES,embed_key=EMBED,open_url=fake)
        self.app=Pickup(KEY,lambda:self.clock,flight_lookup=lambda *a:{'state':'unavailable'},store=self.store,google_eta=self.eta)
        self.srv=make_server('127.0.0.1',0,self.app,handler_class=Quiet)
        self.t=threading.Thread(target=self.srv.serve_forever,daemon=True);self.t.start()
    def tearDown(self):
        self.srv.shutdown();self.srv.server_close();self.t.join();self.temp.cleanup()
    def test_eligibility_privacy_throttle_pause_and_renew(self):
        status,ride,_=self.req('/api/driver/rides',KEY,{'flight':'JX714','day':TODAY,'kind':'arrival','details':{'pickup':'桃園國際機場第二航廈','dropoff':'測試地址'},'plate':'TEST-123','phone':'0900000001'})
        self.assertEqual(status,201)
        key=ride['passenger'];cookie=self.claim(ride)
        path='/api/passenger/eta';state='/api/passenger/state'
        read=lambda:self.req(path,key,cookie=cookie)[1]['eta']
        self.assertEqual(self.req(path,key)[0],401)
        stream=self.driver(ride,'start',{'map_allowed':True})[1]['stream']
        sample={'lat':25.0,'lon':121.0,'accuracy':10,'stream':stream}
        self.driver(ride,'point',sample)
        self.assertIsNone(read())
        self.req('/api/passenger/progress',key,{'stage':'ready_for_pickup'},cookie)
        self.assertIsNone(read())
        version=self.req('/api/driver/rides/'+ride['id']+'/passenger-point',KEY)[1]['progress']['updated']
        self.driver(ride,'seen',{'versions':{'progress':version}})
        self.assertEqual(self.req(state,key,cookie=cookie)[1]['eta_target'],'桃園國際機場第二航廈')
        self.assertEqual(read()['minutes'],8)
        self.assertIsNone(read())
        self.assertEqual(len(self.calls),1)
        self.clock+=dt.timedelta(seconds=90)
        self.driver(ride,'pause')
        sample['stream']=self.driver(ride,'start',{'map_allowed':True})[1]['stream']
        self.driver(ride,'point',sample)
        self.assertEqual(self.req(state,key,cookie=cookie)[1]['eta_retry_after_ms'],210000)
        limited=self.req(path,key,cookie=cookie)[1]
        self.assertIsNone(limited['eta'])
        self.assertEqual(limited['retry_after_ms'],210000)
        self.assertEqual(len(self.calls),1)
        self.assertNotIn(ROUTES,json.dumps(self.req(state,key,cookie=cookie)[1]))
        self.clock+=dt.timedelta(seconds=211)
        self.assertIsNone(read()) # stale GPS must not query
        self.driver(ride,'point',dict(sample,accuracy=200))
        self.assertIsNone(read())
        self.driver(ride,'point',sample)
        self.assertEqual(read()['minutes'],8)
        self.assertEqual(len(self.calls),2)
        self.driver(ride,'pause')
        self.assertIsNone(read())
        self.assertEqual(self.req(state,key,cookie=cookie)[1]['eta_target'],'')
        self.driver(ride,'renew')
        self.assertEqual(self.req(path,key,cookie=cookie)[0],404)
        self.assertEqual(len(self.calls),2)
