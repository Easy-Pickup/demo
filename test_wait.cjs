const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const source=fs.readFileSync('pickup-wait.js','utf8');
const token='K'.repeat(43);
const html=fs.readFileSync('pickup-wait.html','utf8');
assert.match(html,/id="headline">正在開啟您的接機行程…/);
assert.match(html,/id="english" lang="en">Opening your pickup details…/);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function simulate(hash,states,elapsed=0){
  const elements=Object.fromEntries(['headline','english','status','fallback','retry'].map(k=>[k,{hidden:true,textContent:''}]));
  const calls=[], navigations=[];
  const context={
    Date:{now:()=>elapsed}, AbortController,
    document:{getElementById:k=>elements[k]},
    location:{hash, replace:href=>navigations.push(href)},
    setTimeout:(fn,ms)=>{if(ms===3500)setImmediate(fn);return 1;},clearTimeout(){},
    fetch:async (url,opts)=>{
      calls.push([url,opts]); elapsed+=states.length?500:80000;
      const result=states.shift();
      return {ok:true,headers:{get:()=>result?.mime||'text/html'},json:async()=>result?.payload};
    }
  };
  vm.runInNewContext(source,context);
  return {elements,calls,navigations};
}
(async()=>{
  const empty=simulate('',[]);assert.equal(empty.calls.length,0);assert.match(empty.elements.headline.textContent,/從簡訊/);
  const good=simulate('#'+token,[{mime:'text/html'},{mime:'application/json',payload:{service:'other',ready:true}},
      {mime:'application/json; charset=utf-8',payload:{service:'easy-pickup',ready:true}}]);
  assert.equal(good.elements.headline.textContent,'正在開啟您的接機行程…');
  assert.equal(good.elements.english.hidden,false);
  assert.equal(good.elements.fallback.hidden,true);
  await tick();await tick();await tick();
  assert.equal(good.calls.length,3);
  assert.deepEqual(good.navigations,['https://easy-pickup-preview.onrender.com/p#'+token]);
  for(const [url,opts] of good.calls){
    assert.equal(url,'https://easy-pickup-preview.onrender.com/pickup-ready');
    assert.equal(opts.credentials,'omit');assert.equal(opts.referrerPolicy,'no-referrer');
    assert.ok(!JSON.stringify([url,opts]).includes(token));
  }
  const late=simulate('#'+token,[]);
  await tick();
  assert.equal(late.navigations.length,0);assert.equal(late.elements.english.hidden,true);assert.equal(late.elements.fallback.hidden,false);assert.equal(late.elements.retry.hidden,false);
  console.log('Wait entry: no-token path, cold HTML, readiness check, original invite, and timeout verified.');
})().catch(e=>{console.error(e);process.exitCode=1;});
