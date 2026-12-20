const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const text=fs.readFileSync('web-preview/ui.js','utf8');
const html=fs.readFileSync('web-preview/driver.html','utf8');
const css=fs.readFileSync('web-preview/style.css','utf8');
const help=fs.readFileSync('web-preview/help.html','utf8');
assert.match(css,/\.standby-controls #standby-toggle\{margin-inline-start:auto\}/);
assert.doesNotMatch(html,/standby-status/);
assert.match(help,/每次待命最多 2 小時/);
assert.ok(html.includes('id="standby-toggle"'));
assert.ok(!fs.readFileSync('web-preview/passenger.html','utf8').includes('id="standby-toggle"'));
const code=text.slice(text.indexOf('  const standbyInterval='),text.indexOf('  function showLogin('));
assert.match(text,/function showLogin\(message=''\)\{\s*stopStandby\(\);/);
assert.match(text,/if\(action==='end'\)\{stopStandby\(\);/);
const e=Object.fromEntries(['console','standby-toggle'].map(k=>[k,{hidden:k!=='console',setAttribute(k,v){this[k]=v;}}]));
let now=0, i=0, visibility;
const calls=[], timers=new Map();
const context={
  $:k=>e[k], tell:(k,v)=>e[k].textContent=v,
  Date:{now:()=>now}, AbortController,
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
  vm.runInNewContext(code,context);
  assert.equal(calls.length,0);
  e.console.hidden=true;e['standby-toggle'].onclick();assert.equal(calls.length,0);
  e.console.hidden=false;e['standby-toggle'].onclick();await flush();
  assert.equal(calls.length,1);assert.equal(e['standby-toggle']['aria-pressed'],'true');
  await advance(600000);assert.equal(calls.length,2);
  context.document.hidden=true;visibility();
  await advance(600001);assert.equal(calls.length,2);
  context.document.hidden=false;visibility();await flush();
  assert.equal(calls.length,3);
  e['standby-toggle'].onclick();await advance(600000);assert.equal(calls.length,3);
  e['standby-toggle'].onclick();await flush();
  const start=calls.length;
  await advance(7200000);
  assert.equal(calls.length,start+11);
  assert.equal(e['standby-toggle']['aria-pressed'],'false');
  await advance(600000);assert.equal(calls.length,start+11);
  assert.ok(calls.every(c=>c.path==='/pickup-ready'&&c.credentials==='omit'));
  console.log('Standby: off by default, driver-only, ten-minute timer, foreground resume, stop, two-hour limit, no credentials.');
})().catch(e=>{console.error(e);process.exitCode=1;});
