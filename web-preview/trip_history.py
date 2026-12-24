"""Driver-only payroll ledger. Retain redacted dispatches, never passenger secrets or GPS."""
import datetime as dt
import re
import unicodedata

KINDS=('arrival','departure','business')
CITIES=('臺北市','台北市','新北市','桃園市','新竹市','新竹縣','苗栗縣','臺中市','台中市','彰化縣','南投縣','雲林縣','嘉義市','嘉義縣','臺南市','台南市','高雄市','屏東縣','宜蘭縣','花蓮縣','臺東縣','台東縣','基隆市','澎湖縣','金門縣','連江縣')
AIRPORTS=('桃園機場','松山機場','台中機場','臺中機場','高雄機場','臺南機場','台南機場','花蓮機場','嘉義機場','臺東機場','台東機場','澎湖機場','金門機場','南竿機場','北竿機場','望安機場','七美機場','恆春機場','綠島機場','蘭嶼機場')
AIRPORT_ROUTE_ALIASES={
    '桃機':r'桃園(?:國際)?機場|桃機|TPE',
    '松山':r'(?:台北|臺北)?松山(?:國際)?機場|TSA',
    '臺中機場':r'(?:台中|臺中|清泉崗)(?:國際)?機場|RMQ',
    '高雄機場':r'(?:高雄|小港)(?:國際)?機場|KHH',
    '臺南機場':r'(?:台南|臺南)機場|TNN',
    '嘉義機場':r'嘉義機場|CYI','花蓮機場':r'花蓮機場|HUN',
    '臺東機場':r'(?:台東|臺東|豐年)機場|TTT','澎湖機場':r'(?:馬公|澎湖)機場|MZG',
    '金門機場':r'(?:金門|尚義)機場|KNH','南竿機場':r'南竿機場|LZN',
    '北竿機場':r'北竿機場|MFK','望安機場':r'望安機場|WOT','七美機場':r'七美機場|CMJ',
    '恆春機場':r'恆春機場|HCN','綠島機場':r'綠島機場|GNI','蘭嶼機場':r'蘭嶼機場|KYD'}
def airport_area(value):
    s=unicodedata.normalize('NFKC',str(value or '')).strip()
    for area,alias in AIRPORT_ROUTE_ALIASES.items():
        if re.search(r'(?:'+re.sub(r'\|([A-Z]{3})$',r'|(?<![A-Z0-9])\1(?![A-Z0-9])',alias)+r')',s,re.I):return area
    return ''

PHONE=re.compile(r'(?<![0-9])(?:\+886[- ]?0?|0)9(?:[ -]?[0-9]){8}(?![0-9])')
ID=re.compile(r'[A-Za-z0-9_-]{16,64}')
TIME=re.compile(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]')
DATE=re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}')
STAMP=re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]')
FLIGHT=re.compile(r'(?:[A-Z][A-Z0-9]|[0-9][A-Z])[0-9]{1,4}[A-Z]?')
def place(value):
    s=unicodedata.normalize('NFKC',str(value or ''))
    airport=airport_area(s)
    if airport:return {'桃機':'桃園機場','松山':'松山機場'}.get(airport,airport)
    for c in CITIES:
        if c in s:return c
    for county,districts in {'新竹縣':('竹北','竹東','新豐','寶山','湖口','新埔','關西','芎林','橫山','北埔','峨眉','尖石','五峰'), '新竹市':('香山',), '苗栗縣':('竹南','頭份','三義','後龍','通霄','苑裡','銅鑼','公館','苗栗'), '桃園市':('觀音','中壢','平鎮','八德','大溪','龜山','蘆竹','大園','楊梅','新屋','龍潭')}.items():
        if any(s==d or re.search(re.escape(d)+r'(?:市|區|鎮|鄉)',s) for d in districts):return county
    return ''

