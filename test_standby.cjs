const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const text=fs.readFileSync('web-preview/ui.js','utf8');
const html=fs.readFileSync('web-preview/driver.html','utf8');
const css=fs.readFileSync('web-preview/style.css','utf8');
const help=fs.readFileSync('web-preview/help.html','utf8');
assert.match(css,/\.standby-right\{[^}]*justify-content:flex-end/);
assert.doesNotMatch(html,/standby-status/);
assert.match(help,/每次待命最多 2 小時/);
assert.ok(html.includes('id="standby-toggle"'));
assert.ok(!fs.readFileSync('web-preview/passenger.html','utf8').includes('id="standby-toggle"'));
const code=text.slice(text.indexOf('  const standbyInterval='),text.indexOf('  function showLogin('));
assert.match(text,/function showLogin\(message=''\)\{\s*logoutRequested=false;stopStandby\(false\);/);
assert.match(text,/if\(action==='end'\)\{stopStandby\(\);/);
const e=Object.fromEntries(['console','standby-toggle'].map(k=>[k,{hidden:k!=='console',setAttribute(k,v){this[k]=v;}}]));
let now=0, i=0, visibility;
const calls=[], timers=new Map(), saved=new Map();
const context={
  $:k=>e[k], tell:(k,v)=>e[k].textContent=v,
  Date:{now:()=>now}, AbortController,
  driverStatus:{paint(){}},
  sessionStorage:{setItem:(k,v)=>saved.set(k,v),getItem:k=>saved.get(k)??null,removeItem:k=>saved.delete(k)},
  document:{hidden:false,addEventListener:(type,fn)=>{assert.equal(type,'visibilitychange');visibility=fn;}},
  fetch:(path,options)=>{calls.push({path,...options});return Promise.resolve({ok:true});},
  setTimeout:(fn,ms)=>{timers.set(++i,{at:now+ms,fn});return i;},
  clearTimeout:id=>timers.delete(id)
};
const flush=()=>new Promise(r=>setImmediate(r));
async function advance(ms){
  const target=now+ms;
  for(;;){
    const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
    if(!next||next[1].at>target)break;
    const [id,{at,fn}]=next;
    now=at;timers.delete(id);fn();await flush();
  }
  now=target;await flush();
}
(async()=>{
  const load=()=>vm.runInNewContext('(()=>{'+code+'\nreturn resumeStandby;})()',context);
  const resume=load();
  assert.equal(calls.length,0);
  e.console.hidden=true;e['standby-toggle'].onclick();assert.equal(calls.length,0);
  e.console.hidden=false;resume();await flush();
  assert.equal(calls.length,1);assert.equal(e['standby-toggle']['aria-pressed'],'true');
  await advance(600000);assert.equal(calls.length,2);
  context.document.hidden=true;visibility();
  await advance(600001);assert.equal(calls.length,2);
  context.document.hidden=false;visibility();await flush();
  assert.equal(calls.length,3);
  e['standby-toggle'].onclick();assert.equal(e['standby-toggle'].textContent,'開始待命');
  load()();await advance(600000);assert.equal(calls.length,3);
  e['standby-toggle'].onclick();await flush();
  const start=calls.length;
  const end=Number(saved.get('ep-standby-until'));
  await advance(600000);
  timers.clear();load()();await flush(); // reload the active tab without extending its deadline
  assert.equal(Number(saved.get('ep-standby-until')),end);
  await advance(end-now);
  assert.equal(calls.length,start+12);
  assert.equal(e['standby-toggle']['aria-pressed'],'false');
  await advance(600000);assert.equal(calls.length,start+12);
  assert.ok(calls.every(c=>c.path==='/pickup-ready'&&c.credentials==='omit'));
  console.log('Standby: auto on login, driver-only and foreground, stop and deadline survive reload, no credentials.');
})().catch(e=>{console.error(e);process.exitCode=1;});
