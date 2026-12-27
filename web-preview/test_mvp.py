import datetime as dt
import http.client
import json
import io
import threading
import unittest
from wsgiref.simple_server import make_server
from server import Pickup, TW, AirportFeed, TDXFeed, Quiet, choose_flight, csv_rows

KEY = 'test-only-random-shape-admin-0123456789'
TODAY = '2026-12-19'
ROWS = [
    dict(FlightDate=TODAY,AirlineID='JX',FlightNumber='714',ArrivalAirportID='TPE',
         DepartureAirportID='SGN',ScheduleArrivalTime=TODAY+'T22:20',
         EstimatedArrivalTime=TODAY+'T23:22',ActualArrivalTime=TODAY+'T23:38',
         Terminal='2',ArrivalRemark='已到抵達機坪',UpdateTime=TODAY+'T23:45:00+08:00'),
    dict(FlightDate='2026-12-20',AirlineID='JX',FlightNumber='714',ArrivalAirportID='TPE',
         DepartureAirportID='SGN',ScheduleArrivalTime='2026-12-20T22:20',
         ActualArrivalTime='2026-12-20T22:30'),
]

class HTTP(unittest.TestCase):
    def setUp(self):
        self.clock=dt.datetime(2026,12,19,20,0,tzinfo=TW)
        self.calls=[]
        def lookup(f,d):
            self.calls.append((f,d))
            return choose_flight(ROWS,f,d)
        self.srv=make_server('127.0.0.1',0,Pickup(KEY,lambda:self.clock,lookup),handler_class=Quiet)
        self.t=threading.Thread(target=self.srv.serve_forever,daemon=True);self.t.start()

    def tearDown(self):
        self.srv.shutdown();self.srv.server_close();self.t.join()

    def req(self,path,key=None,data=None,cookie=None):
        head={}
        if key is not None: head['Authorization']='Bearer '+key
        if cookie: head['Cookie']=cookie
        if data is not None: head['Content-Type']='application/json'
        with_client=http.client.HTTPConnection('127.0.0.1',self.srv.server_port,timeout=3)
        try:
            with_client.request('GET' if data is None else 'POST',path,
                body=None if data is None else json.dumps(data),headers=head)
            r=with_client.getresponse(); raw=r.read()
            self.assertIn('no-store',r.getheader('Cache-Control',''))
            expected_referrer = "strict-origin" if path.split("?",1)[0] in ("/p","/p/") and r.status == 200 else "no-referrer"
            self.assertEqual(r.getheader("Referrer-Policy"), expected_referrer)
            return r.status,(json.loads(raw) if 'json' in r.getheader('Content-Type','') else raw),r.getheader('Set-Cookie')
        finally:
            with_client.close()

    def book(self, flight='JX714',date=TODAY):
        status,r,_=self.req('/api/driver/rides',KEY,{'flight':flight,'day':date})
        self.assertEqual(status,201)
        return r

    def driver(self,r,op,data=None):
        return self.req('/api/driver/rides/'+r['id']+'/'+op,KEY,data or {})

    def claim(self,r):
        status,_,cookie=self.req('/api/passenger/claim',r['passenger'],{})
        self.assertEqual(status,200)
        self.assertIn('HttpOnly',cookie)
        return cookie.split(';')[0]

    def test_short_invite_same_cookie_restart_renew_end_and_expiry(self):
        from pathlib import Path
        import tempfile
        from ride_store import RideStore
        route='/api/passenger/contact'
        state='/api/passenger/state'
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'short.sqlite'
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=RideStore(path=path)))
            status,a,_=self.req('/api/driver/rides',KEY,{'flight':'JX714','day':TODAY,'phone':'0912345678','line':'https://lin.ee/TestContact'})
            self.assertEqual(status,201)
            old=a['passenger']; short=old[:22]
            other=self.book('BR765')
            expected={'phone':'0912345678','line':'https://lin.ee/TestContact'}
            self.assertEqual(self.req(route,short)[1],expected)
            self.assertEqual(self.req(route,'X'*22)[0],404)
            self.assertEqual(self.req(state,'X'*22)[0],404)
            status,_,cookie=self.req('/api/passenger/claim',short,{})
            self.assertEqual(status,200)
            owner=cookie.split(';')[0]
            for key in (old,short):
                self.assertEqual(self.req(state,key,cookie=owner)[0],200)
                self.assertEqual(self.req(state,key)[1]['code'],'browser_bound')
            self.assertNotEqual(short,other['passenger'][:22])
            self.assertNotEqual(self.req(state,other['passenger'][:22],cookie=owner)[0],200)
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=RideStore(path=path)))
            self.assertEqual(self.req(state,short,cookie=owner)[0],200)
            renewed=self.driver(a,'renew')[1]['passenger']; new_short=renewed[:22]
            self.assertNotEqual(short,new_short)
            for key in (old,short):
                self.assertEqual(self.req(state,key,cookie=owner)[0],404)
                self.assertEqual(self.req(route,key)[1],expected)
            status,_,new_cookie=self.req('/api/passenger/claim',new_short,{})
            self.assertEqual(status,200);new_cookie=new_cookie.split(';')[0]
            self.assertEqual(self.driver(a,'end')[0],200)
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=RideStore(path=path)))
            self.assertEqual(self.req(state,new_short,cookie=new_cookie)[0],410)
            self.assertEqual(self.req(state,renewed,cookie=new_cookie)[0],410)
            self.assertEqual(self.req(state,new_short)[0],404)
            for key in (old,short,renewed,new_short):
                self.assertEqual(self.req(route,key)[1],expected)
            self.clock+=dt.timedelta(days=31)
            for key in (old,short,renewed,new_short):
                self.assertEqual(self.req(route,key)[0],404)

    def test_contact_fallback_scoped_to_original_invite_even_after_errors(self):
        import tempfile
        from pathlib import Path
        from ride_store import RideStore
        route='/api/passenger/contact'
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'rides.sqlite'
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=RideStore(path=path)))
            payload={'flight':'JX714','day':TODAY,'phone':'0912345678','line':'https://lin.ee/TestContact'}
            status,a,_=self.req('/api/driver/rides',KEY,payload)
            self.assertEqual(status,201)
            key=a['passenger']; expected={'phone':'0912345678','line':'https://lin.ee/TestContact'}
            self.assertEqual(self.req(route,key)[1],expected)
            viewer=self.claim(a)
            self.assertEqual(self.req('/api/passenger/state',key)[1]['code'],'browser_bound')
            self.assertEqual(self.req(route,key)[1],expected)
            self.assertEqual(self.req(route,'X'*43)[0],404)
            self.assertEqual(self.req(route)[0],404)
            self.assertEqual(self.req(route,key,{} )[0],404)
            # Renew still revokes all live data and mutations, not contact.
            new=self.driver(a,'renew')[1]['passenger']
            self.assertEqual(self.req('/api/passenger/state',key,cookie=viewer)[0],404)
            self.assertEqual(self.req(route,key)[1],expected)
            self.assertEqual(self.req(route,new)[1],expected)
            self.assertEqual(self.driver(a,'end')[0],200)
            self.assertEqual(self.req(route,new)[1],expected)
            self.assertEqual(self.req('/api/passenger/state',new)[0],404)
            stored=RideStore(path=path)
            for rec in stored.load_contact_fallbacks():
                self.assertEqual(set(rec),{'invite_hash','short_hash','until','phone','line'})
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=stored))
            self.assertEqual(self.req(route,key)[1],expected)
            self.assertEqual(self.req(route,new)[1],expected)
            # Existing expired (but not ended) record also supports contact.
            status,b,_=self.req('/api/driver/rides',KEY,payload)
            self.assertEqual(status,201)
            self.clock+=dt.timedelta(hours=5)
            self.assertEqual(self.req('/api/passenger/state',b['passenger'])[0],404)
            self.assertEqual(self.req(route,b['passenger'])[1],expected)
            # Reopen a six-day-old SMS after expiry and after durable restart.
            self.clock+=dt.timedelta(days=6)
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=stored))
            for invite in (key,new,b['passenger']):
                self.assertEqual(self.req(route,invite)[1],expected)
                self.assertEqual(self.req('/api/passenger/state',invite)[0],404)
                self.assertEqual(self.req('/api/passenger/claim',invite,{})[0],404)
            self.clock+=dt.timedelta(days=31)
            for invite in (key,new):self.assertEqual(self.req(route,invite)[0],404)
            self.assertEqual(stored.load_contact_fallbacks(),[])
            # An expired original record can still prove the driver contact.
            self.assertEqual(self.req(route,b['passenger'])[1],expected)
            self.assertEqual(self.req('/api/passenger/state',b['passenger'])[0],404)
            self.assertEqual(self.req(route,'X'*43)[0],404)

    def test_old_invite_recovers_same_plate_missing_phone_but_not_other_record(self):
        import tempfile
        from pathlib import Path
        from ride_store import RideStore
        with tempfile.TemporaryDirectory() as temp:
            store=RideStore(path=Path(temp)/'old.sqlite')
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=store))
            profile={'plate':'ABC-123','phone':'0987654321','line':'https://lin.ee/DriverLine','description':'','photo':None}
            self.assertTrue(store.save_profile(0,profile))
            # Old record predates the profile. Exact plate and invite are required
            # before filling historical missing driver phone.
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=store))
            a=self.req('/api/driver/rides',KEY,{'flight':'JX714','day':TODAY,'plate':'ABC-123'})[1]
            b=self.req('/api/driver/rides',KEY,{'flight':'BR765','day':TODAY,'plate':'DEF-456'})[1]
            self.clock+=dt.timedelta(days=6)
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=store))
            route='/api/passenger/contact'
            self.assertEqual(self.req(route,a['passenger'])[1]['phone'],'0987654321')
            self.assertEqual(self.req(route,b['passenger'])[1],{'phone':'','line':''})
            self.assertEqual(self.req(route,'Z'*43)[0],404)
            self.assertEqual(self.req('/api/passenger/state',a['passenger'])[0],404)
            # Legacy minimal completion: recover only known LINE, not a phone.
            import hashlib
            token='L'*43
            store.complete(a['id'],hashlib.sha256(token.encode()).digest(),self.clock-dt.timedelta(days=5),b'v'*32,profile['line'])
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=store))
            self.assertEqual(self.req(route,token)[1],{'phone':'','line':profile['line']})
            self.assertEqual(self.req('/api/passenger/state',token)[0],404)
            self.clock+=dt.timedelta(days=31)
            self.assertEqual(self.req(route,token)[0],404)

    def test_original_dispatch_only_syncs_to_driver_and_is_deleted(self):
        import tempfile
        from pathlib import Path
        from ride_store import RideStore
        original='測試原始派單\n  聯絡 0900000000\n<一段原文>'
        payload={'flight':'JX714','day':TODAY,'dispatch_original':original}
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'rides.sqlite'
            def restart():
                store=RideStore(path=path)
                self.srv.set_app(Pickup(KEY,lambda:self.clock,lambda f,d:{'state':'unavailable'},store=store))
                return store
            def login():
                return self.req('/api/driver/session',data={'password':KEY})[2].split(';')[0]
            store=restart()
            a,b=login(),login()
            self.assertEqual(self.req('/api/driver/rides',KEY,payload)[0],401)
            self.assertEqual(self.req('/api/driver/rides',data=dict(payload,dispatch_original='甲'*6001),cookie=a)[0],400)
            self.assertEqual(self.req('/api/driver/rides',data=dict(payload,dispatch_original='甲\x00'),cookie=a)[0],400)
            st,ride,_=self.req('/api/driver/rides',data=payload,cookie=a)
            self.assertEqual(st,201)
            self.assertNotIn(original,json.dumps(ride,ensure_ascii=False))
            base='/api/driver/rides/'+ride['id']
            route=base+'/dispatch-original'
            viewer=self.claim(ride)
            self.assertEqual(self.req(route,cookie=b)[1],{'original':original})
            self.assertEqual(self.req(route,cookie=viewer)[0],401)
            self.assertEqual(self.req(route,ride['passenger'],cookie=viewer)[0],401)
            self.assertEqual(self.req(route,KEY)[0],401)
            for p in ('/api/driver/rides?summary=1',base+'/details',base+'/link'):
                self.assertNotIn('測試原始派單',json.dumps(self.req(p,cookie=b)[1],ensure_ascii=False))
            for p in ('/api/passenger','/api/passenger/state','/api/passenger/chat'):
                self.assertNotIn('測試原始派單',json.dumps(self.req(p,ride['passenger'],cookie=viewer)[1],ensure_ascii=False))
            self.assertEqual(self.req(route,data={'original':'不得覆蓋'},cookie=b)[1],{'original':original})
            # A legacy order can be filled once from the original device.
            old=self.book()
            old_route='/api/driver/rides/'+old['id']+'/dispatch-original'
            self.assertEqual(self.req(old_route,cookie=b)[1],{'original':''})
            self.assertEqual(self.req(old_route,data={'original':'舊單補貼'},cookie=a)[0],200)
            self.assertEqual(self.req(old_route,cookie=b)[1],{'original':'舊單補貼'})
            self.assertEqual(self.req('/api/driver/logout',data={},cookie=b)[0],200)
            self.assertEqual(self.req(route,cookie=b)[0],401)
            store=restart();a,b=login(),login()
            self.assertEqual(self.req(route,cookie=b)[1],{'original':original})
            self.assertEqual(dict(store.load())[ride['id']]['dispatch_original'],original)
            self.assertEqual(self.req(base+'/end',data={},cookie=a)[0],200)
            self.assertEqual(self.req(route,cookie=b)[0],404)
            self.assertEqual(self.req(route,data={'original':original},cookie=b)[0],404)
            self.assertNotIn(ride['id'],dict(store.load()))
            thanks=dict(store.load_completed())[ride['id']]
            self.assertNotIn('dispatch_original',thanks)
            self.assertNotIn('測試原始派單',json.dumps(thanks,ensure_ascii=False))
            store=restart();a=login()
            self.assertEqual(self.req(route,cookie=a)[0],404)
            self.assertEqual(self.req(old_route,cookie=a)[1],{'original':'舊單補貼'})

    def test_driver_profile_cross_device_private_persistent_and_snapshots(self):
        import base64,tempfile
        from pathlib import Path
        from PIL import Image
        from ride_store import RideStore
        route='/api/driver/profile'
        def login():
            return self.req('/api/driver/session',data={'password':KEY})[2].split(';')[0]
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'rides.sqlite'
            def restart():
                self.srv.set_app(Pickup(KEY,lambda:self.clock,lambda f,d:{'state':'unavailable'},store=RideStore(path=path)))
            restart()
            a,b=login(),login()
            st,ride,_=self.req('/api/driver/rides',data={'flight':'JX714','day':TODAY,'plate':'OLD-001'},cookie=a)
            self.assertEqual(st,201)
            passenger=self.claim(ride)
            self.assertEqual(self.req(route,cookie=a)[1],{'persistent':True,'revision':0,'profile':None})
            self.assertEqual(self.req(route,ride['passenger'],cookie=passenger)[0],401)
            fp=io.BytesIO()
            Image.new('RGB',(20,20),'black').save(fp,format='JPEG')
            photo={'plate':'NEW-001','jpeg':base64.b64encode(fp.getvalue()).decode()}
            data=dict(revision=0,plate='NEW-001',phone='0900000001',description='黑色 Toyota',line='https://lin.ee/TestContact',photo=photo)
            status,p,_=self.req(route,data=data,cookie=a)
            self.assertEqual(status,200)
            self.assertEqual(p['revision'],1)
            self.assertEqual(self.req(route,cookie=b)[1],p)
            self.assertEqual(self.req(route,data=dict(data,plate='NEW-999',photo=None),cookie=b)[0],409)
            self.assertEqual(self.req(route,data=dict(data,revision=1,plate='NEW-999'),cookie=b)[0],400)
            self.assertEqual(self.req('/api/passenger/state',ride['passenger'],cookie=passenger)[1]['vehicle']['plate'],'OLD-001')
            restart()
            self.assertEqual(self.req(route,cookie=a)[0],401)
            c=login()
            self.assertEqual(self.req(route,cookie=c)[1],p)
            self.assertEqual(self.req(route,data=dict(data,revision=1,photo=None),cookie=c)[0],200)
            self.assertIsNone(self.req(route,cookie=c)[1]['profile']['photo'])
            self.assertEqual(self.driver(ride,'end')[1]['receipt'],'line_shared')
            self.assertEqual(self.req('/api/passenger/state',ride['passenger'],cookie=passenger)[1]['line'],'https://lin.ee/TestContact')

    def test_welcome_art_served_locally_only_referenced_by_driver_login(self):
        status, html, _ = self.req('/')
        self.assertEqual(status, 200)
        login = html.split(b'<form id="login" class="card" method="post" hidden>', 1)[1].split(b'</form>', 1)[0]
        self.assertLess(login.index(b'class="driver-welcome"'), login.index(b'id="secret"'))
        self.assertLess(login.index(b'id="secret"'), login.index(b'id="sign-in"'))
        poem = login.split(b'class="welcome-poem">', 1)[1].split(b'</p>', 1)[0]
        self.assertEqual(poem.count(b'<span>'), 4)
        self.assertNotIn(b'<audio', login)
        self.assertIn(b'/driver-welcome.webp?v=0.13.85', html)
        self.assertNotIn(b'driver-welcome', self.req('/p')[1])
        status, css, _ = self.req('/style.css')
        self.assertEqual(status, 200)
        self.assertIn(b'[hidden]{display:none!important}', css)
        self.assertIn(b'#login .driver-welcome', css)
        self.assertIn(b'prefers-reduced-motion: no-preference', css)
        client = http.client.HTTPConnection('127.0.0.1', self.srv.server_port, timeout=3)
        try:
            client.request('GET', '/driver-welcome.webp?v=0.13.85')
            result = client.getresponse()
            self.assertEqual(result.status, 200)
            self.assertEqual(result.getheader('Content-Type'), 'image/webp')
            blob = result.read()
            self.assertEqual(blob[:4], b'RIFF')
            self.assertEqual(blob[8:12], b'WEBP')
            self.assertLess(len(blob), 100_000)
        finally:
            client.close()

    def test_official_line_icon_is_local_and_served_without_credentials(self):
        from pathlib import Path
        st,html,_=self.req('/p')
        self.assertEqual(st,200)
        for name in (b'fallback-line',b'active-line'):
            self.assertIn(b'id="'+name+b'"',html)
        self.assertEqual(html.count(b'src="/line-brand.png?v=0.13.85"'),2)
        self.assertIn(b'id="status-heading"',html)
        self.assertEqual(html.count('aria-label="加 LINE"'.encode()),2)
        self.assertEqual(self.req('/p/')[1],html)
        self.assertEqual(self.req('/pickup-status.css')[0],200)
        st,logo,_=self.req('/line-brand.png')
        self.assertEqual(st,200)
        self.assertEqual(logo,Path(__file__).with_name('line-brand.png').read_bytes())
        self.assertTrue(logo.startswith(b'\x89PNG\r\n\x1a\n'))

    def test_active_line_is_bound_optional_and_uses_saved_profile(self):
        import tempfile
        from pathlib import Path
        from ride_store import RideStore
        state='/api/passenger/state'
        profile='/api/driver/profile'
        with tempfile.TemporaryDirectory() as temp:
            store=RideStore(path=Path(temp)/'rides.sqlite')
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=store))
            ride=self.book()
            invite=ride['passenger']
            self.assertEqual(self.req(state,invite)[0],401)
            view=self.claim(ride)
            self.assertEqual(self.req(state,invite,cookie=view)[1]['line'],'')
            line='https://lin.ee/TestContact'
            payload=dict(revision=0,plate='',phone='',line=line)
            self.assertEqual(self.req(profile,KEY,payload)[0],200)
            self.assertEqual(self.req(state,invite,cookie=view)[1]['line'],line)
            for status_route,token,cookie in [(state,invite,None),(state,'X'*43,view),(profile,invite,view)]:
                status,body,_=self.req(status_route,token,cookie=cookie)
                self.assertIn(status,(401,404))
                self.assertNotIn('line',body)
            future=self.book(date='2026-12-20')
            self.assertNotIn('line',self.req(state,future['passenger'])[1])
            self.assertEqual(self.driver(ride,'end')[1]['receipt'],'line_shared')
            self.assertEqual(self.req(state,invite,cookie=view)[1]['line'],line)
            self.assertEqual(self.req(profile,KEY,dict(payload,revision=1,line=''))[0],200)
            self.assertEqual(self.req(state,invite,cookie=view)[1]['line'],'')

    def test_active_line_legacy_new_itinerary_without_database(self):
        state='/api/passenger/state'
        line='https://line.me/ti/p/TestContact'
        status,ride,_=self.req('/api/driver/rides',KEY,{'day':TODAY,'flight':'JX714','line':line})
        self.assertEqual(status,201)
        self.assertNotIn('line',ride)
        view=self.claim(ride)
        self.assertEqual(self.req(state,ride['passenger'],cookie=view)[1]['line'],line)
        self.assertEqual(self.req(state,ride['passenger'])[0],401)

    def test_unconfigured_profile_cannot_report_synced(self):
        route='/api/driver/profile'
        self.assertEqual(self.req(route,KEY)[1],{'persistent':False,'revision':0,'profile':None})
        self.assertEqual(self.req(route,KEY,{'revision':0})[0],409)

    def test_completion_is_private_minimal_persistent_and_expires(self):
        import tempfile
        from pathlib import Path
        from ride_store import RideStore
        route='/api/passenger/state'
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'rides.sqlite'
            store=RideStore(path=path)
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=store))
            ride,other=self.book(),self.book('BR765')
            mine,wrong=self.claim(ride),self.claim(other)
            key=ride['passenger']
            line='https://lin.ee/TestContact'
            self.assertEqual(self.driver(ride,'end',{'line':'https://lin.ee.evil.invalid/example'})[0],400)
            self.assertEqual(self.req(route,key,cookie=mine)[0],200)
            self.assertEqual(self.driver(ride,'end',{'line':line})[0],200)
            self.assertEqual([r['id'] for r in self.req('/api/driver/rides',KEY)[1]['rides']],[other['id']])
            result=(410,{'code':'trip_completed','line':line,'remaining_ms':14400000},None)
            self.assertEqual(self.req(route,key,cookie=mine),result)
            for cookie in (None,wrong):
                self.assertEqual(self.req(route,key,cookie=cookie),(404,{'error':'連結目前無法使用'},None))
            self.assertEqual(self.req('/api/passenger/claim',key,{},mine)[0],404)
            self.assertEqual(self.req('/api/passenger/chat',key,cookie=mine)[0],404)
            self.assertEqual(self.req('/api/passenger/vehicle-photo',key,cookie=mine)[0],404)
            self.assertEqual(self.req('/api/passenger/meeting',key,{'number':4},mine)[0],404)
            for endpoint,body in (('opened',{}),('chat',None),('seen',{}),('vehicle-photo',None),('progress',{'stage':'getting_ready'})):
                url='/api/passenger/'+endpoint
                self.assertEqual(self.req(url,key,body,mine),(404,result[1],None))
                self.assertEqual(self.req(url,key,body,wrong),(404,{'error':'連結目前無法使用'},None))
            self.assertNotIn(ride['id'],dict(store.load()))
            record=dict(store.load_completed())[ride['id']]
            self.assertEqual(set(record),{'invite_hash','until','viewer','line'})
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=RideStore(path=path)))
            self.assertEqual(self.req(route,key,cookie=mine),result)
            self.clock+=dt.timedelta(days=1)
            self.assertEqual(self.req(route,key,cookie=mine)[0],404)
            self.assertNotIn(ride['id'],dict(store.load_completed()))

    def test_completion_without_line_and_unclaimed_or_rotated_invites(self):
        route='/api/passenger/state'
        unclaimed=self.book()
        self.assertEqual(self.driver(unclaimed,'end',{'line':'https://lin.ee/TestContact'})[1]['receipt'],'no_viewer')
        self.assertEqual(self.req(route,unclaimed['passenger'])[0],404)
        ride=self.book()
        old=self.claim(ride)
        replacement={**ride,'passenger':self.driver(ride,'renew')[1]['passenger']}
        mine=self.claim(replacement)
        self.assertEqual(self.driver(ride,'end')[0],200)
        self.assertEqual(self.req(route,ride['passenger'],cookie=old)[0],404)
        self.assertEqual(self.req(route,replacement['passenger'],cookie=mine)[1]['line'],'')

    def test_vehicle_photo_scoped_snapshot_update_removal_and_metadata(self):
        import base64, io
        from PIL import Image
        def sample(color):
            img=Image.new('RGB',(80,60),color)
            marker=Image.Exif(); marker[270]='remove-me'
            fp=io.BytesIO();img.save(fp,format='JPEG',exif=marker)
            return base64.b64encode(fp.getvalue()).decode()
        new={'flight':'KE2021','day':TODAY,'plate':'TEST-001','photo_jpeg':sample('black')}
        route='/api/passenger/vehicle-photo'
        s,ride,_=self.req('/api/driver/rides',KEY,new)
        self.assertEqual(s,201)
        self.assertTrue(ride['photo_version'])
        self.assertNotIn('photo_jpeg',ride)
        other=self.book('BR765');k=ride['passenger']
        self.assertEqual(self.req(route,k)[0],401)
        mine,other_viewer=self.claim(ride),self.claim(other)
        self.assertEqual(self.req(route,k,cookie=other_viewer)[0],401)
        before=self.req(route,k,cookie=mine)[1]
        self.assertEqual(before['version'],ride['photo_version'])
        with Image.open(io.BytesIO(base64.b64decode(before['jpeg']))) as clean:
            self.assertEqual(clean.size,(80,60))
            self.assertEqual(len(clean.getexif()),0)
        state=self.req('/api/passenger/state',k,cookie=mine)[1]
        self.assertEqual(state['photo_version'],before['version'])
        self.assertNotIn('jpeg',state)
        driver_url='/api/driver/rides/'+ride['id']+'/vehicle-photo'
        self.assertEqual(self.req(driver_url)[0],401)
        bad={'plate':'TEST-002','jpeg':sample('white')}
        self.assertEqual(self.req(driver_url,KEY,bad)[0],409)
        self.assertEqual(self.req(driver_url,KEY,{'plate':'TEST-001','jpeg':'not-a-photo'})[0],400)
        self.assertEqual(self.req(route,k,cookie=mine)[1],before)
        after=self.req(driver_url,KEY,{'plate':'TEST-001','jpeg':sample('red')})[1]
        self.assertNotEqual(after['version'],before['version'])
        self.assertEqual(self.req(route,k,cookie=mine)[1],{k:after[k] for k in ('version','jpeg')})
        self.assertEqual(self.req(route,other['passenger'],cookie=other_viewer)[1],{'version':'','jpeg':''})
        updated=self.driver(ride,'vehicle',{'plate':'TEST-002','phone':'0900000000'})[1]
        self.assertEqual(updated['photo_version'],'')
        self.assertEqual(self.req(route,k,cookie=mine)[1],{'version':'','jpeg':''})
        self.assertEqual(self.req(driver_url,KEY,{'plate':'TEST-002','jpeg':sample('gray')})[0],200)
        self.assertEqual(self.req(driver_url,KEY,{'jpeg':None})[1],{'version':'','jpeg':'','photo_auto':False})
        self.assertEqual(self.req(driver_url,KEY,{'plate':'TEST-002','jpeg':sample('gray')})[0],200)
        self.assertEqual(self.driver(ride,'end')[0],200)
        self.assertEqual(self.req(route,k,cookie=mine)[0],404)

    def test_home_photo_fill_is_same_plate_non_overwriting_and_respects_removal(self):
        import base64, io
        from PIL import Image
        def jpg(color):
            file=io.BytesIO();Image.new('RGB',(32,24),color).save(file,format='JPEG')
            return base64.b64encode(file.getvalue()).decode()
        _,ride,_=self.req('/api/driver/rides',KEY,{'day':TODAY,'flight':'BR765','plate':'V-1'})
        root='/api/driver/rides/'+ride['id']+'/'
        photo_url=root+'vehicle-photo'
        self.assertTrue(self.req(root+'link',KEY)[1]['photo_auto'])
        image=jpg('black')
        self.assertEqual(self.req(photo_url,KEY,{'jpeg':image,'plate':'V-2','mode':'fill'})[0],409)
        first=self.req(photo_url,KEY,{'jpeg':image,'plate':'V-1','mode':'fill'})[1]
        self.assertTrue(first['version'])
        self.assertFalse(first['photo_auto'])
        self.assertEqual(self.req(photo_url,KEY,{'jpeg':jpg('white'),'plate':'V-1','mode':'fill'})[1],first)
        self.assertEqual(self.req(photo_url,KEY,{'jpeg':None})[0],200)
        self.assertFalse(self.req(root+'link',KEY)[1]['photo_auto'])
        self.assertEqual(self.req(photo_url,KEY,{'jpeg':jpg('white'),'plate':'V-1','mode':'fill'})[1]['version'],'')
        self.assertEqual(self.req(root+'link',KEY)[1]['passenger'],ride['passenger'])

    def test_vehicle_photo_persists_with_ride_but_not_past_passenger_access(self):
        import base64, io, tempfile
        from pathlib import Path
        from PIL import Image
        from ride_store import RideStore
        with tempfile.TemporaryDirectory() as folder:
            path=str(Path(folder)/'rides.sqlite3')
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=RideStore(path=path)))
            fp=io.BytesIO();Image.new('RGB',(48,32),'blue').save(fp,format='JPEG')
            _,ride,_=self.req('/api/driver/rides',KEY,{'day':TODAY,'flight':'BR765','plate':'P-1','photo_jpeg':base64.b64encode(fp.getvalue()).decode()})
            cookie=self.claim(ride);key=ride['passenger'];route='/api/passenger/vehicle-photo'
            snapshot=self.req(route,key,cookie=cookie)[1]
            self.assertTrue(snapshot['jpeg'])
            self.srv.set_app(Pickup(KEY,lambda:self.clock,store=RideStore(path=path)))
            self.assertEqual(self.req(route,key,cookie=cookie)[1],snapshot)
            self.clock+=dt.timedelta(days=1)
            self.assertEqual(self.req(route,key,cookie=cookie)[0],404)

    def test_both_last_locations_remain_independent_until_revoke_stop_or_end(self):
        ride=self.book()
        key=ride['passenger']; cookie=self.claim(ride)
        passenger_state='/api/passenger/state'
        driver_state='/api/driver/rides/'+ride['id']+'/passenger-point'
        pos={'lat':25.01,'lon':121,'accuracy':12,'map_allowed':True,'navigation_allowed':True}
        self.assertEqual(self.req('/api/passenger/point',key,pos,cookie)[0],200)
        st=self.driver(ride,'start',{'map_allowed':True})[1]['stream']
        self.assertEqual(self.driver(ride,'point',{'lat':25.02,'lon':121,'accuracy':12,'stream':st})[0],200)
        self.clock+=dt.timedelta(seconds=121)
        ps=self.req(passenger_state,key,cookie=cookie)[1];ds=self.req(driver_state,KEY)[1]
        self.assertIsNone(ps['location'])
        self.assertEqual(ps['last_location']['lat'],25.02)
        self.assertTrue(ps['passenger_shared'])
        self.assertIsNone(ds['point'])
        self.assertEqual(ds['last_point']['lat'],25.01)
        self.assertFalse(ds['last_point']['navigation_allowed'])
        self.driver(ride,'start',{'map_allowed':True})
        self.assertEqual(self.req(passenger_state,key,cookie=cookie)[1]['last_location']['lat'],25.02)
        self.assertEqual(self.req(driver_state,KEY)[1]['last_point']['lat'],25.01)
        self.driver(ride,'pause')
        self.assertIsNone(self.req(passenger_state,key,cookie=cookie)[1]['last_location'])
        self.assertEqual(self.req(driver_state,KEY)[1]['last_point']['lat'],25.01)
        self.req('/api/passenger/point',key,{'clear':True},cookie)
        self.assertIsNone(self.req(driver_state,KEY)[1]['last_point'])
        self.assertFalse(self.req(passenger_state,key,cookie=cookie)[1]['passenger_shared'])
        self.driver(ride,'end')
        self.assertEqual(self.req(passenger_state,key,cookie=cookie)[0],410)
        self.assertEqual(self.req(driver_state,KEY)[0],404)

    def test_location_notice_receipt_survives_refresh_and_gps_heartbeats(self):
        ride=self.book(); key=ride['passenger']; cookie=self.claim(ride)
        state='/api/passenger/state'
        def location():
            return self.req(state,key,cookie=cookie)[1]['location']
        stream=self.driver(ride,'start',{'map_allowed':True})[1]['stream']
        sample={'lat':25,'lon':121,'accuracy':12,'stream':stream}
        self.assertEqual(self.driver(ride,'point',sample)[0],200)
        first=location()['notice_version']
        for tick in range(1,16):
            self.clock+=dt.timedelta(seconds=8)
            self.assertEqual(self.driver(ride,'point',sample)[0],200)
        self.assertEqual(location()['notice_version'],first)
        self.assertNotEqual(location()['received'],first)
        ack={'versions':{'location':first}}
        self.assertEqual(self.req('/api/passenger/seen',key,ack,cookie)[1]['accepted'],ack['versions'])
        self.assertEqual(self.req(state,key,cookie=cookie)[1]['passenger_seen']['location'],first)
        self.driver(ride,'pause')
        sample['stream']=self.driver(ride,'start',{'map_allowed':True})[1]['stream']
        self.clock+=dt.timedelta(seconds=8)
        self.assertEqual(self.driver(ride,'point',sample)[0],200)
        self.assertEqual(location()['notice_version'],first)
        self.clock+=dt.timedelta(seconds=8)
        self.assertEqual(self.driver(ride,'point',dict(sample,lat=25.002))[0],200)
        self.assertEqual(location()['notice_version'],first)
        self.assertEqual(self.req(state,key,cookie=cookie)[1]['passenger_seen']['location'],first)
        self.req('/api/passenger/meeting',key,{'number':6},cookie)
        route='/api/driver/rides/'+ride['id']+'/passenger-point'
        version=self.req(route,KEY)[1]['meeting']['updated']
        self.driver(ride,'seen',{'versions':{'meeting':version}})
        self.assertEqual(self.req(route,KEY)[1]['driver_seen']['meeting'],version)

    def test_trip_chat_access_receipts_rotation_and_close(self):
        ride=self.book()
        other=self.book('BR765')
        url='/api/driver/rides/'+ride['id']+'/chat'
        route='/api/passenger/chat'
        key=ride['passenger']
        nonce='a'*36
        self.assertEqual(self.req(url)[0],401)
        self.assertEqual(self.req(route,key)[0],401)
        mine,wrong=self.claim(ride),self.claim(other)
        self.assertEqual(self.req(route,key,cookie=wrong)[0],401)
        rev=self.req(url,KEY)[1]['revision']
        self.assertEqual(self.req(route,key,cookie=mine)[1]['revision'],rev)
        text={'revision':rev,'text':'請在 6 號柱等候','nonce':nonce}
        self.assertEqual(self.req(url,KEY,text)[0],200)
        self.assertEqual(len(self.req(url,KEY,text)[1]['messages']),1)
        self.assertFalse(self.req(url,KEY)[1]['messages'][0]['seen'])
        status='/api/passenger/state'
        self.assertEqual(self.req(status,key,cookie=mine)[1]['chat_unread'],1)
        self.assertEqual(self.req(route,key,cookie=mine)[1]['unread'],1)
        self.assertFalse(self.req(url,KEY)[1]['messages'][0]['seen'])
        self.assertEqual(self.req(route,key,{'revision':rev,'seen_through':99},mine)[0],400)
        self.assertEqual(self.req(route,key,{'revision':rev,'seen_through':1},mine)[1]['unread'],0)
        self.assertTrue(self.req(url,KEY)[1]['messages'][0]['seen'])
        reply={'revision':rev,'text':'我到了','nonce':'b'*36}
        self.assertEqual(self.req(route,key,reply,mine)[0],200)
        self.assertFalse(self.req(route,key,cookie=mine)[1]['messages'][1]['seen'])
        self.assertEqual(self.req(url,KEY,{'revision':rev,'seen_through':2})[1]['unread'],0)
        self.assertTrue(self.req(route,key,cookie=mine)[1]['messages'][1]['seen'])
        self.assertEqual(self.req(route,other['passenger'],cookie=wrong)[1]['messages'],[])
        rotated=self.driver(ride,'renew')[1]['passenger']
        self.assertEqual(self.req(route,key,cookie=mine)[0],404)
        self.assertEqual(self.req(url,KEY)[1]['messages'],[])
        self.assertEqual(self.req(url,KEY,text)[1]['code'],'chat_changed')
        self.assertEqual(self.driver(ride,'end')[0],200)
        self.assertEqual(self.req(url,KEY)[0],404)
        self.assertEqual(self.req(route,rotated)[0],404)

    def test_trip_chat_is_closed_before_and_after_trip_day(self):
        for day in ('2026-12-20',TODAY):
            ride=self.book(date=day)
            url='/api/driver/rides/'+ride['id']+'/chat'
            if day==TODAY:
                state=self.req(url,KEY)[1]
                self.assertEqual(self.req(url,KEY,{'revision':state['revision'],'nonce':'c'*36,'text':'早安'})[0],200)
                self.clock+=dt.timedelta(days=1)
            self.assertEqual(self.req(url,KEY)[1]['code'],'chat_closed')

    def test_tomorrow_invite_shows_date_only_and_opens_at_taipei_midnight(self):
        ride=self.book('KE2021',date='2026-12-20')
        key=ride['passenger']
        self.clock=self.clock.replace(hour=23,minute=59,second=59)
        for path,data in [('/api/passenger/state',None),('/api/passenger',None),
                          ('/api/passenger/claim',{}),('/api/passenger/progress',{'stage':'hall'})]:
            status,out,cookie=self.req(path,key,data)
            self.assertEqual(status,409)
            self.assertEqual(out,{'code':'not_open_yet','opens_at':'2026-12-20T00:00:00+08:00',
                                  'error':'此行程將於 12/20 開放'})
            self.assertIsNone(cookie)
        self.assertEqual(self.req('/api/passenger/state','x'*43)[0],404)
        self.assertEqual(self.calls,[])
        self.clock+=dt.timedelta(seconds=1)
        self.assertEqual(self.req('/api/passenger/state',key)[0],401)
        self.assertEqual(self.req('/api/passenger/state',key,cookie=self.claim(ride))[0],200)
        self.clock+=dt.timedelta(days=1)
        self.assertEqual(self.req('/api/passenger/state',key)[0],404)

    def test_http_two_passengers_isolated_and_bound(self):
        a,b=self.book(),self.book('BR810')
        c1,c2=self.claim(a),self.claim(b)
        self.assertEqual(self.req('/api/passenger/claim',a['passenger'],{},c1)[0],200)
        self.assertEqual(self.req('/api/passenger/claim',a['passenger'],{})[0],409)
        self.assertEqual(self.req('/api/passenger',a['passenger'],cookie=c2)[0],401)
        self.assertEqual(self.req('/api/driver/rides',a['passenger'])[0],401)
        self.assertEqual(self.calls,[])
        _,ss,_=self.driver(a,'start')
        self.assertEqual(self.driver(b,'start')[0],409)
        self.assertEqual(self.driver(a,'point',dict(lat=25.078,lon=121.23,accuracy=10,stream=ss['stream']))[0],200)
        status,p,_=self.req('/api/passenger',a['passenger'],cookie=c1)
        self.assertEqual(status,200)
        self.assertEqual(p['location']['lat'],25.078)
        self.assertEqual(p['flight_status']['actual'],TODAY+'T23:38:00+08:00')
        self.assertIsNone(self.req('/api/passenger',b['passenger'],cookie=c2)[1]['location'])
        driver_flight='/api/driver/rides/'+a['id']+'/flight'
        self.assertEqual(self.req(driver_flight,a['passenger'])[0],401)
        self.assertEqual(self.req(driver_flight,KEY)[1]['actual'],TODAY+'T23:38:00+08:00')
        self.assertEqual(p['day'],TODAY)
        self.assertNotIn('id',p);self.assertNotIn('passenger',p)
        self.assertEqual(self.driver(a,'pause')[0],200)
        self.assertIsNone(self.req('/api/passenger',a['passenger'],cookie=c1)[1]['location'])
        self.assertEqual(self.driver(a,'end')[0],200)
        self.assertEqual(self.req('/api/passenger',a['passenger'],cookie=c1)[0],404)

    def test_inline_map_driver_permission_is_per_share(self):
        a=self.book(); c=self.claim(a)
        for allowed in (False,True,False):
            _,session,_=self.driver(a,'start',{'map_allowed':allowed})
            self.assertEqual(self.driver(a,'point',dict(lat=25,lon=121,accuracy=10,stream=session['stream']))[0],200)
            _,out,_=self.req('/api/passenger',a['passenger'],cookie=c)
            self.assertIs(out['map_allowed'],allowed)
            self.assertGreater(out['location']['ttl_ms'],0)
            self.driver(a,'pause')
            _,out,_=self.req('/api/passenger',a['passenger'],cookie=c)
            self.assertIsNone(out['location'])
            self.assertFalse(out['map_allowed'])

    def test_invalid_flight_and_date_are_distinguished(self):
        for day,flight,message in ((TODAY,'APJ23','請填機票上的航班'),('x','5J310','請核對抵達日')):
            status,out,_=self.req('/api/driver/rides',KEY,dict(day=day,flight=flight))
            self.assertEqual(status,400)
            self.assertIn(message,out['error'])

    def test_departure_terminal_uses_confirmed_flight_day_and_never_arrivals(self):
        app=self.srv.get_app()
        calls=[]
        def departures(f,d):
            calls.append((f,d))
            return {'state':'available','airport':'TPE','terminal':'T1','other_end':'成田'}
        app.departure_lookup=departures
        data={'day':TODAY,'flight':'JX714','kind':'departure','flight_day':'2026-12-20'}
        status,d,_=self.req('/api/driver/rides',KEY,data)
        self.assertEqual(status,201)
        self.assertEqual(self.req('/api/driver/rides/'+d['id']+'/flight',KEY)[1]['terminal'],'T1')
        self.assertEqual(calls,[('JX714','2026-12-20')])
        self.assertEqual(self.calls,[])
        self.assertEqual(self.req('/api/driver/rides?summary=1',KEY)[1]['rides'][0]['terminal'],'T1')
        self.assertEqual(self.req('/api/driver/rides',KEY,dict(data,flight_day='2026-12-21'))[0],400)
        _,old,_=self.req('/api/driver/rides',KEY,dict(data,flight_day=''))
        self.assertEqual(self.req('/api/driver/rides/'+old['id']+'/flight',KEY)[1]['state'],'unavailable')
        self.assertEqual(self.driver(old,'flight-day',{'flight_day':TODAY})[0],200)
        self.assertEqual(self.req('/api/driver/rides/'+old['id']+'/flight',KEY)[1]['other_end'],'成田')
        self.assertEqual(calls[-1],('JX714',TODAY))

    def test_driver_list_keeps_passenger_and_flight_status_separate(self):
        app=self.srv.get_app()
        times={
            'BR810':{'state':'available','remark':'準時／未起飛'},
            'KE2021':{'state':'available','remark':'準時／飛行中','terminal':'T2',
                      'scheduled':'2026-12-19T22:20:00+08:00','estimated':'2026-12-19T21:49:00+08:00'},
            'CI834':{'state':'available','remark':'準時','estimated':'2026-12-19T23:45:00+08:00'},
            'JX714':{'state':'available','remark':'未起飛／飛行中'},
        }
        self.calls=[]
        def lookup(f,d):
            self.calls.append((f,d))
            return times[f]
        app.flight_lookup=lookup
        departure_info={'state':'available','remark':'未起飛','terminal':'T2',
                        'scheduled':'2026-12-19T22:45:00+08:00','estimated':'2026-12-20T00:05:00+08:00'}
        app.departure_lookup=lambda f,d:departure_info
        a=self.book('BR810');b=self.book('KE2021');self.book('CI834');self.book('JX714')
        self.book('KE2021')
        status,dep,_=self.req('/api/driver/rides',KEY,{'flight':'BR765','day':TODAY,'kind':'departure','flight_day':TODAY,'dispatch_time':'20:45'})
        self.assertEqual(status,201)
        route='/api/driver/rides?summary=1'
        self.assertEqual(self.req(route)[0],401)
        self.assertEqual(self.req(route,a['passenger'])[0],401)
        status,listing,_=self.req(route,KEY)
        self.assertEqual(status,200)
        by_flight={r['flight']:r for r in listing['rides']}
        self.assertEqual(by_flight['BR810']['flight_label'],'未起飛')
        self.assertEqual(by_flight['KE2021']['flight_label'],'飛行中')
        self.assertEqual(by_flight['CI834']['flight_label'],'')
        self.assertEqual(by_flight['JX714']['flight_label'],'')
        self.assertEqual(by_flight['BR765']['flight_label'],'未起飛')
        self.assertEqual(by_flight['BR765']['dispatch_time'],'20:45')
        self.assertEqual(by_flight['BR765']['flight_change'],{'scheduled':departure_info['scheduled'],'estimated':departure_info['estimated']})
        self.assertNotIn('flight_change',by_flight['CI834'])
        self.assertEqual(self.calls.count(('KE2021',TODAY)),1)
        self.assertEqual(self.req('/api/passenger/progress',b['passenger'],{'stage':'deplaned'},self.claim(b))[0],200)
        self.assertEqual(self.req('/api/passenger/progress',dep['passenger'],{'stage':'at_pickup'},self.claim(dep))[0],200)
        rows={r['id']:r for r in self.req(route,KEY)[1]['rides']}
        self.assertEqual(rows[b['id']]['passenger_stage'],'deplaned')
        self.assertEqual(rows[b['id']]['flight_label'],'飛行中')
        self.assertEqual(rows[b['id']]['flight_change']['estimated'],'2026-12-19T21:49:00+08:00')
        self.assertEqual(self.req('/api/driver/rides/'+b['id']+'/flight',KEY)[1]['flight_change'],rows[b['id']]['flight_change'])
        self.assertEqual(rows[dep['id']]['passenger_stage'],'at_pickup')

    def test_flight_time_change_requires_comparable_official_times(self):
        from server import driver_flight_labels
        now=self.clock
        record=dict(state='available',scheduled='2026-12-20T07:20:00+08:00',estimated='2026-12-20T06:49:00+08:00')
        self.assertEqual(driver_flight_labels(record,now,'arrival')['flight_change']['estimated'],record['estimated'])
        with_actual=dict(record,actual='2026-12-20T06:48:00+08:00')
        self.assertEqual(driver_flight_labels(with_actual,now,'arrival')['flight_time']['type'],'estimated')
        self.assertEqual(driver_flight_labels(with_actual,now+dt.timedelta(days=1),'arrival')['flight_change'],{'scheduled':record['scheduled'],'actual':with_actual['actual']})
        self.assertNotIn('flight_change',driver_flight_labels(dict(record,estimated='2026-12-19T23:20:58Z'),now,'arrival'))
        self.assertNotIn('flight_change',driver_flight_labels(dict(record,remark='取消'),now,'arrival'))

    def test_unchanged_timings_are_available_without_inventing_eta(self):
        from server import driver_flight_labels
        now=self.clock
        base={'state':'available','scheduled':'2026-12-20T08:45:00+08:00'}
        f=driver_flight_labels(base,now,'departure')
        self.assertEqual(f['flight_time'],{'type':'scheduled','at':base['scheduled']})
        self.assertNotIn('flight_change',f)
        self.assertEqual(driver_flight_labels(dict(base,estimated=base['scheduled']),now,'departure')['flight_time']['type'],'estimated')
        arrival={'state':'available','remark':'已到','actual':'2026-12-19T19:30:00+08:00'}
        self.assertEqual(driver_flight_labels(arrival,now,'arrival')['flight_time']['type'],'actual')
        self.assertNotIn('flight_time',driver_flight_labels(dict(base,remark='取消'),now,'departure'))

    def test_list_pillar_is_per_ride_and_clears_when_expired(self):
        a,b=self.book(),self.book()
        ca=self.claim(a)
        self.assertEqual(self.req('/api/driver/rides?summary=1',a['passenger'])[0],401)
        def listing():
            return {r['id']:r for r in self.req('/api/driver/rides',KEY)[1]['rides']}
        self.assertEqual(self.req('/api/passenger/meeting',a['passenger'],{'number':6},ca)[0],200)
        self.assertEqual(listing()[a['id']]['meeting_number'],6)
        self.assertIsNone(listing()[b['id']]['meeting_number'])
        self.assertEqual(self.req('/api/passenger/meeting',a['passenger'],{'number':9},ca)[0],200)
        self.assertEqual(listing()[a['id']]['meeting_number'],9)
        self.clock+=dt.timedelta(days=1)
        self.assertIsNone(listing()[a['id']]['meeting_number'])

    def test_latest_check_in_switches_between_progress_and_pillar(self):
        a,b=self.book(),self.book()
        key=a['passenger']
        cookie=self.claim(a)
        detail='/api/driver/rides/'+a['id']+'/passenger-point'
        def state():
            d=self.req(detail,KEY)[1]
            r={i['id']:i for i in self.req('/api/driver/rides?summary=1',KEY)[1]['rides']}
            self.assertEqual(r[b['id']]['passenger_status_kind'],'')
            return d,r[a['id']]
        self.assertEqual(self.req('/api/passenger/meeting',key,{'number':15},cookie)[0],200)
        self.assertTrue(all(q['passenger_status_kind']=='meeting' for q in state()))
        # Deliberately keep the same clock tick: the latest accepted action wins.
        response=self.req('/api/passenger/progress',key,{'stage':'bags'},cookie)[1]
        self.assertEqual(response['latest_report']['kind'],'progress')
        self.assertEqual(response['meeting']['number'],15)
        d,row=state()
        self.assertEqual((d['passenger_status_kind'],row['passenger_status_kind']),('progress','progress'))
        self.assertEqual(row['passenger_stage'],'bags')
        self.assertEqual(d['meeting']['number'],15)
        self.clock+=dt.timedelta(seconds=1)
        self.assertEqual(self.req('/api/passenger/point',key,{'lat':25,'lon':121,'accuracy':10},cookie)[0],200)
        self.assertTrue(all(q['passenger_status_kind']=='progress' for q in state()))
        self.assertEqual(self.req('/api/passenger/meeting',key,{'number':18},cookie)[0],200)
        d,row=state()
        self.assertEqual((d['passenger_status_kind'],row['passenger_status_kind']),('meeting','meeting'))
        self.assertEqual(row['meeting_number'],18)
        self.assertEqual(d['progress']['stage'],'bags')
        d=self.req('/api/passenger/state',key,cookie=cookie)[1]
        self.assertEqual(d['passenger_status_kind'],'meeting')
        self.assertEqual(d['meeting']['number'],18)

    def test_passenger_navigation_requires_explicit_new_consent(self):
        a=self.book()
        cookie=self.claim(a)
        path='/api/passenger/point'
        driver='/api/driver/rides/'+a['id']+'/passenger-point'
        base=dict(lat=25,lon=121,accuracy=10)
        for flags, expected in [({'map_allowed':True},False),
                                ({'navigation_allowed':True},False),
                                ({'map_allowed':True,'navigation_allowed':True},True)]:
            self.assertEqual(self.req(path,a['passenger'],dict(base,**flags),cookie)[0],200)
            point=self.req(driver,KEY)[1]['point']
            self.assertEqual(point['navigation_allowed'],expected)
            self.assertEqual(point['ttl_ms'],120000)
        self.req(path,a['passenger'],{'clear':True},cookie)
        self.assertIsNone(self.req(driver,KEY)[1]['point'])

    def test_passenger_one_time_point_only_this_driver_and_expires(self):
        a=self.book(); b=self.book('KE2021'); c=self.claim(a); wrong=self.claim(b)
        api='/api/passenger/point'
        driver_api='/api/driver/rides/'+a['id']+'/passenger-point'
        other_api='/api/driver/rides/'+b['id']+'/passenger-point'
        pos=dict(lat=25,lon=121,accuracy=10)
        self.assertEqual(self.req(api,a['passenger'],pos,wrong)[0],401)
        self.assertEqual(self.req(api,a['passenger'],pos,c)[0],200)
        self.assertEqual(self.req(driver_api,a['passenger'])[0],401)
        self.assertIsNone(self.req(other_api,KEY)[1]['point'])
        self.assertEqual(self.req(driver_api,KEY)[1]['point']['lat'],25)
        self.assertFalse(self.req(driver_api,KEY)[1]['point']['map_allowed'])
        self.clock+=dt.timedelta(seconds=121)
        self.assertIsNone(self.req(driver_api,KEY)[1]['point'])
        self.req(api,a['passenger'],dict(pos,map_allowed=True),c)
        self.assertTrue(self.req(driver_api,KEY)[1]['point']['map_allowed'])
        self.req(api,a['passenger'],{'clear':True},c)
        self.assertIsNone(self.req(driver_api,KEY)[1]['point'])

    def test_contact_scoped_to_claimed_ride_and_state_does_not_fetch_airport(self):
        _,a,_=self.req('/api/driver/rides',KEY,{'flight':'KE2021','day':TODAY,'plate':'ZZ-1234','phone':'0900000000'})
        b=self.book(); c=self.claim(a); wrong=self.claim(b)
        uri='/api/passenger/state'
        denied=self.req(uri,a['passenger'],cookie=wrong)
        self.assertEqual(denied[0],401)
        self.assertEqual(denied[1]['code'],'browser_bound')
        self.assertNotIn('vehicle',denied[1])
        self.assertEqual(self.req(uri,b['passenger'],cookie=wrong)[1]['vehicle']['plate'],'')
        out=self.req(uri,a['passenger'],cookie=c)[1]
        self.assertEqual(out['vehicle'],{'plate':'ZZ-1234','phone':'0900000000'})
        self.assertEqual(a['vehicle'],out['vehicle'])
        self.assertEqual(self.driver(a,'renew')[1]['vehicle'],out['vehicle'])
        self.assertNotIn('ZZ-1234',str(self.req('/api/driver/rides',KEY)[1]))
        self.assertIsNone(out['flight_status'])
        self.assertEqual(self.calls,[])

    def test_meeting_is_order_scoped_replaceable_and_revoked(self):
        a=self.book(); b=self.book('KE2021'); mine=self.claim(a); other=self.claim(b)
        path='/api/passenger/meeting'
        dr='/api/driver/rides/'+a['id']+'/passenger-point'
        other_dr='/api/driver/rides/'+b['id']+'/passenger-point'
        self.assertEqual(self.req(path,a['passenger'],{'number':12},other)[0],401)
        for invalid in (0,True,100,'12'):
            self.assertEqual(self.req(path,a['passenger'],{'number':invalid},mine)[0],400)
        for n in (12,7):
            self.assertEqual(self.req(path,a['passenger'],{'number':n},mine)[0],200)
            self.assertEqual(self.req(dr,KEY)[1]['meeting']['number'],n)
            self.assertEqual(self.req('/api/passenger/state',a['passenger'],cookie=mine)[1]['meeting']['number'],n)
            self.assertIsNone(self.req(other_dr,KEY)[1]['meeting'])
        self.assertEqual(self.req(dr,a['passenger'])[0],401)
        self.driver(a,'end')
        self.assertEqual(self.req(path,a['passenger'],{'number':11},mine)[0],404)
        self.assertEqual(self.req(dr,KEY)[0],404)

    def test_open_and_receipts_are_opt_in_ride_scoped(self):
        a,b=self.book(),self.book('BR810')
        ca,cb=self.claim(a),self.claim(b)
        ka,kb=a['passenger'],b['passenger']
        route='/api/driver/rides/'+a['id']+'/passenger-point'
        self.req('/api/passenger/state',ka,cookie=ca)
        self.assertFalse(self.req(route,KEY)[1]['opened_at'])
        self.assertEqual(self.req('/api/passenger/opened',ka,{},cb)[0],401)
        opened=self.req('/api/passenger/opened',ka,{},ca)[1]['opened_at']
        self.clock+=dt.timedelta(seconds=1)
        self.assertEqual(self.req('/api/passenger/opened',ka,{},ca)[1]['opened_at'],opened)
        self.assertEqual(self.req(route,KEY)[1]['opened_at'],opened)
        p=self.req('/api/passenger/progress',ka,{'stage':'shopping'},ca)[1]['progress']
        m=self.req('/api/passenger/meeting',ka,{'number':8},ca)[1]['meeting']
        versions={'progress':p['updated'],'meeting':m['updated']}
        self.assertEqual(self.driver(b,'seen',{'versions':versions})[1]['accepted'],{})
        self.assertEqual(self.driver(a,'seen',{'versions':versions})[1]['accepted'],versions)
        own=self.req('/api/passenger/state',ka,cookie=ca)[1]
        self.assertEqual(own['driver_seen'],versions)
        self.assertEqual(own['driver_last_seen'],{'kind':'meeting','at':self.clock.isoformat()})
        self.clock+=dt.timedelta(seconds=1)
        self.driver(a,'seen',{'versions':versions})
        self.assertEqual(self.req('/api/passenger/state',ka,cookie=ca)[1]['driver_last_seen'],own['driver_last_seen'])
        other=self.req('/api/passenger/state',kb,cookie=cb)[1]
        self.assertEqual(other['driver_seen'],{})
        self.assertIsNone(other['driver_last_seen'])
        stream=self.driver(a,'start',{'map_allowed':True})[1]['stream']
        self.driver(a,'point',{'lat':25,'lon':121,'accuracy':10,'stream':stream})
        version=self.req('/api/passenger/state',ka,cookie=ca)[1]['location']['received']
        self.clock+=dt.timedelta(seconds=15)
        self.driver(a,'point',{'lat':25.002,'lon':121,'accuracy':10,'stream':stream})
        body={'versions':{'location':version}}
        self.assertEqual(self.req('/api/passenger/seen',ka,body,cb)[0],401)
        self.assertEqual(self.req('/api/passenger/seen',ka,body,ca)[1]['accepted'],body['versions'])
        self.assertEqual(self.req(route,KEY)[1]['passenger_seen'],body['versions'])
        self.driver(a,'renew')
        data=self.req(route,KEY)[1]
        self.assertFalse(data['opened_at'])
        self.assertEqual(data['passenger_seen'],{})

    def test_update_missing_vehicle_keeps_the_link_and_bound_browser(self):
        a=self.book()
        cookie=self.claim(a)
        api='/api/driver/rides/'+a['id']
        self.assertEqual(self.req(api+'/vehicle',a['passenger'],{'plate':'DEMO-000','phone':'0900000001'})[0],401)
        self.assertEqual(self.driver(a,'vehicle',{'plate':'','phone':'0900000001'})[0],400)
        saved={'plate':'DEMO-000','phone':'0900000001'}
        self.assertEqual(self.driver(a,'vehicle',saved)[1]['vehicle'],saved)
        self.assertEqual(self.driver(a,'vehicle',{'mode':'fill','plate':'OTHER-123','phone':'0900000002'})[1]['vehicle'],saved)
        self.assertEqual(self.req(api+'/link',KEY)[1]['passenger'],a['passenger'])
        self.assertEqual(self.req('/api/passenger/state',a['passenger'],cookie=cookie)[1]['vehicle'],saved)

    def test_vehicle_description_is_optional_and_fill_preserves_the_trip(self):
        ride=self.book()
        cookie=self.claim(ride)
        v={'plate':'TEST-01','phone':'0900000001','description':'白色 Toyota Altis'}
        args=dict(v,description='壞資料\n另起一行')
        self.assertEqual(self.driver(ride,'vehicle',args)[0],400)
        self.assertEqual(self.driver(ride,'vehicle',dict(v,mode='fill'))[1]['vehicle'],v)
        self.assertEqual(self.driver(ride,'vehicle',dict(v,description='紅色',mode='fill'))[1]['vehicle'],v)
        now=self.req('/api/passenger/state',ride['passenger'],cookie=cookie)[1]
        self.assertEqual(now['vehicle'],v)
        self.driver(ride,'vehicle',dict(v,description=''))
        self.assertEqual(self.driver(ride,'vehicle',dict(v,mode='fill'))[1]['vehicle']['description'],'')
        payload={'day':TODAY,'flight':'BR810',**v}
        self.assertEqual(self.req('/api/driver/rides',KEY,payload)[1]['vehicle'],v)
        self.assertEqual(self.req('/api/driver/rides',KEY,dict(payload,description=42))[0],400)

    def test_latest_passenger_report_only_uses_its_own_read_receipt(self):
        a=self.book()
        cookie=self.claim(a)
        key=a['passenger']
        status='/api/passenger/state'
        progress=self.req('/api/passenger/progress',key,{'stage':'shopping'},cookie)[1]
        self.assertEqual(progress['latest_report']['kind'],'progress')
        self.clock+=dt.timedelta(seconds=5)
        meeting=self.req('/api/passenger/meeting',key,{'number':6},cookie)[1]
        self.assertEqual(meeting['latest_report']['number'],6)
        self.assertNotIn('seen_at',meeting['latest_report'])
        self.driver(a,'seen',{'versions':{'progress':progress['progress']['updated']}})
        self.assertNotIn('seen_at',self.req(status,key,cookie=cookie)[1]['latest_report'])
        self.clock+=dt.timedelta(seconds=5)
        self.driver(a,'seen',{'versions':{'meeting':meeting['meeting']['updated']}})
        self.assertEqual(self.req(status,key,cookie=cookie)[1]['latest_report']['seen_at'],self.clock.isoformat())
        self.clock+=dt.timedelta(seconds=5)
        point=self.req('/api/passenger/point',key,{'lat':25,'lon':121,'accuracy':10},cookie)[1]['latest_report']
        self.assertEqual(point['location_state'],'shared')
        self.assertNotIn('seen_at',point)
        self.clock+=dt.timedelta(seconds=120)
        data=self.req(status,key,cookie=cookie)[1]
        self.assertTrue(data['passenger_shared'])
        self.assertEqual(data['latest_report']['location_state'],'shared')
        self.assertNotIn('lat',data['latest_report'])
        self.assertEqual(data['receipt_report']['number'],6)
        self.assertIn('seen_at',data['receipt_report'])
        point_version=point['version']
        self.driver(a,'seen',{'versions':{'location':point_version}})
        self.assertEqual(self.req(status,key,cookie=cookie)[1]['receipt_report']['number'],6)
        self.clock=dt.datetime.fromisoformat(meeting['meeting']['updated']) # equal timestamp must still be a new report
        new=self.req('/api/passenger/meeting',key,{'number':7},cookie)[1]['receipt_report']
        self.assertEqual(new['number'],7)
        self.assertNotIn('seen_at',new)
        self.req('/api/passenger/point',key,{'lat':25.01,'lon':121,'accuracy':10},cookie)
        pending=self.req(status,key,cookie=cookie)[1]['receipt_report']
        self.assertEqual(pending['number'],7)
        self.assertNotIn('seen_at',pending)
        self.driver(a,'seen',{'versions':{'meeting':new['version']}})
        self.assertIn('seen_at',self.req(status,key,cookie=cookie)[1]['receipt_report'])
        self.clock+=dt.timedelta(seconds=1)
        self.req('/api/passenger/progress',key,{'stage':'ready_for_pickup'},cookie)
        self.assertEqual(self.req(status,key,cookie=cookie)[1]['receipt_report']['kind'],'progress')

    def test_ready_for_pickup_ack_is_versioned_and_not_sticky(self):
        a,b=self.book(),self.book('BR810')
        cookie,other=self.claim(a),self.claim(b)
        key=a['passenger']
        report='/api/passenger/progress'
        state='/api/passenger/state'
        old=self.req(report,key,{'stage':'bags'},cookie)[1]
        self.clock+=dt.timedelta(seconds=5)
        ready=self.req(report,key,{'stage':'ready_for_pickup'},cookie)[1]
        self.assertEqual(ready['latest_report']['stage'],'ready_for_pickup')
        self.assertNotIn('seen_at',ready['latest_report'])
        self.driver(a,'seen',{'versions':{'progress':old['progress']['updated']}})
        self.assertNotIn('seen_at',self.req(state,key,cookie=cookie)[1]['latest_report'])
        self.driver(a,'seen',{'versions':{'progress':ready['progress']['updated']}})
        self.assertEqual(self.req(state,key,cookie=cookie)[1]['latest_report']['seen_at'],self.clock.isoformat())
        self.assertIsNone(self.req(state,b['passenger'],cookie=other)[1]['progress'])
        self.clock+=dt.timedelta(seconds=5)
        customs=self.req(report,key,{'stage':'customs'},cookie)[1]
        self.assertEqual(customs['latest_report']['stage'],'customs')
        self.assertNotIn('seen_at',customs['latest_report'])
        self.clock+=dt.timedelta(seconds=5)
        meeting=self.req('/api/passenger/meeting',key,{'number':15},cookie)[1]
        self.assertEqual(meeting['latest_report']['number'],15)
        self.assertNotIn('seen_at',meeting['latest_report'])

    def test_map_presence_requires_open_ride_and_fresh_passenger_heartbeat(self):
        a=self.book()
        key=a['passenger']
        path='/api/driver/rides/'+a['id']+'/passenger-point'
        self.assertFalse(self.req(path,KEY)[1]['page_online'])
        c=self.claim(a)
        self.assertFalse(self.req(path,KEY)[1]['page_online'])
        self.assertEqual(self.req('/api/passenger/opened',key,{'map_viewing':True})[0],401)
        self.assertEqual(self.req('/api/passenger/opened',key,{'map_viewing':'true'},c)[0],400)
        self.req('/api/passenger/opened',key,{'map_viewing':True},c)
        result=self.req(path,KEY)[1]
        self.assertTrue(result['page_online'])
        self.assertFalse(result['map_viewing'])
        stream=self.driver(a,'start',{'map_allowed':True})[1]['stream']
        self.driver(a,'point',{'lat':25,'lon':121,'accuracy':10,'stream':stream})
        self.req('/api/passenger/opened',key,{'map_viewing':True},c)
        self.assertTrue(self.req(path,KEY)[1]['map_viewing'])
        self.req('/api/passenger/opened',key,{'map_viewing':False},c)
        self.assertFalse(self.req(path,KEY)[1]['map_viewing'])
        self.req('/api/passenger/opened',key,{'map_viewing':True},c)
        self.clock+=dt.timedelta(seconds=30)
        result=self.req(path,KEY)[1]
        self.assertFalse(result['page_online'])
        self.assertFalse(result['map_viewing'])
        self.assertTrue(result['opened_at'])
        self.req('/api/passenger/opened',key,{'map_viewing':True},c)
        self.driver(a,'renew')
        self.assertFalse(self.req(path,KEY)[1]['page_online'])

    def test_optional_approach_minutes_are_private_and_not_a_pickup_time(self):
        a=self.book()
        cookie=self.claim(a)
        path='/api/driver/rides/'+a['id']+'/details'
        for value in ('0','181','abc','15m',15):
            self.assertEqual(self.req(path,KEY,{'details':{'approach_minutes':value}})[0],400)
        result=self.req(path,KEY,{'details':{'approach_minutes':'15'}})
        self.assertEqual(result[0],200)
        self.assertEqual(result[1]['dispatch_time'],'')
        self.assertEqual(self.req(path,KEY)[1]['details']['approach_minutes'],'15')
        self.assertNotIn('approach_minutes',self.req('/api/passenger/state',a['passenger'],cookie=cookie)[1])
        self.assertEqual(self.req(path,KEY,{'details':{'approach_minutes':''}})[1]['details']['approach_minutes'],'')
        self.assertEqual(self.req('/api/driver/rides/'+a['id']+'/link',KEY)[1]['passenger'],a['passenger'])

    def test_same_invite_can_be_recovered_by_driver_without_unbinding(self):
        ride=self.book(); key=ride['passenger']; viewer=self.claim(ride)
        route='/api/driver/rides/'+ride['id']+'/link'
        self.assertEqual(self.req(route)[0],401)
        self.assertEqual(self.req(route,key)[0],401)
        self.assertEqual(self.req(route,KEY)[1]['passenger'],key)
        self.assertEqual(self.req('/api/passenger/claim',key,{})[0],409)
        self.assertEqual(self.req('/api/passenger/state',key,cookie=viewer)[0],200)
        new=self.driver(ride,'renew')[1]['passenger']
        self.assertNotEqual(new,key)
        self.assertEqual(self.req(route,KEY)[1]['passenger'],new)
        self.assertEqual(self.req('/api/passenger/state',key,cookie=viewer)[0],404)
        self.driver(ride,'end')
        self.assertEqual(self.req(route,KEY)[0],404)

    def test_sms_link_renewal_pauses_and_is_scoped_to_one_ride(self):
        a,b=self.book(),self.book('BR810')
        ca,cb=self.claim(a),self.claim(b)
        progress='/api/passenger/progress'
        self.assertEqual(self.req(progress,a['passenger'],{'stage':'bags'},ca)[0],200)
        self.assertEqual(self.req(progress,b['passenger'],{'stage':'hall'},cb)[0],200)
        self.assertEqual(self.driver(a,'start')[0],200)
        route='/api/driver/rides/'+a['id']+'/renew'
        self.assertEqual(self.req(route,a['passenger'],{})[0],401)
        status,out,_=self.req(route,KEY,{})
        self.assertEqual(status,200)
        new=dict(a,passenger=out['passenger'])
        for endpoint,body in (('opened',{}),('chat',None),('seen',{}),('progress',{'stage':'hall'})):
            for old in (a['passenger'],a['passenger'][:22]):
                self.assertEqual(self.req('/api/passenger/'+endpoint,old,body,ca)[1].get('code'),'invite_invalid')
        state='/api/passenger/state'
        self.assertEqual(self.req(state,a['passenger'],cookie=ca)[0],404)
        self.assertEqual(self.req(state,new['passenger'],cookie=ca)[0],401)
        new_state=self.req(state,new['passenger'],cookie=self.claim(new))[1]
        self.assertIsNone(new_state['progress'])
        self.assertIsNone(new_state['location'])
        self.assertEqual(self.req(state,b['passenger'],cookie=cb)[1]['progress']['stage'],'hall')
        self.assertEqual(self.req('/api/driver/rides',KEY)[1]['rides'][0]['id'],a['id'])

    def test_progress_without_gps_is_latest_only_and_private(self):
        a=self.book();b=self.book('KE2021');mine=self.claim(a);other=self.claim(b)
        path='/api/passenger/progress'
        dr='/api/driver/rides/'+a['id']+'/passenger-point'
        other_dr='/api/driver/rides/'+b['id']+'/passenger-point'
        self.assertEqual(self.req(path,a['passenger'],{'stage':'bags'},other)[0],401)
        self.assertEqual(self.req(path,a['passenger'],{'stage':'unknown'},mine)[0],400)
        for stage in ('deplaned','bags','bags_collected','ready_for_pickup','hall'):
            self.assertEqual(self.req(path,a['passenger'],{'stage':stage},mine)[0],200)
            data=self.req(dr,KEY)[1]
            self.assertIsNone(data['point'])
            self.assertEqual(data['progress']['stage'],stage)
            self.assertEqual(self.req('/api/passenger/state',a['passenger'],cookie=mine)[1]['progress']['stage'],stage)
            self.assertIsNone(self.req(other_dr,KEY)[1]['progress'])
        self.assertEqual(self.req(dr,a['passenger'])[0],401)
        self.driver(a,'renew')
        self.assertEqual(self.req(path,a['passenger'],{'stage':'bags'},mine)[0],404)
        self.assertIsNone(self.req(dr,KEY)[1]['progress'])

    def test_day_and_point_expiry(self):
        self.assertEqual(self.req('/api/driver/rides',KEY,{'flight':'JX714','day':'2026-12-18'})[0],400)
        f=self.book(date='2026-12-20')
        self.assertEqual(self.req('/api/passenger/claim',f['passenger'],{})[0],409)
        a=self.book()
        c=self.claim(a)
        _,ss,_=self.driver(a,'start')
        self.driver(a,'point',dict(lat=25,lon=121,accuracy=10,stream=ss['stream']))
        self.clock+=dt.timedelta(seconds=46)
        self.assertIsNone(self.req('/api/passenger',a['passenger'],cookie=c)[1]['location'])
        self.clock=dt.datetime(2026,12,20,0,0,tzinfo=TW)
        self.assertEqual(self.req('/api/passenger',a['passenger'],cookie=c)[0],404)
        self.assertEqual(self.req('/api/passenger/claim',f['passenger'],{})[0],200)

    def test_renew_revokes_old_and_clears_location(self):
        a=self.book();c=self.claim(a);self.driver(a,'start')
        status,renewed,_=self.driver(a,'renew');self.assertEqual(status,200)
        self.assertEqual(self.req('/api/passenger',a['passenger'],cookie=c)[0],404)
        a['passenger']=renewed['passenger'];new=self.claim(a)
        self.assertFalse(self.req('/api/passenger',a['passenger'],cookie=new)[1]['sharing'])

    def test_persisted_ride_survives_logout_real_app_restart_and_midnight(self):
        import tempfile
        from pathlib import Path
        from ride_store import RideStore
        def restart(store):
            self.srv.set_app(Pickup(KEY,lambda:self.clock,lambda f,d:{'state':'unavailable'},store=store))

        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'rides.sqlite3'
            restart(RideStore(path=path))
            status,a,_=self.req('/api/driver/rides',KEY,dict(day=TODAY,flight='KE2021',dispatch_time='21:25'))
            self.assertEqual(status,201)
            ca=self.claim(a)
            self.assertEqual(self.driver(a,'start')[0],200)
            self.assertEqual(self.req('/api/passenger/point',a['passenger'],dict(lat=25,lon=121,accuracy=10),ca)[0],200)
            _,_,cookie=self.req('/api/driver/session',data={'password':KEY})
            cookie=cookie.split(';')[0]
            self.assertEqual(self.req('/api/driver/logout',data={},cookie=cookie)[0],200)
            self.assertEqual(self.req('/api/driver/rides',cookie=cookie)[0],401)
            self.assertEqual(self.req('/api/driver/rides',KEY)[1]['rides'][0]['id'],a['id'])
            restart(RideStore(path=path))
            state=self.req('/api/passenger/state',a['passenger'],cookie=ca)
            self.assertEqual(state[0],200)
            self.assertIsNone(state[1]['location'])
            self.assertFalse(state[1]['passenger_shared'])
            self.clock+=dt.timedelta(days=1)
            self.assertEqual(self.req('/api/passenger/state',a['passenger'],cookie=ca)[0],404)
            lst=self.req('/api/driver/rides',KEY)[1]
            self.assertTrue(lst['persistent'])
            self.assertEqual(lst['rides'][0]['dispatch_time'],'21:25')
            self.assertTrue(lst['rides'][0]['link_expired'])
            self.assertEqual(self.driver(a,'renew')[0],409)
            self.assertEqual(self.driver(a,'end')[0],200)
            restart(RideStore(path=path))
            self.assertEqual(self.req('/api/driver/rides',KEY)[1]['rides'],[])

    def test_payment_fields_driver_only(self):
        status, ride,_ = self.req('/api/driver/rides',KEY,{'flight':'JX714','day':TODAY,'details':{'payment_amount':'1200'}})
        self.assertEqual(status,201)
        path='/api/driver/rides/'+ride['id']+'/details'
        self.assertEqual(self.req(path,KEY)[1]['details']['payment_amount'],'1200')
        self.assertEqual(self.req('/api/driver/rides',KEY)[1]['rides'][0]['payment_note'],'收 1200 元')
        passenger=self.claim(ride)
        for url in ('/api/passenger','/api/passenger/state'):
            status,state,_=self.req(url,ride['passenger'],cookie=passenger)
            self.assertEqual(status,200)
            self.assertNotIn('payment_amount',json.dumps(state))
            self.assertNotIn('payment_note',json.dumps(state))
        self.assertEqual(self.req(path,ride['passenger'],{'details':{'payment_amount':'1'}},cookie=passenger)[0],401)
        self.assertEqual(self.req(path,KEY,{'details':{'payment_amount':'-5'}})[0],400)
        self.assertEqual(self.req(path,KEY,{'details':{'payment_amount':'500'}})[1]['payment_note'],'收 500 元')
        self.assertEqual(self.req(path,KEY,{'details':{'payment_amount':''}})[1]['payment_note'],'')
        self.assertEqual(self.req('/api/driver/rides',KEY)[1]['rides'][0]['payment_note'],'')

    def test_dispatch_details_sync_and_passenger_isolation(self):
        def driver_login():
            return self.req('/api/driver/session',data={'password':KEY})[2].split(';')[0]
        phone_a,phone_b=driver_login(),driver_login()
        d=dict(pickup='測試上車點',dropoff='測試下車點',recipient='0900000001',note='測試備註')
        status,r,_=self.req('/api/driver/rides',data=dict(day=TODAY,flight='KE2021',details=d),cookie=phone_a)
        self.assertEqual(status,201)
        path='/api/driver/rides/'+r['id']+'/details'
        self.assertEqual(self.req(path,cookie=phone_b)[1]['details'],d)
        self.assertNotIn('details',self.req('/api/driver/rides',cookie=phone_b)[1]['rides'][0])
        passenger=self.claim(r)
        for url in ('/api/passenger','/api/passenger/state'):
            status,state,_=self.req(url,r['passenger'],cookie=passenger)
            self.assertEqual(status,200)
            self.assertNotIn('details',state)
            for value in d.values():
                self.assertNotIn(value,json.dumps(state,ensure_ascii=False))
        for data in (None,{'details':{'note':'testing'}}):
            self.assertEqual(self.req(path,r['passenger'],data,cookie=passenger)[0],401)
            self.assertEqual(self.req(path,data=data)[0],401)
        self.assertEqual(self.req(path,data={'details':{'rawOrder':'must stay local'}},cookie=phone_a)[0],400)
        self.assertEqual(self.req(path,data={'details':{'recipient':'bad'}},cookie=phone_a)[0],400)
        self.assertEqual(self.req(path,data={'details':{'dropoff':'新版地址'}},cookie=phone_a)[0],200)
        self.assertEqual(self.req(path,data={'details':{'recipient':''}},cookie=phone_b)[0],200)
        self.assertEqual(self.req(path,data={'mode':'fill','details':d},cookie=phone_a)[1]['details'],
                         dict(d,dropoff='新版地址',recipient=''))

    def test_legacy_dispatch_backfill_survives_restart_and_end_deletes_details(self):
        import tempfile
        import sqlite3
        from pathlib import Path
        from ride_store import RideStore

        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'rides.sqlite3'
            def restart():
                self.srv.set_app(Pickup(KEY,lambda:self.clock,store=RideStore(path=path)))
            restart()
            ride=self.book()
            api='/api/driver/rides/'+ride['id']+'/details'
            with sqlite3.connect(path) as db:
                body=json.loads(db.execute('SELECT body FROM ep_trip_record').fetchone()[0])
                body.pop('details')
                db.execute('UPDATE ep_trip_record SET body=?',(json.dumps(body),))
            restart()
            self.assertEqual(self.req(api,KEY)[1]['details'],{})
            self.assertEqual(self.req(api,KEY,{'mode':'fill','details':{'pickup':'原手機地址'},
                                               'dispatch_time':'09:30'})[:2],
                             (200,{'details':{'pickup':'原手機地址'},'dispatch_time':'09:30'}))
            old_invite=self.claim(ride)
            restart()
            self.assertEqual(self.req(api,KEY)[1]['details'],{'pickup':'原手機地址'})
            self.assertEqual(self.req('/api/passenger/state',ride['passenger'],cookie=old_invite)[0],200)
            self.assertEqual(self.driver(ride,'end')[0],200)
            restart()
            self.assertEqual(self.req(api,KEY)[0],404)

    def test_edit_pickup_time_keeps_same_invite_and_preserves_flight_and_details(self):
        import tempfile
        from pathlib import Path
        from ride_store import RideStore
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'test.sqlite3'
            def restart():
                self.srv.set_app(Pickup(KEY,lambda:self.clock,store=RideStore(path=path)))
            restart()
            payload=dict(kind='departure',day=TODAY,flight_day='2026-12-20',
                         dispatch_time='06:00',flight='BR265',details={'note':'測試保留'})
            status,ride,_=self.req('/api/driver/rides',KEY,payload)
            self.assertEqual(status,201)
            self.assertEqual(ride['dispatch_time'],'06:00')
            api='/api/driver/rides/'+ride['id']
            invite=ride['passenger'];browser=self.claim(ride)
            self.assertEqual(self.req(api+'/details',KEY,{'dispatch_time':'24:00'})[0],400)
            self.assertEqual(self.req(api+'/details',KEY,{'dispatch_time':'6 PM'})[0],400)
            status,details,_=self.req(api+'/details',KEY,{'dispatch_time':'06:30'})
            self.assertEqual((status,details),(200,{'dispatch_time':'06:30','details':payload['details']}))
            self.assertEqual(self.req(api+'/details',KEY,{'mode':'fill','dispatch_time':'18:00'})[1]['dispatch_time'],'06:30')
            arrival=self.book('BR88')
            self.assertEqual(self.driver(arrival,'details',{'dispatch_time':'06:00'})[0],400)
            restart()
            row=next(r for r in self.req('/api/driver/rides',KEY)[1]['rides'] if r['id']==ride['id'])
            self.assertEqual(row['dispatch_time'],'06:30')
            self.assertEqual(row['flight_day'],payload['flight_day'])
            self.assertEqual(self.req(api+'/link',KEY)[1]['passenger'],invite)
            self.assertEqual(self.req('/api/passenger/state',invite,cookie=browser)[0],200)

    def test_old_stream_is_not_accepted_after_restart(self):
        a=self.book()
        _,old,_=self.driver(a,'start');self.driver(a,'pause')
        _,new,_=self.driver(a,'start')
        base=dict(lat=25,lon=121,accuracy=10)
        self.assertEqual(self.driver(a,'point',dict(base,stream=old['stream']))[0],409)
        self.assertEqual(self.driver(a,'point',dict(base,stream=new['stream']))[0],200)
        self.assertEqual(self.driver(a,'point',dict(base,lat=999,stream=new['stream']))[0],400)

    def test_public_pickup_ready_scopes_cors_to_published_waiting_page(self):
        for origin, expected in [('https://easy-pickup.github.io','https://easy-pickup.github.io'),
                                 ('https://example.invalid',None)]:
            for endpoint, cors in [('/pickup-ready',expected),('/api/driver/rides',None)]:
                conn=http.client.HTTPConnection('127.0.0.1',self.srv.server_port,timeout=3)
                try:
                    conn.request('GET',endpoint,headers={'Origin':origin})
                    response=conn.getresponse()
                    self.assertEqual(response.getheader('Access-Control-Allow-Origin'),cors)
                    self.assertNotIn('Set-Cookie',response.headers)
                    body=json.loads(response.read())
                    if endpoint=='/pickup-ready':
                        self.assertEqual(response.status,200)
                        self.assertEqual(body,{'service':'easy-pickup','ready':True})
                    else:
                        self.assertEqual(response.status,401)
                finally:
                    conn.close()

    def test_public_shells_only_no_sensitive_fields_in_assets(self):
        for path in ('/','/p','/p/','/help','/ui.js','/style.css','/pickup-status.css'):
            status,raw,_=self.req(path)
            self.assertEqual(status,200)
            self.assertNotIn(KEY.encode(),raw)
        self.assertEqual(self.req('/server.py')[0],404)
        self.assertEqual(self.req('/p/unrecognized')[0],404)

    def test_help_is_public_and_opens_without_the_ride_url(self):
        status, help_page, _ = self.req('/help')
        self.assertEqual(status, 200)
        self.assertIn(b'id="passenger"', help_page)
        self.assertIn(b'id="driver"', help_page)
        self.assertNotIn(b'<script', help_page)
        for path, section in (('/', 'driver'), ('/p', 'passenger')):
            self.assertIn(f'href="/help#{section}" target="_blank" rel="noopener noreferrer">使用說明</a>'.encode(), self.req(path)[1])

    def test_short_map_labels_and_help(self):
        for page, option, label in (('/', 'allow-map', '開始分享'), ('/p', 'rider-allow-map', '分享一次位置給司機')):
            body=self.req(page)[1].decode()
            self.assertIn(label, body)
            self.assertNotIn('id="'+option+'"', body)
            self.assertNotIn('位置會提供給地圖服務。', body)
            self.assertNotIn('OpenStreetMap', body)
        self.assertIn(b'OpenStreetMap', self.req('/help')[1])

    def test_passenger_location_copy_and_help(self):
        body=self.req('/p')[1].decode()
        self.assertIn('id="send-point">分享一次位置給司機</button>', body)
        self.assertNotIn('分享目前在機場的位置', body)
        self.assertIn('分享一次位置', self.req('/help')[1].decode())

    def test_departure_invite_and_location_are_private(self):
        status, dep, _ = self.req('/api/driver/rides', KEY, {'day':TODAY,'flight':'BR765','kind':'departure'})
        self.assertEqual(status,201)
        _, restored, _ = self.req('/api/driver/rides/'+dep['id']+'/link',KEY)
        self.assertEqual(restored['passenger'],dep['passenger'])
        arr=self.book('BR765')
        d,a=self.claim(dep),self.claim(arr)
        _, start, _ = self.driver(dep,'start',dict(map_allowed=True))
        self.assertEqual(self.driver(dep,'point',dict(lat=25,lon=121,accuracy=10,stream=start['stream']))[0],200)
        _, state, _ = self.req('/api/passenger',dep['passenger'],cookie=d)
        self.assertEqual(state['kind'],'departure')
        self.assertTrue(state['map_allowed'])
        self.assertIsNotNone(state['location'])
        self.assertIsNone(state['flight_status'])
        self.assertEqual(self.calls,[])
        _, other, _ = self.req('/api/passenger/state',arr['passenger'],cookie=a)
        self.assertEqual(other['kind'],'arrival')
        self.assertIsNone(other['location'])
        self.assertFalse(other['map_allowed'])
        self.assertEqual(self.driver(dep,'end')[0],200)
        self.assertEqual(self.req('/api/passenger/state',dep['passenger'],cookie=d)[0],410)
        self.assertEqual(self.req('/api/passenger/state',arr['passenger'],cookie=a)[0],200)

    def test_departure_progress_without_location_is_order_scoped(self):
        status, dep, _ = self.req('/api/driver/rides', KEY, {'day':TODAY,'flight':'BR765','kind':'departure'})
        self.assertEqual(status,201)
        arr=self.book('BR765')
        dc,ac=self.claim(dep),self.claim(arr)
        progress='/api/passenger/progress'
        self.assertEqual(self.req(progress, dep['passenger'], {'stage':'bags'},dc)[0],400)
        self.assertEqual(self.req(progress, dep['passenger'], {'stage':'bags_collected'},dc)[0],400)
        self.assertEqual(self.req(progress, dep['passenger'], {'stage':'ready_for_pickup'},dc)[0],400)
        self.assertEqual(self.req(progress, arr['passenger'], {'stage':'at_pickup'},ac)[0],400)
        for stage in ('getting_ready','at_pickup'):
            self.assertEqual(self.req(progress, dep['passenger'], {'stage':stage},dc)[0],200)
            code, data, _=self.req('/api/driver/rides/'+dep['id']+'/passenger-point', KEY)
            self.assertEqual(code,200)
            self.assertEqual(data['progress']['stage'],stage)
            self.assertIsNone(data['point'])
        self.assertIsNone(self.req('/api/passenger/state',arr['passenger'],cookie=ac)[1]['progress'])
        self.assertIsNone(self.req('/api/passenger/state',dep['passenger'],cookie=dc)[1]['location'])

    def test_location_resume_requires_original_session_and_tab_and_preserves_last_fix(self):
        def login():
            return self.req('/api/driver/session',data={'password':KEY})[2].split(';')[0]
        driver,nav=login(),login()
        ride=self.book()
        viewer=self.claim(ride)
        state='/api/passenger/state'
        route='/api/driver/rides/'+ride['id']
        tab='12345678-1234-1234-1234-123456789abc'
        start=self.req(route+'/start',data={'map_allowed':True,'tab':tab},cookie=driver)[1]
        point=dict(lat=25,lon=121,accuracy=5,stream=start['stream'])
        self.assertEqual(self.req(route+'/point',data=point,cookie=driver)[0],200)
        before=self.req(state,ride['passenger'],cookie=viewer)[1]['location']
        self.assertEqual(self.req(route+'/resume-location',data={'tab':tab},cookie=nav)[0],409)
        self.assertEqual(self.req(route+'/resume-location',data={'tab':'other'},cookie=driver)[0],409)
        self.assertEqual(self.req(route+'/resume-location',data={'tab':tab},cookie=driver)[1],start)
        self.assertEqual(self.req(state,ride['passenger'],cookie=viewer)[1]['location'],before)
        self.clock+=dt.timedelta(seconds=2)
        self.assertEqual(self.req(route+'/point',data={**point,'lat':25.01},cookie=driver)[0],200)
        self.assertEqual(self.req(route+'/pause',data={},cookie=driver)[0],200)
        self.assertEqual(self.req(route+'/resume-location',data={'tab':tab},cookie=driver)[0],409)

    def test_navigation_device_sees_fresh_remote_sharing_without_taking_over(self):
        def login():
            return self.req('/api/driver/session',data={'password':KEY})[2].split(';')[0]
        driver,nav=login(),login()
        ride=self.book()
        invite=ride['passenger']
        viewer=self.claim(ride)
        base='/api/driver/rides/'+ride['id']
        state=base+'/passenger-point'
        stream=self.req(base+'/start',data={'map_allowed':True},cookie=driver)[1]['stream']
        self.assertEqual(self.req(state,cookie=nav)[1]['remote_location_ttl_ms'],0)
        fix=dict(lat=25,lon=121,accuracy=5,stream=stream)
        self.assertEqual(self.req(base+'/point',data=fix,cookie=driver)[0],200)
        nav_status=self.req(state,cookie=nav)[1]
        self.assertEqual(nav_status['remote_location_ttl_ms'],45000)
        self.assertTrue(nav_status['driver_sharing'])
        for private in ('stream','location_driver','location'):
            self.assertNotIn(private,nav_status)
        self.assertEqual(self.req(state,cookie=driver)[1]['remote_location_ttl_ms'],0)
        self.assertEqual(self.req(base+'/start',data={'map_allowed':True},cookie=nav)[0],409)
        self.assertEqual(self.req(base+'/point',data=fix,cookie=driver)[0],200)
        self.assertIsNotNone(self.req('/api/passenger/state',invite,cookie=viewer)[1]['location'])
        self.clock+=dt.timedelta(seconds=46)
        self.assertEqual(self.req(state,cookie=nav)[1]['remote_location_ttl_ms'],0)
        self.assertTrue(self.req(state,cookie=nav)[1]['driver_sharing'])
        self.assertEqual(self.req(base+'/start',data={'map_allowed':True},cookie=nav)[0],200)

    def test_logout_does_not_end_passenger_view_or_other_devices_stream(self):
        def login():
            return self.req('/api/driver/session',data={'password':KEY})[2].split(';')[0]
        a,b=login(),login()
        ride=self.book()
        invite=ride['passenger']
        viewer=self.claim(ride)
        base='/api/driver/rides/'+ride['id']
        state='/api/passenger/state'
        start=self.req(base+'/start',data={'map_allowed':True},cookie=b)[1]
        point=dict(lat=25,lon=121,accuracy=8,stream=start['stream'])
        self.assertEqual(self.req(base+'/point',data=point,cookie=b)[0],200)
        self.assertEqual(self.req('/api/passenger/progress',invite,{'stage':'bags'},viewer)[0],200)
        self.assertEqual(self.req('/api/driver/logout',data={},cookie=a)[0],200)
        self.assertEqual(self.req('/api/driver/rides',cookie=a)[0],401)
        self.assertEqual(self.req('/api/driver/rides',cookie=b)[0],200)
        st,view,_=self.req(state,invite,cookie=viewer)
        self.assertEqual(st,200)
        self.assertTrue(view['sharing'])
        self.assertEqual(view['location']['lat'],25)
        self.assertEqual(view['progress']['stage'],'bags')
        self.assertEqual(self.req(base+'/point',data=dict(point,lat=25.01),cookie=b)[0],200)

    def test_driver_cookie_survives_refresh_and_logout_rejects_reuse(self):
        self.assertEqual(self.req('/api/driver/rides')[0],401)
        status,data,header=self.req('/api/driver/session',data={'password':KEY})
        self.assertEqual(status,200)
        self.assertEqual(data,{'signed_in':True})
        self.assertNotIn(KEY,header)
        self.assertIn('HttpOnly',header)
        self.assertIn('SameSite=Strict',header)
        self.assertIn('Path=/api/driver',header)
        cookie=header.split(';')[0]
        r=self.book()
        self.assertEqual(self.req('/api/driver/rides',cookie=cookie)[1]['rides'][0]['id'],r['id'])
        status, _, _=self.req('/api/driver/rides/'+r['id']+'/link',cookie=cookie)
        self.assertEqual(status,200)
        _, _, removed=self.req('/api/driver/logout',cookie=cookie,data={})
        self.assertIn('Max-Age=0',removed)
        self.assertEqual(self.req('/api/driver/rides',cookie=cookie)[0],401)

    def test_driver_session_expires_and_passenger_refresh_does_not_rebind(self):
        _,_,header=self.req('/api/driver/session',data={'password':KEY})
        driver=header.split(';')[0]
        ride=self.book()
        self.assertEqual(self.req('/api/passenger/state',ride['passenger'],cookie=driver)[0],401)
        passenger=self.claim(ride)
        self.assertEqual(self.req('/api/passenger/state',ride['passenger'],cookie=passenger)[0],200)
        self.assertEqual(self.req('/api/passenger/state',ride['passenger'],cookie=passenger)[0],200)
        self.assertEqual(self.req('/api/driver/rides',cookie=passenger)[0],401)
        self.clock+=dt.timedelta(hours=8,seconds=1)
        self.assertEqual(self.req('/api/driver/rides',cookie=driver)[0],401)