# Only named public districts / airports; no street, door number or raw GPS.
DISTRICTS=('竹北','竹東','竹南','頭份','新豐','湖口','新埔','關西','寶山','芎林','橫山','北埔','峨眉','尖石','五峰','香山','觀音','中壢','平鎮','八德','大溪','龜山','蘆竹','大園','楊梅','新屋','龍潭','復興','板橋','三重','新莊','新店','土城','樹林','林口','淡水','汐止','永和','中和','五股','泰山','鶯歌','三峽','八里','蘆洲','松山','內湖','南港','北投','士林','信義','大安','文山','萬華','大同','中山','中正','西屯','北屯','南屯','太平','大里','豐原','清水','沙鹿','梧棲','大雅','潭子','烏日','霧峰','后里','東勢','大甲','彰化','員林','鹿港','和美','草屯','埔里','斗六','虎尾','新營','善化','新市','永康','安平','左營','鼓山','鳳山','小港','前鎮','岡山','楠梓','三民','屏東','潮州','羅東','頭城','礁溪','花蓮','吉安','臺東','台東','苗栗','銅鑼','公館','苑裡','通霄','後龍')
def route_area(value,kind):
    s=re.sub(r'\s+\*+$','',unicodedata.normalize('NFKC',str(value or '')).strip())
    if kind=='business':
        for city in CITIES:
            if city in s:return city
        value=place(s)
        airport_cities={'桃園機場':'桃園市','松山機場':'台北市','台中機場':'台中市','臺中機場':'臺中市','高雄機場':'高雄市','臺南機場':'臺南市','台南機場':'台南市','花蓮機場':'花蓮縣'}
        return airport_cities.get(value,value)
    airport=airport_area(s)
    if airport:return airport
    if s=='機場':return s
    # Prefer explicit administrative district, not a similarly named street.
    for d in DISTRICTS:
        if s==d or re.search(re.escape(d)+r'(?:市|區|鎮|鄉)',s):return d
    if s in ('新竹','臺北','台北','臺中','台中','桃園','高雄','臺南','台南','基隆','嘉義','宜蘭','花蓮','彰化','南投','雲林','屏東','苗栗'):return s
    return place(s)

# Only use explicitly labeled endpoints or a date-led airport header.
PICKUP_LABELS=('起點','上車地點','上車地址','上車航廈','接車地點')
DROPOFF_LABELS=('終點','下車地點','下車地址','下車航廈','送達地點')
ENDPOINT_LABELS=PICKUP_LABELS+DROPOFF_LABELS
def original_endpoints(raw,kind):
    candidates={'pickup':set(),'dropoff':set()}
    airport_side='pickup' if kind=='arrival' else 'dropoff' if kind=='departure' else ''
    pending=''
    lines=[unicodedata.normalize('NFKC',line).strip() for line in str(raw or '').splitlines()]
    for rawline in lines:
        if not rawline:continue
        m=re.match(r'^('+ '|'.join(ENDPOINT_LABELS)+r')\s*(?::\s*(.*))?$',rawline)
        if m:
            pending='pickup' if m.group(1) in PICKUP_LABELS else 'dropoff'
            if not m.group(2):continue
            text=m.group(2)
        elif pending:
            # Never consume a new colon-labeled field as an address.
            if re.match(r'^[^:]{1,16}:',rawline):pending='';continue
            text=rawline
        else:
            if airport_side and re.match(r'^(?:20\d{2}[年/.-])?\d{1,2}[月/.-]\d{1,2}',rawline):
                area=airport_area(rawline)
                if area:candidates[airport_side].add(area)
            elif airport_side:
                for area,alias in AIRPORT_ROUTE_ALIASES.items():
                    if re.fullmatch(r'(?:'+alias+r')(?:\s*(?:第?[一二12]航[廈厦]|T[12]))?(?:\s*\([^)]{1,20}\))?(?:\s+\*+)?',rawline,re.I):
                        candidates[airport_side].add(area)
            continue
        side=pending;pending=''
        area=airport_area(text) if side==airport_side else route_area(text,kind)
        if area:candidates[side].add(area)
    return {side:next(iter(values)) if len(values)==1 else '' for side,values in candidates.items()}

def recover_history_areas(record,details=None,airport=''):
    # No network lookup at archive or history display time. Preserve direction and user edits.
    kind=record.get('kind','')
    details=details or {}
    airport_side='pickup' if kind=='arrival' else 'dropoff' if kind=='departure' else ''
    source=original_endpoints(record.get('original',''),kind)
    result={}
    for side in ('pickup','dropoff'):
        saved=route_area(record.get(side+'_city',''),kind)
        if saved and saved!='機場':
            result[side+'_city']=saved;continue
        if side==airport_side:
            inferred=airport_area(details.get(side,'')) or airport_area(airport) or source[side]
            result[side+'_city']=inferred or '機場'
        else:
            result[side+'_city']=route_area(details.get(side,''),kind) or source[side] or saved
    return result

