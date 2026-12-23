import datetime as dt, tempfile, unittest, json, io
from pathlib import Path
from wsgiref.util import setup_testing_defaults
from ride_store import RideStore
from server import Pickup,TW
from trip_history import route_area,archive_ride
class Contacts(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup)
        self.path=Path(t.name)/'fixture.sqlite';self.now=dt.datetime(2026,12,23,19,30,tzinfo=TW)
        self.reset()
    def reset(self):
        self.app=Pickup('secret-test-contact-book-0123456789',clock=lambda:self.now,store=RideStore(path=self.path))
        self.cookie=self.login()
    def req(self,path,data=None,cookie=None,key=None):
        e={};setup_testing_defaults(e);e['PATH_INFO'],_,e['QUERY_STRING']=path.partition('?');out=[]
        if data is not None:
            b=json.dumps(data).encode();e.update(REQUEST_METHOD='POST',CONTENT_LENGTH=str(len(b)),CONTENT_TYPE='application/json',**{'wsgi.input':io.BytesIO(b)})
        if cookie:e['HTTP_COOKIE']=cookie
        if key:e['HTTP_AUTHORIZATION']='Bearer '+key
        raw=b''.join(self.app(e,lambda st,h:out.extend([int(st.split()[0]),dict(h)])))
        return out[0],json.loads(raw),out[1]
    def login(self):
        status,_,headers=self.req('/api/driver/session',{'password':'secret-test-contact-book-0123456789'})
        self.assertEqual(status,200);return headers['Set-Cookie'].split(';')[0]
    def test_contacts_privacy_duplicate_revision_persistence(self):
        path='/api/driver/contacts'
        self.assertEqual(self.req(path)[0],401);self.assertEqual(self.req(path,key='secret-test-contact-book-0123456789')[0],401)
        rec={'name':'測試司機','plate':'ａｂｃ-１２３４','phone':'+886 900 000 001'}
        self.assertEqual(self.req(path,rec)[0],401)
        st,created,_=self.req(path,rec,self.cookie);self.assertEqual(st,201);self.assertEqual(created['plate'],'ABC-1234');self.assertEqual(created['phone'],'0900000001')
        self.assertEqual(self.req(path,dict(rec,plate='abc1234'),self.cookie)[0],409)
        self.assertEqual(self.req(path,dict(rec,plate='XYZ-9876',phone='tel:bad'),self.cookie)[0],400)
        _,other,_=self.req(path,dict(rec,plate='XYZ-9876'),self.cookie)
        self.assertEqual(self.req(path+'/'+created['id'],dict(rec,plate='XYZ9876',action='edit',revision=1),self.cookie)[0],409)
        self.reset();self.assertEqual(len(self.req(path,cookie=self.cookie)[1]['contacts']),2)
        cookie2=self.login()
        self.assertEqual(self.req(path+'/'+created['id'],dict(rec,plate='ABC-4321',action='edit',revision=1),cookie2)[0],200)
        self.assertEqual(self.req(path+'/'+created['id'],{'action':'delete','revision':1},self.cookie)[0],409)
        self.assertEqual(self.req(path+'/'+created['id'],{'action':'delete','revision':2},self.cookie)[0],200)
        self.assertEqual(len(self.req(path,cookie=self.cookie)[1]['contacts']),1)
        self.assertEqual(self.req('/api/passenger/state',cookie=self.cookie)[0],404)
    def test_areas_and_patch_do_not_overwrite_history(self):
        self.assertEqual(route_area('新竹縣竹北市測試路100號','departure'),'竹北')
        self.assertEqual(route_area('桃園機場第2航廈','arrival'),'桃機')
        self.assertEqual(route_area('松山機場','arrival'),'松山')
        self.assertEqual(route_area('新竹縣竹北市測試路100號','business'),'新竹縣')
        self.assertEqual(route_area('桃機','business'),'桃園市')
        self.assertEqual(route_area('苗栗縣頭份市測試路','arrival'),'頭份')
        r=dict(id='past-fixture-0000001',day='2026-12-18',kind='departure',dispatch_time='11:30',flight='BR765',pickup_city='新竹縣',dropoff_city='桃園機場',start_at='',end_at='',pay='800',count=1,original='測試')
        path='/api/driver/history/import'
        self.assertEqual(self.req(path,{'records':[r]},self.cookie)[0],200)
        # In real preexisting .93 history, old route values are not migrated on startup.
        # Seed exact old schema for compatibility check.
        stored=self.app.store.load_history()[0];self.app.store.change_history(stored['id'],stored,dict(stored,dropoff_city='桃園機場'))
        patch=dict(id=r['id'],old_pickup='新竹縣',old_dropoff='桃園機場',pickup_city='竹北',dropoff_city='桃機')
        self.assertEqual(self.req(path,{'mode':'locations','records':[patch]},self.cookie)[1]['added'],1)
        self.assertEqual(self.req(path,{'mode':'locations','records':[patch]},self.cookie)[1]['added'],0)
        body=self.req('/api/driver/history?from=2026-12-18&to=2026-12-23',cookie=self.cookie)[1]
        self.assertEqual(body['summary']['pay'],800);self.assertEqual(body['summary']['counts']['departure'],1)
        record=body['records'][0];self.assertEqual((record['pickup_city'],record['dropoff_city']),('竹北','桃機'))
        self.assertEqual(self.req('/api/driver/history/'+r['id'],{'action':'edit','revision':record['revision'],'pickup_city':'湖口'},self.cookie)[0],200)
        self.assertEqual(self.req(path,{'mode':'locations','records':[patch]},self.cookie)[1]['added'],0)
if __name__=='__main__':unittest.main()
