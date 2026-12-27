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
assert(c.smsDraft({...r,kind:'departure',day:date,dispatchTime:r.time},'https://example.test').includes('回報等車地點'));
assert(c.smsDraft({kind:'arrival',day:date,flight:'BR123',vehicle:{}},'https://example.test').includes('通知司機出發、回報等車號碼'));
assert(!c.smsDraft({kind:'arrival',day:date,flight:'BR123',vehicle:{}},'').includes('開啟下方連結'));
for(const details of [{},{approach_minutes:''},{approach_minutes:'15'}])assert(c.smsDraft({kind:'arrival',day:date,flight:'BR123',vehicle:{},details},'https://example.test').includes('我到會面點約需 15 分鐘。'));
assert(c.smsDraft({kind:'arrival',day:date,flight:'BR123',vehicle:{},details:{approach_minutes:'25'}},'https://example.test').includes('我到會面點約需 25 分鐘。'));
for(const kind of ['departure','business'])assert(!c.smsDraft({kind,day:date,vehicle:{}},'https://example.test').includes('我到會面點約需'));
assert.equal(c.effectiveApproachMinutes(''),'15');assert.equal(c.effectiveApproachMinutes('25'),'25');
for(const kind of ['arrival','departure','business']){
  const msg=c.smsDraft({kind,day:date,flight:kind==='business'?'':'BR123',dispatchTime:'10:30',vehicle:{plate:'TEST-123',phone:'0900000001',description:'測試車'}},'https://example.test','https://lin.ee/Test');
  const sections=msg.split('\n\n');assert.equal(sections.length,4);
  assert(!sections[1].includes('車牌')&&!sections[1].includes('回覆這則簡訊'));
  if(kind==='arrival'){assert(sections[1].includes('請您通過護照查驗、拿好行李後通知我出發。\n到航廈外等車時，再請回報您所在的號碼。'));assert(sections[3].includes('接送協助APP連結：\n通知司機出發、回報等車號碼，可讓司機直接前往接您，減少您的等候時間。'));}
  else{assert.equal(sections[1],'我將於 12/24 10:30 在約定的上車地點等候。');}
  assert(sections[2].includes('車牌：TEST-123')&&sections[2].includes('手機（電話／簡訊）：0900000001')&&!sections[2].includes('LINE：')&&!msg.includes('https://lin.ee/Test'));
  assert(sections[3].startsWith('接送協助APP連結：\n')&&(sections[3].includes('減少')||sections[3].includes('查看司機分享的位置。'))&&sections[3].endsWith('\nhttps://example.test'));
  if(kind!=='arrival')assert(sections[3].includes('回報等車地點、查看司機分享的位置。'));
}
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
const named=(flight,time,day,name,phone)=>['送機','','搭乘日期：'+day+'（五）','上車時間：'+time,'貴賓姓名：'+name,'聯絡電話：'+phone,'航班編號：'+flight+'（測試航空）','上車地址：測試市測試路99號','下車航廈：桃園國際機場第二航廈（T2）','搭乘人數：2人','托運行李：2件','','免簽收'].join('\n');
const first=named('ZZ130','09:00','2026/12/24','王小明','0900000001');
const second=named('ZZ131','17:00','2026/12/24','李小華','0900000002');
const parsed=c.parseDispatch(first,today).rows[0];
assert.deepEqual([parsed.date,parsed.time,parsed.type,parsed.flight,parsed.flight_day,parsed.rider_name,parsed.pickup,c.dispatchTerminal(parsed.dropoff),c.dispatchPhones(parsed.rawOrder)[0],parsed.eligible],['2026-12-24','09:00','送機','ZZ130','2026-12-24','王小明','測試市測試路99號','T2','0900000001',true]);
assert(parsed.rawOrder.includes('搭乘人數：2人'));assert(parsed.rawOrder.includes('托運行李：2件'));assert(parsed.rawOrder.includes('免簽收'));
const merged=c.parseDispatch(legacy+'\n\n'+first+'\n\n'+a+'\n\n'+second,today).rows;
assert.equal(merged.length,4);assert.deepEqual(Array.from(merged,r=>r.flight),['','ZZ130','CI791','ZZ131']);
assert(!merged[1].rawOrder.includes('0900000002'));assert(!merged[3].rawOrder.includes('0900000001'));
assert.equal(c.parseDispatch(first.replace('ZZ130','INVALID'),today).rows[0].eligible,false);
assert.equal(c.parseDispatch(first.replace('2026/12/24','2026/02/30'),today).rows[0].eligible,false);
assert.equal(c.parseDispatch(first.replace('09:00','99:00'),today).rows[0].checkTime,true);
assert.equal(c.parseDispatch(first.replace('上車時間：09:00','上車時間：09:00\n上車時間：10:00'),today).rows[0].eligible,false);
const seen_at='2026-12-24T09:00:00+08:00';
for(const report of [{kind:'progress',stage:'at_pickup'},{kind:'progress',stage:'bags_collected'},{kind:'progress',stage:'ready_for_pickup'},{kind:'progress',stage:'customs'},{kind:'progress',stage:'hall'}]){
 assert.equal(c.passengerReceiptLabel({...report,seen_at}),'司機已收到，正前往中，請稍候。');assert.equal(c.passengerReceiptLabel(report),'');
}
assert.equal(c.passengerReceiptLabel({kind:'meeting',number:15,seen_at}),'司機已收到，將前往 15 號。');
assert.equal(c.passengerReceiptLabel({kind:'meeting',number:15}),'');
assert.equal(c.passengerReceiptLabel({kind:'progress',stage:'hall',seen_at}),'司機已收到，正前往中，請稍候。');
assert.equal(c.passengerReceiptLabel({kind:'progress',stage:'bags',seen_at}),'司機已收到。');
assert.equal(c.passengerReceiptLabel({kind:'progress',stage:'getting_ready',seen_at}),'司機已收到，請稍候。');
for(const stage of ['deplaned','passport','shopping'])assert.equal(c.passengerReceiptLabel({kind:'progress',stage,seen_at}),'司機已收到。');
assert.equal(c.passengerReceiptLabel({kind:'location',location_state:'shared',seen_at}),'司機已收到您的位置。');
assert.equal(c.passengerReceiptLabel({kind:'location',location_state:'cleared',seen_at}),'');
console.log('PASS: new labeled order, original extras, mixed formats and isolation, invalid values, readiness receipt');
const tomorrow=c.parseDispatch(named('ZZ130','09:00','2026/12/25','王小明','0900000001'),'2026-12-24').rows[0];
assert.equal(tomorrow.date,'2026-12-25');assert.equal(tomorrow.time,'09:00');assert.equal(tomorrow.eligible,true);

