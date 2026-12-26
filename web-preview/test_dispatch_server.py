import datetime as dt,sys
from pathlib import Path
from wsgiref.simple_server import make_server
from server import Pickup, Quiet,TW,LocalServer
from ride_store import RideStore
def main():
    import ufirst_import
    from test_ufirst_import import html_fixture
    original_fetch=ufirst_import.fetch_order
    def fake_import(url):
        normalized=ufirst_import.normalize_url(url)
        token=normalized.split('tk=')[1]
        if '.'+('a'*12)+'.' in token:return ufirst_import.parse_detail(html_fixture().replace("測*甲</div></div>", '測*甲<div class="tel-link"><a href="tel:0900000001">09**</a></div></div></div>'))
        if '.'+('c'*12)+'.' in token:return ufirst_import.parse_detail(html_fixture('CZ3096','16:00','2','測*乙','測試路2號','19:10').replace('09**-***-***', '<a href="tel:0900000002">09**</a>'))
        raise ValueError('fake expired')
    ufirst_import.fetch_order=fake_import
    path=Path(sys.argv[1])
    clock=lambda:dt.datetime(2026,12,23,17,50,tzinfo=TW)
    def lookup(f,d):
        if not f: raise AssertionError("empty flight hit provider")
        print("LOOKUP "+f+" "+d,flush=True)
        return {'state':'unavailable'}
    store=RideStore(path=path)
    if '--fake-eta' in sys.argv:
        import io,json
        from google_eta import GoogleETA
        def fake_routes(req,timeout):
            obj=json.loads(req.data)
            assert obj['routingPreference']=='TRAFFIC_AWARE_OPTIMAL'
            assert obj['destination']['address']=='桃園國際機場第二航廈'
            return io.BytesIO(b'{"routes":[{"duration":"480s"}]}')
        eta=GoogleETA(store,routes_key='fake-routes-test-key-0000000000',embed_key='fake-embed-test-key-000000000000',open_url=fake_routes)
    else:
        from google_eta import GoogleETA
        eta=GoogleETA(store,routes_key='',embed_key='')
    app=Pickup('isolated-test-secret-20261223',clock,lookup,store=store,departure_lookup=lookup,google_eta=eta)
    with make_server('127.0.0.1',0,app,server_class=LocalServer,handler_class=Quiet) as http:
        print("PORT "+str(http.server_port),flush=True)
        http.serve_forever()

if __name__ == '__main__':
    main()