def masked_phone(value):
    number=re.sub(r'[^0-9]','',value)
    if number.startswith('886'):number='0'+number[3:].lstrip('0')
    return number[:3]+'*******' if len(number)==10 and number.startswith('09') else '**********'

def masked_name(value):
    s=unicodedata.normalize('NFKC',str(value or '')).strip()
    # Preserve outer characters only for short, explicit CJK names.
    if re.fullmatch(r'[\u3400-\u9fff]{2,4}',s):
        return s[0]+'*'+(s[-1] if len(s)>2 else '')
    if re.fullmatch(r'[\u3400-\u9fff]\*+[\u3400-\u9fff]?',s):return s
    return '***'

def redact_dispatch(raw, details=None):
    """Preserve useful labels, time, flight, cities and masked contact; redact all other free text."""
    details=details or {}
    name=str(details.get('rider_name') or '')
    output=[]; pending=''
    labels=('服務項目','航班編號','預定時間','表訂時間','抵達時間','車型','乘客姓名','貴賓姓名','乘客電話','聯絡電話','聯絡人','電話','手機','停靠地點')+ENDPOINT_LABELS
    for line in str(raw or '').splitlines():
        s=unicodedata.normalize('NFKC',line).strip()
        if not s or re.fullmatch(r'[=\-—_* ]+',s):output.append(s);continue
        if len(s)>6000:continue
        lab=next((l for l in labels if s==l or s.startswith(l+':')),None)
        if lab:
            tail=s[len(lab):].lstrip(': ')
            output.append(lab+(':' if tail else ''))
            pending=lab
            if not tail:continue
            s=tail
        if pending in ENDPOINT_LABELS+('停靠地點',):
            area=place(s) or route_area(s,'arrival')
            output.append((area+' ' if area else '')+'***');pending='';continue
        if pending in ('乘客姓名','貴賓姓名','聯絡人'):
            # A combined name/phone line: never retain the raw tail.
            phone=PHONE.search(s)
            n=s[:phone.start()].strip() if phone else s
            output.append(masked_name(n)+(' '+masked_phone(phone.group()) if phone else ''));pending='';continue
        if pending in ('乘客電話','聯絡電話','電話','手機'):
            phone=PHONE.search(s)
            output.append(masked_phone(phone.group()) if phone else (s if re.fullmatch(r'09[0-9]\*{3,10}',s) else '**********'))
            pending='';continue
        if pending=='航班編號' and FLIGHT.fullmatch(s.upper()):
            output.append(s.upper());pending='';continue
        if pending in ('預定時間','表訂時間','抵達時間') and re.fullmatch(r'[0-9/:\s()-]{3,30}(?:[一二三四五六日]\)?\s*[0-9:]+)?',s):
            output.append(s);pending='';continue
        if pending=='服務項目' and s in ('機場接送','接機','送機','商務接送'):
            output.append(s);pending='';continue
        pending=''
        # Free-form dispatch heading retains only well-defined date, time, category,
        # flight designator and airport. Never copy the remainder of a line.
        date=re.match(r'^(?:20[0-9]{2}[/\-])?[0-9]{1,2}[/\-][0-9]{1,2}(?![0-9])',s)
        time=re.search(r'(?<![0-9])(?:[01]?[0-9]|2[0-3]):[0-5][0-9](?![0-9])',s)
        kind=next((k for k in ('商務接送','送機','接機') if k in s),'')
        if date:
            flight=next((t for t in re.findall(r'(?<![A-Z0-9])(?:[A-Z][A-Z0-9]|[0-9][A-Z])[0-9]{1,4}[A-Z]?(?![A-Z0-9])',s.upper())), '')
            output.append(' '.join(x for x in (date.group(),time.group() if time else '',kind,flight,place(s),'***') if x));continue
        if re.fullmatch(r'(?:收|代收)\s*[0-9]{1,7}\s*元(?:[，, ]*附收據)?',s):
            output.append(s);continue
        if s in ('來來簽單','不指定','機場接送'):output.append(s);continue
        phones=[masked_phone(m.group()) for m in PHONE.finditer(s)]
        if not phones:phones=re.findall(r'(?<![0-9])09[0-9]\*{3,10}(?![0-9])',s)
        n=masked_name(name) if name and name in s else ''
        if not n and re.fullmatch(r'[\u3400-\u9fff]\*+[\u3400-\u9fff]?',s):n=s
        loc=place(s)
        output.append(' '.join(x for x in (n,loc,'***',*phones) if x))
    return '\n'.join(output)[:6000]