// Confirmed receipt is visually distinct from a transient, pending, or empty status.
const classes=new Set(),receiptNode={textContent:'',classList:{toggle(k,v){if(v)classes.add(k);else classes.delete(k)}}};
c.paintPassengerReceipt(receiptNode,'司機已收到。',true);
assert(classes.has('driver-receipt-confirmed'));
c.paintPassengerReceipt(receiptNode,'正在回報…',false);
assert(!classes.has('driver-receipt-confirmed'));
c.paintPassengerReceipt(receiptNode,'司機已收到，將前往 15 號。',true);
assert(classes.has('driver-receipt-confirmed'));
c.paintPassengerReceipt(receiptNode,'已告知司機您在 16 號',false);
assert(!classes.has('driver-receipt-confirmed'));
c.paintPassengerReceipt(receiptNode,'',true);
assert(!classes.has('driver-receipt-confirmed'));
console.log('PASS: confirmed receipt red frame, pending and empty not framed');

const timeNodeMock={textContent:'',classList:{toggle(){}},ownerDocument:{createElement(){return {className:'',textContent:''}}},replaceChildren(text,span){this.textContent=text+span.textContent;this.ch=span}};
c.paintPassengerReceipt(timeNodeMock,'司機已收到。',true,'09:05');
assert.equal(timeNodeMock.ch.className,'receipt-time');assert.equal(timeNodeMock.ch.textContent,'09:05');
c.paintPassengerReceipt(timeNodeMock,'正在回報…',false,'09:05');assert.equal(timeNodeMock.textContent,'正在回報…');
assert.equal(c.locationNumberLabel(15),'15 號');assert.equal(c.locationNumberLabel(0),'');assert.equal(c.locationNumberLabel('15'),'');
console.log('PASS: separate receipt time and consistent position number');

assert.equal(c.passengerReceiptLabel({kind:'meeting',number:21,seen_at}),'司機已收到，將前往 21 號。');
assert(code.includes("'已告知司機您在 '+pillar" )||fs.readFileSync(path.join(__dirname,'ui.js'),'utf8').includes("'已告知司機您在 '+pillar"));

const assigned={kind:'arrival',day:date,designated_time:'13:10',flight_time:{type:'estimated',at:'2026-12-24T14:32:00+08:00'}};
assert.equal(c.tripTimeline(assigned,'12:00').shownTime,'13:10');
assert.equal(c.tripTimeline({...assigned,flight_time:{type:'actual',at:'2026-12-25T00:15:00+08:00'}},'12:00').day,date);
assert.equal(c.flightTimeParts(null,'arrival',assigned.flight_time,date).after,'14:32');
const actualChange=c.flightTimeParts({scheduled:'2026-12-24T14:10:00+08:00',actual:'2026-12-24T14:40:00+08:00'},'arrival',{type:'actual',at:'2026-12-24T14:40:00+08:00'},date);
assert.equal(actualChange.after,'14:40');assert.equal(actualChange.before,'14:10');assert.equal(actualChange.label,'實際抵達');
assert.equal(c.flightTimeParts({scheduled:assigned.flight_time.at,estimated:assigned.flight_time.at},'arrival',assigned.flight_time,date).before,undefined);
assert.equal(c.tripTimeline({kind:'departure',day:date,designated_time:'10:00',flight_time:{type:'estimated',at:'2026-12-24T13:15:00+08:00'}},'09:00').shownTime,'10:00');
assert.equal(c.designatedDispatchTime('指定接送時間：9:30'), '09:30');
assert.equal(c.designatedDispatchTime('指定接機時間: 09:30\n指定時間: 10:00'), '');
assert.equal(c.designatedDispatchTime('上車時間：08:00'), '');
for(const source of ['免簽收','免簽單','\n免簽收\n']) assert.equal(c.signatureDispatch(source),'0');
for(const source of ['','來來簽單','來來租賃簽單','免簽收\n來來簽單']) assert.equal(c.signatureDispatch(source),'1');
console.log('PASS: designated time priority, live actual vs estimate, explicit signatures and conflict safety');
