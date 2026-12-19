"""Single-worker hosted preview entry point. Never log trip data."""
import os
import threading
from server import create_app

def make_hosted_app():
    if os.environ.get('PICKUP_SECURE_COOKIES') != '1':
        raise RuntimeError('HTTPS preview requires PICKUP_SECURE_COOKIES=1')
    backend = create_app()
    stop = threading.Event()

    def sweep():
        while not stop.wait(15):
            with backend.lock:
                backend.cleanup(backend.now())

    threading.Thread(target=sweep, daemon=True, name='expiry-sweep').start()

    def application(environ, start_response):
        if environ['PATH_INFO'] == '/health' and environ['REQUEST_METHOD'] == 'GET':
            start_response('200 OK', [('Content-Type','text/plain'),('Content-Length','2'),
                                      ('Cache-Control','no-store')])
            return [b'OK']
        return backend(environ, start_response)

    return application

app = make_hosted_app()