def valid_date(value):
    if not isinstance(value,str) or not DATE.fullmatch(value):raise ValueError('日期格式錯誤')
    dt.date.fromisoformat(value);return value

def valid_stamp(value):
    if value=='':return ''
    if not isinstance(value,str) or not STAMP.fullmatch(value):raise ValueError('日期時間格式錯誤')
    dt.datetime.fromisoformat(value);return value

def normalized(record):
    if not isinstance(record,dict):raise ValueError('資料格式錯誤')
    ident=record.get('id','')
    if not isinstance(ident,str) or not ID.fullmatch(ident):raise ValueError('紀錄識別碼錯誤')
    day=valid_date(record.get('day'))
    kind=record.get('kind')
    if kind not in KINDS:raise ValueError('行程類型錯誤')
    t=record.get('dispatch_time','')
    if not isinstance(t,str) or t and not TIME.fullmatch(t):raise ValueError('派單時間錯誤')
    f=record.get('flight','')
    if not isinstance(f,str) or f and not FLIGHT.fullmatch(f):raise ValueError('航班格式錯誤')
    start=valid_stamp(record.get('start_at',''));end=valid_stamp(record.get('end_at',''))
    if start and end and end<start:raise ValueError('結束時間不能早於開始')
    pay=record.get('pay','')
    if not isinstance(pay,str) or pay and not re.fullmatch(r'[0-9]{1,7}',pay):raise ValueError('薪資限非負整數元')
    count=record.get('count',1)
    if type(count) is not int or not 0<=count<=20:raise ValueError('計薪單數限 0 至 20')
    raw=record.get('original','')
    if not isinstance(raw,str) or len(raw)>6000:raise ValueError('原始派單過長')
    revision=record.get('revision',1)
    if type(revision) is not int or revision<1:raise ValueError('版本錯誤')
    return dict(id=ident,day=day,kind=kind,dispatch_time=t,flight=f,
                start_at=start,end_at=end,pay=pay,count=count,pickup_city=route_area(record.get('pickup_city',''),kind),
                dropoff_city=route_area(record.get('dropoff_city',''),kind),original=raw,revision=revision)

def archive_ride(ident,ride,now,count=1):
    d=ride.get('details',{})
    return normalized(dict(id=ident,day=ride['day'],kind=ride['kind'],dispatch_time=ride.get('dispatch_time',''),
        flight=ride.get('flight',''),start_at=ride.get('work_start_at',''),end_at=now.strftime('%Y-%m-%dT%H:%M'),
        **recover_history_areas({'kind':ride['kind'],'original':ride.get('dispatch_original','')},d,ride.get('airport','')),
        original=redact_dispatch(ride.get('dispatch_original',''),d),count=count))

def summarize(rows):
    counts={k:0 for k in KINDS};pay=0;unpaid=0;incomplete=0;days={}
    for r in rows:
        counts[r['kind']]+=r['count']
        if not r['count']:continue
        if r['pay']!='':pay+=int(r['pay'])
        else:unpaid+=1
        if r['start_at'] and r['end_at']:
            a=dt.datetime.fromisoformat(r['start_at']);b=dt.datetime.fromisoformat(r['end_at'])
            pair=days.setdefault(r['day'],[a,b]);pair[0]=min(pair[0],a);pair[1]=max(pair[1],b)
        else:incomplete+=1
    # Merge daily time spans so splitting business orders does not double count.
    merged=[]
    for a,b in sorted(days.values()):
        if merged and a<=merged[-1][1]:merged[-1][1]=max(b,merged[-1][1])
        else:merged.append([a,b])
    return dict(counts=counts,pay=pay,unpaid=unpaid,incomplete=incomplete,minutes=sum(int((b-a).total_seconds()//60) for a,b in merged))
