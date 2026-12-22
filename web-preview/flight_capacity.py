"""Flight capacity references only; no passenger manifests, API requests, or waiting-time guesses."""
import re
import unicodedata

# Manufacturer typical cabin layouts, not actual seats/passengers. Sources:
# Airbus FY2025 catalogue: https://www.airbus.com/sites/default/files/2026-02/airbus_se_report_of_the_board_of_directors_fy_2025.pdf
# Boeing: https://www.boeing.com/Commercial/787 ; https://www.boeing.com/Commercial/737ng
# https://www.boeing.com/commercial/737max ; Boeing typical 777 3-class:
# https://www.boeing.com/content/dam/boeing/boeingdotcom/company/about_bca/startup/pdf/historical/777_passenger.pdf
TYPICAL={
    'A319':(110,140),'A320':(140,170),'A321':(170,210),'A320neo':(150,180),'A321neo':(180,220),
    'A330-200':(210,250),'A330-300':(250,290),'A330-800':(220,260),'A330-900':(260,300),
    'A350-900':(300,350),'A350-1000':(350,410),'A380-800':(400,550),
    'B737-700':(125,145),'B737-800':(160,180),'B737-900':(175,195),
    'B737 MAX 7':(135,160),'B737 MAX 8':(160,180),'B737 MAX 9':(175,195),'B737 MAX 10':(185,210),
    'B787-8':(200,275),'B787-9':(250,325),'B787-10':(300,375),
    'B777-200':(305,305),'B777-200ER':(301,301),'B777-200LR':(301,301),
    'B777-300':(368,368),'B777-300ER':(365,365)}
# Airline-specific layouts only when supported by published fleet/cabin specs.
# BR official fleet pages: https://www.evaair.com/zh-tw/fly-prepare/our-fleets/passenger-airplanes/
# JX official fleet announcements: /2019/news-20191002-2, /2022/20220218, /2022/20221028
# IT https://www.tigerairtw.com/en-US/about-tigerair/about-us
# 5J Airbus release 2021-11: https://www.airbus.com/en/newsroom/press-releases/2021-11-cebu-pacific-receives-first-a330neo
# 7C https://www.jejuair.net/zh-tw/about/corp/page.do ; TR https://cdn.flyscoot.com/prod/docs/default-source/doc-agents/sales_guide.pdf
AIRLINE={
    ('BR','A321'):(184,184),('BR','A330-300'):(309,309),('BR','B777-300ER'):(323,353),
    ('BR','B787-10'):(342,342),
    ('JX','A321neo'):(188,188),('JX','A330-900'):(297,297),('JX','A350-900'):(306,306),
    ('IT','A320'):(180,180),('IT','A320neo'):(180,180),
    ('5J','A330-900'):(459,459),('7C','B737-800'):(174,189),('7C','B737 MAX 8'):(174,189),
    ('TR','B787-8'):(329,335),('TR','B787-9'):(375,375),
}
ALIASES={
    '319':'A319','320':'A320','321':'A321','32N':'A320neo','A20N':'A320neo','32Q':'A321neo','A21N':'A321neo',
    '332':'A330-200','A332':'A330-200','333':'A330-300','A333':'A330-300','338':'A330-800','A338':'A330-800',
    '339':'A330-900','A339':'A330-900','359':'A350-900','A359':'A350-900','351':'A350-1000','A35K':'A350-1000',
    '388':'A380-800','A388':'A380-800','73G':'B737-700','B737':'B737','738':'B737-800','B738':'B737-800',
    '739':'B737-900','B739':'B737-900','7M7':'B737 MAX 7','B37M':'B737 MAX 7','7M8':'B737 MAX 8','B38M':'B737 MAX 8',
    '7M9':'B737 MAX 9','B39M':'B737 MAX 9','7MJ':'B737 MAX 10','B3XM':'B737 MAX 10',
    '788':'B787-8','B788':'B787-8','789':'B787-9','B789':'B787-9','781':'B787-10','B78X':'B787-10',
    '772':'B777-200','B772':'B777-200','77E':'B777-200ER','77L':'B777-200LR','B77L':'B777-200LR',
    '773':'B777-300','B773':'B777-300','77W':'B777-300ER','B77W':'B777-300ER',
}
def aircraft_type(value):
    if not isinstance(value,str):return ''
    v=re.sub(r'[\s-]+','',unicodedata.normalize('NFKC',value).upper())
    if v in ('','N/A','NA','NONE','UNKNOWN','NULL'):return ''
    if v in ALIASES:return ALIASES[v]
    for model in TYPICAL:
        if re.sub(r'[\s-]+','',model.upper())==v:return model
    if re.fullmatch(r'A32[01](?:\d{3}[NX]{1,2}|NEO)',v):return 'A320neo' if v.startswith('A320') else 'A321neo'
    if re.fullmatch(r'A31[9]\d{3}',v):return 'A319'
    if re.fullmatch(r'A32[01]\d{3}',v):return v[:4]
    if re.fullmatch(r'A33[013](?:\d{2})?',v):return 'A330-300' if v.startswith('A333') else ''
    if re.fullmatch(r'A330[239]\d{2}',v):return 'A330-'+v[4]+'00'
    if re.fullmatch(r'A3509\d{2}',v):return 'A350-900'
    if re.fullmatch(r'A35010\d{2}',v):return 'A350-1000'
    if re.fullmatch(r'A3808\d{2}',v):return 'A380-800'
    if re.fullmatch(r'(?:B)?737MAX[789]|(?:B)?737[789]MAX',v):return 'B737 MAX '+next(c for c in v[-4:] if c.isdigit())
    if v in ('737MAX10','B737MAX10','B73710MAX'):return 'B737 MAX 10'
    # Keep an unrecognised but non-placeholder aircraft label, without estimating capacity.
    return str(value).strip()[:24] if re.fullmatch(r'[A-Z0-9][A-Z0-9 /-]{1,23}',str(value).strip().upper()) else ''
def model_for(row):
    return aircraft_type(row.get('AcType') or '') or aircraft_type(row.get('AircraftType') or '')
def capacity(model,airline=''):
    if not model:return {}
    specific=AIRLINE.get((str(airline).strip().upper(),model))
    bounds=specific or TYPICAL.get(model)
    if not bounds:return {}
    return {'seat_min':bounds[0],'seat_max':bounds[1],'seat_basis':'airline' if specific else 'typical'}
