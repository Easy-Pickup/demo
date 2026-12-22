import csv,datetime as dt,io,unittest
from unittest.mock import patch
from server import choose_flight,csv_rows,TripFlightFeed,TW,driver_flight_labels
from flight_capacity import aircraft_type,capacity
DAY='2026-12-22'
def board():
    f=io.StringIO()
    keys=['航廈','方向','航空公司代碼','班次','機門','表訂日期','表訂時間','預計日期','預計時間','往來地點','備註','航班動態中文','機型','行李轉盤']
    w=csv.DictWriter(f,fieldnames=keys);w.writeheader()
    def row(code,num,time,gate,model,belt,peer='LAX',terminal='T2',remark=''):
        w.writerow(dict(zip(keys,[terminal,'A',code,num,gate,DAY,time,DAY,time,peer,remark,remark,model,belt])))
    row('BR','1','08:30','D1','B777-300ER','01')
    row('BR','88','10:00','D2','B777-300ER','07')
    row('AA','999','10:00','D2','','07') # same physical flight marketing number
    row('JX','5','10:30','D3','A330-900','07','NRT')
    row('BR','2','11:30','D4','A321-200','08')
    row('IT','8','10:15','A1','A320-200','02','NRT','T1')
    row('BR','99','10:30','D5','A321-200','08','HKG','T2','取消')
    return f.getvalue().encode()
class Capacity(unittest.TestCase):
    def test_codes_and_reference(self):
        for raw,expect in [('A321-271N','A321neo'),('A330-343','A330-300'),('B737-8MAX','B737 MAX 8'),
                           ('B77W','B777-300ER'),('359','A350-900'),('B78X','B787-10'),('-',''),('','')]:
            self.assertEqual(aircraft_type(raw),expect)
        self.assertEqual(capacity('A330-300','BR')['seat_min'],309)
        self.assertEqual(capacity('B777-300ER','BR')['seat_max'],353)
        self.assertEqual(capacity('A321neo','JX')['seat_min'],188)
        self.assertEqual(capacity('unrecognised'),{})
    def test_airport_model_and_dedup(self):
        rows=csv_rows(board())
        info=choose_flight(rows,'BR88',DAY)
        self.assertEqual(info['aircraft'],'B777-300ER')
        self.assertEqual(info['seat_min'],323)
        self.assertEqual(info['baggage_claim'],'07')
        self.assertEqual(info['arrival_window'],{'flight_count':2,'seats_known':2,'seat_min':620,'seat_max':650,'same_belt_count':2})
        code=choose_flight(rows,'AA999',DAY)
        self.assertEqual(code['aircraft'],'B777-300ER')
        self.assertEqual(code['seat_min'],323)
    def test_missing_model_no_total(self):
        rows=csv_rows(board())
        for r in rows:
            if r['AirlineID']=='JX':r['AcType']='-'
        info=choose_flight(rows,'BR88',DAY)
        self.assertEqual(info['arrival_window']['flight_count'],2)
        self.assertEqual(info['arrival_window']['seats_known'],1)
        self.assertNotIn('seat_min',info['arrival_window'])
    def test_missing_gate_no_board_count(self):
        rows=csv_rows(board())
        for r in rows:
            if r['AirlineID']=='JX':r['Gate']=''
        self.assertNotIn('arrival_window',choose_flight(rows,'BR88',DAY))
    def test_tdx_fields_without_window(self):
        rows=[{'ArrivalAirportID':'TPE','DepartureAirportID':'LAX','AirlineID':'BR','FlightNumber':'088',
               'ScheduleArrivalTime':DAY+'T10:00','Terminal':'2','AcType':'77W','BaggageClaim':'07'}]
        info=choose_flight(rows,'BR88',DAY)
        self.assertEqual(info['seat_min'],323);self.assertNotIn('arrival_window',info)
        self.assertEqual(driver_flight_labels(info,dt.datetime(2026,12,22,9,tzinfo=TW),'arrival')['aircraft'],'B777-300ER')
    def test_public_snapshot_reused_and_legacy_backfill(self):
        now=dt.datetime(2026,12,22,12,tzinfo=TW)
        with patch('server.fetch_airport_bytes',return_value=board()) as load:
            f=TripFlightFeed(lambda:now,background=False)
            f.tdx={'arrival':lambda *_:self.fail('unexpected TDX call')}
            # Cached prior arrival, not refreshed by TDX or altered status.
            key='flight:arrival:'+DAY+':BR88'
            old={'state':'available','remark':'已抵達','terminal':'2','other_end':'LAX','scheduled':DAY+'T10:00:00+08:00','estimated':DAY+'T10:00:00+08:00'}
            f.cache[key]={'result':old,'attempted_at':now.isoformat()}
            out=f('arrival','BR88',DAY)
            self.assertEqual(out['aircraft'],'B777-300ER');self.assertEqual(out['remark'],'已抵達')
            self.assertEqual(f('arrival','JX5',DAY)['seat_min'],297)
            for _ in range(3):f('arrival','BR88',DAY)
            self.assertEqual(load.call_count,1)
            self.assertNotIn('flight:meta',f.cache)
if __name__=='__main__':unittest.main()
