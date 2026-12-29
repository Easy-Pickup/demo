"""Easy-Pickup single-driver staging prototype. Run only locally or behind HTTPS."""
import csv
import base64
from PIL import Image, UnidentifiedImageError
import datetime as dt
import io
import hashlib
import hmac
import json
import math
import logging
import os
import re
import secrets
import threading
import time
import unicodedata
import urllib.request
import urllib.error
import urllib.parse
from pathlib import Path
from http.cookies import SimpleCookie, CookieError
from ride_store import RideStore
from google_eta import GoogleETA, ETA_INTERVAL, valid_key
from flight_capacity import model_for, capacity
from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIServer, WSGIRequestHandler, make_server

ROOT = Path(__file__).resolve().parent
TW = dt.timezone(dt.timedelta(hours=8))
AIRPORT = 'https://web.taoyuan-airport.com/flight_arrival'
CSV_URL = 'https://odp.taoyuan-airport.com/dataset/2025102001?format=csv'
TDX_TOKEN = 'https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token'
TDX_FIDS = 'https://tdx.transportdata.tw/api/basic/v2/Air/FIDS/Airport/Arrival/TPE?%24format=JSON'
TDX_DEPARTURE_FIDS = 'https://tdx.transportdata.tw/api/basic/v2/Air/FIDS/Airport/Departure/TPE?%24format=JSON'
TDX_ATTRIBUTION = '交通部 TDX｜桃園機場即時航班'
CSV_FALLBACK = 'https://odp.taoyuan-airport.com/dataset/2023081816?format=csv'
LOG = logging.getLogger('gunicorn.error')
CSV_ATTRIBUTION = '桃園國際機場股份有限公司｜桃園國際機場即時航班'
STATIC = {'/': ('driver.html', 'text/html'), '/p': ('passenger.html', 'text/html'), '/p/': ('passenger.html', 'text/html'),
          '/help': ('help.html', 'text/html'), '/ui.js': ('ui.js', 'text/javascript'), '/style.css': ('style.css', 'text/css'),
          '/line-brand.png': ('line-brand.png', 'image/png'),
          '/pickup-status.css': ('pickup-status.css', 'text/css'),
          '/driver-welcome.webp': ('driver-welcome.webp', 'image/webp'),
          '/google-marker-map.html': ('google-marker-map.html', 'text/html'),
          '/google-marker-map.js': ('google-marker-map.js', 'text/javascript'),
          '/google-marker-map.css': ('google-marker-map.css', 'text/css')}
FLIGHT = re.compile(r'(?=[A-Z0-9]{2}[0-9])(?=[A-Z0-9]*[A-Z])[A-Z0-9]{2}[0-9]{1,4}[A-Z]?\Z')
PASSENGER_STAGES = frozenset(('deplaned','passport','bags','bags_collected','ready_for_pickup','customs','hall','shopping'))
DEPARTURE_STAGES = frozenset({'getting_ready','at_pickup'})
WAIT_ORIGIN = 'https://easy-pickup.github.io'
CONTACT_RETENTION=dt.timedelta(days=30)
TOKEN = re.compile(r'[A-Za-z0-9_-]{43}\Z')
INVITE_TOKEN = re.compile(r'(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{43})\Z')
STATUS = {303:"See Other", 200:'OK', 201:'Created', 400:'Bad Request', 401:'Unauthorized',
          404:'Not Found', 409:'Conflict', 410:'Gone', 413:'Payload Too Large'}
