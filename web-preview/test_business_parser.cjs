const fs=require('fs'),assert=require('assert/strict'),vm=require('vm');
const src=fs.readFileSync(__dirname+'/ui.js','utf8').split("if (document.body.dataset.role")[0];
const c=vm.createContext({URL,URLSearchParams,console});
vm.runInContext(src,c);
const sample=`12/23(07:45)商務接送
測試企業
甲先生0900-123-456:
上車地點
測試市光明路25號(07:45

乙小姐:
上車地點測試市關新路188號(約7:50-8:00)

停靠地點

測試公司
測試市保障六路86號

下車地點
再跟客人確認
測試市公道五路158號(公司)
來來簽單。`;
const [a,b]=c.parseDispatch(sample,'2026-12-22').rows;
assert.equal(a.type,'商務接送');assert.equal(a.date,'2026-12-23');
assert.equal(a.rider_name,'甲先生');assert.equal(a.recipient,'0900123456');assert.equal(a.time,'07:45');
assert.equal(a.pickup,'測試市光明路25號');assert.equal(a.dropoff,'測試市公道五路158號(公司)');
assert.equal(a.stop,'測試公司 測試市保障六路86號');assert.equal(a.dropoff_pending,'1');
assert.equal(b.rider_name,'乙小姐');assert.equal(b.recipient,'');assert.equal(b.time,'07:50');assert.equal(b.pickup_until,'08:00');
assert.equal(b.pickup,'測試市關新路188號');assert.equal(b.dropoff,a.dropoff);assert.equal(b.rawOrder,sample);
const msg=c.smsDraft({kind:'business',day:b.date,dispatchTime:b.time,details:{pickup_until:b.pickup_until},vehicle:{plate:'ABC-1234',phone:'0900123456'}},'https://example.test');
assert(msg.includes('商務接送司機')&&msg.includes('07:50–08:00')&&!msg.includes('航班')&&!msg.includes('柱號'));
const mixed=c.parseDispatch('12/23 BR088 (08:30) 接機\n'+sample,'2026-12-22').rows;
assert.equal(mixed.length,3);assert.equal(mixed[0].type,'接機');assert.equal(mixed[0].flight,'BR088');assert(!mixed[0].rawOrder.includes('商務接送'));
const single=c.parseDispatch('12/23 (06:15) 商務接送\n甲先生\n上車地點: 測試路1號\n下車地點: 測試路2號','2026-12-22').rows;
assert.equal(single.length,1);assert.equal(single[0].time,'06:15');assert.equal(single[0].pickup,'測試路1號');
const noTime=c.parseDispatch('12/23 商務接送\n甲先生\n上車地點: 測試路1號','2026-12-22').rows;
assert.equal(noTime[0].time,'');assert.equal(noTime[0].checkTime,true);
console.log('PASS: business parser, phone isolation, address/stop/pending, range, SMS, mixed airport recognition, missing time');
