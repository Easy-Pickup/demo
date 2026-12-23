import datetime as dt,sys
from pathlib import Path
from wsgiref.simple_server import make_server
from server import Pickup, Quiet,TW,LocalServer
from ride_store import RideStore
def main():
    path=Path(sys.argv[1])
    clock=lambda:dt.datetime(2026,12,23,17,50,tzinfo=TW)
    def lookup(f,d):
        if not f: raise AssertionError("empty flight hit provider")
        print("LOOKUP "+f+" "+d,flush=True)
        return {'state':'unavailable'}
    app=Pickup('isolated-test-secret-20261223',clock,lookup,store=RideStore(path=path),departure_lookup=lookup)
    with make_server('127.0.0.1',0,app,server_class=LocalServer,handler_class=Quiet) as http:
        print("PORT "+str(http.server_port),flush=True)
        http.serve_forever()

if __name__ == '__main__':
    main()
