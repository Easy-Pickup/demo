from pathlib import Path
import datetime as dt,io,json,unittest
from wsgiref.util import setup_testing_defaults
from server import Pickup,TW
from ride_store import RideStore
from test_ufirst_import import link
from tempfile import TemporaryDirectory
class UfirstOriginal(unittest.TestCase):
 def test_saved_link_cookie_only_and_removed_on_end(self):
  with TemporaryDirectory() as folder:
   db=Path(folder)/'test.db';clock=lambda:dt.datetime(2026,12,23,18,tzinfo=TW)
   key='fixture-test-password-0123456789'
   def setup():return Pickup(key,clock,store=RideStore(path=db))
   def request(app,path,data=None,cookie='',bearer=False):
    e={};setup_testing_defaults(e);body=json.dumps(data).encode() if data is not None else b''
    e.update(PATH_INFO=path,REQUEST_METHOD='POST' if data is not None else 'GET',CONTENT_TYPE='application/json',CONTENT_LENGTH=str(len(body)),**{'wsgi.input':io.BytesIO(body)})
    if cookie:e['HTTP_COOKIE']=cookie
    if bearer:e['HTTP_AUTHORIZATION']='Bearer '+key
    h=[];out=b''.join(app(e,lambda status,headers:h.extend([status,dict(headers)])))
    return int(h[0].split()[0]),json.loads(out),h[1]
   app=setup();cookie=request(app,'/api/driver/session',{'password':key})[2]['Set-Cookie'].split(';')[0]
   data=dict(day='2026-12-23',flight='',kind='departure',dispatch_time='18:00',details={'pickup':'測試地點','dropoff':'桃園機場'},dispatch_original='服務項目\n機場接送')
   self.assertEqual(request(app,'/api/driver/rides',dict(data,ufirst_source='https://evil.example/'),cookie)[0],400)
   st,ret,_=request(app,'/api/driver/rides',dict(data,ufirst_source=link()),cookie);self.assertEqual(st,201);self.assertTrue(ret['ufirst_original']);self.assertNotIn('tk=',json.dumps(ret))
   rid=ret['id'];route='/api/driver/rides/'+rid+'/ufirst-original'
   self.assertEqual(request(app,route,bearer=True)[0],401)
   self.assertEqual(request(app,route)[0],401)
   self.assertEqual(request(app,route,cookie=cookie)[2]['Location'],link())
   app=setup();cookie=request(app,'/api/driver/session',{'password':key})[2]['Set-Cookie'].split(';')[0]
   self.assertEqual(request(app,route,cookie=cookie)[2]['Location'],link())
   self.assertNotIn('tk=',json.dumps(request(app,'/api/driver/rides',cookie=cookie)[1]))
   self.assertEqual(request(app,'/api/driver/rides/'+rid+'/end',{},cookie)[0],200)
   self.assertEqual(request(app,route,cookie=cookie)[0],404)
   self.assertNotIn('tk=',json.dumps(app.store.load_history()))
   self.assertEqual(app.store.load(),[])
if __name__=='__main__':unittest.main()
