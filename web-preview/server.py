"""Easy-Pickup single-driver staging prototype. Run only locally or behind HTTPS."""
import csv
import datetime as dt
import io
import hashlib
import hmac
import json
import math
import os
import re
import secrets
import threading
import time
import urllib.request
from pathlib import Path
from http.cookies import SimpleCookie, CookieError
from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIServer, WSGIRequestHandler, make_server

ROOT = Path(__file__).resolve().parent
TW = dt.timezone(dt.timedelta(hours=8))
AIRPORT = 'https://web.taoyuan-airport.com/flight_arrival'
CSV_URL = 'https://odp.taoyuan-airport.com/dataset/2025102001?format=csv'
CSV_ATTRIBUTION = '桃園國際機場股份有限公司｜桃園國際機場即時航班第二版'
STATIC = {'/': ('driver.html', 'text/html'), '/p': ('passenger.html', 'text/html'),
          '/ui.js': ('ui.js', 'text/javascript'), '/style.css': ('style.css', 'text/css')}
FLIGHT = re.compile(r'(?=[A-Z0-9]{2}[0-9])(?=[A-Z0-9]*[A-Z])[A-Z0-9]{2}[0-9]{1,4}[A-Z]?\Z')
TOKEN = re.compile(r'[A-Za-z0-9_-]{43}\Z')
STATUS = {200:'OK', 201:'Created', 400:'Bad Request', 401:'Unauthorized',
          404:'Not Found', 409:'Conflict', 413:'Payload Too Large'}
