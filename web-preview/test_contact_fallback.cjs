const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const code=fs.readFileSync('ui.js','utf8');
const html=fs.readFileSync('passenger.html','utf8');
for(const id of ['contact-fallback','fallback-call','fallback-sms','fallback-line','fallback-phone'])assert(html.includes('id="'+id+'"'));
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
assert.equal(actual,expected);
ctx.location.hash=new URL(actual).hash;
vm.runInContext(slice('  const [key,contactQuery=','  let latestReceipt='),ctx);
(async()=>{
  // First connection failed: link carries the contact even before API success.
  vm.runInContext('paintContactFallback()',ctx);
  assert.equal(element('contact-fallback').hidden,false);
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
    vm.runInContext(`passengerNotice('${state}')`,ctx);
    assert.equal(element('contact-fallback').hidden,false);
    assert.equal(element('contact-fallback').dataset.state,state);
    assert.equal(element('claim').hidden,state!=='claim');
    assert.equal(element('passenger-retry').hidden,!['network','update_error'].includes(state));
    assert(element('status-heading').textContent);
  }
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
