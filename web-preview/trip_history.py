"""Driver-only payroll ledger. Retain redacted dispatches, never passenger secrets or GPS."""
import datetime as dt
import re
import unicodedata

KINDS=('arrival','departure','business')
CITIES=('臺北市','台北市','新北市','桃園市','新竹市','新竹縣','苗栗縣','臺中市','台中市','彰化縣','南投縣','雲林縣','嘉義市','嘉義縣','臺南市','台南市','高雄市','屏東縣','宜蘭縣','花蓮縣','臺東縣','台東縣','基隆市','澎湖縣','金門縣','連江縣')
AIRPORTS=('桃園機場','松山機場','台中機場','臺中機場','高雄機場','臺南機場','台南機場','花蓮機場')
PHONE=re.compile(r'(?<![0-9])(?:\+886[- ]?0?|0)9(?:[ -]?[0-9]){8}(?![0-9])')
ID=re.compile(r'[A-Za-z0-9_-]{16,64}')
TIME=re.compile(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]')
DATE=re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}')
STAMP=re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]')
FLIGHT=re.compile(r'(?:[A-Z][A-Z0-9]|[0-9][A-Z])[0-9]{1,4}[A-Z]?')
def place(value):
    s=unicodedata.normalize('NFKC',str(value or ''))
    for a in AIRPORTS:
        if a in s:return a
    if '桃機' in s:return '桃園機場'
    for c in CITIES:
        if c in s:return c
    if '竹北' in s or '竹東' in s or '新豐' in s or '寶山' in s:return '新竹縣'
    if '香山' in s:return '新竹市'
    return ''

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
    labels=('服務項目','起點','終點','航班編號','預定時間','表訂時間','抵達時間','車型','乘客姓名','乘客電話','聯絡電話','聯絡人','電話','手機','上車地點','下車地點','停靠地點')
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
        if pending in ('起點','終點','上車地點','下車地點','停靠地點'):
            output.append((place(s)+' ' if place(s) else '')+'***');pending='';continue
        if pending in ('乘客姓名','聯絡人'):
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
                start_at=start,end_at=end,pay=pay,count=count,pickup_city=place(record.get('pickup_city','')),
                dropoff_city=place(record.get('dropoff_city','')),original=raw,revision=revision)

def archive_ride(ident,ride,now,count=1):
    d=ride.get('details',{})
    return normalized(dict(id=ident,day=ride['day'],kind=ride['kind'],dispatch_time=ride.get('dispatch_time',''),
        flight=ride.get('flight',''),start_at=ride.get('work_start_at',''),end_at=now.strftime('%Y-%m-%dT%H:%M'),
        pickup_city=place(d.get('pickup')),dropoff_city=place(d.get('dropoff')),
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