HEADERS = [
    ('Cache-Control','no-store, private'),
    ('Referrer-Policy','no-referrer'),
    ('X-Content-Type-Options','nosniff'),
    ('X-Frame-Options','DENY'),
    ('Permissions-Policy','geolocation=(self)'),
    ('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; frame-src https://www.openstreetmap.org"),
]

def stamp(v):
    if not isinstance(v, str) or len(v) > 50:
        return None
    try:
        t = dt.datetime.fromisoformat(v.replace('Z', '+00:00'))
        if 'T' not in v and ' ' not in v:
            return None
        return (t.replace(tzinfo=TW) if t.tzinfo is None else t.astimezone(TW)).isoformat()
    except ValueError:
        return None

def choose_flight(rows, flight, day):
    matches = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        if str(row.get('ArrivalAirportID', '')).upper() != 'TPE' or row.get('IsCargo') is True:
            continue
        number = str(row.get('FlightNumber') or '').strip().upper()
        carrier = str(row.get('AirlineID') or '').strip().upper()
        ident = number if FLIGHT.fullmatch(number) and (not carrier or number.startswith(carrier)) else carrier + number
        if ident != flight:
            continue
        scheduled = stamp(row.get('ScheduleArrivalTime'))
        if (scheduled[:10] if scheduled else str(row.get('FlightDate') or '')[:10]) != day:
            continue
        matches.append((row, scheduled))
    if not matches:
        return {'state':'not_found'}
    keys = {(str(r.get('DepartureAirportID') or ''), sched) for r, sched in matches}
    if len(keys) != 1:
        return {'state':'ambiguous'}
    row, scheduled = max(matches, key=lambda v: stamp(v[0].get('UpdateTime')) or '')
    estimated = stamp(row.get('EstimatedArrivalTime'))
    actual = stamp(row.get('ActualArrivalTime'))
    # Some source records have an incorrect rollover date. Do not invent a corrected ETA.
    if scheduled and estimated and dt.datetime.fromisoformat(scheduled) - dt.datetime.fromisoformat(estimated) > dt.timedelta(hours=6):
        estimated = None
    return {
        'state':'available', 'source':CSV_ATTRIBUTION,
        'scheduled':scheduled, 'estimated':estimated, 'actual':actual,
        'terminal':str(row.get('Terminal') or '')[:20],
        'departure':str(row.get('DepartureAirportID') or '')[:60],
        'remark':str(row.get('ArrivalRemark') or '')[:100],
        'source_updated':stamp(row.get('UpdateTime'))
    }

CSV_REQUIRED = frozenset(('航廈','方向','航空公司代碼','班次','表訂日期','表訂時間',
                          '預計日期','預計時間','往來地點','備註','航班動態中文'))

def csv_times(day, clock):
    return stamp(day.strip().replace('/','-')+'T'+clock.strip()) if day and clock else None

def csv_rows(raw):
    reader=csv.DictReader(io.StringIO(raw.decode('utf-8-sig'), newline=''))
    if not CSV_REQUIRED.issubset(reader.fieldnames or ()):
        raise ValueError('Airport CSV schema changed')
    parsed=[]
    for r in reader:
        if (r.get('方向') or '').strip().upper()!='A':
            continue
        flight=(r['班次'] or '').strip().upper()
        if not re.fullmatch(r'[0-9]{1,4}[A-Z]?',flight):
            continue
        scheduled=csv_times(r['表訂日期'],r['表訂時間'])
        if not scheduled:
            continue
        # The CSV has no separate "actual arrival" field. Keep its original status text.
        parsed.append(dict(
            AirlineID=(r['航空公司代碼'] or '').strip().upper(), FlightNumber=flight,
            ArrivalAirportID='TPE', DepartureAirportID=(r['往來地點'] or '').strip().upper(),
            ScheduleArrivalTime=scheduled, EstimatedArrivalTime=csv_times(r['預計日期'],r['預計時間']),
            Terminal=(r['航廈'] or '').strip(), ArrivalRemark='／'.join(
                x.strip() for x in (r['備註'] or '',r['航班動態中文'] or '') if x.strip())))
    if not parsed:
        raise ValueError('Airport CSV has no valid arrival rows')
    return parsed

def fetch_airport_bytes():
    request=urllib.request.Request(CSV_URL,headers={'Accept':'text/csv','User-Agent':'Easy-Pickup/0.1 public-flight-data'})
    with urllib.request.urlopen(request,timeout=8) as response:
        data=response.read(2_500_001)
    if len(data)>2_500_000:
        raise ValueError('Airport CSV size exceeded')
    return data

class AirportFeed:
    def __init__(self, loader=fetch_airport_bytes):
        self.loader=loader
        self.lock=threading.Lock()
        self.bundle=('unavailable',[],None)
        self.next_try=0

    def __call__(self,flight,day):
        with self.lock:
            now=time.monotonic()
            if now>=self.next_try:
                try:
                    self.bundle=('available',csv_rows(self.loader()),dt.datetime.now(TW))
                except (OSError,ValueError,TypeError,KeyError,csv.Error):
                    self.bundle=('unavailable',[],None)
                self.next_try=time.monotonic()+150
            state,rows,fetched=self.bundle
        if state!='available':
            return {'state':state}
        result=choose_flight(rows,flight,day)
        if result['state']=='available':
            result['fetched_at']=fetched.isoformat()
            moment=result.get('estimated')
            if moment and '已到' in result.get('remark','') and dt.datetime.fromisoformat(moment)>fetched+dt.timedelta(minutes=5):
                # Conflicting upstream fields: make the conflict visible, not an arrival claim.
                result['remark']='來源回報已到，但與該筆時間不一致，請以桃機看板核對'
        return result

class Pickup:
    def __init__(self, admin, clock=None, flight_lookup=None):
        self.admin = admin.encode()
        self.clock = clock or (lambda: dt.datetime.now(TW))
        self.flight_lookup = flight_lookup or AirportFeed()
        self.lock = threading.RLock()
        self.rides, self.by_hash = {}, {}

    def now(self):
        return self.clock().astimezone(TW)

    def cleanup(self, now):
        for ident, ride in list(self.rides.items()):
            if now >= ride['expires'] or ride['ended']:
                self.by_hash.pop(ride['hash'], None)
                self.rides.pop(ident, None)
            elif ride['latest'] and (now - ride['latest']['received']).total_seconds() >= 45:
                ride['latest'] = None

    def is_admin(self, key):
        return hmac.compare_digest(key.encode(), self.admin) if len(key) < 200 else False

    def body(self, env):
        length = int(env.get('CONTENT_LENGTH') or 0)
        if length > 4096:
            return 413, None
        if not 1 <= length <= 4096 or env.get('CONTENT_TYPE','').split(';')[0] != 'application/json':
            return 400, None
        v = json.loads(env['wsgi.input'].read(length))
        return (200,v) if isinstance(v, dict) else (400,None)

    def handle(self, env):
        now = self.now()
        path = env['PATH_INFO']
        method = env['REQUEST_METHOD']
        if path in STATIC and method == 'GET':
            file, mime = STATIC[path]
            return 200, (ROOT/file).read_bytes(), mime
        unauthorized = {'error':'管理密碼不正確'}
        notfound = {'error':'連結無效、未到分享日、已關閉或已過期'}
        key = env.get('HTTP_AUTHORIZATION','').removeprefix('Bearer ') if env.get('HTTP_AUTHORIZATION','').startswith('Bearer ') else ''
        if (path,method) in (('/api/passenger','GET'),('/api/passenger/claim','POST')):
            if not TOKEN.fullmatch(key):
                return 404, notfound, None
            hashed = hashlib.sha256(key.encode()).digest()
            with self.lock:
                self.cleanup(now)
                ride = self.rides.get(self.by_hash.get(hashed))
                if not ride or ride['day'] != now.date().isoformat():
                    return 404, notfound, None
                cookie_name = 'ep_' + hashed.hex()[:20]
                cookies = SimpleCookie()
                try:
                    cookies.load(env.get('HTTP_COOKIE',''))
                except CookieError:
                    return 404, notfound, None
                ticket = cookies[cookie_name].value if cookie_name in cookies else ''
                valid_ticket = (TOKEN.fullmatch(ticket) and ride['viewer'] and
                    hmac.compare_digest(hashlib.sha256(ticket.encode()).digest(),ride['viewer']))
                if method == 'POST':
                    if ride['viewer']:
                        if not valid_ticket:
                            return 409, {'error':'這筆連結已在另一個瀏覽器開啟。請原瀏覽器開啟，或請司機重發。'}, None
                    else:
                        ticket = secrets.token_urlsafe(32)
                        ride['viewer'] = hashlib.sha256(ticket.encode()).digest()
                        secure = env.get('wsgi.url_scheme') == 'https' or os.getenv('PICKUP_SECURE_COOKIES') == '1'
                        age = int((ride['expires'] - now).total_seconds())
                        env['ep.set_cookie'] = (f'{cookie_name}={ticket}; Path=/api/passenger; Max-Age={age}; HttpOnly; SameSite=Strict'
                                                + ('; Secure' if secure else ''))
                    return 200, {'claimed':True}, None
                if not valid_ticket:
                    return 401, {'error':'請先按「查看此趟接機」'},None
                flight_day = ride['flight'], ride['day']
            flight = self.flight_lookup(*flight_day)
            with self.lock:
                # Airport lookup may take seconds. Recheck access and point after it returns.
                now = self.now()
                self.cleanup(now)
                ride = self.rides.get(self.by_hash.get(hashed))
                if not ride or ride['day'] != now.date().isoformat():
                    return 404, notfound, None
                loc = ride['latest']
                point = None if not loc or not ride['active'] else {
                    'lat':loc['lat'], 'lon':loc['lon'], 'accuracy':loc['accuracy'],
                    'received':loc['received'].isoformat(),
                    'ttl_ms':max(0, int((45-(now-loc['received']).total_seconds())*1000))}
                return 200, {'day':ride['day'], 'flight':ride['flight'],
                             'sharing':ride['active'], 'location':point,
                             'map_allowed':bool(point and ride.get('map_allowed')),
                             'flight_status':flight, 'airport_url':AIRPORT}, None

        if not path.startswith('/api/driver/') or method not in ('GET','POST'):
            return 404, notfound, None
        if not self.is_admin(key):
            return 401, unauthorized, None

        if method == 'POST':
            status, data = self.body(env)
            if status != 200:
                return status, {'error':'資料格式不符'}, None
        if path == '/api/driver/rides' and method == 'GET':
            with self.lock:
                self.cleanup(now)
                return 200, {'rides':[dict(id=i,day=r['day'],flight=r['flight'],active=r['active'])
                                      for i,r in self.rides.items()]}, None
        if path == '/api/driver/rides' and method == 'POST':
            date = data.get('day')
            f = data.get('flight')
            if not isinstance(date,str) or not isinstance(f,str):
                return 400, {'error':'請填日期和航班'},None
            f = f.strip().upper().replace(' ','').replace('-','')
            try:
                day = dt.date.fromisoformat(date)
            except ValueError:
                return 400, {'error':'請選擇有效的桃機表定抵達日期'},None
            if day.isoformat() != date or not 0 <= (day - now.date()).days <= 1:
                return 400, {'error':'請選擇今天或明天的桃機表定抵達日期（台灣）'},None
            if not FLIGHT.fullmatch(f):
                return 400, {'error':'請用機票或桃機看板上的航班號，例如 5J310；不接受 APJ 等三字代碼'},None
            with self.lock:
                self.cleanup(now)
                if len(self.rides) >= 30:
                    return 409, {'error':'暫存行程已滿，請結束不再使用的行程'},None
                ident = secrets.token_urlsafe(12)
                passenger = secrets.token_urlsafe(32)
                hashed = hashlib.sha256(passenger.encode()).digest()
                expires = dt.datetime.combine(day+dt.timedelta(days=1),dt.time.min,tzinfo=TW)
                self.rides[ident] = dict(day=date,flight=f,hash=hashed,expires=expires,latest=None,active=False,ended=False,stream=None,viewer=None)
                self.by_hash[hashed] = ident
                return 201, {'id':ident,'day':date,'flight':f,'passenger':passenger,'expires':expires.isoformat()},None
        fm = re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/flight',path)
        if fm and method == 'GET':
            with self.lock:
                self.cleanup(now)
                ride = self.rides.get(fm.group(1))
                if not ride:
                    return 404, notfound, None
                flight_day = ride['flight'], ride['day']
            return 200, self.flight_lookup(*flight_day), None
        m = re.fullmatch(r'/api/driver/rides/([\w-]{16})/(start|point|pause|end|renew)',path)
        if not m or method != 'POST':
            return 404, notfound, None
        ident, command = m.groups()
        with self.lock:
            self.cleanup(now)
            ride = self.rides.get(ident)
            if not ride:
                return 404, notfound, None
            if command == 'renew':
                self.by_hash.pop(ride['hash'],None)
                passenger = secrets.token_urlsafe(32)
                ride['hash'] = hashlib.sha256(passenger.encode()).digest()
                ride['viewer'] = None
                self.by_hash[ride['hash']] = ident
                ride['active'],ride['latest'] = False,None
                return 200, {'passenger':passenger}, None
            if command == 'pause' or command == 'end':
                ride['active'],ride['latest'] = False,None
                if command == 'end':
                    ride['ended'] = True
                    self.cleanup(now)
                return 200, {'sharing':False},None
            if ride['day'] != now.date().isoformat():
                return 409, {'error':'只能在這筆行程的台灣日期分享位置'},None
            if command == 'start':
                if any(r['active'] for i,r in self.rides.items() if i != ident):
                    return 409, {'error':'另一筆行程正在分享位置，請先暫停'},None
                ride['active'],ride['latest'] = True,None
                ride['map_allowed'] = data.get('map_allowed') is True
                ride['stream'] = secrets.token_urlsafe(16)
                return 200, {'sharing':True,'stream':ride['stream']},None
            if not ride['active'] or data.get('stream') != ride['stream']:
                return 409, {'error':'此單未開啟位置分享'},None
            lat,lon,acc = (data.get(k) for k in ('lat','lon','accuracy'))
            valid = lambda v: type(v) in (int,float) and math.isfinite(v)
            if not all(map(valid,(lat,lon,acc))) or not (-90 <= lat <= 90 and -180 <= lon <= 180 and 0 <= acc <= 5000):
                return 400, {'error':'定位資料無效或精度不足'},None
            # Only the last location; no route history or personal data is persisted.
            ride['latest'] = dict(lat=round(lat,5),lon=round(lon,5),accuracy=round(acc),received=now)
            return 200, {'sharing':True},None

    def __call__(self, env, respond):
        try:
            status, value, mime = self.handle(env)
        except (ValueError, UnicodeError, OverflowError):
            status,value,mime = 400, {'error':'請確認輸入格式'},None
        except Exception:
            # Do not expose URLs, credentials, stack traces or location data.
            body = b'{"error":"Server temporarily unavailable"}'
            respond('500 Internal Server Error', HEADERS+[('Content-Type','application/json; charset=utf-8'),('Content-Length',str(len(body)))])
            return [body]
        body = value if mime else json.dumps(value,ensure_ascii=False,allow_nan=False).encode()
        headers=HEADERS+[('Content-Type',(mime or 'application/json')+'; charset=utf-8'),('Content-Length',str(len(body)))]
        if env.get('ep.set_cookie'):
            headers.append(('Set-Cookie',env['ep.set_cookie']))
        respond(f'{status} {STATUS[status]}',headers)
        return [body]

def create_app():
    key = os.environ.get('PICKUP_ADMIN_KEY','')
    if len(key) < 24:
        raise RuntimeError('PICKUP_ADMIN_KEY must be a random secret of at least 24 characters')
    return Pickup(key)

class LocalServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True

class Quiet(WSGIRequestHandler):
    def log_message(self, *args):
        pass

if __name__ == '__main__':
    # Do not expose the development server to the internet.
    app = create_app()
    port = int(os.getenv('PORT','8768'))
    print(f'Easy-Pickup local test: http://127.0.0.1:{port}',flush=True)
    def sweep():
        while True:
            time.sleep(15)
            with app.lock:
                app.cleanup(app.now())
    threading.Thread(target=sweep,daemon=True).start()
    with make_server('127.0.0.1',port,app,server_class=LocalServer,handler_class=Quiet) as http:
        http.serve_forever()