HEADERS = [
    ('Cache-Control','no-store, private'),
    ('Referrer-Policy','no-referrer'),
    ('X-Content-Type-Options','nosniff'),
    ('X-Frame-Options','DENY'),
    ('Permissions-Policy','geolocation=(self)'),
    ('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; frame-src 'self' https://www.openstreetmap.org https://www.google.com"),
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

def has_tpe_terminal(value):
    name=''.join(unicodedata.normalize('NFKC',str(value or '')).upper().split())
    return bool(re.fullmatch(r'T?[12]|第[一二12]航[廈厦]',name))


def flight_match_key(value):
    """Compare the carrier, numeric flight number, and suffix without zero padding."""
    m=re.fullmatch(r'([A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])([0-9]{1,4})([A-Z]?)', value)
    return (m[1],int(m[2]),m[3]) if m else None


def choose_flight(rows, flight, day, kind="arrival", airport='TPE'):
    local, other, moment = (("DepartureAirportID","ArrivalAirportID","Departure") if kind=="departure" else ("ArrivalAirportID","DepartureAirportID","Arrival"))
    wanted=flight_match_key(flight)
    if wanted is None:
        return {'state':'not_found'}
    matches = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        if str(row.get(local, '')).upper() != airport or row.get('IsCargo') is True:
            continue
        number = str(row.get('FlightNumber') or '').strip().upper()
        carrier = str(row.get('AirlineID') or '').strip().upper()
        ident = number if FLIGHT.fullmatch(number) and (not carrier or number.startswith(carrier)) else carrier + number
        if flight_match_key(ident) != wanted:
            continue
        scheduled = stamp(row.get('Schedule'+moment+'Time'))
        if (scheduled[:10] if scheduled else str(row.get('FlightDate') or '')[:10]) != day:
            continue
        matches.append((row, scheduled))
    if not matches:
        return {'state':'not_found'}
    keys = {(str(r.get('_other_end') or r.get(other) or ''), sched) for r, sched in matches}
    if len(keys) != 1:
        return {'state':'ambiguous'}
    row, scheduled = max(matches, key=lambda v: stamp(v[0].get('UpdateTime')) or '')
    estimated = stamp(row.get('Estimated'+moment+'Time'))
    actual = stamp(row.get('Actual'+moment+'Time'))
    # Some source records have an incorrect rollover date. Do not invent a corrected ETA.
    if scheduled and estimated and dt.datetime.fromisoformat(scheduled) - dt.datetime.fromisoformat(estimated) > dt.timedelta(hours=6):
        estimated = None
    result={
        'state':'available', 'source':row.get('_source',CSV_ATTRIBUTION),
        'scheduled':scheduled, 'estimated':estimated, 'actual':actual,
        'terminal':str(row.get('Terminal') or '')[:20],
        'airport':airport, 'other_end':str(row.get('_other_end') or row.get(other) or '')[:60],
        'departure':str(row.get('DepartureAirportID') or '')[:60],
        'remark':str(row.get(moment+'Remark') or '')[:100],
        'source_updated':stamp(row.get('UpdateTime'))
    }
    if kind=='arrival' and airport=='TPE':result.update(arrival_capacity(row,rows,result))
    return result

def flight_list_status(flight, now, kind="arrival"):
    if flight.get('state')!='available':
        return ''
    tokens=re.split(r'[/／|｜、；;，,]',str(flight.get('remark') or ''))
    labels={
        '未起飛':'未起飛','尚未起飛':'未起飛','not departed':'未起飛',
        '飛行中':'飛行中','已起飛':'飛行中','航程中':'飛行中','in flight':'飛行中','en route':'飛行中','en-route':'飛行中','airborne':'飛行中',
        '已到':'已抵達','已抵達':'已抵達','已到達':'已抵達','已降落':'已抵達','landed':'已抵達','arrived':'已抵達',
        '取消':'已取消','已取消':'已取消','航班取消':'已取消','cancelled':'已取消','canceled':'已取消',
        '延遲':'延誤','延誤':'延誤','delayed':'延誤',
    }
    completed='已出發' if kind=='departure' else '已抵達'
    if kind=='departure':
        labels.update({'已起飛':'已出發','已飛':'已出發','出發 已飛':'已出發','departed':'已出發'})
        for key in ('已到','已抵達','已到達','已降落','landed','arrived'):
            labels.pop(key,None)
    else:
        labels.update({'已到 抵達機坪':'已抵達','抵達機坪':'已抵達'})
    mapped={labels.get(' '.join(t.lower().split()),'') for t in tokens}-{''}
    if flight.get('actual') and not (mapped-{completed,'延誤'}):
        try:
            if dt.datetime.fromisoformat(flight['actual'])<=now:
                return completed
        except (ValueError,TypeError):
            pass
    phases=mapped-{'延誤'}
    if len(phases)!=1:
        return '延誤' if mapped=={'延誤'} else ''
    status=next(iter(phases))
    # A contradictory upstream ETA is not proof that the flight already arrived.
    if status==completed and flight.get('estimated'):
        try:
            if dt.datetime.fromisoformat(flight['estimated'])>now+dt.timedelta(minutes=5):
                return ''
        except (ValueError,TypeError):
            return ''
    return status



def _terminal_key(value):
    if not has_tpe_terminal(value):return ''
    v=unicodedata.normalize('NFKC',str(value)).upper()
    return 'T1' if '1' in v or '一' in v else 'T2'


def _belt(row):
    value=str(row.get('BaggageClaim') or '').strip()
    return str(int(value)).zfill(2) if re.fullmatch(r'[0-9]{1,2}',value) and int(value)>0 else ''


def _group_key(row):
    terminal=_terminal_key(row.get('Terminal'))
    scheduled=stamp(row.get('ScheduleArrivalTime'))
    peer=str(row.get('DepartureAirportID') or '').strip().upper()
    gate=str(row.get('Gate') or '').strip().upper()
    if not terminal or not scheduled or not peer or not re.fullmatch(r'[A-Z0-9]{1,8}',gate):
        return None
    return (terminal,scheduled,peer,gate)


def _group_model(rows, preferred=None):
    typed=[(model_for(r),str(r.get('AirlineID') or '').strip().upper()) for r in rows if model_for(r)]
    models={m for m,_ in typed}
    if len(models)!=1:return {}
    model=next(iter(models))
    operators={a for m,a in typed if a}
    airline=next(iter(operators)) if len(operators)==1 else ''
    if preferred is not None and model_for(preferred)==model:
        airline=str(preferred.get('AirlineID') or '').strip().upper()
    return {'aircraft':model,**capacity(model,airline)}


def arrival_capacity(row,rows,result):
    # Marketer codeshares with identical published terminal, route, gate, and
    # schedule may be grouped, otherwise leave the board summary unreported.
    # An aircraft or baggage carousel number does not imply actual passenger count.
    out=_group_model([row],row)
    belt=_belt(row)
    if belt:out['baggage_claim']=belt
    if not row.get('_airport_board'):return out
    key=_group_key(row)
    if key:
        peers=[r for r in rows if r.get('_airport_board') and _group_key(r)==key]
        if peers and not out.get('aircraft'):
            out.update(_group_model(peers))
    center=stamp(result.get('actual')) or stamp(result.get('estimated')) or stamp(result.get('scheduled'))
    terminal=_terminal_key(row.get('Terminal'))
    if not key or not center or not terminal:return out
    start=dt.datetime.fromisoformat(center)-dt.timedelta(hours=1)
    end=dt.datetime.fromisoformat(center)+dt.timedelta(hours=1)
    groups={}
    earlier=later=False
    for r in rows:
        if not r.get('_airport_board') or r.get('IsCargo') is True:continue
        remark=str(r.get('ArrivalRemark') or '').upper()
        if '取消' in remark or 'CANCEL' in remark:continue
        scheduled=stamp(r.get('ScheduleArrivalTime'))
        moment=stamp(r.get('ActualArrivalTime')) or stamp(r.get('EstimatedArrivalTime')) or scheduled
        if not moment:continue
        arrival=dt.datetime.fromisoformat(moment)
        if scheduled and dt.datetime.fromisoformat(scheduled)-arrival>dt.timedelta(hours=6):
            arrival=dt.datetime.fromisoformat(scheduled)
        t=_terminal_key(r.get('Terminal'))
        if not t and start<=arrival<=end:return out
        if t!=terminal:continue
        earlier|=arrival<=start;later|=arrival>=end
        if not start<=arrival<=end:continue
        g=_group_key(r)
        if not g:return out
        groups.setdefault(g,[]).append(r)
    if not earlier or not later or key not in groups:return out
    model_estimates=[_group_model(group) for group in groups.values()]
    window={'flight_count':len(groups),'seats_known':sum('seat_min' in x for x in model_estimates)}
    if window['seats_known']==len(groups):
        window.update(seat_min=sum(x['seat_min'] for x in model_estimates),seat_max=sum(x['seat_max'] for x in model_estimates))
    if belt and all(len({_belt(v) for v in group if _belt(v)})==1 for group in groups.values()):
        window['same_belt_count']=sum(belt in {_belt(v) for v in group} for group in groups.values())
    out['arrival_window']=window
    return out


def driver_flight_labels(info, now, kind):
    status=flight_list_status(info,now,kind)
    result={'flight_label':status}
    if info.get('state')!='available' or status=='已取消':
        return result
    if kind=='arrival':
        result.update({k:info[k] for k in ('aircraft','seat_min','seat_max','seat_basis','baggage_claim','arrival_window','fetched_at') if k in info})
    scheduled=stamp(info.get('scheduled'))
    estimated=stamp(info.get('estimated'))
    actual=stamp(info.get('actual'))
    completed=status in ('已抵達','已出發')
    if actual and dt.datetime.fromisoformat(actual)<=now:
        result['flight_time']={'type':'actual','at':actual}
        if kind=='arrival' and scheduled and scheduled[:16]!=actual[:16]:
            result['flight_change']={'scheduled':scheduled,'actual':actual}
    elif estimated and not completed:
        result['flight_time']={'type':'estimated','at':estimated}
        if scheduled and scheduled[:16]!=estimated[:16]:
            result['flight_change']={'scheduled':scheduled,'estimated':estimated}
    elif scheduled:
        result['flight_time']={'type':'scheduled','at':scheduled}
    return result

CSV_REQUIRED = frozenset(('航廈','方向','航空公司代碼','班次','表訂日期','表訂時間',
                          '預計日期','預計時間','往來地點','備註','航班動態中文'))

def csv_times(day, clock):
    return stamp(day.strip().replace('/','-')+'T'+clock.strip()) if day and clock else None

def csv_rows(raw,kind='arrival'):
    reader=csv.DictReader(io.StringIO(raw.decode('utf-8-sig'), newline=''))
    fields=set(reader.fieldnames or ())
    direction, state = ('方向','備註') if CSV_REQUIRED.issubset(fields) else ('種類','航班狀態')
    if not ((CSV_REQUIRED-{'方向','備註'})|{direction,state}).issubset(fields):
        raise ValueError('Airport CSV schema changed')
    parsed=[]
    local, other, moment, code = (('DepartureAirportID','ArrivalAirportID','Departure','D') if kind=='departure' else ('ArrivalAirportID','DepartureAirportID','Arrival','A'))
    for r in reader:
        if (r.get(direction) or '').strip().upper()!=code:
            continue
        flight=(r['班次'] or '').strip().upper()
        if not re.fullmatch(r'[0-9]{1,4}[A-Z]?',flight):
            continue
        scheduled=csv_times(r['表訂日期'],r['表訂時間'])
        if not scheduled:
            continue
        # The CSV has no separate "actual arrival" field. Keep its original status text.
        peer=(r.get('往來地點') or r.get('往來地點英文') or '').strip()
        parsed.append({
            'AirlineID':(r['航空公司代碼'] or '').strip().upper(), 'FlightNumber':flight,
            local:'TPE', other:peer, '_other_end':peer,
            'Schedule'+moment+'Time':scheduled, 'Estimated'+moment+'Time':csv_times(r['預計日期'],r['預計時間']),
            'Terminal':(r['航廈'] or '').strip(), 'Gate':(r.get('機門') or '').strip(),
            'AcType':(r.get('機型') or '').strip(), 'BaggageClaim':(r.get('行李轉盤') or '').strip(),
            '_airport_board':True, moment+'Remark':'／'.join(
                x.strip() for x in (r[state] or '',r['航班動態中文'] or '') if x.strip())})
    if not parsed:
        raise ValueError('Airport CSV has no valid flight rows')
    return parsed

def fetch_airport_bytes(url=CSV_URL):
    request=urllib.request.Request(url,headers={'Accept':'text/csv','User-Agent':'Easy-Pickup/0.1 public-flight-data'})
    with urllib.request.urlopen(request,timeout=12) as response:
        data=response.read(2_500_001)
    if len(data)>2_500_000:
        raise ValueError('Airport CSV size exceeded')
    return data

class TDXFeed:
    def __init__(self, client_id, secret, open_url=urllib.request.urlopen, *, kind='arrival'):
        self.client_id, self.secret = client_id, secret
        self.open_url = open_url
        self.kind = kind
        self.token=''
        self.until=0
        self.last_bytes=0

    def _read_json(self, request, limit):
        with self.open_url(request, timeout=12) as response:
            raw=response.read(limit+1)
        self.last_bytes+=len(raw)
        if len(raw)>limit:
            raise ValueError('TDX response too large')
        return json.loads(raw)

    def __call__(self, flight=None, *, airport='TPE'):
        self.last_bytes=0
        if airport not in AIRPORT_NAMES:raise ValueError('Unsupported airport')
        if airport!='TPE' and flight is None:raise ValueError('Filtered flight required')
        if time.monotonic()>=self.until:
            body=urllib.parse.urlencode(dict(grant_type='client_credentials',client_id=self.client_id,client_secret=self.secret)).encode()
            r=self._read_json(urllib.request.Request(TDX_TOKEN,data=body,headers={'Content-Type':'application/x-www-form-urlencoded'}),30000)
            token=r.get('access_token','') if isinstance(r,dict) else ''
            if not isinstance(token,str) or not re.fullmatch(r'[A-Za-z0-9._~+/=-]{20,8192}',token):
                raise ValueError('TDX token unavailable')
            self.token=token
            self.until=time.monotonic()+max(0, min(3600,int(r.get('expires_in',300)))-30)
        endpoint=(TDX_DEPARTURE_FIDS if self.kind=='departure' else TDX_FIDS).replace('/TPE?', '/'+airport+'?')
        if flight is not None:
            carrier, number, suffix = flight_match_key(flight)
            forms = {str(number).zfill(w)+suffix for w in range(len(str(number)),5)}
            forms |= {carrier+n for n in forms}
            predicate = "AirlineID eq '%s' and (%s)" % (carrier, ' or '.join("FlightNumber eq '%s'" % n for n in sorted(forms)))
            endpoint += '&'+urllib.parse.urlencode({'$filter':predicate})
        try:
            rows=self._read_json(urllib.request.Request(endpoint,headers={'Authorization':'Bearer '+self.token,'Accept':'application/json'}),500000 if flight is not None else 5000000)
        except urllib.error.HTTPError as err:
            if err.code==401:self.until=0
            raise
        if not isinstance(rows,list):
            raise ValueError('TDX flight data unavailable')
        if not rows and flight is not None:return []
        if not rows:raise ValueError('TDX flight data unavailable')
        out=[]
        local, moment=('DepartureAirportID','Departure') if self.kind=='departure' else ('ArrivalAirportID','Arrival')
        for row in rows:
            if isinstance(row,dict) and str(row.get(local,'')).upper()==airport and stamp(row.get('Schedule'+moment+'Time')):
                out.append(dict(row,_source=TDX_ATTRIBUTION))
        if not out and flight is None:
            raise ValueError('TDX has no valid flight rows')
        return out

class AirportFeed:
    """Two cached sources per direction; never block the UI on the upstream network."""
    errors=(OSError,ValueError,TypeError,KeyError,csv.Error)

    def __init__(self, loader=None, kind='arrival', *, backup_loader=None):
        self.kind=kind
        primary=(lambda:csv_rows(loader(),kind)) if loader else self._public
        self.channels=[dict(name='桃機 CSV', loader=primary, bundle=None, due=0, pending=False)]
        if loader is None and backup_loader is None:
            client_id=os.getenv('TDX_CLIENT_ID','').strip()
            secret=os.getenv('TDX_CLIENT_SECRET','').strip()
            if client_id and secret:
                backup_loader=TDXFeed(client_id,secret,kind=kind)
        if backup_loader is not None:
            self.channels.append(dict(name='交通部 TDX',loader=backup_loader,bundle=None,due=0,pending=False))
        self.lock=threading.Lock()
        self.background=loader is None

    def _public(self):
        try:
            return csv_rows(fetch_airport_bytes(),self.kind)
        except self.errors:
            return csv_rows(fetch_airport_bytes(CSV_FALLBACK),self.kind)

    def _refresh(self, channel):
        result=None
        start=time.monotonic()
        try:
            rows=channel['loader']()
            if not rows:raise ValueError('No flight data')
            result=(rows,dt.datetime.now(TW))
            LOG.info('Airport feed %s %s available after %.1fs',channel['name'],self.kind,time.monotonic()-start)
        except self.errors as err:
            detail=err.code if isinstance(err,urllib.error.HTTPError) else type(getattr(err,'reason',err)).__name__
            LOG.warning('Airport feed %s %s failed: %s after %.1fs',channel['name'],self.kind,detail,time.monotonic()-start)
        finally:
            with self.lock:
                if result:channel['bundle']=result
                channel['due']=time.monotonic()+(150 if result else 45)
                channel['pending']=False

    def __call__(self,flight,day):
        with self.lock:
            due=[c for c in self.channels if not c['pending'] and time.monotonic()>=c['due']]
            for c in due:c['pending']=True
        for c in due:
            if self.background:
                threading.Thread(target=self._refresh,args=(c,),daemon=True,name='airport-refresh').start()
            else:
                self._refresh(c)
        with self.lock:
            bundles=[c['bundle'] for c in self.channels if c['bundle']]
            pending=any(c['pending'] for c in self.channels)
        any_fresh=False
        tentative=None
        now=dt.datetime.now(TW)
        for rows,fetched in bundles:
            if (now-fetched).total_seconds()>300:continue
            any_fresh=True
            result=choose_flight(rows,flight,day,self.kind)
            if result['state']=='not_found':continue
            if result['state']=='ambiguous':
                return tentative or result
            result['fetched_at']=fetched.isoformat()
            moment=result.get('estimated')
            if self.kind=='arrival' and moment and '已到' in result.get('remark','') and dt.datetime.fromisoformat(moment)>fetched+dt.timedelta(minutes=5):
                result['remark']='來源回報已到，但與該筆時間不一致，請以機場看板核對'
            if has_tpe_terminal(result.get('terminal')):
                if tentative:
                    # When primary knows the flight but lacks a terminal, require
                    # the same schedule and same route before trusting a fallback.
                    same_time=tentative.get('scheduled') and tentative['scheduled']==result.get('scheduled')
                    peer=lambda r: str(r.get('other_end') or '').strip().casefold()
                    if not same_time or not peer(result) or peer(result)!=peer(tentative):return tentative
                return result
            if tentative is None:tentative=result
        if tentative:return tentative
        if pending:return {'state':'refreshing'}
        return {'state':'not_found' if any_fresh else 'unavailable'}


FLIGHT_INTERVAL=dt.timedelta(minutes=15)
FLIGHT_MONTH_CALL_LIMIT=1000
FLIGHT_MONTH_BYTE_LIMIT=100_000_000

class TripFlightFeed:
    """One shared, date/flight-scoped cache. No background timer or idle polling."""
    def __init__(self, clock, store=None, *, loader=None, background=True):
        self.clock=clock
        self.store=store
        self.lock=threading.RLock()
        self.background=background
        self.pending=False
        self.pending_key=None
        self.cache=store.load_flight_settings() if store else {}
        self.loader=loader or self._load
        cid=os.getenv('TDX_CLIENT_ID','').strip()
        secret=os.getenv('TDX_CLIENT_SECRET','').strip()
        self.tdx={k:TDXFeed(cid,secret,kind=k) for k in ('arrival','departure')} if cid and secret else {}
        self.last_tdx=0
        self.csv_snapshot=None
        self.csv_due=0

    def _save(self,key,value):
        if self.store:self.store.save_flight_setting(key,value)
        self.cache[key]=value

    def _meta(self,now):
        m=self.cache.get('flight:meta',{})
        if m.get('month')!=now.strftime('%Y-%m'):
            m=dict(month=now.strftime('%Y-%m'),calls=0,bytes=0,blocked=False,retry='')
        return dict(m)

    def _public_rows(self,kind):
        if time.monotonic()<self.csv_due:
            if self.csv_snapshot is not None:
                return csv_rows(self.csv_snapshot,kind)
            raise ValueError('Airport CSV temporarily unavailable')
        try:
            try:
                raw=fetch_airport_bytes();rows=csv_rows(raw,kind)
            except AirportFeed.errors:
                raw=fetch_airport_bytes(CSV_FALLBACK);rows=csv_rows(raw,kind)
            self.csv_snapshot=raw;self.csv_due=time.monotonic()+300
            return rows
        except AirportFeed.errors:
            self.csv_snapshot=None;self.csv_due=time.monotonic()+30
            raise

    def _load(self,kind,flight,day,airport='TPE'):
        # Taoyuan free CSV cannot be used for other airports.
        tentative={'state':'unavailable'}
        if airport=='TPE':
            try:
                tentative=choose_flight(self._public_rows(kind),flight,day,kind)
                if tentative.get('state')=='ambiguous' or (tentative.get('state')=='available' and has_tpe_terminal(tentative.get('terminal'))):
                    return tentative
            except AirportFeed.errors:pass
        feed=self.tdx.get(kind)
        if not feed:return tentative
        now=self.clock()
        with self.lock:
            m=self._meta(now)
            if m.get('blocked') or m['calls']>=FLIGHT_MONTH_CALL_LIMIT or m['bytes']>=FLIGHT_MONTH_BYTE_LIMIT:
                return tentative if tentative.get('state')=='available' else {'state':'unavailable','limited':True}
            retry=stamp(m.get('retry'))
            if retry and now<dt.datetime.fromisoformat(retry):
                return tentative if tentative.get('state')=='available' else {'state':'unavailable','limited':True}
            # If several orders open together, defer instead of exceeding 5 requests/minute.
            if self.last_tdx and time.monotonic()-self.last_tdx<30:
                return tentative if tentative.get('state')=='available' else {'state':'refreshing','deferred':True}
            self.last_tdx=time.monotonic()
            m['calls']+=1
            self._save('flight:meta',m)
        LOG.info('TDX flight lookup start direction=%s month_attempt=%d',kind,m['calls'])
        try:
            rows=feed(flight) if airport=='TPE' else feed(flight,airport=airport)
            result=choose_flight(rows,flight,day,kind,airport)
            LOG.info('TDX flight lookup result direction=%s state=%s bytes=%d',kind,result.get('state'),feed.last_bytes)
            if tentative.get('state')=='available':
                if result.get('state')!='available' or result.get('scheduled')!=tentative.get('scheduled') or str(result.get('other_end','')).casefold()!=str(tentative.get('other_end','')).casefold():
                    return tentative
            return result
        except urllib.error.HTTPError as err:
            if err.code in (400,401,402,403):
                m['blocked']=True
                LOG.warning('TDX HTTP %s; suppressing requests until next month',err.code)
            elif err.code==429:
                m['retry']=(now+dt.timedelta(hours=1)).isoformat()
                LOG.warning('TDX HTTP 429; pausing requests for one hour')
            else:LOG.warning('TDX HTTP %s; lookup failed',err.code)
            return tentative if tentative.get('state')=='available' else {'state':'unavailable','limited':True}
        except AirportFeed.errors as err:
            LOG.warning('TDX flight lookup failed: %s',type(err).__name__)
            return tentative
        finally:
            with self.lock:
                m['bytes']+=feed.last_bytes
                self._save('flight:meta',m)

    def _refresh(self,key,kind,flight,day,airport='TPE'):
        result={'state':'unavailable'}
        try:
            result=self.loader(kind,flight,day) if airport=='TPE' else self.loader(kind,flight,day,airport)
            if not isinstance(result,dict):result={'state':'unavailable'}
        except Exception:
            LOG.warning('Scheduled flight lookup failed',exc_info=True)
        finally:
            with self.lock:
                try:
                    now=self.clock()
                    old=self.cache.get(key,{})
                    if result.get('deferred'):
                        result=old.get('result',{'state':'refreshing'})
                        self._save(key,dict(old,result=result,defer_until=(now+dt.timedelta(seconds=30)).isoformat()))
                    else:
                        if result.get('state')=='available':
                            result=dict(result,fetched_at=now.isoformat())
                            if kind=='arrival' and airport=='TPE':result['capacity_checked']=True
                            if kind=='arrival' and result.get('estimated') and '已到' in result.get('remark','') and dt.datetime.fromisoformat(result['estimated'])>now+dt.timedelta(minutes=5):
                                result['remark']='來源回報已到，但與該筆時間不一致，請以機場看板核對'
                        elif old.get('result',{}).get('state')=='available':
                            result=old['result']  # Keep last confirmed data with the original timestamp.
                        self._save(key,dict(result=result,attempted_at=now.isoformat()))
                finally:
                    self.pending=False
                    self.pending_key=None

    def _enrich_cached_capacity(self,key,flight,day):
        # Existing persisted records may predate this feature. One free-board
        # attempt, never re-run TDX or reset the original flight lookup schedule.
        candidate={}
        try:candidate=choose_flight(self._public_rows('arrival'),flight,day,'arrival')
        except AirportFeed.errors:pass
        finally:
            with self.lock:
                try:
                    old=self.cache.get(key,{})
                    previous=old.get('result',{})
                    result=dict(previous,capacity_checked=True)
                    if (candidate.get('state')=='available' and candidate.get('scheduled')==previous.get('scheduled')
                        and str(candidate.get('other_end') or '').strip().casefold()==str(previous.get('other_end') or '').strip().casefold()
                        and _terminal_key(candidate.get('terminal'))==_terminal_key(previous.get('terminal'))):
                        result.update({k:candidate[k] for k in ('aircraft','seat_min','seat_max','seat_basis','baggage_claim','arrival_window') if k in candidate})
                    self._save(key,dict(old,result=result))
                finally:self.pending=False;self.pending_key=None

    def __call__(self,kind,flight,day,dispatch_time='',*,allow=True,airport='TPE'):
        now=self.clock()
        match=flight_match_key(flight)
        if not match or not day or airport not in AIRPORT_NAMES:return {'state':'unavailable'}
        try:date=dt.date.fromisoformat(day)
        except (ValueError,TypeError):return {'state':'unavailable'}
        # Non-TPE live boards are same-day only.
        if airport!='TPE' and date!=now.date():return {'state':'not_available_today','airport':airport}
        # Preserve historical TPE cache keys; isolate other airports.
        key='flight:'+(airport+':' if airport!='TPE' else '')+kind+':'+day+':'+match[0]+str(match[1])+match[2]
        with self.lock:
            item=self.cache.get(key,{})
            result=item.get('result',{'state':'unavailable'})
            if not allow or date<now.date()-dt.timedelta(days=1) or date>now.date()+dt.timedelta(days=1):
                return result
            attempted=stamp(item.get('attempted_at'))
            deferred=stamp(item.get('defer_until'))
            if deferred and now<dt.datetime.fromisoformat(deferred):return result
            locked=False
            if attempted:
                if flight_list_status(result,now,kind) in ('已抵達','已取消','已出發'):
                    locked=True
                elif airport!='TPE' and result.get('state')!='available':
                    eta=stamp(day+'T'+dispatch_time) if kind=='arrival' and dispatch_time else None
                    delay=FLIGHT_INTERVAL if eta and now>=dt.datetime.fromisoformat(eta) else dt.timedelta(hours=1)
                    locked=now<dt.datetime.fromisoformat(attempted)+delay
                elif kind=='departure':
                    locked=True
                else:
                    eta=stamp(result.get('estimated')) or stamp(result.get('scheduled'))
                    if not eta and dispatch_time:eta=stamp(day+'T'+dispatch_time)
                    locked=not eta or now<dt.datetime.fromisoformat(eta) or now<dt.datetime.fromisoformat(attempted)+FLIGHT_INTERVAL
            enrich=(airport=='TPE' and locked and kind=='arrival' and result.get('state')=='available' and
                    not result.get('capacity_checked') and flight_list_status(result,now,kind)!='已取消')
            if locked and not enrich:return result
            if self.pending:
                return result if result.get('state')=='available' else {'state':'refreshing'}
            self.pending=True
            self.pending_key=key
        target,args=(self._enrich_cached_capacity,(key,flight,day)) if enrich else (self._refresh,(key,kind,flight,day,airport))
        if self.background:
            threading.Thread(target=target,args=args,daemon=True,name='flight-order-refresh').start()
            return result if result.get('state')=='available' else {'state':'refreshing'}
        target(*args)
        with self.lock:return self.cache.get(key,{}).get('result',result)


DRIVER_COOKIE = 'ep_driver'
DRIVER_SESSION_SECONDS = 8 * 60 * 60

# Only these structured dispatch fields are eligible for driver sync.
# Public airport selection; all supported codes are fixed, never free-form URL segments.
AIRPORT_NAMES={'TPE':'桃園機場','TSA':'松山機場','RMQ':'臺中機場','KHH':'高雄機場','TNN':'臺南機場','CYI':'嘉義機場','HUN':'花蓮機場','TTT':'臺東機場','MZG':'澎湖機場','KNH':'金門機場','LZN':'南竿機場','MFK':'北竿機場','WOT':'望安機場','CMJ':'七美機場','HCN':'恆春機場','GNI':'綠島機場','KYD':'蘭嶼機場'}
AIRPORT_ALIASES={'TPE':r'桃園(?:國際)?機場|桃機','TSA':r'(?:台北|臺北)?松山(?:國際)?機場','RMQ':r'(?:台中|臺中|清泉崗)(?:國際)?機場','KHH':r'(?:高雄|小港)(?:國際)?機場','TNN':r'(?:台南|臺南)機場','CYI':r'嘉義機場','HUN':r'花蓮機場','TTT':r'(?:台東|臺東|豐年)機場','MZG':r'(?:澎湖|馬公)機場','KNH':r'(?:金門|尚義)機場','LZN':r'(?:馬祖)?南竿機場','MFK':r'(?:馬祖)?北竿機場','WOT':r'望安機場','CMJ':r'七美機場','HCN':r'恆春機場','GNI':r'綠島機場','KYD':r'蘭嶼機場'}
def airport_code(text):
    for code,alias in AIRPORT_ALIASES.items():
        if re.search(alias+r'|(?:^|[^A-Z0-9])'+code+r'(?![A-Z0-9])',str(text or ''),re.I):return code
    return ''

def dispatch_airport(ride):
    kind=ride.get('kind')
    if kind not in ('arrival','departure'):return ''
    key='dropoff' if kind=='departure' else 'pickup'
    explicit=airport_code(ride.get('details',{}).get(key,''))
    if explicit:return explicit
    if ride.get('airport') in AIRPORT_NAMES:return ride['airport']
    # Existing imported LINE ride may have the airport only in its date-led header.
    first=next((line.strip() for line in ride.get('dispatch_original','').splitlines() if line.strip()),'')
    return airport_code(first) if re.match(r'^(?:20\d{2}[年/.-])?\d{1,2}[月/.-]\d{1,2}',first) else ''



# Public area only for the compact driver list. Never include street/door numbers.
COUNTY_HINTS={
 '新竹縣':('竹北','竹東','新豐','湖口','新埔','關西','寶山','芎林','橫山','北埔','峨眉','尖石','五峰'),
 '新竹市':('香山',),
 '苗栗縣':('頭份','竹南','後龍','通霄','苑裡','銅鑼','苗栗','公館','三義','卓蘭','大湖','南庄','造橋','頭屋','三灣','獅潭','泰安','西湖'),
 '桃園市':('中壢','平鎮','八德','大溪','龜山','蘆竹','大園','楊梅','觀音','新屋','龍潭'),
 '新北市':('板橋','三重','新莊','新店','土城','樹林','林口','淡水','汐止','永和','中和','五股','泰山','鶯歌','三峽','八里','蘆洲'),
 '台北市':('松山','內湖','南港','北投','士林','文山','萬華','大同','大安','中山','中正','信義'),
 '台中市':('西屯','北屯','南屯','太平','大里','豐原','清水','沙鹿','梧棲','大雅','潭子','烏日','霧峰','后里','東勢','大甲'),
 '台南市':('新營','善化','新市','永康','安平'),
 '高雄市':('左營','鼓山','鳳山','小港','前鎮','岡山','楠梓','三民'),
 '彰化縣':('員林','鹿港','和美'),
 '宜蘭縣':('羅東','頭城','礁溪'),
 '南投縣':('草屯','埔里'),
 '雲林縣':('斗六','虎尾'),
 '屏東縣':('潮州',),
}
def list_county(text):
    text=unicodedata.normalize('NFKC',str(text or '')).strip()
    # Explicit county/city wins over a similarly named street or district.
    for city in CITIES:
        if city in text:return city.replace('臺','台')
    for city,hints in COUNTY_HINTS.items():
        for hint in hints:
            if text==hint or re.search(re.escape(hint)+r'(?:市|區|鄉|鎮)',text):return city
    return ''

def driver_route_areas(ride):
    details=ride.get('details') or {}
    kind=ride.get('kind','')
    pickup=list_county(details.get('pickup',''))
    dropoff=list_county(details.get('dropoff',''))
    code=dispatch_airport(ride)
    airport={'TPE':'桃機','TSA':'松山'}.get(code,AIRPORT_NAMES.get(code,''))
    if kind=='arrival':
        pickup=airport or '機場'
    elif kind=='departure':
        dropoff=airport or '機場'
    # An unknown other endpoint is deliberately not guessed.
    return dict(route_from=pickup,route_to=dropoff)

def dispatch_terminal(ride):
    key='dropoff' if ride.get('kind')=='departure' else 'pickup' if ride.get('kind')=='arrival' else ''
    text=ride.get('details',{}).get(key,'')
    m=re.search(r'(?:桃園(?:國際)?機場|桃機)\s*(?:第([一二12])航[廈厦]|T([12]))',text,re.I)
    return ('T1' if (m.group(1) or m.group(2)) in ('一','1') else 'T2') if m else ''


def original_payment_note(ride):
    # Driver-only prominent cash collection note. Never infer from fare/phone/date.
    original=ride.get('dispatch_original','')
    for raw in str(original).splitlines():
        line=raw.strip()
        if not line:continue
        if re.match(r'^(?:已收|免收|不收|不用收|無須收|簽單|已付|已付款|車資已收)',line):continue
        m=re.match(r'^(?:現場|現金|代)?收(?:款|費)?\s*[:：]?\s*(?:NT\$|NTD|新臺幣|新台幣)?\s*([0-9０-９][0-9０-９,，]*)\s*元?(?=\s|[，,。；;、]|$|附收據)',line,re.I)
        if m:
            amount=m.group(1).replace(',','').replace('，','')
            try:n=int(amount)
            except ValueError:continue
            if not 0<n<=999999:continue
            receipt=not bool(re.search(r'(?:不|免|無須|無需)(?:附|開|給)收據',line)) and (bool(re.search(r'附收據|開收據|給收據',line)) or any(re.match(r'^\s*(?:附|開|給)收據\s*[。！!]?$',v) for v in str(original).splitlines()))
            if ride.get('kind')=='business' and len(re.findall(r'^\s*上車\s*(?:地點|地址|位置)',str(original),re.M))>1:
                return '核對收款（共用派單）'
            return '收 '+str(n)+' 元'+('，附收據' if receipt else '')
    return ''

def arrival_eta_target(ride, cached_flight=None):
    # The airport terminal is public; never submit passenger address/location/name.
    if ride.get('kind')!='arrival':return ''
    flight=cached_flight or {}
    airport=dispatch_airport(ride)
    if not airport and flight.get('state')=='available':airport=flight.get('airport','')
    if airport!='TPE':return ''
    terminal=dispatch_terminal(ride)
    if not terminal and flight.get('state')=='available' and flight.get('airport')=='TPE':
        terminal=_terminal_key(flight.get('terminal'))
    return {'T1':'桃園國際機場第一航廈','T2':'桃園國際機場第二航廈'}.get(terminal,'')


def arrival_eta_ready(ride,now):
    point=ride.get('latest')
    if not (ride.get('active') and ride.get('map_allowed') and point and point['accuracy']<=100
            and 0<=(now-point['received']).total_seconds()<45):return False
    # Wait for actual passenger departure/meeting request and driver confirmation.
    progress=ride.get('progress') or {};meeting=ride.get('meeting') or {};seen=ride.get('driver_seen') or {}
    return bool((progress.get('stage') in ('ready_for_pickup','bags_collected') and seen.get('progress')==progress.get('updated'))
                or (meeting.get('updated') and seen.get('meeting')==meeting['updated']))


def dispatch_payment_note(ride):
    original = original_payment_note(ride)
    details = ride.get('details') or {}
    if 'payment_amount' not in details:
        return original
    amount = details['payment_amount']
    if not amount:
        return ''
    return '收 '+amount+' 元'+('，附收據' if original.endswith('，附收據') else '')


def payment_amount(ride):
    match = re.match(r'^收 ([0-9]+) 元', dispatch_payment_note(ride))
    return match.group(1) if match else ''


def inferred_dispatch_name(ride):
    """Read-only recovery of an unambiguous missing name from the saved original."""
    details=ride.get('details',{})
    saved=details.get('rider_name','')
    if saved:return saved
    raw=ride.get('dispatch_original','')
    if not raw:return ''
    lines=[unicodedata.normalize('NFKC',x).strip() for x in raw.splitlines() if x.strip() and not re.fullmatch(r'[=\-—* ]+',x.strip())]
    phone=re.compile(r'(?:\+886[ ()-]*0?9|09)(?:[ ()-]*\d){8}')
    label=re.compile(r'^(貴賓姓名|乘客姓名|乘客名稱|乘客|姓名|搭乘人|聯絡人)\s*:?\s*(.*)$')
    titles=r'(?:資深工程師|資深專員|資深經理|工程師|專員|副理|經理|副處長|處長|課長|組長|部長|廠長|總監|總經理|董事長|主任|先生|小姐|女士|老師)?'
    def clean_name(value):
        value=value.strip(' :：,，')
        if not value or len(value)>60 or re.search(r'公司|科技|企業|集團|飯店|酒店|機場|地點|地址|電話|手機|簽單|上車|下車|聯絡|乘客|航班|服務|預定|抵達|轉乘|確認|道路|樓層',value):return ''
        parts=re.split(r'[、,，;；/／]',value)
        result=[]
        for name in parts:
            name=name.strip()
            if re.fullmatch(r'[\u3400-\u9fff]{2,4}'+titles,name) or re.fullmatch(r'[\u3400-\u9fff]\*+[\u3400-\u9fff]?',name) or re.fullmatch(r'[A-Za-z][A-Za-z .\'-]{1,45}',name):
                result.append(name)
            else:return ''
        return '、'.join(result)
    def digits(v):
        number=re.sub(r'\D','',v)
        if number.startswith('886'):number='0'+number[3:].lstrip('0')
        return number
    linked=[];explicit=[];named=[]
    recipient=digits(details.get('recipient',''))
    for i,line in enumerate(lines):
        m=label.match(line)
        if m:
            value=m[2] or (lines[i+1] if i+1<len(lines) else '')
            n=clean_name(phone.split(value,maxsplit=1)[0])
            if n:
                (explicit if m[1]!='聯絡人' else named).append(n)
        ph=phone.search(line)
        if not ph:continue
        before=line[:ph.start()].strip(' :：')
        # A separate phone label can occur between the name and number,
        # or directly before the number. Walk back only over phone labels.
        phone_label=lambda v:bool(re.fullmatch(r'(?:行動電話|聯絡電話|乘客電話|行動手機|手機號碼|手機|電話號碼|電話)\s*:?',v))
        if not before or phone_label(before):
            j=i-1
            while j>=0 and phone_label(lines[j]):j-=1
            before=lines[j] if j>=0 else ''

        tag=label.match(before)
        if tag:before=tag[2]
        n=clean_name(before)
        if n:linked.append((n,digits(ph.group())))
    def unique(seq):
        values=list(dict.fromkeys(seq))
        return values[0] if len(values)==1 else ''
    if len(set(explicit))==1:return explicit[0]
    if len(set(explicit))>1:return ''
    if recipient:
        matched=unique(n for n,nr in linked if nr==recipient)
        if matched:return matched
        if linked and any(nr!=recipient for _,nr in linked):return ''
    return unique([n for n,_ in linked]+named)

def signature_required(ride):
    saved=ride.get('details',{}).get('signature_required')
    if saved in ('0','1'):return saved
    raw=str(ride.get('dispatch_original',''))
    if '來來簽單' in raw or '來來租賃簽單' in raw or '需簽單' in raw:return '1'
    return '0' if re.search(r'(?:^|[\s，,。；;])免簽(?:收|單)(?=$|[\s，,。；;])',raw) else '1'

def driver_display_details(ride):
    details=dict(ride.get('details',{}))
    if 'signature_required' not in details and signature_required(ride)=='0':details['signature_required']='0'
    recovered=inferred_dispatch_name(ride)
    if recovered and not details.get('rider_name'):details['rider_name']=recovered
    if 'payment_amount' not in details and payment_amount(ride):details['payment_amount']=payment_amount(ride)
    return details


def dispatch_fields(data):
    limits={'recipient':16,'pickup':120,'dropoff':120,'note':300,'approach_minutes':3,'stop':120,'rider_name':60,'pickup_until':5,'dropoff_pending':1,'flight_scheduled':5,'payment_amount':6,'designated_time':5,'signature_required':1}
    if not isinstance(data,dict) or data.keys()-limits.keys():
        return None
    fields={}
    for key,value in data.items():
        if not isinstance(value,str) or len(value)>limits[key]:
            return None
        value=value.strip()
        if key=='recipient' and value and not re.fullmatch(r'\+?[0-9]{8,15}',value):
            return None
        if key=='approach_minutes' and value and (not re.fullmatch(r'[1-9][0-9]{0,2}',value) or int(value)>180):
            return None
        if key in ('pickup_until','flight_scheduled','designated_time') and value and not re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]',value):
            return None
        if key=='payment_amount' and value and not re.fullmatch(r'[1-9][0-9]{0,5}',value):
            return None
        if key=='signature_required' and value not in ('0','1'):
            return None
        if key=='dropoff_pending' and value not in ('','1'):
            return None
        fields[key]=value
    return fields


def followup_line(value):
    if not isinstance(value,str) or len(value)>200:
        return None
    if not value:
        return ''
    if re.fullmatch(r'https://(?:lin\.ee/[A-Za-z0-9_-]+|line\.me/(?:ti/p/|R/ti/p/)(?:~|@|%40)?[A-Za-z0-9._-]+)',value):
        return value
    return None


def passenger_ticket_valid(env, hashed, viewer):
    if not viewer:
        return False
    try:
        cookies=SimpleCookie(env.get('HTTP_COOKIE',''))
    except CookieError:
        return False
    name='ep_'+hashed.hex()[:20]
    ticket=cookies[name].value if name in cookies else ''
    return TOKEN.fullmatch(ticket) and hmac.compare_digest(hashlib.sha256(ticket.encode()).digest(),viewer)


def vehicle_description(value):
    if not isinstance(value,str) or len(value)>40 or re.search(r'[\x00-\x1f\x7f-\x9f\u2028\u2029]',value):
        return None
    return value.strip()


def record_receipt(ride, data, reader, now):
    requested = data.get('versions')
    if not isinstance(requested,dict) or not requested or len(requested)>3:
        return None
    kinds = {'location'} if reader=='passenger' else {'location','meeting','progress'}
    if any(k not in kinds or not isinstance(v,str) or len(v)>40 for k,v in requested.items()):
        return None
    if reader=='passenger':
        anchor=ride.get('location_notice')
        allowed={'location':ride.get('location_versions',[])+([anchor['at'].isoformat()] if anchor else [])
                 if ride.get('active') and ride.get('map_allowed') and (ride.get('latest') or ride.get('last_location')) else []}
    else:
        point=ride.get('passenger_point') or ride.get('passenger_last_point')
        allowed={k:[(ride.get(k) or {}).get('updated')] for k in ('meeting','progress')}
        allowed['location']=[point['received'].isoformat()] if point else []
    receipts = ride.setdefault(reader+'_seen',{})
    accepted={}
    changed=set()
    for kind,version in requested.items():
        previous=receipts.get(kind,'')
        if version in allowed.get(kind,[]) and version>=previous:
            receipts[kind]=accepted[kind]=version
            if version>previous:changed.add(kind)
    if reader=='driver' and changed:
        seen_time=ride.setdefault('driver_seen_time',{})
        for item in changed:seen_time[item]=now.isoformat()
        kind=next(k for k in ('meeting','location','progress') if k in changed)
        ride['driver_last_seen']={'kind':kind,'at':now.isoformat()}
    return accepted


def passenger_status_kind(ride):
    """Current check-in: progress and pillar are independent reports."""
    progress=ride.get('progress')
    meeting=ride.get('meeting') if ride['kind']=='arrival' else None
    if not meeting:return 'progress' if progress else ''
    if not progress:return 'meeting'
    # Use accepted order even if two reports share the same clock tick.
    current=ride.get('passenger_status_kind')
    if current in ('progress','meeting'):return current
    return 'progress' if dt.datetime.fromisoformat(progress['updated'])>dt.datetime.fromisoformat(meeting['updated']) else 'meeting'


def passenger_report(ride, *, prefer_meeting=False):
    reports=[]
    progress,meeting=ride.get('progress'),ride.get('meeting')
    point=ride.get('passenger_position_event')
    status=passenger_status_kind(ride)
    if status=='progress':reports.append({'kind':'progress','version':progress['updated'],'stage':progress['stage']})
    if status=='meeting':
        reports.append({'kind':'meeting','version':meeting['updated'],'number':meeting['number']})
    if point:
        reports.append({'kind':'location','version':point['version'],
                        'location_state':point['state'] if ride.get('passenger_point') or ride.get('passenger_last_point') or point['state']=='cleared' else 'expired'})
    if not reports:return None
    priority={'progress':0,'meeting':1,'location':2}
    current=(next((row for row in reports if row['kind']=='meeting'),None) if prefer_meeting else None)
    if current is None:current=max(reports,key=lambda row:(dt.datetime.fromisoformat(row['version']),priority[row['kind']]))
    kind=current['kind']
    if ride.get('driver_seen',{}).get(kind)==current['version']:
        current['seen_at']=ride.get('driver_seen_time',{}).get(kind)
    return current


PHOTO_MAX_BYTES = 64 * 1024
PHOTO_BODY_LIMIT = 96 * 1024
DISPATCH_BODY_LIMIT = 80 * 1024
CHARACTER_MAX_BYTES = 150 * 1024
CHARACTER_BODY_LIMIT = 208 * 1024

from ufirst_import import read_orders, normalize_url
from trip_history import archive_ride, normalized as normalize_history, valid_date, redact_dispatch, summarize, route_area, recover_history_areas, CITIES
from driver_contacts import normalize_contact

def dispatch_original(value):
    if not isinstance(value,str) or len(value)>6000 or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]',value):
        return None
    # The U.first signed access URL is not an original dispatch record.
    if re.search(r'(?:https?://)?driver\.canlead\.com\.tw/orderdetail\.aspx\?',value,re.I):
        return None
    return value if value.strip() else ''



