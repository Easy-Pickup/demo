const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const source=fs.readFileSync('driver-wait.js','utf8');
const html=fs.readFileSync('driver/index.html','utf8');
assert.match(html,/driver-wait\.js\?v=2/);
assert.match(html,/connect-src https:\/\/easy-pickup-preview\.onrender\.com/);
assert.match(html,/name="referrer" content="no-referrer"/);
assert.match(html, /class="pickup-status-marker pickup-driver-vehicle" aria-hidden="true"><svg viewBox="-6 -5 674 263"/);
assert.doesNotMatch(source, /marker\.textContent/);
const css=fs.readFileSync('pickup-status.css','utf8');
assert.match(css,/\.pickup-status-card\[data-state\] \.pickup-driver-vehicle\{[^}]*background:transparent;[^}]*border-radius:0/);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function simulate(states) {
  let elapsed=0;
  const elements=Object.fromEntries(['wait-card','marker','headline','status','retry'].map(k=>[k,{hidden:true,textContent:'',dataset:{}}]));
  const calls=[], navigations=[];
  vm.runInNewContext(source,{
    Date:{now:()=>elapsed},AbortController,
    document:{getElementById:k=>elements[k]},
    location:{hash:'#private',search:'?next=https://evil.example',replace:url=>navigations.push(url)},
    setTimeout:(fn,ms)=>{if(ms===3500)setImmediate(fn);return 1;},clearTimeout(){},
    fetch:async(url,opts)=>{
      calls.push([url,opts]);const state=states.shift();
      elapsed+=state?500:80000;
      if(state?.error)throw Error('offline');
      return {ok:state?.ok??true,headers:{get:()=>state?.mime||'text/html'},json:async()=>state?.payload};
    }
  });
  return {elements,calls,navigations};
}
(async()=>{
  const ready={mime:'application/json; charset=utf-8',payload:{service:'easy-pickup',ready:true}};
  const good=simulate([{error:true},{ok:false,mime:'application/json',payload:ready.payload},{mime:'text/html'},{mime:'application/json',payload:{service:'other',ready:true}},{mime:'application/json',payload:{service:'easy-pickup',ready:false}},ready]);
  for(let i=0;i<8;i++)await tick();
  assert.equal(good.calls.length,6);
  assert.deepEqual(good.navigations,['https://easy-pickup-preview.onrender.com/']);
  for(const [url,opts] of good.calls){
    assert.equal(url,'https://easy-pickup-preview.onrender.com/pickup-ready');
    assert.equal(opts.credentials,'omit');assert.equal(opts.referrerPolicy,'no-referrer');
    assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');
    assert.ok(!JSON.stringify([url,opts]).includes('private'));
  }
  const states=[];const timeout=simulate(states);await tick();
  assert.equal(timeout.elements['wait-card'].dataset.state,'network');
  assert.equal(timeout.elements.retry.hidden,false);
  assert.equal(timeout.navigations.length,0);
  states.push(ready);timeout.elements.retry.onclick();await tick();
  assert.deepEqual(timeout.navigations,['https://easy-pickup-preview.onrender.com/']);
  console.log('Driver wait: readiness, failures, timeout, retry, fixed redirect and privacy PASS');
})().catch(e=>{console.error(e);process.exitCode=1;});
