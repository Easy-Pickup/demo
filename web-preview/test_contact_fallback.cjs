const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const code=fs.readFileSync('ui.js','utf8');
const html=fs.readFileSync('passenger.html','utf8');
for(const id of ['contact-fallback','fallback-call','fallback-sms','fallback-line'])assert(html.includes('id="'+id+'"'));
assert(!html.includes('id="fallback-phone"'));assert(html.includes('>開啟接送協助</button>'));
const key='K'.repeat(43), phone='0912345678', line='https://lin.ee/TestContact';
const els={};const element=id=>els[id]??={hidden:true,textContent:'',dataset:{},removeAttribute(name){delete this[name]}};
const calls=[];
const ctx=vm.createContext({URL,URLSearchParams,location:{hash:''},$:element,tell:(id,txt)=>element(id).textContent=txt,onPassengerFailure:()=>{},api:async(path,token)=>{calls.push([path,token]);return {phone:'0987654321',line:'https://lin.ee/Corrected'}}});
const slice=(a,b)=>code.slice(code.indexOf(a),code.indexOf(b,code.indexOf(a)));
vm.runInContext(slice('const cleanFollowupLine=','function pastedLineLink')+
slice('function normalizeRecipient(','const carPhotoKey=')+
slice('function passengerUrl(','function cleanVehicleDescription('),ctx);
const expected='https://easy-pickup.github.io/demo/pickup-wait.html#'+key+'?phone=0912345678&line=https%3A%2F%2Flin.ee%2FTestContact';
const actual=vm.runInContext(`passengerUrl('${key}','https://easy-pickup-preview.onrender.com',true,'${phone}','${line}')`,ctx);
assert.equal(actual,'https://easy-pickup.github.io/demo/p/#'+key.slice(0,22));
assert(!actual.includes(phone)&&!actual.includes('line=')&&actual.length<expected.length);
assert.equal(vm.runInContext("passengerUrl('"+key+"','https://easy-pickup-preview.onrender.com',false)",ctx),'https://easy-pickup-preview.onrender.com/p#'+key.slice(0,22));
// Existing long links still have their original offline snapshot.
ctx.location.hash=new URL(expected).hash;
vm.runInContext(slice('  const [key,contactQuery=','  let latestReceipt='),ctx);
(async()=>{
  // First connection failed: link carries the contact even before API success.
  element('contact-fallback').dataset.state='network';vm.runInContext('paintContactFallback()',ctx);
  assert.equal(element('contact-fallback').hidden,false);assert.equal(element('fallback-fields').hidden,false);
  assert.equal(element('fallback-call').href,'tel:'+phone);
  assert.equal(element('fallback-sms').href,'sms:'+phone);
  assert.equal(element('fallback-line').href,line);
  // Server's contact is authoritative when available, even if trip view is forbidden.
  await vm.runInContext('showContactFallback()',ctx);
  assert.deepEqual(calls,[['/api/passenger/contact',key]]);
  assert.equal(element('fallback-call').href,'tel:0987654321');
  assert.equal(element('fallback-line').href,'https://lin.ee/Corrected');
  vm.runInContext("updateFallbackContact('','javascript:alert(1)')",ctx);
  assert.equal(element('fallback-contact-actions').hidden,true);
  assert.equal(element('fallback-line').href,undefined);
  vm.runInContext('hideContactFallback()',ctx);assert.equal(element('contact-fallback').hidden,true);
  // Same UI shell for every inactive state; no action controls on expired/completed.
  vm.runInContext(slice('  const passengerNotices=','  let completionDeadline='),ctx);
  for(const state of ['loading','missing','invalid','bound','early','claim','complete','network','update_error']){
    element('contact-fallback').dataset.state='active';
    element('driver-panel').hidden=false;element('rider').hidden=false;
    vm.runInContext(`passengerNotice('${state}')`,ctx);
    assert.equal(element('contact-fallback').hidden,false);
    assert.equal(element('fallback-fields').hidden,['loading','claim'].includes(state));
    assert.equal(element('contact-fallback').dataset.state,state);
    if(['loading','missing','invalid','bound','early','claim','complete'].includes(state)){assert(element('driver-panel').hidden);assert(element('rider').hidden);}
    assert.equal(element('claim').hidden,state!=='claim');
    assert.equal(element('passenger-retry').hidden,!['network','update_error'].includes(state));
    assert(element('status-heading').textContent);
    if(state==='claim'){assert.equal(element('status-heading').textContent,'接送協助');assert(element('status-label').hidden);assert(element('position').textContent.includes('通知司機來接您'));assert(element('fallback-note').hidden);}
  }
  vm.runInContext("updateFallbackContact('0900000001','https://lin.ee/TestContact','server');passengerNotice('complete')",ctx);assert(element('fallback-contact-help').textContent.includes('遺失物品'));assert.equal(element('fallback-call').href,'tel:0900000001');
  vm.runInContext("passengerNotice('invalid')",ctx);assert(element('fallback-contact-help').textContent.includes('仍需接送服務'));
  vm.runInContext("passengerNotice('update_error');onPassengerFailure('/api/passenger/chat')",ctx);assert.equal(element('contact-fallback').dataset.state,'invalid');assert(element('driver-panel').hidden&&element('rider').hidden);
  element('contact-fallback').dataset.state='loading';vm.runInContext("passengerNotice('claim')",ctx);assert.equal(element('fallback-fields').hidden,true);
  assert.equal(fs.readFileSync('pickup-status.css','utf8'),fs.readFileSync('../pickup-status.css','utf8'));
  for(const [fallbackId,liveId] of [['fallback-call','call'],['fallback-sms','text-driver']]){
    const svg=id=>html.match(new RegExp('id="'+id+'"[^>]*>(<svg.*?</svg>)'))[1];
    assert.equal(svg(fallbackId),svg(liveId));
  }
  const fallbackLine=html.match(/id="fallback-line"[^>]*>(<img[^>]*><span[^>]*>LINE<\/span>)/)[1];
  const activeLine=html.match(/id="active-line"[^>]*>(<img[^>]*><span[^>]*>LINE<\/span>)/)[1];
  assert.equal(fallbackLine,activeLine);
  for(const id of ['fallback-call','fallback-sms','fallback-line'])assert(new RegExp('id="'+id+'"[^>]*aria-label="[^"]+"').test(html));

  assert(html.includes('id="contact-fallback" class="pickup-status-card"'));
  assert(!html.includes('桃機抵達狀態'));
  assert.equal((html.match(/class="pickup-status-card"/g)||[]).length,1);
  console.log('PASS: link snapshot, error fallback, source correction, no fake or empty contact, recovery');
})().catch(e=>{console.error(e);process.exitCode=1})
