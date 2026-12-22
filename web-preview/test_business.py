"""Isolated business dispatch regression. Fictional passenger data only."""
import datetime as dt
import http.client
import json
import tempfile
import threading
import unittest
import uuid
from pathlib import Path
from wsgiref.simple_server import make_server
from ride_store import RideStore
from server import Pickup, Quiet, TW

class Business(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.store=RideStore(path=Path(self.temp.name)/'trips.sqlite')
        self.calls=[]
        self.clock=dt.datetime(2026,12,22,18,0,tzinfo=TW)
        self.key='test-business-key-not-production'
        self.app=self.new_app()
        self.srv=make_server('127.0.0.1',0,self.app,handler_class=Quiet)
        self.thread=threading.Thread(target=self.srv.serve_forever,daemon=True);self.thread.start()
        self.cookie=self.login()
        self.payload={'batch_nonce':str(uuid.uuid4()),'dispatch_original':'原始測試派單','plate':'ABC-1234','phone':'0900123456','business_batch':[
            {'day':'2026-12-23','dispatch_time':'07:45','details':{'rider_name':'甲先生','pickup':'光明路25號','recipient':'0900000001','stop':'測試公司','dropoff':'公道五路158號','dropoff_pending':'1'}},
            {'day':'2026-12-23','dispatch_time':'07:50','details':{'rider_name':'乙小姐','pickup':'關新路188號','recipient':'','pickup_until':'08:00','stop':'測試公司','dropoff':'公道五路158號','dropoff_pending':'1'}}]}
    def new_app(self):
        def lookup(*args):self.calls.append(args);return {'state':'unavailable'}
        return Pickup(self.key,lambda:self.clock,lookup,store=self.store,departure_lookup=lookup)
    def tearDown(self):
        self.srv.shutdown();self.srv.server_close();self.thread.join();self.temp.cleanup()
    def req(self,path,data=None,cookie=None,key=None):
        headers={}
        if cookie:headers['Cookie']=cookie
        if key:headers['Authorization']='Bearer '+key
        if data is not None:headers['Content-Type']='application/json'
        conn=http.client.HTTPConnection('127.0.0.1',self.srv.server_port,timeout=4)
        try:
            conn.request('GET' if data is None else 'POST',path,None if data is None else json.dumps(data),headers)
            res=conn.getresponse();return res.status,json.loads(res.read()),res.getheader('Set-Cookie')
        finally:conn.close()
    def login(self):
        return self.req('/api/driver/session',{'password':self.key})[2].split(';')[0]
    def make(self):
        st,body,_=self.req('/api/driver/rides',self.payload,self.cookie);self.assertEqual(st,201,body);return body['rides']
    def test_batch_and_restart_isolation(self):
        a,b=self.make()
        self.assertNotEqual(a['id'],b['id']);self.assertNotEqual(a['passenger'],b['passenger'])
        self.assertEqual(len(self.store.load()),2)
        self.assertEqual(self.req('/api/driver/rides',self.payload,self.cookie)[0],200)
        self.assertEqual(len(self.store.load()),2)
        self.app=self.new_app();self.srv.set_app(self.app);self.cookie=self.login()
        st,body,_=self.req('/api/driver/rides?summary=1',cookie=self.cookie)
        self.assertEqual(st,200);self.assertEqual({r['rider_name'] for r in body['rides']},{'甲先生','乙小姐'})
        self.assertEqual(self.calls,[])
        for r in (a,b):
            self.assertEqual(self.req('/api/driver/rides/'+r['id']+'/dispatch-original',cookie=self.cookie)[1]['original'],'原始測試派單')
            self.assertEqual(self.req('/api/driver/rides/'+r['id']+'/flight',cookie=self.cookie)[1]['state'],'unavailable')
        self.assertEqual(self.calls,[])
        self.clock+=dt.timedelta(days=1)
        st,_,cookie=self.req('/api/passenger/claim',{},key=a['passenger'])
        self.assertEqual(st,200);viewer=cookie.split(';')[0]
        st,state,_=self.req('/api/passenger/state',cookie=viewer,key=a['passenger'])
        self.assertEqual(st,200);self.assertEqual(state['kind'],'business')
        self.assertNotIn('details',state);self.assertNotIn('dispatch_original',state)
        self.assertEqual(self.req('/api/passenger/progress',{'stage':'getting_ready'},viewer,a['passenger'])[0],200)
        self.assertEqual(self.req('/api/passenger/progress',{'stage':'deplaned'},viewer,a['passenger'])[0],400)
        self.assertEqual(self.req('/api/passenger/meeting',{'number':15},viewer,a['passenger'])[0],400)
        self.assertIsNone(self.app.rides[b['id']].get('progress'))
        self.assertEqual(self.calls,[])
    def test_invalid_second_row_neither_created(self):
        self.payload['business_batch'][1]['details']['pickup_until']='06:00'
        self.assertEqual(self.req('/api/driver/rides',self.payload,self.cookie)[0],400)
        self.assertEqual(self.store.load(),[]);self.assertEqual(self.app.rides,{})
    def test_manual_and_time_edit(self):
        st,r,_=self.req('/api/driver/rides',{'flight':'','day':'2026-12-23','kind':'business','dispatch_time':'07:45','details':{'pickup':'測試地點'}},self.cookie)
        self.assertEqual(st,201,r)
        st,body,_=self.req('/api/driver/rides/'+r['id']+'/details',{'dispatch_time':'08:00','details':{'pickup_until':'08:15','stop':'新停靠點','dropoff':'新下車地點'}},self.cookie)
        self.assertEqual(st,200,body);self.assertEqual(body['details']['pickup_until'],'08:15')
        self.assertEqual(self.req('/api/driver/rides?summary=1',cookie=self.cookie)[1]['rides'][0]['pickup_until'],'08:15')
        self.assertEqual(self.calls,[])
    def test_store_atomic_rollback(self):
        # Force duplicate PK in transaction after one insert: neither inserted row should remain.
        a,b=self.make()
        source=self.app.rides[a['id']]
        with self.assertRaises(Exception):self.store.create_batch([('isolated-first',source),(b['id'],source)])
        self.assertEqual(len(self.store.load()),2)

if __name__=='__main__':unittest.main()
