"""Private driver's address book, independent of passenger and trip data."""
import re,unicodedata
def normalize_plate(value):
    if not isinstance(value,str):raise ValueError('請填寫車牌號')
    plate=unicodedata.normalize('NFKC',value).strip().upper().replace(' ','')
    if not re.fullmatch(r'[A-Z0-9]{1,8}(?:-[A-Z0-9]{1,8})?',plate) or not 2<=len(plate.replace('-',''))<=10:
        raise ValueError('請核對車牌號')
    return plate,plate.replace('-','')
def normalize_contact(data):
    if not isinstance(data,dict) or set(data)!={'name','plate','phone'}:raise ValueError('欄位格式錯誤')
    plate,key=normalize_plate(data['plate'])
    name=data['name'];phone=data['phone']
    if not isinstance(name,str) or not isinstance(phone,str):raise ValueError('欄位格式錯誤')
    name=unicodedata.normalize('NFKC',name).strip()
    if len(name)>40 or re.search(r'[\x00-\x1f\x7f]',name):raise ValueError('姓名限 40 字')
    phone=unicodedata.normalize('NFKC',phone).strip()
    if phone:
        if not re.fullmatch(r'[+0-9() .-]+',phone):raise ValueError('請核對電話')
        phone=re.sub(r'[() .-]','',phone)
        if re.fullmatch(r'\+8860?9[0-9]{8}',phone):phone='0'+phone[-9:]
        if not re.fullmatch(r'\+?[0-9]{8,15}',phone):raise ValueError('請核對電話')
    return dict(name=name,plate=plate,plate_key=key,phone=phone)
