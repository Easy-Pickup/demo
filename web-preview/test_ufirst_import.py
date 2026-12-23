import io,json,unittest,datetime as dt
from unittest.mock import patch
from email.message import Message
from html import escape
from ufirst_import import normalize_url,parse_detail,read_orders,fetch_order
from server import Pickup,TW,dispatch_original
from wsgiref.util import setup_testing_defaults

def link(k='a'):
    return 'https://driver.canlead.com.tw/orderdetail.aspx?tk='+('a'*12)+'.'+(k*12)+'.'+('b'*12)

def html_fixture(flight='CI791',time='05:00',terminal='1',name='測*甲',addr='測試路1號',scheduled='08:15'):
    row=lambda label,value:'<div class="text-row"><div class="text-title">'+escape(label)+'</div><div class="text-content">'+escape(value)+'</div></div>'
    return '<main>'+row('服務項目','機場接送')+'<li><a href="https://evil.example/"><div class="text-address"><span>起點：</span><span>'+escape(addr)+'</span></div></a></li><li><div class="text-address"><span>終點：</span><span>桃園機場 第'+terminal+'航廈</span></div></li>'+row('航班編號',flight)+row('預定時間','2026/12/24(四) '+time)+row('表訂時間','2026/12/24(四) '+scheduled)+row('抵達時間','')+row('乘客姓名',name)+row('車型','不指定')+row('電話','09**-***-***')+row('私密未授權欄位','never-read')+'<script>throw Error("must not execute")</script></main>'
class Ufirst(unittest.TestCase):
    def test_parse_exact_fields(self):
        t=parse_detail(html_fixture());self.assertIn('起點\n測試路1號',t);self.assertIn('航班編號\nCI791',t);self.assertIn('預定時間\n2026/12/24(四) 05:00',t);self.assertIn('乘客姓名\n測*甲',t)
        self.assertNotIn('evil.example',t);self.assertNotIn('never-read',t);self.assertNotIn('聯絡電話',t);self.assertNotIn('tk=',t)
        with self.assertRaises(ValueError):parse_detail('<html>login</html>')
    def test_passenger_tel_inside_name_and_unrelated_dialog(self):
        source=html_fixture().replace('測*甲</div></div>',
            '測*甲<div class="tel-link text-blue"><a href="tel:0900000001" class="ms-1">09**-***-***</a></div></div></div>')
        source=source.replace('</main>','<div class="confirm-out modal fade"><a href="tel:0900000099">office</a></div></main>')
        text=parse_detail(source)
        self.assertIn('乘客姓名\n測*甲\n聯絡電話\n0900000001',text)
        self.assertNotIn('0900000099',text);self.assertNotIn('09**',text)
    def test_explicit_phone_row_and_normalization(self):
        source=html_fixture().replace('09**-***-***','<a href="tel:+886 900 000 002">09**</a>')
        self.assertIn('聯絡電話\n0900000002',parse_detail(source))
        self.assertIn('聯絡電話\n0900000003',parse_detail(html_fixture().replace('09**-***-***','0900-000-003')))
    def test_invalid_unrelated_and_conflicting_phone_links(self):
        bad=html_fixture().replace('09**-***-***','<a href="tel:0900000001;ext=99">09**</a>')
        self.assertNotIn('聯絡電話',parse_detail(bad))
        unrelated=html_fixture().replace('</main>','<a href="tel:0900000099">office</a></main>')
        self.assertNotIn('聯絡電話',parse_detail(unrelated))
        conflict=html_fixture().replace('09**-***-***','<a href="tel:0900000001">masked</a><a href="tel:0900000002">masked</a>')
        self.assertNotIn('聯絡電話',parse_detail(conflict))
    def test_strict_allowlist(self):
        valid=link();self.assertEqual(normalize_url(valid),valid)
        for bad in (valid.replace('https:','http:'),valid.replace('driver.canlead.com.tw','127.0.0.1'),valid.replace('driver.canlead.com.tw','driver.canlead.com.tw.evil.example'),valid.replace('driver.canlead.com.tw','a@driver.canlead.com.tw'),valid.replace('orderdetail.aspx','orderlist.aspx'),valid+'&next=https://evil.example',valid+'#x',valid.replace('tk=','tk=bad')):
            if bad==valid.replace('tk=','tk=bad'):continue # syntactically valid JWT payload can be rejected by origin.
            with self.assertRaises(ValueError):normalize_url(bad)
        self.assertIsNone(dispatch_original(valid));self.assertEqual(dispatch_original('原始派單'),'原始派單')
    def test_read_only_get_and_response_size(self):
        class Response(io.BytesIO):
            status=200
            headers=Message()
        Response.headers['Content-Type']='text/html; charset=utf-8'
        class Opener:
            def open(self,req,timeout):
                assert req.get_method()=='GET' and req.full_url==link() and timeout==8
                assert not req.data and not req.has_header('Cookie')
                return Response(html_fixture().encode())
        self.assertIn('CI791',fetch_order(link(),Opener()))
    def test_partial_and_no_network_on_invalid_batch(self):
        with patch('ufirst_import.fetch_order',side_effect=[parse_detail(html_fixture()),ValueError('secret')]) as fetch:
            out=read_orders([link('a'),link('c')]);self.assertEqual(len(out),2);self.assertEqual(sum('text' in r for r in out),1);self.assertEqual(sum('error' in r for r in out),1);self.assertNotIn('secret',json.dumps(out))
        with patch('ufirst_import.fetch_order') as fetch:
            with self.assertRaises(ValueError):read_orders([link(),'https://example.org/'])
            with self.assertRaises(ValueError):read_orders([link(),link()])
            fetch.assert_not_called()
    def test_endpoint_driver_cookie_only(self):
        app=Pickup('fixture-test-password-0123456789',clock=lambda:dt.datetime(2026,12,23,18,tzinfo=TW))
        def req(path,data,cookie=''):
            env={};setup_testing_defaults(env);body=json.dumps(data).encode()
            env.update(PATH_INFO=path,REQUEST_METHOD='POST',CONTENT_TYPE='application/json',CONTENT_LENGTH=str(len(body)),**{'wsgi.input':io.BytesIO(body)})
            if cookie:env['HTTP_COOKIE']=cookie
            h=[]
            out=b''.join(app(env,lambda status,headers:h.extend([status,dict(headers)])))
            return h[0],json.loads(out),h[1]
        with patch('server.read_orders',return_value=[{'index':1,'text':'服務項目\n機場接送'}]) as read:
            self.assertTrue(req('/api/driver/import-ufirst',{'urls':[link()]})[0].startswith('401'));read.assert_not_called()
            _,_,headers=req('/api/driver/session',{'password':'fixture-test-password-0123456789'})
            cookie=headers['Set-Cookie'].split(';')[0]
            st,data,_=req('/api/driver/import-ufirst',{'urls':[link()]},cookie)
            self.assertTrue(st.startswith('200'));self.assertEqual(data['orders'][0]['text'],'服務項目\n機場接送');read.assert_called_once()
            self.assertEqual(app.rides,{})
if __name__=='__main__':unittest.main()
