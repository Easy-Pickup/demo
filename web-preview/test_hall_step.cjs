const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'ui.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'passenger.html'),'utf8');
assert(html.includes('id="meeting-picker" hidden'));assert(!html.includes('id="meeting-unknown"'));assert(html.includes('您現在在哪個號碼等車？'));assert(html.includes('role="dialog" aria-modal="true"'));
assert(html.includes('因航廈外車輛管制，司機無法長時間停留。收到您的回報後，司機會盡快前往，感謝您的耐心等候與體諒。'));assert(html.indexOf('id="arrival-note"')>html.indexOf('id="meeting-picker"'));assert(html.indexOf('id="arrival-note"')>html.indexOf('id="departure-receipt"'));assert(html.indexOf('id="arrival-note"')<html.indexOf('id="location-options"'));assert(!html.includes('data-stage="shopping"'));assert(/<button[^>]*id="ready-step"[^>]*>[\s\S]*?<span id="ready-hint"[^>]*>拿到托運行李後，或未托運且已完成護照查驗時回報。<\/span><\/button>/.test(html));assert(html.includes('<aside class="arrival-note" id="arrival-note" hidden aria-label="溫馨提醒">'));assert(!html.includes('data-stage="bags_collected"'));assert(!html.includes('data-stage="bags"'));assert(html.indexOf('id="arrival-receipt"')>html.indexOf('id="departure-options"'));assert(html.indexOf('id="departure-receipt"')<html.indexOf('id="location-options"'));assert(html.includes('請依以下時機回報司機。<br>到航廈外等車時，請回報號碼 (如 6 號)，司機會依號碼前往。'));assert(!html.includes('data-step-label='));assert(html.includes('<ol id="progress-options"'));assert.equal((html.match(/<li class="arrival-step">/g)||[]).length,2);
const css=fs.readFileSync(path.join(__dirname,'style.css'),'utf8');assert(!css.includes('.arrival-flow::before'));assert(!css.includes('.arrival-step:not(:last-child)::after'));assert(css.includes(".arrival-flow button[aria-pressed=true]::before{content:'✓'"));
assert.deepEqual([...html.matchAll(/data-step="(\d)" data-stage="([^"]+)"/g)].map(m=>[m[1],m[2]]),[['1','ready_for_pickup'],['2','hall']]);
const start=code.indexOf("  const progressButtons=[...$('progress-options')");
const end=code.indexOf('  let riderShareBusy=',start);
assert(start>=0&&end>start);
class El{
 constructor(){this.hidden=false;this.disabled=false;this.value='';this.textContent='';this.attrs={};this.options=[{},{}];this.dataset={};this.children=[]}
 setAttribute(k,v){this.attrs[k]=v}
 querySelectorAll(){return this.options}
 insertBefore(a,b){this.options.splice(this.options.indexOf(b),0,a)}
 appendChild(a){this.children.push(a)}
 focus(){}
}
const els=new Map(),el=id=>{if(!els.has(id))els.set(id,new El());return els.get(id)};
const stages=['ready_for_pickup','hall','getting_ready','at_pickup'];
const buttons=Object.fromEntries(stages.map(stage=>[stage,Object.assign(el(stage==='hall'?'hall-step':stage),{dataset:{stage}})]));
el('progress-options').options=stages.slice(0,2).map(s=>buttons[s]);el('departure-options').options=stages.slice(2).map(s=>buttons[s]);
el('meeting-picker').hidden=true;el('meeting-form').hidden=true;
const calls=[];let fail=false,seq=0;const c=vm.createContext({$:el,key:'test',tell:(id,t)=>el(id).textContent=t,document:{activeElement:null,body:{classList:{toggle(){}}},createElement:()=>new El()},passengerStatus:{set(){}},recordLocalReport(){},api:async(route,key,data)=>{
 calls.push([route,{...data}]);if(fail)throw Error('simulated');
 const updated=String(++seq);
 return route.endsWith('/meeting')?{passenger_status_kind:'meeting',meeting:{number:data.number,updated}}:{passenger_status_kind:'progress',progress:{stage:data.stage,updated}};
}});
vm.runInContext("let reportBusy=false,isDeparture=false,meetingPickerOpen=false,seenMeeting=null,meetingCurrent=null;"+code.slice(start,end),c);
(async()=>{
 assert(el('meeting-picker').hidden);
 await buttons.hall.onclick();assert(!el('meeting-picker').hidden);assert.equal(calls.length,0,'direct pickup can skip baggage report');el('meeting-cancel').onclick();assert(el('meeting-picker').hidden);assert.equal(calls.length,0);
 await buttons.ready_for_pickup.onclick();assert(el('meeting-picker').hidden);assert.equal(calls.length,1); assert.equal(calls[0][1].stage,'ready_for_pickup');
 await buttons.hall.onclick();assert(!el('meeting-picker').hidden);assert.equal(calls.length,1,'opening picker does not send an extra progress report');
 // A routine status poll can't close a picker that the passenger has just opened.
 vm.runInContext("paintRideReports({passenger_status_kind:'progress',progress:{stage:'ready_for_pickup',updated:'1'}})",c);
 assert(!el('meeting-picker').hidden);
 await el('meeting-grid').children[14].onclick();assert(el('meeting-picker').hidden);assert.equal(calls.length,2);assert.equal(calls[1][1].number,15);assert(buttons.hall.textContent.includes('15 號'));assert.equal(buttons.hall.attrs['aria-pressed'],'true');assert.equal(Object.values(buttons).filter(b=>b.attrs['aria-pressed']==='true').length,1);
 // On reload/restoration the current pillar is visible on the hall button, not a second selector.
 vm.runInContext("paintRideReports({passenger_status_kind:'meeting',meeting:{number:15,updated:'2'}})",c);
 assert(el('meeting-picker').hidden);assert(buttons.hall.textContent.includes('15 號'));
 await buttons.ready_for_pickup.onclick();assert(el('meeting-picker').hidden);assert.equal(calls.at(-1)[1].stage,'ready_for_pickup');assert.equal(buttons.hall.textContent,'已到航廈外等車 (回報號碼)');
 await buttons.ready_for_pickup.onclick();assert(el('meeting-picker').hidden);assert.equal(calls.at(-1)[1].stage,'ready_for_pickup');assert.equal(buttons.ready_for_pickup.attrs['aria-pressed'],'true');assert.equal(Object.values(buttons).filter(b=>b.attrs['aria-pressed']==='true').length,1);
 vm.runInContext("paintRideReports({passenger_status_kind:'progress',progress:{stage:'bags_collected',updated:'legacy-ready'}})",c);assert.equal(buttons.ready_for_pickup.attrs['aria-pressed'],'true');
 const before=calls.length;
 await buttons.hall.onclick();assert(!el('meeting-picker').hidden);
 el('meeting-other').onclick();assert(!el('meeting-form').hidden);assert.equal(calls.length,before,'opening manual input cannot report');
 await el('meeting-form').onsubmit({preventDefault(){}});assert.equal(calls.length,before,'empty manual number cannot report');
 vm.runInContext("paintRideReports({passenger_status_kind:'progress',progress:{stage:'hall',updated:'legacy'}})",c);
 assert.equal(buttons.hall.attrs['aria-pressed'],'false','legacy indoor hall is not confirmed pickup');
 fail=true;await el('meeting-grid').children[17].onclick();assert(!el('meeting-picker').hidden,'failed receipt permits retry');fail=false;
 // Send-off never exposes the pillar picker.
 vm.runInContext("isDeparture=true;paintRideReports({passenger_status_kind:'progress',progress:{stage:'getting_ready',updated:'4'}})",c);
 assert(el('meeting-picker').hidden);
 await buttons.at_pickup.onclick();assert.equal(calls.at(-1)[1].stage,'at_pickup');assert(el('meeting-picker').hidden);
 // Passenger without checked baggage can report the pickup number directly.
 vm.runInContext("isDeparture=false;paintRideReports({})",c);
 const directBefore=calls.length;assert.equal(el('meeting-grid').children.length,30);
 await buttons.hall.onclick();assert(!el('meeting-picker').hidden);assert.equal(calls.length,directBefore);
 await el('meeting-grid').children[23].onclick();assert.equal(calls.length,directBefore+1);assert(calls.at(-1)[0].endsWith('/meeting'));assert.equal(calls.at(-1)[1].number,24);assert.equal(buttons.hall.attrs['aria-pressed'],'true');
 assert.equal(el('meeting-dialog-status').textContent,'');
 await buttons.hall.onclick();assert.equal(el('meeting-grid').children[23].attrs['aria-current'],'true');const prior=calls.length;el('meeting-other').onclick();el('meeting-number').value='42';await el('meeting-form').onsubmit({preventDefault(){}});assert.equal(calls.length,prior+1);assert.equal(calls.at(-1)[1].number,42);assert(el('meeting-picker').hidden);
 console.log('PASS: modal and ready-for-pickup no pillar, hall draft no extra POST, polling, choose once, restored pillar, mandatory number, legacy hall, failed retry, departure unaffected');
})().catch(e=>{console.error(e);process.exitCode=1});
