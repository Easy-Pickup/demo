"""Read-only import of user-selected U.first order detail links.
The opaque access token is used only during a single explicit request:
no third-party redirects, credentials, logs or page actions during import.
The driver may separately retain the original link on their active trip.
"""
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
import re
import urllib.parse
import urllib.request
import unicodedata

HOST='driver.canlead.com.tw'
PATH='/orderdetail.aspx'
MAX_LINKS=5
MAX_BYTES=256*1024
FIELDS=('服務項目','起點','終點','航班編號','預定時間','表訂時間','抵達時間','車型','乘客姓名','聯絡電話')
ALIASES={'乘客電話':'聯絡電話','乘客手機':'聯絡電話','手機':'聯絡電話','電話':'聯絡電話','聯絡人手機':'聯絡電話'}

def normalize_url(value):
    if not isinstance(value,str) or not 1<=len(value)<=2048 or any(c.isspace() for c in value):raise ValueError('invalid')
    try:
        u=urllib.parse.urlsplit(value)
        q=urllib.parse.parse_qs(u.query,strict_parsing=True)
    except (ValueError,TypeError):raise ValueError('invalid') from None
    if u.scheme!='https' or u.netloc.lower()!=HOST or u.path.lower()!=PATH or u.fragment or set(q)!={'tk'} or len(q['tk'])!=1:
        raise ValueError('invalid')
    token=q['tk'][0]
    if not re.fullmatch(r'[A-Za-z0-9_-]{8,1024}\.[A-Za-z0-9_-]{8,1024}\.[A-Za-z0-9_-]{8,1024}',token):
        raise ValueError('invalid')
    return 'https://'+HOST+PATH+'?tk='+token

def clean(value,limit=140):
    value=unicodedata.normalize('NFKC',' '.join(value.split()))
    if len(value)>limit or re.search(r'[\x00-\x1f\x7f]|https?://|(?:^|\b)tk=',value):raise ValueError('unsupported value')
    return value

def mobile_number(value):
    # Only a complete Taiwan mobile number, never a masked number or extension.
    value=unicodedata.normalize('NFKC',value).strip()
    if not re.fullmatch(r'[+\d() .-]+',value):return ''
    number=re.sub(r'[() .-]','',value)
    if re.fullmatch(r'\+8860?9[0-9]{8}',number):
        number='0'+number[-9:]
    return number if re.fullmatch(r'09[0-9]{8}',number) else ''


class DetailParser(HTMLParser):
    VOID={'area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'}
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.capture=None;self.stack=[];self.values={};self.pending='';self.skip=0;self.contact_links=set();self.name_contact_depth=0
    def handle_starttag(self,tag,attrs):
        attrs=dict(attrs)
        if tag in ('script','style'):
            self.skip+=1
        if self.skip:return
        if self.capture is not None:
            # U.first places the call link inside the passenger name content;
            # some variants use an explicit contact telephone field instead.
            # Never scan unrelated links (e.g. dispatch/office contact dialogs).
            scoped=self.capture[0]=='text-content' and self.pending in ('乘客姓名','聯絡電話')
            href=attrs.get('href') or ''
            is_tel=tag=='a' and href.lower().startswith('tel:')
            if scoped and is_tel:
                number=mobile_number(href[4:])
                if number:self.contact_links.add(number)
            if scoped and self.pending=='乘客姓名' and not self.name_contact_depth and (
                is_tel or 'tel-link' in (attrs.get('class') or '').split()):
                if tag not in self.VOID:self.name_contact_depth=len(self.stack)+1
            if tag=='br' and not self.name_contact_depth:self.capture[1].append(' ')
            if tag not in self.VOID:self.stack.append(tag)
            return
        classes=set(attrs.get('class','').split())
        if tag in ('div','span','label'):
            kind=next((c for c in ('text-title','text-content','text-address') if c in classes),'')
            if kind:
                self.capture=(kind,[]);self.stack=[tag]
    def handle_startendtag(self,tag,attrs):
        self.handle_starttag(tag,attrs)
        if tag not in self.VOID:self.handle_endtag(tag)
    def handle_endtag(self,tag):
        if tag in ('script','style') and self.skip:
            self.skip-=1;return
        if self.skip or self.capture is None or tag not in self.stack:return
        i=len(self.stack)-1-self.stack[::-1].index(tag);self.stack=self.stack[:i]
        if self.name_contact_depth>len(self.stack):self.name_contact_depth=0
        if self.stack:return
        kind,chunks=self.capture;self.capture=None
        text=''.join(chunks).strip()
        if kind=='text-title':
            label=unicodedata.normalize('NFKC',text).strip().rstrip(':：').strip()
            self.pending=ALIASES.get(label,label)
        elif kind=='text-content':
            if self.pending in FIELDS and self.pending not in self.values:
                self.values[self.pending]=clean(text,160)
            self.pending=''
        elif kind=='text-address':
            m=re.match(r'\s*(起點|終點)\s*[:：]\s*(.*)',text,re.S)
            if m and m.group(1) not in self.values:self.values[m.group(1)]=clean(m.group(2),120)
    def handle_data(self,data):
        if self.capture is not None and not self.skip and not self.name_contact_depth:self.capture[1].append(data)

def parse_detail(source):
    if not isinstance(source,str) or len(source)>MAX_BYTES:raise ValueError('unsupported document')
    parser=DetailParser();parser.feed(source);fields=parser.values
    if fields.get('服務項目')!='機場接送' or not fields.get('起點') or not fields.get('終點') or not (fields.get('預定時間') or fields.get('表訂時間')):
        raise ValueError('no order')
    # Prefer the scoped call link over masked visible text. Conflicting links
    # are intentionally left blank for the driver to verify manually.
    if len(parser.contact_links)==1:
        fields['聯絡電話']=next(iter(parser.contact_links))
    elif len(parser.contact_links)>1:
        fields.pop('聯絡電話',None)
    else:
        phone=mobile_number(fields.get('聯絡電話',''))
        if phone:fields['聯絡電話']=phone
        else:fields.pop('聯絡電話',None)
    # Never copy the source URL or token into the dispatch text.
    return '\n'.join(label+'\n'+fields.get(label,'') for label in FIELDS if label in fields)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        raise ValueError('redirect')

def fetch_order(url,opener=None):
    url=normalize_url(url)
    opener=opener or urllib.request.build_opener(NoRedirect())
    req=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0','Accept':'text/html','Cache-Control':'no-store'},method='GET')
    with opener.open(req,timeout=8) as res:
        if res.status!=200:raise ValueError('not available')
        if res.headers.get_content_type() not in ('text/html','application/xhtml+xml'):raise ValueError('not HTML')
        body=res.read(MAX_BYTES+1)
        if len(body)>MAX_BYTES:raise ValueError('too large')
        source=body.decode(res.headers.get_content_charset() or 'utf-8',errors='strict')
    return parse_detail(source)

def read_orders(values):
    if not isinstance(values,list) or not 1<=len(values)<=MAX_LINKS:raise ValueError('invalid count')
    # All URL syntax is checked before opening even one external request.
    urls=[normalize_url(url) for url in values]
    if len(set(urls))!=len(urls):raise ValueError('duplicate')
    def one(item):
        i,url=item
        try:return {'index':i,'text':fetch_order(url)}
        except Exception:return {'index':i,'error':'連結已失效或暫時無法讀取，請重新貼上或改貼派單文字。'}
    with ThreadPoolExecutor(max_workers=MAX_LINKS) as pool:
        return list(pool.map(one,enumerate(urls,1)))