class AirportCSV(unittest.TestCase):
    def test_airport_day_and_flight_are_all_required(self):
        self.assertEqual(choose_flight(ROWS,'JX714',TODAY)['terminal'],'2')
        self.assertEqual(choose_flight(ROWS,'JX714',TODAY)['departure'],'SGN')
        self.assertEqual(choose_flight(ROWS,'JX714','2026-12-21')['state'],'not_found')
        self.assertEqual(choose_flight(ROWS,'BR714',TODAY)['state'],'not_found')
        self.assertEqual(choose_flight([dict(ROWS[0],ArrivalAirportID='KHH')],'JX714',TODAY)['state'],'not_found')
        self.assertEqual(choose_flight([dict(ROWS[0],IsCargo=True)],'JX714',TODAY)['state'],'not_found')
        self.assertEqual(choose_flight([ROWS[0],dict(ROWS[0],DepartureAirportID='NRT')],'JX714',TODAY)['state'],'ambiguous')
        self.assertEqual(choose_flight([dict(ROWS[0],FlightNumber='714A')],'JX714A',TODAY)['state'],'available')

    def test_flight_number_padding_matches_without_weakening_date_direction_or_suffix(self):
        r=dict(ROWS[0],AirlineID='BR',FlightNumber='88',DepartureAirportID='CDG')
        self.assertEqual(choose_flight([r],'BR088',TODAY)['other_end'],'CDG')
        self.assertEqual(choose_flight([dict(r,FlightNumber='BR0088')],'BR88',TODAY)['state'],'available')
        self.assertEqual(choose_flight([r],'BR088A',TODAY)['state'],'not_found')
        self.assertEqual(choose_flight([r],'BR88','2026-12-20')['state'],'not_found')
        self.assertEqual(choose_flight([r],'BR88',TODAY,kind='departure')['state'],'not_found')
        dup=dict(r,FlightNumber='0088',DepartureAirportID='NRT')
        self.assertEqual(choose_flight([r,dup],'BR088',TODAY)['state'],'ambiguous')

    def test_official_csv_units_and_cache(self):
        fixture=('航廈,方向,航空公司代碼,班次,表訂日期,表訂時間,預計日期,預計時間,往來地點,備註,航班動態中文\n'
                 'T1,D,JX,714,2026-12-19,10:20:00,2026-12-19,10:38:00,NRT,已飛,離場\n'
                 'T2,A,JX,714,2026-12-19,22:20:00,2026-12-19,23:38:00,SGN,已到,抵達機坪\n'
                 'T2,A,JX,714,2026-12-20,22:20:00,2026-12-20,22:25:00,SGN,,\n').encode()
        rows=csv_rows(fixture)
        self.assertEqual(len(rows),2)
        departure=AirportFeed(lambda:fixture,kind='departure')('JX714',TODAY)
        self.assertEqual(departure['terminal'],'T1')
        self.assertEqual(departure['other_end'],'NRT')
        self.assertEqual(choose_flight(rows,'JX714',TODAY)['terminal'],'T2')
        self.assertEqual(choose_flight(rows,'JX714',TODAY)['estimated'],TODAY+'T23:38:00+08:00')
        self.assertIsNone(choose_flight(rows,'JX714',TODAY)['actual'])
        calls=[]
        f=AirportFeed(lambda: (calls.append(True),fixture)[1])
        self.assertEqual(f('JX714',TODAY)['state'],'available')
        self.assertEqual(f('BR810',TODAY)['state'],'not_found')
        self.assertEqual(len(calls),1)

    def test_tdx_auth_and_source(self):
        calls=[]
        def opener(req,timeout):
            calls.append(req)
            b=({'access_token':'fixture-test-token-0123456789','expires_in':300} if len(calls)==1 else ROWS)
            return io.BytesIO(json.dumps(b).encode())
        loader=TDXFeed('fixture-client','fixture-secret',opener)
        for _ in range(2):
            f=choose_flight(loader(),'JX714',TODAY)
            self.assertIn('TDX',f['source'])
            self.assertEqual(f['terminal'],'2')
        self.assertEqual(len(calls),3)
        self.assertEqual(calls[0].get_method(),'POST')
        self.assertIn(b'grant_type=client_credentials',calls[0].data)
        for r in calls[1:]:
            self.assertIn('/Airport/Arrival/TPE',r.full_url)
            self.assertEqual(r.get_header('Authorization'),'Bearer fixture-test-token-0123456789')

    def test_tdx_departure_uses_departure_endpoint_and_identity(self):
        calls=[]
        departures=[{'AirlineID':'BR','FlightNumber':'265','DepartureAirportID':'TPE',
                     'ArrivalAirportID':'KTI','ScheduleDepartureTime':'2026-12-20T08:45:00+08:00',
                     'EstimatedDepartureTime':'2026-12-20T08:58:00+08:00',
                     'DepartureRemark':'延誤','Terminal':'2'}]
        def opener(req,timeout):
            calls.append(req)
            response={'access_token':'fixture-test-token-0123456789','expires_in':300} if len(calls)==1 else departures
            return io.BytesIO(json.dumps(response).encode())
        backup=TDXFeed('fixture-client','fixture-secret',opener,kind='departure')
        def unreachable():raise TimeoutError()
        feed=AirportFeed(unreachable,kind='departure',backup_loader=backup)
        f=feed('BR265','2026-12-20')
        self.assertEqual((f['terminal'],f['other_end'],f['remark']),('2','KTI','延誤'))
        self.assertIn('TDX',f['source'])
        self.assertIn('/Airport/Departure/TPE',calls[1].full_url)
        self.assertEqual(feed('BR265','2026-12-19'),{'state':'not_found'})
        self.assertEqual(len(calls),2)

    def test_backup_exact_match_not_schedule_tolerance_or_guess(self):
        fixture=('航廈,方向,航空公司代碼,班次,表訂日期,表訂時間,預計日期,預計時間,往來地點,備註,航班動態中文\n'
                 'T1,A,BR,88,2026-12-19,07:20:00,2026-12-19,06:49:00,CDG,,\n')
        row={'AirlineID':'BR','FlightNumber':'88','ArrivalAirportID':'TPE',
             'DepartureAirportID':'CDG','ScheduleArrivalTime':'2026-12-19T07:20:00+08:00',
             'EstimatedArrivalTime':'2026-12-19T06:49:00+08:00','Terminal':'2','_source':'TDX'}
        def feed(text,other_rows):return AirportFeed(lambda:text.encode(),backup_loader=lambda:other_rows)
        self.assertEqual(feed(fixture,[row])('BR088',TODAY)['terminal'],'T1')
        self.assertEqual(feed(fixture.replace(',88,',',89,'),[row])('BR088',TODAY)['terminal'],'2')
        self.assertEqual(feed(fixture.replace('T1,','-,',1),[row])('BR088',TODAY)['terminal'],'2')
        self.assertEqual(feed(fixture.replace('T1,','-,',1),[dict(row,DepartureAirportID='NRT')])('BR088',TODAY)['terminal'],'-')
        self.assertEqual(feed(fixture.replace('T1,','-,',1),[dict(row,ScheduleArrivalTime='2026-12-19T07:30:00+08:00')])('BR088',TODAY)['terminal'],'-')
        self.assertEqual(feed(fixture+fixture.splitlines()[1].replace('CDG','NRT')+'\n',[row])('BR088',TODAY)['state'],'ambiguous')

    def test_legacy_official_fields(self):
        raw=('航廈,種類,航空公司代碼,班次,表訂日期,表訂時間,預計日期,預計時間,往來地點,航班狀態,航班動態中文\n'
             'T1,A,KE,2021,2026-12-19,09:50,2026-12-19,09:49,ICN,已到,抵達機坪\n').encode()
        f=choose_flight(csv_rows(raw),'KE2021',TODAY)
        self.assertEqual(f['remark'],'已到／抵達機坪')
        self.assertEqual(f['terminal'],'T1')

    def test_unavailable_and_schema_change(self):
        for load in (lambda: b'<html>access unavailable</html>', lambda: (_ for _ in ()).throw(TimeoutError())):
            f=AirportFeed(load)
            self.assertEqual(f('JX714',TODAY),{'state':'unavailable'})
            self.assertEqual(f('JX714',TODAY),{'state':'unavailable'})

if __name__=='__main__': unittest.main()