def clean_vehicle_photo(value):
    if not isinstance(value,str) or len(value)>((PHOTO_MAX_BYTES+2)//3)*4:
        raise ValueError('車照格式不符')
    try:
        raw=base64.b64decode(value,validate=True)
        if not raw or len(raw)>PHOTO_MAX_BYTES: raise ValueError
        with Image.open(io.BytesIO(raw),formats=['JPEG']) as source:
            if not (1<=source.width<=640 and 1<=source.height<=640): raise ValueError
            source.load()
            image=source.convert('RGB')
            for quality in (82,70,55,40):
                out=io.BytesIO()
                image.save(out,format='JPEG',quality=quality,optimize=True)
                if out.tell()<=PHOTO_MAX_BYTES:
                    return base64.b64encode(out.getvalue()).decode('ascii')
    except (ValueError,OSError,UnidentifiedImageError,Image.DecompressionBombError):
        pass
    raise ValueError('車照格式不符')


def clean_private_character(value):
    if not isinstance(value,str) or len(value)>((CHARACTER_MAX_BYTES+2)//3)*4:
        raise ValueError('角色圖格式不符')
    try:
        raw=base64.b64decode(value,validate=True)
        if not raw or len(raw)>CHARACTER_MAX_BYTES: raise ValueError
        with Image.open(io.BytesIO(raw),formats=['PNG']) as source:
            if not (1<=source.width<=240 and 1<=source.height<=240): raise ValueError
            source.load()
            image=source.convert('RGBA')
            image.info.clear()
            out=io.BytesIO()
            image.save(out,format='PNG',optimize=True)
            if out.tell()<=CHARACTER_MAX_BYTES:
                return base64.b64encode(out.getvalue()).decode('ascii')
    except (ValueError,OSError,UnidentifiedImageError,Image.DecompressionBombError):
        pass
    raise ValueError('角色圖格式不符')


def visible_photo_version(ride):
    photo=ride.get('vehicle_photo') or {}
    if photo.get('plate') and photo['plate']==ride.get('vehicle',{}).get('plate'):
        return photo.get('version','')
    return ''


def can_auto_photo(ride):
    return bool(ride.get('vehicle',{}).get('plate') and not visible_photo_version(ride)
                and not ride.get('vehicle_photo_opt_out'))


def vehicle_photo_payload(ride):
    version=visible_photo_version(ride)
    return {'version':version,'jpeg':ride['vehicle_photo']['jpeg'] if version else ''}


CHAT_LIMIT = 120
CHAT_TEXT_LIMIT = 300


def chat_unread(ride, side):
    chat = ride.get('chat')
    if not chat:
        return 0
    return sum(row['from'] != side and row['id'] > chat['seen'][side] for row in chat['messages'])


def ride_chat(ride, side, method, now, data=None):
    # Caller has already authenticated the ride and holds the ride lock.
    chat = ride.get('chat')
    if chat is None:
        chat = {'revision':secrets.token_urlsafe(12),'messages':[], 'seen':{'driver':0,'passenger':0}}
        ride['chat'] = chat
    peer = 'passenger' if side == 'driver' else 'driver'
    def view():
        return {'revision':chat['revision'], 'unread':chat_unread(ride,side),
                'messages':[{'id':m['id'],'from':m['from'],'text':m['text'],'at':m['at'],
                             'seen':m['from']==side and m['id']<=chat['seen'][peer]}
                            for m in chat['messages']]}
    if method == 'GET':
        return 200, view(), None
    if data.get('revision') != chat['revision']:
        return 409, {'code':'chat_changed','error':'對話已重開，請確認後再送出。'}, None
    if set(data)=={'revision','seen_through'}:
        through = data['seen_through']
        if type(through) is not int or not any(m['id']==through and m['from']==peer for m in chat['messages']):
            return 400, {'error':'已讀資料格式不符'}, None
        chat['seen'][side] = max(chat['seen'][side], through)
        return 200, view(), None
    if set(data)!={'revision','text','nonce'}:
        return 400, {'error':'訊息格式不符'}, None
    text, nonce = data['text'], data['nonce']
    if not isinstance(text,str) or not isinstance(nonce,str):
        return 400, {'error':'訊息格式不符'}, None
    text = text.strip().replace(chr(13)+chr(10),chr(10)).replace(chr(13),chr(10))
    if (not 1<=len(text)<=CHAT_TEXT_LIMIT or
        any(ord(c)<32 and c not in '\n\t' or 0xD800<=ord(c)<=0xDFFF for c in text) or
        not re.fullmatch(r'[A-Fa-f0-9-]{36}',nonce)):
        return 400, {'error':'請輸入 1–300 字的純文字訊息'}, None
    for old in chat['messages']:
        if old['from']==side and old['nonce']==nonce:
            if old['text'] != text:
                return 409, {'error':'訊息已變更，請重新輸入'}, None
            return 200, view(), None
    if len(chat['messages'])>=CHAT_LIMIT:
        return 409, {'error':'這趟的訊息已達上限，請用電話或手機簡訊聯絡。'}, None
    chat['messages'].append({'id':len(chat['messages'])+1,'from':side,'text':text,
                             'nonce':nonce,'at':now.isoformat()})
    return 200, view(), None


class Pickup:
    def __init__(self, admin, clock=None, flight_lookup=None, store=None, departure_lookup=None, google_eta=None):
        self.admin = admin.encode()
        self.clock = clock or (lambda: dt.datetime.now(TW))
        self.flight_lookup = flight_lookup
        self.departure_lookup = departure_lookup
        self.trip_flights = TripFlightFeed(self.now,store)
        self.lock = threading.RLock()
        self.rides, self.by_hash, self.completed = {}, {}, {}
        self.contact_fallbacks={}
        # Short aliases retain 132 bits of the original keyed invite; their hashes map
        # to the canonical invite hash, preserving the same browser-bound cookie.
        self.short_invites={}
        self.history={}
        self.driver_sessions = {}
        self.store = store
        self.google_eta = google_eta if google_eta is not None else GoogleETA(store)
        self.js_map_key=valid_key(os.getenv('PICKUP_GOOGLE_JS_KEY',''))
        map_id=os.getenv('PICKUP_GOOGLE_MAP_ID','')
        self.js_map_id=map_id if re.fullmatch(r'[A-Za-z0-9_-]{3,100}',map_id) and map_id!='DEMO_MAP_ID' else ''
        self.js_map_enabled=bool(store and self.js_map_id and self.js_map_key and self.js_map_key not in (self.google_eta.routes_key,self.google_eta.embed_key))
        self.invite_key = store.invite_key if store else secrets.token_bytes(32)
        self.passenger_line=None
        self.contact_profile=None
        if store:
            _,profile=store.load_profile()
            self.contact_profile=profile
            if profile is not None:self.passenger_line=followup_line(profile.get('line','')) or ''
            for fallback in store.load_contact_fallbacks():
                canonical=bytes.fromhex(fallback["invite_hash"])
                self.contact_fallbacks[canonical]=fallback
                alias=fallback.get("short_hash")
                if isinstance(alias,str) and re.fullmatch(r"[0-9a-f]{64}",alias):
                    self.register_short_hash(bytes.fromhex(alias),canonical)
            for ident, receipt in store.load_completed():
                self.completed[bytes.fromhex(receipt['invite_hash'])]=(ident,dt.datetime.fromisoformat(receipt['until']),
                                                                       bytes.fromhex(receipt['viewer']),followup_line(receipt.get('line')) or '')
            for ident, ride in store.load():
                ride['expires']=dt.datetime.fromisoformat(ride['expires'])
                ride['viewer']=bytes.fromhex(ride['viewer']) or None
                ride['hash']=hashlib.sha256(self.invite_token(ident,ride['invite_version']).encode()).digest()
                ride.update(latest=None,active=False,stream=None)
                self.rides[ident]=ride
                self.by_hash[ride['hash']]=ident
                self.register_short_invite(ident,ride)
            self.cleanup(self.now())

    def create_business_batch(self, data, now, ticket, signed_in):
        if not signed_in:return 401, {'error':'請登入司機頁'},None
        rows=data.get('business_batch')
        nonce=data.get('batch_nonce')
        original=dispatch_original(data.get('dispatch_original',''))
        if (not isinstance(rows,list) or not 1<=len(rows)<=20 or not isinstance(nonce,str)
            or not re.fullmatch(r'[0-9a-f-]{36}',nonce) or original is None):
            return 400, {'error':'請核對派單明細'},None
        plate=data.get('plate','');phone=data.get('phone','')
        description=vehicle_description(data.get('description',''))
        line=followup_line(data.get('line',''))
        if not isinstance(plate,str) or not isinstance(phone,str) or description is None or line is None:
            return 400, {'error':'請核對車輛及 LINE 資料'},None
        plate=plate.strip().upper();phone=phone.strip().replace(' ','').replace('-','')
        if (plate and not re.fullmatch(r'[A-Z0-9-]{2,12}',plate)) or (phone and not re.fullmatch(r'\+?[0-9]{8,15}',phone)):
            return 400, {'error':'請核對車牌和聯絡電話'},None
        vehicle={'plate':plate,'phone':phone}
        if description:vehicle['description']=description
        photo=None
        if 'photo_jpeg' in data:
            try:
                if not plate:raise ValueError
                photo={'jpeg':clean_vehicle_photo(data['photo_jpeg']),'plate':plate,'version':secrets.token_urlsafe(12)}
            except ValueError:return 400, {'error':'車照無法使用，請重新選取或移除。'},None
        prepared=[]
        for index,row in enumerate(rows):
            msg={'error':f'請核對第 {index+1} 筆上車日期、時間及地址'}
            if not isinstance(row,dict) or set(row)!={'day','dispatch_time','details'}:return 400,msg,None
            date=row['day'];time=row['dispatch_time'];details=dispatch_fields(row['details'])
            try:day=dt.date.fromisoformat(date)
            except (ValueError,TypeError):return 400,msg,None
            if (day.isoformat()!=date or not 0<=(day-now.date()).days<=1 or not isinstance(time,str)
                or not re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]',time) or details is None
                or not details.get('pickup') or 'approach_minutes' in details
                or (details.get('pickup_until') and details['pickup_until']<time)):
                return 400,msg,None
            # Stable IDs prevent a lost response/retry from creating a duplicate batch.
            ident=base64.urlsafe_b64encode(hmac.new(self.invite_key,('business:'+nonce+':'+str(index)).encode(),hashlib.sha256).digest()[:12]).decode()
            version=secrets.token_urlsafe(16)
            passenger=self.invite_token(ident,version);hashed=hashlib.sha256(passenger.encode()).digest()
            expires=dt.datetime.combine(day+dt.timedelta(days=1),dt.time.min,tzinfo=TW)
            ride=dict(day=date,flight='',kind='business',hash=hashed,expires=expires,latest=None,active=False,
                      stream=None,viewer=None,invite_version=version,vehicle=vehicle,dispatch_time=time,flight_day='',
                      details=details,vehicle_photo=photo,line=line if self.passenger_line is None else '')
            if original:ride['dispatch_original']=original
            prepared.append((ident,ride))
        signature=hashlib.sha256(json.dumps(data,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
        for _,ride in prepared:ride['batch_signature']=signature
        def result(ident,ride):
            return dict(id=ident,day=ride['day'],flight='',kind='business',passenger=self.invite_token(ident,ride['invite_version']),
                        expires=ride['expires'].isoformat(),vehicle=ride['vehicle'],dispatch_time=ride['dispatch_time'],
                        flight_day='',details=ride['details'],photo_version=visible_photo_version(ride),photo_auto=can_auto_photo(ride))
        with self.lock:
            self.cleanup(now)
            if self.driver_sessions.get(ticket,now)<=self.now():return 401,{'error':'請登入司機頁'},None
            existing=[self.rides.get(ident) for ident,_ in prepared]
            if any(existing):
                if all(r and r.get('batch_signature')==signature and now<r['expires'] for r in existing):
                    return 200,{'rides':[result(ident,r) for (ident,_),r in zip(prepared,existing)]},None
                return 409,{'error':'這批派單已部分建立或內容已變更，請回行程確認'},None
            if sum(now<r['expires'] for r in self.rides.values())+len(prepared)>30:
                return 409,{'error':'未到期行程已滿，請結束不再使用的行程'},None
            if self.store is not None:self.store.create_batch(prepared)
            for ident,ride in prepared:
                self.rides[ident]=ride;self.by_hash[ride['hash']]=ident
                self.register_short_invite(ident,ride)
            return 201,{'rides':[result(ident,ride) for ident,ride in prepared]},None

    def ride_flight(self, ride):
        kind=ride['kind']
        if kind=='business' or not ride.get('flight'):return {'state':'unavailable'}
        airport=dispatch_airport(ride) or 'TPE'
        day=ride['day'] if kind=='arrival' else ride.get('flight_day','')
        if not day:return {'state':'unavailable'}
        if airport!='TPE' and day!=self.now().date().isoformat():return {'state':'not_available_today','airport':airport}
        override=self.flight_lookup if kind=='arrival' else self.departure_lookup
        if override:return override(ride['flight'],day)
        expires=ride.get('expires')
        allow=not ride.get('link_expired',False) and (not expires or self.now()<expires)
        return self.trip_flights(kind,ride['flight'],day,ride.get('dispatch_time',''),allow=allow,airport=airport)

    def map_config(self, now):
        if not self.js_map_enabled:return None
        try:
            if not self.store.reserve_google_map(now):return None
        except Exception:return None
        return {'key':self.js_map_key,'map_id':self.js_map_id}

    def eta_target(self, ride, now):
        if not self.google_eta.enabled or not arrival_eta_ready(ride,now):return ''
        target=arrival_eta_target(ride)
        if target:return target
        if dispatch_airport(ride) not in ('','TPE'):return ''
        # Read only the existing, verified flight cache. No new TDX query for ETA.
        cached=self.trip_flights('arrival',ride.get('flight',''),ride['day'],allow=False,airport='TPE')
        return arrival_eta_target(ride,cached)

    def eta_retry_ms(self, ride, now):
        return max(0,min(ETA_INTERVAL*1000,math.ceil((ride.get('eta_next_at',now)-now).total_seconds()*1000)))

    def passenger_eta(self, hashed, request):
        if not request:return 200,{'eta':None},None
        point,target,stream=request
        result=self.google_eta.estimate(point,target,self.now())
        with self.lock:
            now=self.now()
            self.cleanup(now)
            ride=self.rides.get(self.by_hash.get(hashed))
            # End, renew, pause, new stream, stale GPS or corrected terminal fences late results.
            if (not ride or ride['day']!=now.date().isoformat() or ride.get('stream')!=stream
                    or self.eta_target(ride,now)!=target):result=None
            retry=self.eta_retry_ms(ride,now) if ride else ETA_INTERVAL*1000
        return 200,{'eta':result,'retry_after_ms':retry},None

    def save_ride(self, ident, ride, **options):
        if self.store is not None:
            self.store.save(ident, ride, **options)

    def invite_token(self, ident, version):
        mac=hmac.digest(self.invite_key, b'easy-pickup-invite-v1:' + ident.encode() + b':' + version.encode(), 'sha256')
        return base64.urlsafe_b64encode(mac).decode().rstrip('=')

    def register_short_hash(self,alias,canonical):
        previous=self.short_invites.get(alias)
        if previous is not None and not hmac.compare_digest(previous,canonical):
            # Never send a collision to another passenger's trip.
            self.short_invites[alias]=b''
            return
        self.short_invites[alias]=canonical

    def register_short_invite(self,ident,ride):
        alias=hashlib.sha256(self.invite_token(ident,ride['invite_version'])[:22].encode()).digest()
        ride['short_hash']=alias
        self.register_short_hash(alias,ride['hash'])

    def canonical_invite_hash(self,key):
        hashed=hashlib.sha256(key.encode()).digest()
        if len(key)==43:return hashed
        return self.short_invites.get(hashed)

    def now(self):
        return self.clock().astimezone(TW)

    def public_driver_contact(self,ride):
        phone=ride.get('vehicle',{}).get('phone','')
        if not isinstance(phone,str) or not re.fullmatch(r'\+?[0-9]{8,15}',phone):phone=''
        profile=self.contact_profile or {}
        plate=ride.get('vehicle',{}).get('plate','')
        if not phone and plate and plate==profile.get('plate'):
            candidate=profile.get('phone','')
            if isinstance(candidate,str) and re.fullmatch(r'\+?[0-9]{8,15}',candidate):phone=candidate
        original_line=followup_line(ride.get('line','')) or ''
        if self.passenger_line is None:
            line=original_line
        elif self.now()<ride['expires']:
            line=self.passenger_line
        else:
            # A historical invite must prove the association with the current
            # profile before supplying a missing LINE; never substitute an
            # unrelated current driver's contact information.
            same_driver=bool((plate and plate==profile.get('plate')) or (phone and phone==profile.get('phone')) or (original_line and original_line==self.passenger_line))
            line=self.passenger_line if same_driver else ''
        return {'phone':phone,'line':line}

    def retire_contact(self,ride,now):
        contact=self.public_driver_contact(ride)
        return dict(contact,invite_hash=ride['hash'].hex(),short_hash=ride['short_hash'].hex(),until=max(ride['expires'],now+CONTACT_RETENTION).isoformat())

    def contact_for_invite(self,hashed,now):
        # Contact-only possession of the original invite, never the passenger's
        # identity, location, trip information, or access to write operations.
        ride=self.rides.get(self.by_hash.get(hashed))
        if not ride:
            ride=next((r for r in self.rides.values()
                       if hmac.compare_digest(r['hash'],hashed)),None)
        if ride:return self.public_driver_contact(ride)
        fallback=self.contact_fallbacks.get(hashed)
        if fallback:
            line=fallback.get('line','')
            return {'phone':fallback.get('phone',''),'line':line if self.passenger_line in (None,line) else ''}
        if hashed in self.completed:
            _,_,_,line=self.completed[hashed]
            return {'phone':'','line':line if self.passenger_line in (None,line) else ''}
        return None

    def cleanup(self, now):
        for hashed,fallback in list(self.contact_fallbacks.items()):
            if now>=dt.datetime.fromisoformat(fallback['until']):
                if self.store is not None:self.store.delete_contact_fallback(hashed.hex())
                self.contact_fallbacks.pop(hashed,None)
                alias=fallback.get('short_hash')
                if isinstance(alias,str) and re.fullmatch(r'[0-9a-f]{64}',alias):
                    alias_hash=bytes.fromhex(alias)
                    if self.short_invites.get(alias_hash)==hashed:self.short_invites.pop(alias_hash,None)
        for ident, expires in list(self.driver_sessions.items()):
            if now >= expires:
                self.driver_sessions.pop(ident,None)
        for hashed,(ident,until,_,line) in list(self.completed.items()):
            if now >= until:
                # A pre-fallback completion may still carry the original LINE.
                # Keep only the hashed invite and known contact, never guess a phone.
                if hashed not in self.contact_fallbacks and line and now<until+CONTACT_RETENTION:
                    fallback=dict(invite_hash=hashed.hex(),until=(until+CONTACT_RETENTION).isoformat(),phone='',line=line)
                    if self.store is not None:self.store.save_contact_fallback(fallback)
                    self.contact_fallbacks[hashed]=fallback
                if self.store is not None:self.store.delete_completed(ident)
                self.completed.pop(hashed,None)
        for ride in self.rides.values():
            if now >= ride['expires']:
                # Expired links and location are not itinerary deletions.
                self.by_hash.pop(ride['hash'],None)
                ride.update(active=False,latest=None,last_location=None,stream=None,passenger_point=None,passenger_last_point=None)
                ride.pop('meeting',None)
                ride.pop('progress',None)
                ride.pop('passenger_status_kind',None)
                ride.pop('location_notice',None)
                ride.pop('location_versions',None)
                ride.pop('chat',None)
                continue
            if ride['latest'] and (now - ride['latest']['received']).total_seconds() >= 45:
                ride['latest'] = None
            if ride.get('passenger_point') and (now - ride['passenger_point']['received']).total_seconds() >= 120:
                ride['passenger_point'] = None

    def is_admin(self, key):
        return hmac.compare_digest(key.encode(), self.admin) if len(key) < 200 else False

    def driver_ticket(self, env):
        try:
            jar=SimpleCookie(env.get('HTTP_COOKIE',''))
        except CookieError:
            return None
        value=jar[DRIVER_COOKIE].value if DRIVER_COOKIE in jar else ''
        return hashlib.sha256(value.encode()).digest() if TOKEN.fullmatch(value) else None

    def driver_cookie(self, env, value, max_age):
        secure=env.get('wsgi.url_scheme')=='https' or os.getenv('PICKUP_SECURE_COOKIES')=='1'
        env['ep.set_cookie']=(f'{DRIVER_COOKIE}={value}; Path=/api/driver; Max-Age={max_age}; HttpOnly; SameSite=Strict'
                              + ('; Secure' if secure else ''))

    def body(self, env, limit=4096):
        length = int(env.get('CONTENT_LENGTH') or 0)
        if length > limit:
            return 413, None
        if not 1 <= length <= limit or env.get('CONTENT_TYPE','').split(';')[0] != 'application/json':
            return 400, None
        v = json.loads(env['wsgi.input'].read(length))
        return (200,v) if isinstance(v, dict) else (400,None)

    def handle(self, env):
        now = self.now()
        path = env['PATH_INFO']
        method = env['REQUEST_METHOD']
        if path == '/pickup-ready' and method == 'GET':
            return 200, {'service':'easy-pickup','ready':True}, None
        if path in STATIC and method == 'GET':
            file, mime = STATIC[path]
            body=(ROOT/file).read_bytes()
            if path=='/google-marker-map.html':
                nonce=secrets.token_urlsafe(24)
                env['ep.map_nonce']=nonce
                body=body.replace(b'__EP_MAP_NONCE__',nonce.encode('ascii'))
            return 200, body, mime
        unauthorized = {'error':'密碼不正確'}
        notfound = {'error':'連結目前無法使用'}
        key = env.get('HTTP_AUTHORIZATION','').removeprefix('Bearer ') if env.get('HTTP_AUTHORIZATION','').startswith('Bearer ') else ''
        if path=='/api/passenger/contact' and method=='GET':
            if not INVITE_TOKEN.fullmatch(key):return 404,notfound,None
            with self.lock:
                self.cleanup(now)
                hashed=self.canonical_invite_hash(key)
                if not hashed:return 404,notfound,None
                contact=self.contact_for_invite(hashed,now)
                return (200,contact,None) if contact is not None else (404,notfound,None)
        if (path,method) in (('/api/passenger','GET'),('/api/passenger/state','GET'),('/api/passenger/eta','GET'),('/api/passenger/map-config','POST'),('/api/passenger/vehicle-photo','GET'),('/api/passenger/chat','GET'),('/api/passenger/chat','POST'),('/api/passenger/claim','POST'),('/api/passenger/point','POST'),('/api/passenger/meeting','POST'),('/api/passenger/progress','POST'),('/api/passenger/opened','POST'),('/api/passenger/seen','POST')):
            if not INVITE_TOKEN.fullmatch(key):
                return 404, notfound, None
            with self.lock:
                self.cleanup(now)
                hashed=self.canonical_invite_hash(key)
                if not hashed:return 404,notfound,None
                if hashed in self.completed:
                    _,until,viewer,line=self.completed[hashed]
                    if passenger_ticket_valid(env,hashed,viewer):
                        return (410 if path=='/api/passenger/state' else 404), {'code':'trip_completed','line':line if self.passenger_line in (None,line) else '','remaining_ms':int((until-now).total_seconds()*1000)},None
                ride = self.rides.get(self.by_hash.get(hashed))
                if not ride or ride['day'] < now.date().isoformat():
                    invalid=notfound if path=='/api/passenger/state' or hashed in self.completed else dict(notfound,code='invite_invalid')
                    return 404, invalid, None
                if ride['day'] > now.date().isoformat():
                    day=dt.date.fromisoformat(ride['day'])
                    opens=dt.datetime.combine(day,dt.time.min,tzinfo=TW)
                    return 409, {'code':'not_open_yet','opens_at':opens.isoformat(),
                                 'error':f'此行程將於 {day.month}/{day.day} 開放'},None
                cookie_name = 'ep_' + hashed.hex()[:20]
                cookies = SimpleCookie()
                try:
                    cookies.load(env.get('HTTP_COOKIE',''))
                except CookieError:
                    return 404, notfound, None
                ticket = cookies[cookie_name].value if cookie_name in cookies else ''
                valid_ticket = (TOKEN.fullmatch(ticket) and ride['viewer'] and
                    hmac.compare_digest(hashlib.sha256(ticket.encode()).digest(),ride['viewer']))
                if path == '/api/passenger/claim':
                    if ride['viewer']:
                        if not valid_ticket:
                            return 409, {'error':'請用原瀏覽器開啟，或聯絡司機。'}, None
                    else:
                        ticket = secrets.token_urlsafe(32)
                        candidate=dict(ride,viewer=hashlib.sha256(ticket.encode()).digest())
                        self.save_ride(self.by_hash[hashed],candidate)
                        ride['viewer']=candidate['viewer']
                        secure = env.get('wsgi.url_scheme') == 'https' or os.getenv('PICKUP_SECURE_COOKIES') == '1'
                        age = int((ride['expires'] - now).total_seconds())
                        env['ep.set_cookie'] = (f'{cookie_name}={ticket}; Path=/api/passenger; Max-Age={age}; HttpOnly; SameSite=Strict'
                                                + ('; Secure' if secure else ''))
                    return 200, {'claimed':True}, None
                if not valid_ticket:
                    if path == '/api/passenger/state' and ride['viewer']:
                        return 401, {'code':'browser_bound','error':'請用原本的瀏覽器開啟，或聯絡司機。'},None
                    return 401, {'error':'請先按「查看行程」'},None
                if path == '/api/passenger/map-config':
                    status,_=self.body(env)
                    if status!=200:return status,{'config':None},None
                    allowed=bool(ride.get('active') and ride.get('map_allowed') and (ride.get('latest') or ride.get('last_location')))
                    return 200,{'config':self.map_config(now) if allowed else None},None
                if path == '/api/passenger/vehicle-photo':
                    return 200, vehicle_photo_payload(ride), None
                if path == '/api/passenger/chat':
                    if method == 'GET': return ride_chat(ride,'passenger',method,now)
                    status,data=self.body(env)
                    if status!=200: return status, {'error':'訊息格式不符'}, None
                    return ride_chat(ride,'passenger',method,now,data)
                if path == '/api/passenger/opened':
                    status,data=self.body(env)
                    if status!=200 or ('map_viewing' in data and type(data['map_viewing']) is not bool):
                        return 400, {'error':'頁面狀態格式錯誤'}, None
                    if not ride.get('opened_at'):
                        candidate=dict(ride,opened_at=now.isoformat())
                        self.save_ride(self.by_hash[hashed],candidate)
                        ride.update(candidate)
                    ride['passenger_presence']={'at':now,'map_viewing':data.get('map_viewing') is True}
                    return 200, {'opened_at':ride['opened_at']}, None
                if path == '/api/passenger/seen':
                    status,data=self.body(env)
                    if status!=200:return status, {'error':'已讀資料格式錯誤'},None
                    accepted=record_receipt(ride,data,'passenger',now)
                    if accepted is None:return 400, {'error':'已讀資料格式錯誤'},None
                    return 200, {'accepted':accepted},None
                if path == '/api/passenger/progress':
                    status,data=self.body(env)
                    if status!=200:return status, {'error':'進度資料格式錯誤'}, None
                    stage=data.get('stage')
                    stages=PASSENGER_STAGES if ride['kind']=='arrival' else DEPARTURE_STAGES
                    if not isinstance(stage,str) or stage not in stages:
                        return 400, {'error':'請選擇目前的進度'}, None
                    ride['progress']=dict(stage=stage,updated=now.isoformat())
                    ride['passenger_status_kind']='progress'
                    return 200, {'progress':ride['progress'],'meeting':ride.get('meeting'),
                                 'passenger_status_kind':'progress','latest_report':passenger_report(ride),'receipt_report':passenger_report(ride,prefer_meeting=True)}, None
                if path == '/api/passenger/meeting':
                    status,data=self.body(env)
                    if status!=200:return status, {'error':'會面點格式錯誤'}, None
                    n=data.get('number')
                    if ride['kind']=='business':return 400, {'error':'請回報上車進度'},None
                    if type(n) is not int or not 1<=n<=99:
                        return 400, {'error':'請填 1–99 號柱'}, None
                    # Even two rapid submissions of different numbers must require
                    # separate confirmations, including a repeated clock tick.
                    prior=(ride.get('meeting') or {}).get('updated')
                    version=max(now,dt.datetime.fromisoformat(prior)+dt.timedelta(microseconds=1)) if prior else now
                    ride['meeting']=dict(number=n,updated=version.isoformat())
                    if ride['kind']=='arrival':ride['passenger_status_kind']='meeting'
                    return 200, {'meeting':ride['meeting'],'progress':ride.get('progress'),
                                 'passenger_status_kind':passenger_status_kind(ride),'latest_report':passenger_report(ride),'receipt_report':passenger_report(ride,prefer_meeting=True)}, None
                if path == '/api/passenger/point':
                    status, data = self.body(env)
                    if status != 200:
                        return status, {'error':'定位資料格式錯誤'}, None
                    if data.get('clear') is True:
                        ride.update(passenger_point=None,passenger_last_point=None)
                        ride['passenger_position_event']={'version':now.isoformat(),'state':'cleared'}
                        return 200, {'saved':False,'latest_report':passenger_report(ride),'receipt_report':passenger_report(ride,prefer_meeting=True)}, None
                    lat,lon,acc=(data.get(k) for k in ('lat','lon','accuracy'))
                    if not all(type(x) in (int,float) and math.isfinite(x) for x in (lat,lon,acc)) or not (-90<=lat<=90 and -180<=lon<=180 and 0<=acc<=5000):
                        return 400, {'error':'定位資料無效或精度不足'}, None
                    ride['passenger_point'] = dict(lat=round(lat,5),lon=round(lon,5),accuracy=round(acc),received=now,
                                                  map_allowed=data.get('map_allowed') is True,
                                                  navigation_allowed=data.get('map_allowed') is True and data.get('navigation_allowed') is True)
                    ride['passenger_last_point']=ride['passenger_point']
                    ride['passenger_position_event']={'version':now.isoformat(),'state':'shared'}
                    return 200, {'saved':True,'latest_report':passenger_report(ride),'receipt_report':passenger_report(ride,prefer_meeting=True)}, None
                flight_ride = dict(ride)
                is_arrival = ride['kind']=='arrival'
                eta_request=None
                if path=='/api/passenger/eta':
                    target=self.eta_target(ride,now)
                    if target and self.eta_retry_ms(ride,now)>0:
                        return 200,{'eta':None,'retry_after_ms':self.eta_retry_ms(ride,now)},None
                    if target:
                        ride['eta_next_at']=now+dt.timedelta(seconds=ETA_INTERVAL)
                        eta_request=(dict(ride['latest']),target,ride['stream'])
            if path=='/api/passenger/eta':return self.passenger_eta(hashed,eta_request)
            flight = self.ride_flight(flight_ride) if path=='/api/passenger' and is_arrival else None
            if flight:flight={k:v for k,v in flight.items() if k not in ('aircraft','seat_min','seat_max','seat_basis','baggage_claim','arrival_window')}
            with self.lock:
                # Airport lookup may take seconds. Recheck access and point after it returns.
                now = self.now()
                self.cleanup(now)
                ride = self.rides.get(self.by_hash.get(hashed))
                if not ride or ride['day'] != now.date().isoformat():
                    if hashed in self.completed:
                        _,until,viewer,line=self.completed[hashed]
                        if passenger_ticket_valid(env,hashed,viewer):
                            return (410 if path=='/api/passenger/state' else 404), {'code':'trip_completed','line':line if self.passenger_line in (None,line) else '','remaining_ms':int((until-now).total_seconds()*1000)},None
                    invalid=notfound if path=='/api/passenger/state' or hashed in self.completed else dict(notfound,code='invite_invalid')
                    return 404, invalid, None
                fresh=ride['latest']
                loc=fresh or (ride.get('last_location') if ride.get('map_allowed') else None)
                point = None if not loc or not ride['active'] else {
                    'lat':loc['lat'], 'lon':loc['lon'], 'accuracy':loc['accuracy'],
                    'received':loc['received'].isoformat(),
                    'notice_version':ride['location_notice']['at'].isoformat() if ride.get('location_notice') else loc['received'].isoformat(),
                    'ttl_ms':max(0, int((45-(now-loc['received']).total_seconds())*1000)) if fresh else 0}
                passenger_location=ride.get('passenger_point') or ride.get('passenger_last_point')
                return 200, {'day':ride['day'], 'flight':ride['flight'], 'kind':ride['kind'],
                             'sharing':ride['active'], 'location':point if fresh else None,
                             'last_location':point if not fresh else None,'chat_unread':chat_unread(ride,'passenger'),
                             'map_allowed':bool(point and ride.get('map_allowed')),'google_marker_map':bool(self.js_map_enabled and point and ride.get('map_allowed')),
                             'flight_status':flight, 'airport_url':AIRPORT, 'vehicle':ride.get('vehicle',{}),
                             'line':(self.passenger_line if self.passenger_line is not None else ride.get('line','')) if path=='/api/passenger/state' else '',
                             'photo_version':visible_photo_version(ride), 'passenger_seen':ride.get('passenger_seen',{}),
                             'opened_at':ride.get('opened_at',''), 'driver_seen':ride.get('driver_seen',{}), 'driver_last_seen':ride.get('driver_last_seen'), 'latest_report':passenger_report(ride),'receipt_report':passenger_report(ride,prefer_meeting=True),
                             'passenger_version':passenger_location['received'].isoformat() if passenger_location else '',
                             'passenger_shared':bool(passenger_location), 'meeting':ride.get('meeting'), 'progress':ride.get('progress'),
                             'passenger_status_kind':passenger_status_kind(ride),'eta_target':self.eta_target(ride,now),'eta_retry_after_ms':self.eta_retry_ms(ride,now)}, None

        if not path.startswith('/api/driver/') or method not in ('GET','POST'):
            return 404, notfound, None
        ticket=self.driver_ticket(env)
        if path == '/api/driver/session' and method == 'POST':
            status,data=self.body(env)
            if status!=200:
                return status, {'error':'請確認輸入格式'},None
            password=data.get('password')
            if not isinstance(password,str) or not self.is_admin(password):
                return 401, unauthorized,None
            raw=secrets.token_urlsafe(32)
            digest=hashlib.sha256(raw.encode()).digest()
            with self.lock:
                self.cleanup(now)
                self.driver_sessions.pop(ticket,None)
                if len(self.driver_sessions)>=64:
                    self.driver_sessions.pop(next(iter(self.driver_sessions)))
                self.driver_sessions[digest]=now+dt.timedelta(seconds=DRIVER_SESSION_SECONDS)
            self.driver_cookie(env,raw,DRIVER_SESSION_SECONDS)
            return 200, {'signed_in':True},None
        if path == '/api/driver/logout' and method == 'POST':
            status,_=self.body(env)
            if status!=200:
                return status, {'error':'請確認輸入格式'},None
            with self.lock:
                self.driver_sessions.pop(ticket,None)
            self.driver_cookie(env,'',0)
            return 200, {'signed_in':False},None
        with self.lock:
            expires=self.driver_sessions.get(ticket)
            signed_in=bool(expires and expires>now)
        if not signed_in and not self.is_admin(key):
            return 401, {'error':'請登入司機頁'}, None

        photo_route = re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/vehicle-photo',path)
        profile_route=path=='/api/driver/profile'
        character_route=re.fullmatch(r'/api/driver/characters/(dot|mei)',path)
        raw_route=re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/dispatch-original',path)
        ufirst_route=re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/ufirst-original',path)
        # The original dispatch is available only to an authenticated driver browser.
        if (raw_route or character_route or ufirst_route) and not signed_in:
            return 401, {'error':'請登入司機頁'},None
        if method == 'POST':
            limit=(256*1024 if path.startswith('/api/driver/history') else PHOTO_BODY_LIMIT+DISPATCH_BODY_LIMIT if path=='/api/driver/rides' else
                   DISPATCH_BODY_LIMIT if raw_route or path=='/api/driver/import-ufirst' else CHARACTER_BODY_LIMIT if character_route else
                   PHOTO_BODY_LIMIT if photo_route or profile_route else 4096)
            status, data = self.body(env,limit)
            if status != 200:
                return status, {'error':'資料格式不符'}, None
        if path=='/api/driver/contacts' or path.startswith('/api/driver/contacts/'):
            if not signed_in:return 401,{'error':'請登入司機頁'},None
            if not self.store:return 409,{'error':'未設定永久資料庫，聯絡簿無法安全儲存'},None
            with self.lock:
                if self.driver_sessions.get(ticket,now)<=self.now():return 401,{'error':'登入已過期'},None
                rows=self.store.load_contacts()
                if path=='/api/driver/contacts':
                    if method=='GET':return 200,{'contacts':rows},None
                    try:contact=normalize_contact(data)
                    except ValueError as e:return 400,{'error':str(e)},None
                    if len(rows)>=1000:return 409,{'error':'聯絡簿已達 1000 筆'},None
                    ident=secrets.token_urlsafe(12)
                    if not self.store.create_contact(ident,contact):return 409,{'error':'車牌已存在，請編輯原聯絡人'},None
                    return 201,dict(contact,id=ident,revision=1),None
                cm=re.fullmatch(r'/api/driver/contacts/([A-Za-z0-9_-]{16})',path)
                if not cm or method!='POST':return 404,notfound,None
                old=next((r for r in rows if r['id']==cm.group(1)),None)
                if old is None:return 404,notfound,None
                if type(data.get('revision')) is not int or data['revision']!=old['revision']:
                    return 409,{'error':'其他裝置已更新，請重新載入'},None
                action=data.get('action')
                if action=='delete' and set(data)=={'action','revision'}:new=None
                elif action=='edit':
                    try:new=normalize_contact({k:v for k,v in data.items() if k not in ('action','revision')})
                    except ValueError as e:return 400,{'error':str(e)},None
                else:return 400,{'error':'操作格式錯誤'},None
                if not self.store.change_contact(old['id'],old['revision'],new):
                    return 409,{'error':'車牌重複或資料已更新，請重新載入'},None
                return 200,{'updated':True},None
        if path=='/api/driver/history' or path.startswith('/api/driver/history/'):
            if not signed_in:return 401,{'error':'請登入司機頁'},None
            with self.lock:
                if self.driver_sessions.get(ticket,now)<=self.now():return 401,{'error':'登入已過期'},None
                rows=self.store.load_history() if self.store else list(self.history.values())
                if path=='/api/driver/history' and method=='GET':
                    query=urllib.parse.parse_qs(env.get('QUERY_STRING',''))
                    start=valid_date(query.get('from',[now.date().replace(day=1).isoformat()])[0])
                    end=valid_date(query.get('to',[now.date().isoformat()])[0])
                    if end<start:return 400,{'error':'請核對日期區間'},None
                    items=sorted((dict(r,**recover_history_areas(r)) for r in rows if start<=r['day']<=end),key=lambda r:(r['day'],r['dispatch_time'],r['id']),reverse=True)
                    return 200,{'records':items,'summary':summarize(items),'persistent':self.store is not None},None
                if path=='/api/driver/history/import' and method=='POST':
                    if not self.store:return 409,{'error':'未設定永久資料庫，無法安全匯入歷史'},None
                    records=data.get('records')
                    if data.get('mode')=='locations':
                        if set(data)!={'mode','records'} or not isinstance(records,list) or not 1<=len(records)<=100:return 400,{'error':'起訖地區補登格式錯誤'},None
                        updates=[]
                        for patch in records:
                            if not isinstance(patch,dict) or set(patch)!={'id','old_pickup','old_dropoff','pickup_city','dropoff_city'} or not all(isinstance(v,str) for v in patch.values()):
                                return 400,{'error':'起訖地區補登格式錯誤'},None
                            old=next((r for r in rows if r['id']==patch['id']),None)
                            if not old or (old['pickup_city'],old['dropoff_city'])!=(patch['old_pickup'],patch['old_dropoff']):continue
                            new=normalize_history(dict(old,pickup_city=patch['pickup_city'],dropoff_city=patch['dropoff_city'],revision=old['revision']+1))
                            if (new['pickup_city'],new['dropoff_city'])!=(old['pickup_city'],old['dropoff_city']):updates.append((old,new))
                        added=sum(self.store.change_history(old['id'],old,new) for old,new in updates)
                        return 200,{'added':added,'skipped':len(records)-added,'locations':True},None
                    if set(data)!={'records'} or not isinstance(records,list) or not 1<=len(records)<=100:return 400,{'error':'一次可匯入 1 至 100 筆'},None
                    try:
                        incoming=[normalize_history(r) for r in records]
                        if len({r['id'] for r in incoming})!=len(incoming):raise ValueError('重複識別碼')
                        for r in incoming:
                            r.update(recover_history_areas(r));r['original']=redact_dispatch(r['original']);r['revision']=1
                    except (ValueError,TypeError):return 400,{'error':'歷史資料格式錯誤，請檢查檔案'},None
                    added=self.store.insert_history(incoming)
                    return 200,{'added':added,'skipped':len(incoming)-added},None
                hm=re.fullmatch(r'/api/driver/history/([A-Za-z0-9_-]{16,64})',path)
                if hm and method=='POST':
                    old=next((r for r in rows if r['id']==hm.group(1)),None)
                    if old is None:return 404,notfound,None
                    if data.get('revision')!=old['revision']:return 409,{'error':'其他裝置已更新，請重新載入'},None
                    action=data.get('action')
                    if action=='delete' and set(data)=={'revision','action'}:new=None
                    elif action=='edit':
                        editable={'day','kind','dispatch_time','flight','start_at','end_at','pay','count','pickup_city','dropoff_city'}
                        if set(data)-editable-{'revision','action'}:return 400,{'error':'欄位格式錯誤'},None
                        try:
                            kind=data.get('kind',old['kind'])
                            for k in ('pickup_city','dropoff_city'):
                                if k in data and data[k] and not route_area(data[k],kind):raise ValueError('請輸入有效縣市或地區')
                            new=normalize_history(dict(old,**{k:data[k] for k in editable if k in data},revision=old['revision']+1))
                        except (ValueError,TypeError) as error:return 400,{'error':str(error)},None
                    else:return 400,{'error':'操作格式錯誤'},None
                    if self.store:
                        if not self.store.change_history(old['id'],old,new):return 409,{'error':'資料已變更，請重新載入'},None
                    elif new is None:self.history.pop(old['id'],None)
                    else:self.history[old['id']]=new
                    return 200,{'updated':True},None
                return 404,notfound,None
        if path=='/api/driver/import-ufirst':
            if method!='POST':return 404,notfound,None
            if not signed_in:return 401, {'error':'請登入司機頁'},None
            if set(data)!={'urls'}:return 400, {'error':'請貼上 U.first 派單明細連結'},None
            try:orders=read_orders(data['urls'])
            except ValueError:return 400, {'error':'一次最多 5 個有效 U.first 明細連結，請檢查格式。'},None
            with self.lock:
                if self.driver_sessions.get(ticket,now)<=self.now():return 401, {'error':'登入已過期'},None
            return 200, {'orders':orders},None
        if ufirst_route:
            if method!='GET':return 404,notfound,None
            with self.lock:
                if self.driver_sessions.get(ticket,now)<=self.now():return 401,{'error':'請登入司機頁'},None
                ride=self.rides.get(ufirst_route.group(1))
                if not ride or not ride.get('ufirst_source'):return 404,notfound,None
                try:target=normalize_url(ride['ufirst_source'])
                except ValueError:return 404,notfound,None
                env['ep.ufirst_redirect']=target
                return 303,{},None
        if raw_route:
            ident=raw_route.group(1)
            with self.lock:
                # Recheck inside the lock: logout/end can race a dispatched request.
                if self.driver_sessions.get(ticket,now)<=self.now():
                    return 401, {'error':'請登入司機頁'},None
                ride=self.rides.get(ident)
                if ride is None:
                    return 404, notfound,None
                saved=ride.get('dispatch_original','')
                if method=='GET':
                    return 200, {'original':saved},None
                original=dispatch_original(data.get('original'))
                if not original or set(data)!={'original'}:
                    return 400, {'error':'原始派單限 6000 字，請確認內容'},None
                if not saved:
                    candidate=dict(ride,dispatch_original=original)
                    self.save_ride(ident,candidate)
                    ride.update(candidate)
                    saved=original
                return 200, {'original':saved},None
        if character_route:
            slot='character-'+character_route.group(1)
            with self.lock:
                if self.driver_sessions.get(ticket,now)<=self.now():
                    return 401, {'error':'請登入司機頁'},None
                if method=='GET':
                    revision,record=self.store.load_profile(slot) if self.store else (0,None)
                    return 200, {'persistent':self.store is not None,'revision':revision,
                                 'png':record.get('png') if record else None},None
                if not self.store:
                    return 409, {'error':'未連上資料庫，無法同步角色圖'},None
                revision=data.get('revision')
                if type(revision) is not int or not 0<=revision<2**53-1 or set(data)!={'revision','png'}:
                    return 400, {'error':'請確認角色圖格式'},None
                try:
                    png=clean_private_character(data['png']) if data['png'] is not None else None
                except ValueError:
                    return 400, {'error':'無法讀取角色圖，請換一張'},None
                if not self.store.save_profile(revision,{'png':png},slot=slot):
                    return 409, {'error':'另一台裝置已修改，請更新後再試'},None
                return 200, {'persistent':True,'revision':revision+1,'png':png},None
        if profile_route:
            if method=='GET':
                revision,profile=self.store.load_profile() if self.store else (0,None)
                return 200, {'persistent':self.store is not None,'revision':revision,'profile':profile},None
            if self.store is None:
                return 409, {'error':'未啟用資料庫，無法同步車輛'},None
            revision=data.get('revision')
            plate=data.get('plate')
            phone=data.get('phone')
            description=vehicle_description(data.get('description',''))
            line=followup_line(data.get('line',''))
            photo=data.get('photo')
            if (type(revision) is not int or not 0 <= revision < 2**53-1 or not isinstance(plate,str)
                or (plate and not re.fullmatch(r'[A-Z0-9-]{2,12}',plate))
                or not isinstance(phone,str) or (phone and not re.fullmatch(r'\+?[0-9]{8,15}',phone))
                or description is None or line is None):
                return 400, {'error':'請核對車輛、電話或 LINE 連結'},None
            if photo is not None:
                if not isinstance(photo,dict) or not plate or photo.get('plate')!=plate:
                    return 400, {'error':'車照與車牌不符，請重新選取'},None
                try:photo={'plate':plate,'jpeg':clean_vehicle_photo(photo.get('jpeg'))}
                except ValueError:return 400, {'error':'車照無法使用，請重新選取'},None
            profile=dict(plate=plate,phone=phone,description=description,line=line,photo=photo)
            with self.lock:
                if not self.store.save_profile(revision,profile):
                    return 409, {'error':'另一台裝置已更新，請先重新整理再編輯'},None
                self.passenger_line=line
                self.contact_profile=profile
            return 200, {'persistent':True,'revision':revision+1,'profile':profile},None
        if photo_route:
            photo=None
            if method=='POST' and data.get('jpeg') is not None:
                try:
                    photo=clean_vehicle_photo(data.get('jpeg'))
                except ValueError:
                    return 400, {'error':'車照無法讀取，請重新選取。'}, None
            with self.lock:
                rid=photo_route.group(1)
                ride=self.rides.get(rid)
                if not ride: return 404, notfound,None
                if self.now()>=ride['expires']: return 409, {'error':'行程已到期'},None
                if method=='GET':
                    return 200, dict(vehicle_photo_payload(ride),photo_auto=can_auto_photo(ride)),None
                auto=set(data)=={'jpeg','plate','mode'} and data.get('mode')=='fill'
                if auto and not can_auto_photo(ride):
                    return 200, dict(vehicle_photo_payload(ride),photo_auto=False),None
                if (set(data)=={'jpeg','plate'} or auto) and photo and data['plate']==ride.get('vehicle',{}).get('plate') and data['plate']:
                    snapshot={'jpeg':photo,'plate':data['plate'],'version':secrets.token_urlsafe(12)}
                elif data=={'jpeg':None}:
                    snapshot=None
                else:
                    return 409, {'error':'照片車牌與這筆行程不同，請先更新車輛。'},None
                candidate=dict(ride,vehicle_photo=snapshot,vehicle_photo_opt_out=snapshot is None)
                self.save_ride(rid,candidate)
                ride.update(candidate)
                return 200, dict(vehicle_photo_payload(ride),photo_auto=can_auto_photo(ride)),None
        if path == '/api/driver/rides' and method == 'GET':
            with self.lock:
                self.cleanup(now)
                rows=[dict(id=i,day=r['day'],flight=r['flight'],kind=r['kind'],active=r['active'],
                           dispatch_time=r['dispatch_time'],designated_time=r.get('details',{}).get('designated_time',''),signature_required=signature_required(r),
                           rider_name=inferred_dispatch_name(r),
                           flight_scheduled=r.get('details',{}).get('flight_scheduled','') if r['kind']=='departure' and r['flight'] else '',
                           pickup_until=r.get('details',{}).get('pickup_until','') if r['kind']=='business' else '',
                           terminal=dispatch_terminal(r),airport=dispatch_airport(r),payment_note=dispatch_payment_note(r),
                           link_expired=now>=r['expires'],
                           flight_day=r.get('flight_day',''),
                           photo_version=visible_photo_version(r) if now<r['expires'] else '',
                           photo_auto=now<r['expires'] and can_auto_photo(r),
                           opened_at=r.get('opened_at','') if now<r['expires'] else '',
                           passenger_stage=(r.get('progress') or {}).get('stage',''),
                           passenger_status_kind=passenger_status_kind(r),
                           meeting_number=(r.get('meeting') or {}).get('number') if r['kind']=='arrival' else None,
                           ufirst_original=bool(signed_in and r.get('ufirst_source')), **driver_route_areas(r))
                      for i,r in self.rides.items()]
            if env.get('QUERY_STRING')=='summary=1':
                results={}
                for r in rows:
                    if r['link_expired'] or r['kind']=='business' or not r['flight']:
                        continue
                    flight=(r['airport'] or 'TPE',r['kind'],r['flight'],r['flight_day'] if r['kind']=='departure' else r['day'])
                    if flight not in results:
                        try:
                            results[flight]=self.ride_flight(r)
                        except Exception:
                            results[flight]={}
                    info=results[flight]
                    if info.get('state')=='available':
                        r['terminal']=info.get('terminal') or r.get('terminal','')
                    r.update(driver_flight_labels(info,now,r['kind']))
            return 200, {'persistent':self.store is not None,'rides':rows,
                         'wait_page':os.getenv('PICKUP_WAIT_PAGE')=='1'}, None
        if path == '/api/driver/rides' and method == 'POST' and 'business_batch' in data:
            return self.create_business_batch(data,now,ticket,signed_in)
        if path == '/api/driver/rides' and method == 'POST':
            original=dispatch_original(data.get('dispatch_original',''))
            source=None
            if 'ufirst_source' in data:
                if not signed_in:return 401,{'error':'請登入司機頁'},None
                try:source=normalize_url(data['ufirst_source'])
                except ValueError:return 400,{'error':'U.first 原單連結格式不符'},None
                if not original:return 400,{'error':'請先匯入 U.first 原始派單'},None
            if original is None:
                return 400, {'error':'原始派單限 6000 字，請確認內容'},None
            if original and not signed_in:
                return 401, {'error':'請登入司機頁'},None
            date = data.get('day')
            f = data.get('flight')
            kind = data.get('kind','arrival')
            if kind not in ('arrival','departure','business'):
                return 400, {'error':'請選行程類型'},None
            if not isinstance(date,str) or not isinstance(f,str):
                return 400, {'error':'請填日期和航班'},None
            f = f.strip().upper().replace(' ','').replace('-','')
            try:
                day = dt.date.fromisoformat(date)
            except ValueError:
                return 400, {'error':'請核對抵達日'},None
            if day.isoformat() != date or not 0 <= (day - now.date()).days <= 1:
                return 400, {'error':'抵達日限今天或明天（台灣）'},None
            if (kind=='arrival' or (kind=='departure' and f)) and not FLIGHT.fullmatch(f):
                return 400, {'error':'請填機票上的航班，例如 5J310'},None
            plate=data.get('plate','')
            phone=data.get('phone','')
            if not isinstance(plate,str) or not isinstance(phone,str):
                return 400, {'error':'請核對車牌和聯絡電話'}, None
            plate=plate.strip().upper()
            phone=phone.strip().replace(' ','').replace('-','')
            if plate and not re.fullmatch(r'[A-Z0-9-]{2,12}',plate) or phone and not re.fullmatch(r'\+?[0-9]{8,15}',phone):
                return 400, {'error':'請核對車牌和聯絡電話'}, None
            description=vehicle_description(data.get('description',''))
            if description is None:return 400, {'error':'車型／顏色限 40 字，請用單行'},None
            vehicle={'plate':plate,'phone':phone}
            if description:vehicle['description']=description
            line=followup_line(data.get('line',''))
            if line is None:return 400, {'error':'請使用 LINE 分享連結'},None
            snapshot=None
            if 'photo_jpeg' in data:
                try:
                    if not plate: raise ValueError
                    jpeg=clean_vehicle_photo(data['photo_jpeg'])
                except ValueError:
                    return 400, {'error':'車照無法使用，請重新選取或移除。'},None
                snapshot={'jpeg':jpeg,'plate':plate,'version':secrets.token_urlsafe(12)}
            if kind=='business':f=''
            flight_day=data.get('flight_day','') if kind=='departure' and f else date if kind=='arrival' else ''
            if flight_day and flight_day not in (date,(day+dt.timedelta(days=1)).isoformat()):
                return 400, {'error':'請核對起飛日'},None
            if not isinstance(flight_day,str):
                return 400, {'error':'請核對起飛日'},None
            dispatch_time=data.get('dispatch_time','')
            if not isinstance(dispatch_time,str) or (dispatch_time and not re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]',dispatch_time)):
                return 400, {'error':'請核對行程時間'},None
            details=dispatch_fields(data.get('details',{}))
            if details is None or (kind!='arrival' and 'approach_minutes' in details):
                return 400, {'error':'請核對派單明細'},None
            if kind=='business' and (not dispatch_time or not details.get('pickup') or (details.get('pickup_until') and details['pickup_until']<dispatch_time)):
                return 400, {'error':'請核對上車地址及時間'},None
            with self.lock:
                self.cleanup(now)
                if sum(now < r['expires'] for r in self.rides.values()) >= 30:
                    return 409, {'error':'未到期行程已滿，請結束不再使用的行程'},None
                ident = secrets.token_urlsafe(12)
                version=secrets.token_urlsafe(16)
                passenger = self.invite_token(ident,version)
                hashed = hashlib.sha256(passenger.encode()).digest()
                expires = dt.datetime.combine(day+dt.timedelta(days=1),dt.time.min,tzinfo=TW)
                ride=dict(day=date,flight=f,kind=kind,hash=hashed,expires=expires,latest=None,active=False,
                          stream=None,viewer=None,invite_version=version,vehicle=vehicle,
                          dispatch_time=dispatch_time,flight_day=flight_day,details=details,vehicle_photo=snapshot,
                          line=line if self.passenger_line is None else '')
                if original:
                    if self.driver_sessions.get(ticket,now)<=self.now():
                        return 401, {'error':'請登入司機頁'},None
                    ride['dispatch_original']=original
                if source:ride['ufirst_source']=source
                self.save_ride(ident,ride,create=True)
                self.rides[ident]=ride
                self.by_hash[hashed] = ident
                self.register_short_invite(ident,ride)
                return 201, {'id':ident,'day':date,'flight':f,'kind':kind,'passenger':passenger,
                             'expires':expires.isoformat(),'vehicle':ride['vehicle'],'dispatch_time':dispatch_time,'flight_day':flight_day,'details':driver_display_details(ride),'ufirst_original':bool(source),'payment_note':dispatch_payment_note(ride),'photo_version':visible_photo_version(ride),'photo_auto':can_auto_photo(ride)},None
        dm = re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/details',path)
        if dm:
            ident=dm.group(1)
            with self.lock:
                ride=self.rides.get(ident)
                if ride is None:
                    return 404, notfound, None
                saved=ride.get('details',{})
                if method=='GET':
                    return 200, {'details':driver_display_details(ride),'dispatch_time':ride['dispatch_time'],**({'payment_note':dispatch_payment_note(ride)} if dispatch_payment_note(ride) or 'payment_amount' in ride.get('details',{}) else {})},None
                patch=dispatch_fields(data.get('details',{}))
                mode=data.get('mode','edit')
                time=data.get('dispatch_time','')
                if (patch is None or (ride['kind']!='arrival' and 'approach_minutes' in patch) or mode not in ('edit','fill') or
                    not isinstance(time,str) or
                    (time and not re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]',time)) or
                    (mode=='edit' and 'dispatch_time' in data and (not time or ride['kind'] not in ('departure','business')))):
                    return 400, {'error':'請核對派單明細'},None
                if mode=='fill':
                    # Legacy phone may have stale values. Never replace any
                    # value already saved, including a deliberately cleared field.
                    patch={k:v for k,v in patch.items() if v and k not in saved}
                details={**saved,**patch}
                saved_time=ride['dispatch_time']
                new_time=(saved_time or time) if mode=='fill' else (time or saved_time)
                if ride['kind']=='business' and (not details.get('pickup') or (details.get('pickup_until') and details['pickup_until']<new_time)):
                    return 400, {'error':'請核對上車地址及時間'},None
                candidate=dict(ride,details=details,dispatch_time=new_time)
                self.save_ride(ident,candidate)
                ride.update(candidate)
                return 200, {'details':driver_display_details(ride),'dispatch_time':ride['dispatch_time'],**({'payment_note':dispatch_payment_note(ride)} if dispatch_payment_note(ride) or 'payment_amount' in ride.get('details',{}) else {})},None
        vm = re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/(vehicle|seen)',path)
        if vm and method=='POST':
            ident,action=vm.groups()
            with self.lock:
                self.cleanup(now)
                ride=self.rides.get(ident)
                if not ride:return 404, notfound,None
                if now>=ride['expires']:return 409, {'error':'乘客連結已到期'},None
                if action=='seen':
                    accepted=record_receipt(ride,data,'driver',now)
                    if accepted is None:return 400, {'error':'已讀資料格式錯誤'},None
                    return 200, {'accepted':accepted},None
                plate,phone=data.get('plate'),data.get('phone')
                mode=data.get('mode','edit')
                if mode not in ('edit','fill') or not isinstance(plate,str) or not re.fullmatch(r'[A-Z0-9-]{2,12}',plate) or not isinstance(phone,str) or not re.fullmatch(r'\+?[0-9]{8,15}',phone):
                    return 400, {'error':'請核對車牌與手機'},None
                saved=ride.get('vehicle',{})
                vehicle={'plate':plate,'phone':phone}
                if 'description' in saved:vehicle['description']=saved['description']
                if 'description' in data:
                    description=vehicle_description(data['description'])
                    if description is None:return 400, {'error':'車型／顏色限 40 字，請用單行'},None
                    if mode=='edit' or 'description' not in saved:vehicle['description']=description
                if mode=='fill':
                    for k in ('plate','phone'):
                        if saved.get(k):vehicle[k]=saved[k]
                    if vehicle==saved:
                        return 200, {'vehicle':vehicle,'photo_version':visible_photo_version(ride),'photo_auto':can_auto_photo(ride)},None
                candidate=dict(ride,vehicle=vehicle)
                if vehicle.get('plate')!=saved.get('plate'):
                    candidate['vehicle_photo']=None
                self.save_ride(ident,candidate)
                ride.update(candidate)
                return 200, {'vehicle':ride['vehicle'],'photo_version':visible_photo_version(ride),'photo_auto':can_auto_photo(ride)},None
        lm = re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/link',path)
        if lm and method == 'GET':
            ident=lm.group(1)
            with self.lock:
                self.cleanup(now)
                ride=self.rides.get(ident)
                if not ride:return 404, notfound, None
                if now>=ride['expires']:return 409, {'error':'乘客連結已到期'},None
                return 200, {'passenger':self.invite_token(ident,ride['invite_version']),
                             'vehicle':ride.get('vehicle',{}),'photo_version':visible_photo_version(ride),'photo_auto':can_auto_photo(ride)}, None
        cm = re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/chat',path)
        if cm:
            with self.lock:
                self.cleanup(now)
                ride=self.rides.get(cm.group(1))
                if not ride: return 404, notfound,None
                if now>=ride['expires']: return 409, {'code':'chat_closed','error':'行程已到期，對話已關閉。'},None
                if ride['day']!=now.date().isoformat(): return 409, {'code':'chat_closed','error':'行程當天才開放對話。'},None
                return ride_chat(ride,'driver',method,now,data if method=='POST' else None)
        gm = re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/map-config',path)
        if gm and method=='POST':
            if not signed_in:return 401,unauthorized,None
            with self.lock:
                self.cleanup(now)
                ride=self.rides.get(gm.group(1))
                point=(ride.get('passenger_point') or ride.get('passenger_last_point')) if ride else None
                allowed=bool(ride and ride['day']==now.date().isoformat() and now<ride['expires'] and point and point.get('map_allowed'))
                return 200,{'config':self.map_config(now) if allowed else None},None
        pm = re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/passenger-point',path)
        if pm and method == 'GET':
            with self.lock:
                self.cleanup(now)
                ride=self.rides.get(pm.group(1))
                if not ride:
                    return 404, notfound, None
                point=ride.get('passenger_point')
                last=ride.get('passenger_last_point') if not point else None
                presence=ride.get('passenger_presence')
                online=bool(now<ride['expires'] and presence and 0<=(now-presence['at']).total_seconds()<30)
                map_viewing=bool(online and presence['map_viewing'] and ride.get('active') and ride.get('map_allowed') and (ride.get('latest') or ride.get('last_location')))
                owner=ride.get('location_driver')
                fresh=ride['latest'] if ride.get('active') and ride.get('map_allowed') else None
                remote_ttl=max(0,int((45-(now-fresh['received']).total_seconds())*1000)) if fresh and signed_in and owner and owner!=ticket else 0
                return 200, {'driver_sharing':bool(ride['active']),'remote_location_ttl_ms':remote_ttl,
                             'page_online':online,'map_viewing':map_viewing,'google_marker_map':bool(self.js_map_enabled and signed_in and ride['day']==now.date().isoformat() and now<ride['expires'] and (point or last) and (point or last).get('map_allowed')),'chat_open':ride['day']==now.date().isoformat() and now<ride['expires'],
                             'chat_unread':chat_unread(ride,'driver'),'point':dict(point,received=point['received'].isoformat(),
                                     ttl_ms=max(0,int((120-(now-point['received']).total_seconds())*1000))) if point else None,
                             'last_point':dict(last,received=last['received'].isoformat(),ttl_ms=0,navigation_allowed=False) if last else None,'meeting':ride.get('meeting'), 'progress':ride.get('progress'),
                             'passenger_status_kind':passenger_status_kind(ride),
                             'opened_at':ride.get('opened_at',''), 'passenger_seen':ride.get('passenger_seen',{}), 'driver_seen':ride.get('driver_seen',{})}, None
        fm = re.fullmatch(r'/api/driver/rides/([A-Za-z0-9_-]{16})/(flight|flight-day)',path)
        if fm and (fm.group(2),method) in (('flight','GET'),('flight-day','POST')):
            with self.lock:
                self.cleanup(now)
                ident=fm.group(1)
                ride=self.rides.get(ident)
                if not ride:
                    return 404, notfound, None
                if fm.group(2)=='flight-day':
                    date=data.get('flight_day')
                    checkout=dt.date.fromisoformat(ride['day'])
                    if ride['kind']!='departure' or date not in (ride['day'],(checkout+dt.timedelta(days=1)).isoformat()):
                        return 400, {'error':'請核對起飛日'},None
                    candidate=dict(ride,flight_day=date)
                    self.save_ride(ident,candidate)
                    ride['flight_day']=date
                    return 200, {'flight_day':date},None
                snapshot=dict(ride)
            f=self.ride_flight(snapshot)
            return 200, dict(f,**driver_flight_labels(f,now,snapshot['kind'])),None
        m = re.fullmatch(r'/api/driver/rides/([\w-]{16})/(start|resume-location|point|pause|end|renew|nav-start)',path)
        if not m or method != 'POST':
            return 404, notfound, None
        ident, command = m.groups()
        with self.lock:
            self.cleanup(now)
            ride = self.rides.get(ident)
            if not ride:
                return 404, notfound, None
            if command=='nav-start':
                if not signed_in:return 401,{'error':'請登入司機頁'},None
                if ride['day']!=now.date().isoformat() or now>=ride['expires']:
                    return 409,{'error':'行程當日才記錄工時'},None
                if not ride.get('work_start_at'):
                    candidate=dict(ride,work_start_at=now.strftime('%Y-%m-%dT%H:%M'))
                    self.save_ride(ident,candidate);ride.update(candidate)
                return 200,{'start_at':ride['work_start_at']},None
            if command == 'renew':
                if now>=ride['expires']:return 409, {'error':'乘客連結已到期'},None
                version=secrets.token_urlsafe(16)
                passenger=self.invite_token(ident,version)
                new_hash=hashlib.sha256(passenger.encode()).digest()
                candidate=dict(ride,invite_version=version,hash=new_hash,viewer=None,opened_at='')
                fallback=self.retire_contact(ride,now)
                self.save_ride(ident,candidate,fallback=fallback)
                self.contact_fallbacks[ride['hash']]=fallback
                self.by_hash.pop(ride['hash'],None)
                ride.update(candidate)
                for field in ('meeting','progress','passenger_status_kind','driver_seen','driver_last_seen','driver_seen_time','passenger_seen','passenger_presence','passenger_position_event','location_versions','location_notice','chat'):
                    ride.pop(field,None)
                ride.update(passenger_point=None,passenger_last_point=None,active=False,latest=None,last_location=None,stream=None)
                self.by_hash[new_hash]=ident
                self.register_short_invite(ident,ride)
                return 200, {'passenger':passenger,'vehicle':ride.get('vehicle',{})}, None
            if command == 'end':
                line=followup_line(self.passenger_line if self.passenger_line is not None else data.get('line',ride.get('line','')))
                if line is None:
                    return 400, {'error':'請使用 LINE 分享連結'},None
                # Archive only payroll fields in the same transaction as ending the live ride.
                # count=0 allows cancelled/no-pay records without inflating statistics.
                count=data.get('history_count',1)
                if type(count) is not int or not 0<=count<=20:return 400,{'error':'請核對計薪單數'},None
                archive_candidate=dict(ride,details=dict(ride.get('details',{})))
                code=dispatch_airport(ride)
                if code:
                    airport_field='pickup' if ride['kind']=='arrival' else 'dropoff'
                    if not airport_code(archive_candidate['details'].get(airport_field)):archive_candidate['details'][airport_field]=AIRPORT_NAMES[code]
                history=archive_ride(ident,archive_candidate,now,count)
                until=min(ride['expires'],now+dt.timedelta(hours=24))
                show_thanks=bool(ride['viewer'] and now < until)
                fallback=self.retire_contact(ride,now)
                if now<ride['expires'] or self.passenger_line is None:fallback['line']=line
                if show_thanks:
                    if self.store is not None:self.store.complete(ident,ride['hash'],until,ride['viewer'],line,history=history,fallback=fallback)
                    self.completed[ride['hash']]=(ident,until,ride['viewer'],line)
                elif self.store is not None:
                    self.store.delete(ident,history=history,fallback=fallback)
                self.contact_fallbacks[ride['hash']]=fallback
                if self.store is None:self.history[ident]=history
                self.by_hash.pop(ride['hash'],None)
                del self.rides[ident]
                receipt='line_shared' if show_thanks and line else 'no_viewer' if line and not show_thanks else ''
                return 200, {'sharing':False,'receipt':receipt,'historical':True},None
            if command == 'pause':
                ride.update(active=False,latest=None,last_location=None,stream=None)
                return 200, {'sharing':False},None
            if ride['day'] != now.date().isoformat():
                return 409, {'error':'到行程當天才能分享位置'},None
            if command=='resume-location':
                tab=data.get('tab')
                if not (signed_in and isinstance(tab,str) and tab and ride.get('location_tab')==tab
                        and ride.get('location_driver')==ticket and ride['active'] and ride.get('stream')):
                    return 409, {'error':'請手動繼續更新位置'},None
                # Resume the existing stream without removing its last published location.
                return 200, {'sharing':True,'stream':ride['stream']},None
            if command == 'start':
                owner=ride.get('location_driver')
                if signed_in and owner and owner!=ticket and ride['active'] and ride['latest'] is not None:
                    return 409, {'error':'另一台裝置分享中'},None
                if any(r['active'] for i,r in self.rides.items() if i != ident):
                    return 409, {'error':'請先暫停另一單的位置分享'},None
                ride['active'],ride['latest'] = True,None
                ride['map_allowed'] = data.get('map_allowed') is True
                if not ride['map_allowed']:ride['last_location']=None
                ride['location_versions'] = []
                ride['stream'] = secrets.token_urlsafe(16)
                ride['location_driver']=ticket if signed_in else None
                tab=data.get('tab')
                ride['location_tab']=tab if signed_in and isinstance(tab,str) and re.fullmatch(r'[0-9a-f-]{36}',tab) else None
                return 200, {'sharing':True,'stream':ride['stream']},None
            if not ride['active'] or data.get('stream') != ride['stream']:
                return 409, {'error':'此單未開啟位置分享'},None
            lat,lon,acc = (data.get(k) for k in ('lat','lon','accuracy'))
            valid = lambda v: type(v) in (int,float) and math.isfinite(v)
            if not all(map(valid,(lat,lon,acc))) or not (-90 <= lat <= 90 and -180 <= lon <= 180 and 0 <= acc <= 5000):
                return 400, {'error':'定位資料無效或精度不足'},None
            # Only the last location; no route history or personal data is persisted.
            ride['latest'] = dict(lat=round(lat,5),lon=round(lon,5),accuracy=round(acc),received=now)
            if ride.get('map_allowed'):ride['last_location']=ride['latest']
            if ride.get('map_allowed'):
                anchor=ride.get('location_notice')
                if anchor is None:
                    ride['location_notice']={'at':now,'lat':round(lat,5),'lon':round(lon,5)}
            ride['location_versions'] = (ride.get('location_versions',[])+[now.isoformat()])[-12:]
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
        content_type=mime if mime and mime.startswith('image/') else (mime or 'application/json')+'; charset=utf-8'
        headers=HEADERS+[('Content-Type',content_type),('Content-Length',str(len(body)))]
        if status==200 and env.get('PATH_INFO')=='/google-marker-map.html':
            # Only this isolated, sandboxed document may contact the Maps JS SDK.
            # Parent application CSP remains strict for all scripts/connects.
            nonce=env['ep.map_nonce']
            map_csp=f"default-src 'none'; script-src 'nonce-{nonce}' 'strict-dynamic' https://maps.googleapis.com https://maps.gstatic.com 'unsafe-eval' blob:; style-src 'nonce-{nonce}' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob: https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com; connect-src https://*.googleapis.com https://*.gstatic.com https://*.google.com data: blob:; frame-src https://*.google.com; worker-src blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-scripts"
            headers=[(n, map_csp if n=='Content-Security-Policy' else 'SAMEORIGIN' if n=='X-Frame-Options' else 'strict-origin' if n=='Referrer-Policy' else v) for n,v in headers]
        # Safari may honor the document policy over the Google iframe policy.
        # Only the passenger HTML shell sends its origin, never the invite or path.
        if status==200 and mime=='text/html' and env.get('PATH_INFO') in ('/p','/p/'):
            headers=[(name,'strict-origin' if name=='Referrer-Policy' else val) for name,val in headers]
        if env.get('PATH_INFO')=='/pickup-ready' and env.get('REQUEST_METHOD')=='GET':
            headers.append(('Vary','Origin'))
            if env.get('HTTP_ORIGIN')==WAIT_ORIGIN:
                headers.append(('Access-Control-Allow-Origin',WAIT_ORIGIN))
        if status==303 and env.get('ep.ufirst_redirect'):
            headers.append(('Location',env['ep.ufirst_redirect']))
        if env.get('ep.set_cookie'):
            headers.append(('Set-Cookie',env['ep.set_cookie']))
        respond(f'{status} {STATUS[status]}',headers)
        return [body]

def create_app():
    key = os.environ.get('PICKUP_ADMIN_KEY','')
    if len(key) < 24:
        raise RuntimeError('PICKUP_ADMIN_KEY must be a random secret of at least 24 characters')
    dsn=os.getenv('PICKUP_DATABASE_URL','').strip()
    path=os.getenv('PICKUP_DB_PATH','').strip()
    store=RideStore(dsn=dsn or None,path=path or None) if dsn or path else None
    return Pickup(key,store=store)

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
