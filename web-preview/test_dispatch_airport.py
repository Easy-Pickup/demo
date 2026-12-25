import datetime as dt,io,json,unittest,urllib.parse
from server import TripFlightFeed,TDXFeed,choose_flight,Pickup,TW,dispatch_airport,dispatch_payment_note
DAY='2026-12-24'
class Airport(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime(2026,12,23,18,tzinfo=TW);self.calls=[];self.landed=False;self.available=True
    def loader(self,kind,f,day,airport='TPE'):
        self.calls.append((kind,f,day,airport))
        if not self.available:return {'state':'not_found'}
        return dict(state='available',airport=airport,scheduled=DAY+'T13:10:00+08:00',estimated=DAY+'T13:10:00+08:00',remark='已抵達' if self.landed else '',actual=DAY+'T13:25:00+08:00' if self.landed else None)
    def test_tsa_same_day_and_budget(self):
        feed=TripFlightFeed(lambda:self.now,loader=self.loader,background=False)
        for _ in range(20):self.assertEqual(feed('arrival','B7501',DAY,'13:10',airport='TSA')['state'],'not_available_today')
        self.assertEqual(self.calls,[])
        self.now=dt.datetime(2026,12,24,8,tzinfo=TW)
        self.assertEqual(feed('arrival','B7501',DAY,'13:10',airport='TSA')['state'],'available')
        for _ in range(100):feed('arrival','B7501',DAY,'13:10',airport='TSA')
        self.assertEqual(len(self.calls),1)
        self.now=self.now.replace(hour=13,minute=9);feed('arrival','B7501',DAY,'13:10',airport='TSA');self.assertEqual(len(self.calls),1)
        self.now=self.now.replace(minute=10);feed('arrival','B7501',DAY,'13:10',airport='TSA');self.assertEqual(len(self.calls),2)
        self.now+=dt.timedelta(minutes=14);feed('arrival','B7501',DAY,'13:10',airport='TSA');self.assertEqual(len(self.calls),2)
        self.now+=dt.timedelta(minutes=1);self.landed=True;feed('arrival','B7501',DAY,'13:10',airport='TSA')
        self.assertEqual(len(self.calls),3)
        self.now+=dt.timedelta(hours=3);feed('arrival','B7501',DAY,'13:10',airport='TSA');self.assertEqual(len(self.calls),3)
        self.assertTrue(all(x[-1]=='TSA' for x in self.calls))
        feed('arrival','B7501',DAY,'13:10',airport='TPE');self.assertEqual(len(self.calls),4)
    def test_no_data_retries_slowly_then_arrival_window(self):
        self.available=False;self.now=dt.datetime(2026,12,24,12,0,tzinfo=TW)
        f=TripFlightFeed(lambda:self.now,loader=self.loader,background=False)
        f('arrival','B7501',DAY,'13:10',airport='TSA')
        self.now+=dt.timedelta(minutes=15);f('arrival','B7501',DAY,'13:10',airport='TSA');self.assertEqual(len(self.calls),1)
        self.now+=dt.timedelta(minutes=45);f('arrival','B7501',DAY,'13:10',airport='TSA');self.assertEqual(len(self.calls),2)
        self.now=self.now.replace(minute=15);f('arrival','B7501',DAY,'13:10',airport='TSA');self.assertEqual(len(self.calls),3)
    def test_departure_success_once(self):
        self.now=dt.datetime(2026,12,24,8,tzinfo=TW);f=TripFlightFeed(lambda:self.now,loader=self.loader,background=False)
        f('departure','B7501',DAY,'08:00',airport='TSA')
        self.now+=dt.timedelta(hours=8);f('departure','B7501',DAY,'08:00',airport='TSA');self.assertEqual(len(self.calls),1)
    def test_filtered_tdx_airport_and_matching(self):
        reqs=[]
        ts={'AirlineID':'B7','FlightNumber':'501','ArrivalAirportID':'TSA','DepartureAirportID':'KNH','ScheduleArrivalTime':DAY+'T13:10:00+08:00','ArrivalRemark':'未起飛'}
        tp=dict(ts,ArrivalAirportID='TPE')
        def opener(req,timeout):
            reqs.append(req)
            return io.BytesIO(json.dumps({'access_token':'fixture-0123456789-token-ok','expires_in':300} if len(reqs)==1 else [ts,tp]).encode())
        f=TDXFeed('fake','fake',opener)
        rows=f('B7501',airport='TSA')
        self.assertEqual(len(rows),1);self.assertEqual(rows[0]['ArrivalAirportID'],'TSA')
        self.assertIn('/Arrival/TSA',reqs[1].full_url)
        self.assertIn("AirlineID eq 'B7'",urllib.parse.parse_qs(urllib.parse.urlsplit(reqs[1].full_url).query)['$filter'][0])
        self.assertEqual(choose_flight([ts,tp],'B7501',DAY,'arrival','TSA')['airport'],'TSA')
    def test_old_record_and_other_airports(self):
        legacy={'kind':'arrival','flight':'B7501','day':DAY,'details':{},'dispatch_original':'12/24 松山機場 B7501—13:10)接機\n測試'}
        self.assertEqual(dispatch_airport(legacy),'TSA')
        self.assertEqual(dispatch_airport({'kind':'arrival','airport':'TSA'}),'TSA')
        self.assertEqual(dispatch_airport({'kind':'departure','details':{'dropoff':'高雄小港機場'}}),'KHH')
        app=Pickup('mock-test-only-secret-20261223',lambda:self.now)
        self.assertEqual(app.ride_flight(legacy)['state'],'not_available_today')
        self.now=dt.datetime(2026,12,24,8,tzinfo=TW)
        app.trip_flights=TripFlightFeed(lambda:self.now,loader=self.loader,background=False)
        self.assertEqual(app.ride_flight(legacy)['airport'],'TSA')
        self.assertEqual(self.calls[-1][-1],'TSA')
    def test_explicit_payment_override(self):
        from server import dispatch_fields, driver_display_details
        r={'dispatch_original':'收1200元，附收據'}
        self.assertEqual(driver_display_details(r)['payment_amount'],'1200')
        self.assertEqual(dispatch_payment_note(dict(r,details={'payment_amount':'1500'})),'收 1500 元，附收據')
        self.assertEqual(dispatch_payment_note(dict(r,details={'payment_amount':''})),'')
        self.assertEqual(dispatch_payment_note({'details':{'payment_amount':'500'}}),'收 500 元')
        for invalid in ['0','-1','1.3','1000000','abc']:
            self.assertIsNone(dispatch_fields({'payment_amount':invalid}))
        self.assertEqual(dispatch_fields({'payment_amount':''}),{'payment_amount':''})

    def test_driver_payment_label(self):
        self.assertEqual(dispatch_payment_note({'dispatch_original':'測試\n收1200元，附收據'}),'收 1200 元，附收據')
        self.assertEqual(dispatch_payment_note({'dispatch_original':'電話 0900123456\n已收1200元'}),'')
        self.assertEqual(dispatch_payment_note({'dispatch_original':'不收1200元\n來來簽單'}),'')
        self.assertEqual(dispatch_payment_note({'kind':'business','dispatch_original':'上車地點甲\n上車地點乙\n收1200元，附收據'}),'核對收款（共用派單）')
if __name__=='__main__':unittest.main()
