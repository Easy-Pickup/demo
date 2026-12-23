import datetime as dt
import io,json,tempfile,unittest
from pathlib import Path
from wsgiref.util import setup_testing_defaults
from server import Pickup,TW
from ride_store import RideStore
from trip_history import redact_dispatch,normalized,summarize

class History(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path=Path(self.tmp.name)/'history.sqlite3'
        self.clock=dt.datetime(2026,12,23,9,12,tzinfo=TW)
        self.reset()
    def reset(self):
        self.app=Pickup('fixture-password-for-testing-123',clock=lambda:self.clock,store=RideStore(path=self.path))
        self.cookie=self.login()
    def req(self,path, data=None, cookie=None, key=None):
        e={};setup_testing_defaults(e);out=[];e['PATH_INFO'],_,e['QUERY_STRING']=path.partition('?')
        if data is not None:
            b=json.dumps(data).encode();e.update(REQUEST_METHOD='POST',CONTENT_LENGTH=str(len(b)),CONTENT_TYPE='application/json',**{'wsgi.input':io.BytesIO(b)})
        if cookie:e['HTTP_COOKIE']=cookie
        if key:e['HTTP_AUTHORIZATION']='Bearer '+key
        raw=b''.join(self.app(e,lambda s,h:out.extend([int(s.split()[0]),dict(h)])))
        return out[0],json.loads(raw),out[1]
    def login(self):
        status,_,h=self.req('/api/driver/session',{'password':'fixture-password-for-testing-123'})
        self.assertEqual(status,200);return h['Set-Cookie'].split(';')[0]
    def test_navigation_end_restart_and_masking(self):
        raw='12/23(09:00)送機 BR765\n乘客姓名\n測試甲\n電話\n0900123456\n上車地點\n新竹市測試路123號\n終點\n桃園機場\n測試公司保密'
        payload=dict(kind='departure',day='2026-12-23',flight_day='2026-12-23',dispatch_time='09:00',flight='BR765',
                     details={'pickup':'新竹市測試路123號','dropoff':'桃園機場','rider_name':'測試甲','recipient':'0900123456'},dispatch_original=raw)
        st,r,_=self.req('/api/driver/rides',payload,self.cookie);self.assertEqual(st,201)
        base='/api/driver/rides/'+r['id']
        self.assertEqual(self.req(base+'/nav-start',{},self.cookie)[:2],(200,{'start_at':'2026-12-23T09:12'}))
        self.clock+=dt.timedelta(minutes=15);self.reset()
        self.assertEqual(self.req(base+'/nav-start',{},self.cookie)[1]['start_at'],'2026-12-23T09:12')
        self.clock+=dt.timedelta(minutes=33)
        self.assertEqual(self.req(base+'/end',{},self.cookie)[0],200)
        self.reset();self.assertEqual(self.req(base+'/dispatch-original',cookie=self.cookie)[0],404)
        st,body,_=self.req('/api/driver/history?from=2026-12-23&to=2026-12-23',cookie=self.cookie)
        self.assertEqual(st,200);self.assertEqual(body['summary']['counts']['departure'],1);self.assertEqual(body['summary']['minutes'],48)
        rec=body['records'][0];self.assertIn('測*甲',rec['original']);self.assertIn('090*******',rec['original']);self.assertIn('新竹市',rec['original'])
        for v in ('0900123456','測試甲','測試路','123號','測試公司保密',r['passenger']):self.assertNotIn(v,json.dumps(rec,ensure_ascii=False))
        self.assertEqual(self.req('/api/driver/history',key=r['passenger'])[0],401)
        self.assertEqual(self.req('/api/driver/history',key='fixture-password-for-testing-123')[0],401)
        self.assertEqual(self.req('/api/driver/history?from=2026-12-20&to=2026-12-22',cookie=self.cookie)[1]['records'],[])
        path='/api/driver/history/'+rec['id']
        self.assertEqual(self.req(path,{'action':'edit','revision':1,'pay':'500','start_at':'2026-12-23T09:00'},self.cookie)[0],200)
        self.assertEqual(self.req(path,{'action':'edit','revision':1,'pay':'800'},self.cookie)[0],409)
        self.assertEqual(self.req(path,{'action':'edit','revision':2,'end_at':'2026-12-23T08:00'},self.cookie)[0],400)
        self.assertEqual(self.req('/api/driver/history',cookie=self.cookie)[1]['summary']['pay'],500)
        self.assertEqual(self.req(path,{'action':'delete','revision':2},self.cookie)[0],200)
        self.assertEqual(self.req('/api/driver/history',cookie=self.cookie)[1]['records'],[])
    def test_import_idempotent_and_no_guessed_time(self):
        r=dict(id='historic-fixture-00001',day='2026-12-18',kind='business',dispatch_time='07:45',flight='',pay='',count=1,
          pickup_city='新竹市',dropoff_city='桃園市',original='乘客姓名\n測*甲\n聯絡電話\n090*******\n上車地點\n新竹市 ***',start_at='',end_at='')
        path='/api/driver/history/import'
        self.assertEqual(self.req(path,{'records':[r]},self.cookie)[1],{'added':1,'skipped':0})
        self.assertEqual(self.req(path,{'records':[r]},self.cookie)[1],{'added':0,'skipped':1})
        self.reset();body=self.req('/api/driver/history?from=2026-12-18&to=2026-12-23',cookie=self.cookie)[1]
        self.assertEqual(body['summary']['incomplete'],1);self.assertEqual(body['summary']['minutes'],0)
        self.assertEqual(body['records'][0]['start_at'],'');self.assertIn('090*******',body['records'][0]['original'])
        self.assertEqual(self.req(path,{'records':[r,r]},self.cookie)[0],400)
    def test_daily_span_and_zero_count(self):
        base=dict(id='test-record-0000001',day='2026-12-23',kind='arrival',dispatch_time='09:00',flight='BR88',start_at='2026-12-23T09:00',end_at='2026-12-23T10:00',pay='100',count=1)
        a=normalized(base);b=normalized(dict(base,id='test-record-0000002',start_at='2026-12-23T11:00',end_at='2026-12-23T12:00',pay='200'))
        c=normalized(dict(base,id='test-record-0000003',count=0,pay='',start_at='',end_at=''))
        result=summarize([a,b,c]);self.assertEqual(result['minutes'],180);self.assertEqual(result['counts']['arrival'],2);self.assertEqual(result['pay'],300)
if __name__=='__main__':unittest.main()
