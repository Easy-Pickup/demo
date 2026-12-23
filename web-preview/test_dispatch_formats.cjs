const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'ui.js'),'utf8').split('if (document.body.dataset.role')[0];
const c=vm.createContext({URL,URLSearchParams,console});vm.runInContext(code,c);
const date='2026-12-24',today='2026-12-23';
const service=(flight,time,scheduled,t,address,name,originAirport=false)=>['服務項目','機場接送','起點：',originAirport?'桃園機場 第'+t+'航廈':address,'終點：',originAirport?address:'桃園機場 第'+t+'航廈','航班編號',flight,'預定時間',date+'(四) '+time,'表訂時間',date+'(四) '+scheduled,'抵達時間','車型','不指定','乘客姓名',name].join('\n');
const a=service('CI791','05:00','08:15','1','測試路1號','甲*維');
const b=service('CZ3096','16:00','19:10','2','測試路2號','乙*安');
const legacy=['12/24（10:30）送機','桃園機場第二航廈','','測試科技','甲先生0900-123-456','上車地點：','測試酒店','','收1200元，附收據'].join('\n');
const rows=c.parseDispatch(a+'\n\n'+b,today).rows;
assert.equal(rows.length,2);
assert.deepEqual(Array.from(rows,r=>[r.flight,r.time,r.flight_day,r.scheduled_time,r.rider_name,r.pickup,r.dropoff,r.eligible]),[
['CI791','05:00',date,'08:15','甲*維','測試路1號','桃園機場 第1航廈',true],
['CZ3096','16:00',date,'19:10','乙*安','測試路2號','桃園機場 第2航廈',true]]);
assert(!rows[0].rawOrder.includes('CZ3096'));assert(!rows[1].rawOrder.includes('CI791'));
const r=c.parseDispatch(legacy,today).rows[0];assert.equal(r.eligible,true);assert.equal(r.time,'10:30');assert.equal(r.flight,'');assert.equal(r.rider_name,'甲先生');assert.equal(r.dropoff,'桃園機場第二航廈');assert.equal(r.pickup,'測試酒店');assert.equal(c.dispatchPhones(r.rawOrder)[0],'0900123456');
assert.equal(c.parseDispatch(a+'\n\n'+legacy,today).rows.length,2);
let ar=c.parseDispatch(service('CI791','05:00','08:15','1','測試路1號','甲*維',true),today).rows[0];assert.equal(ar.type,'接機');assert.equal(ar.time,'08:15');
let next=c.parseDispatch(a.replace('2026-12-24(四) 08:15','2026-12-25(五) 00:15'),today).rows[0];assert.equal(next.flight_day,'2026-12-25');assert.equal(next.eligible,true);
assert.equal(c.parseDispatch('12/24 10:30 接機\n桃機第二航廈',today).rows[0].eligible,false);
assert.equal(c.parseDispatch(a.replace('CI791','BAD'),today).rows[0].eligible,false);
assert.equal(c.parseDispatch(a.replace('2026-12-24(四) 05:00','2026-12-30(三) 05:00'),today).rows[0].eligible,false);
assert(c.smsDraft({...r,kind:'departure',day:date,dispatchTime:r.time},'https://example.test').includes('12/24 10:30'));
assert(!c.smsDraft({...r,kind:'departure',day:date,dispatchTime:r.time},'').includes('班機'));
console.log('PASS: 2 structured orders, separate source, missing flight, header time, terminal, contact/name, mixed, arrival, next-day flight, invalid fields, SMS');
const tsa=c.parseDispatch('12/24 松山機場  B7501—13:10)接機\n測試公司\n甲先生0900-123-456\n下車地點\n測試路315號\n來來簽單',today).rows[0];
assert.equal(tsa.flight,'B7501');assert.equal(tsa.time,'13:10');assert.equal(tsa.pickup,'松山機場');assert.equal(tsa.dropoff,'測試路315號');assert(tsa.eligible);
assert.equal(c.flightLine('T1','',false,'TSA'),'松山機場');
const tsa2=c.parseDispatch(service('B7501','13:10','13:10','1','測試路1號','甲*維',true).replace('桃園機場 第1航廈','台北松山機場'),today).rows[0];assert.equal(tsa2.type,'接機');
console.log('PASS: Songshan legacy and structured trips, no false Taoyuan label');

const timeline=[{kind:'arrival',day:date,flight_time:{type:'estimated',at:'2026-12-24T06:20:00+08:00'}},{kind:'departure',day:date,flight_time:{type:'scheduled',at:'2026-12-24T19:10:00+08:00'}},{kind:'arrival',day:date},{kind:'arrival',day:date,flight_time:{type:'estimated',at:'2026-12-24T16:30:00+08:00'}}].map((r,i)=>c.tripTimeline(r,['09:00','10:30','13:10','08:00'][i])).sort((a,b)=>a.sort.localeCompare(b.sort));
assert.deepEqual(Array.from(timeline,t=>t.time),['06:20','10:30','13:10','16:30']);
assert.equal(c.tripTimeline({kind:'arrival',day:date,flight_time:{type:'estimated',at:'2026-12-25T00:05:00+08:00'}},'23:30').day,'2026-12-25');
assert.equal(c.tripTimeline({kind:'departure',day:date},'').shownTime,'時間待確認');
assert.equal(c.tripDateHeading(date),'12/24（四）');
console.log('PASS: timeline ETA, actual pickup, fallback, date rollover');
