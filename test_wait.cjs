const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const source=fs.readFileSync('pickup-wait.js','utf8');
const token='K'.repeat(43);
const html=fs.readFileSync('pickup-wait.html','utf8');
assert.match(html,/id="headline">正在開啟接送協助…/);
assert.match(html,/id="english"[^>]*lang="en">Opening pickup assistance…/);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function simulate(hash,states,elapsed=0){
  const elements=Object.fromEntries(['headline','english','status','fallback','retry','wait-contacts','wait-call','wait-sms','wait-line','wait-card','marker','label','wait-contact-actions','wait-note','wait-line-brand','wait-line-alt'].map(k=>[k,{hidden:true,textContent:'',dataset:{},complete:true,naturalWidth:44,addEventListener(type,cb){this[type]=cb;}}]));
  const calls=[], navigations=[];
  const context={
    Date:{now:()=>elapsed}, AbortController, URLSearchParams,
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
  const empty=simulate('',[]);assert.equal(empty.calls.length,0);assert.equal(empty.elements['wait-contacts'].hidden,false);assert.match(empty.elements.headline.textContent,/從原簡訊/);
  const good=simulate('#'+token,[{mime:'text/html'},{mime:'application/json',payload:{service:'other',ready:true}},
      {mime:'application/json; charset=utf-8',payload:{service:'easy-pickup',ready:true}}]);
  assert.equal(good.elements.headline.textContent,'正在開啟接送協助…');
  assert.equal(good.elements.english.hidden,false);
  assert.equal(good.elements['wait-contacts'].hidden,true);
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
  assert.equal(late.navigations.length,0);assert.equal(late.elements.english.hidden,true);assert.equal(late.elements.fallback.hidden,false);assert.equal(late.elements.retry.hidden,false);assert.equal(late.elements['wait-card'].dataset.state,'network');assert.equal(late.elements.headline.textContent,'暫時無法連線');
  const query='?phone=0912345678&line=https%3A%2F%2Flin.ee%2FTestContact';
  const contact=simulate('#'+token+query,[]);assert.equal(contact.elements['wait-contacts'].hidden,true);
  await tick();
  assert.equal(contact.elements['wait-contacts'].hidden,false);
  assert(!html.includes('id="wait-phone"'));
  assert.equal(contact.elements['wait-call'].href,'tel:0912345678');
  assert.equal(contact.elements['wait-sms'].href,'sms:0912345678');
  assert.equal(contact.elements['wait-line'].href,'https://lin.ee/TestContact');
  assert.equal(contact.elements['wait-line-brand'].hidden,false);
  assert.equal(contact.elements['wait-line-alt'].hidden,true);
  contact.elements['wait-line-brand'].naturalWidth=0;contact.elements['wait-line-brand'].error();
  assert.equal(contact.elements['wait-line-brand'].hidden,true);
  assert.equal(contact.elements['wait-line-alt'].hidden,false);
  assert.equal(contact.elements['wait-line'].href,'https://lin.ee/TestContact');
  contact.elements['wait-line-brand'].naturalWidth=44;contact.elements['wait-line-brand'].load();
  assert.equal(contact.elements['wait-line-brand'].hidden,false);
  assert.equal(contact.elements['wait-line-alt'].hidden,true);
  const live=fs.readFileSync('web-preview/passenger.html','utf8');
  for(const [fallbackId,liveId] of [['wait-call','call'],['wait-sms','text-driver']]){
    const svg=(src,id)=>src.match(new RegExp('id="'+id+'"[^>]*>(<svg.*?</svg>)'))[1];
    assert.equal(svg(html,fallbackId),svg(live,liveId));
  }
  assert(html.includes('src="./web-preview/line-brand.png?v=0.13.85"'));
  assert(html.includes("img-src 'self'"));
  assert(fs.existsSync('web-preview/line-brand.png'));

  const malicious=simulate('#'+token+'?phone=javascript%3Aalert(1)&line=https%3A%2F%2Fevil.example.com',[]);
  await tick();assert.equal(malicious.elements['wait-contact-actions'].hidden,true);
  const redirected=simulate('#'+token+query,[{mime:'application/json',payload:{service:'easy-pickup',ready:true}}]);
  await tick();assert.equal(redirected.elements['wait-contacts'].hidden,true);assert.deepEqual(redirected.navigations,['https://easy-pickup-preview.onrender.com/p#'+token+query]);
  const short=token.slice(0,22),shortHtml=fs.readFileSync('p/index.html','utf8');
  assert(shortHtml.includes('src="../pickup-wait.js?v=10"')&&shortHtml.includes('href="../pickup-status.css')&&shortHtml.includes('src="../web-preview/line-brand.png'));
  const compact=simulate('#'+short,[{mime:'application/json',payload:{service:'easy-pickup',ready:true}}]);
  await tick();assert.deepEqual(compact.navigations,['https://easy-pickup-preview.onrender.com/p#'+short]);assert.equal(compact.elements['wait-contacts'].hidden,true);
  const offline=simulate('#'+short,[]);await tick();assert.equal(offline.elements['wait-contacts'].hidden,false);assert.equal(offline.elements['wait-contact-actions'].hidden,true);assert(offline.elements.fallback.textContent.includes('回覆原本'));
  console.log('Wait entry: legacy and short entry, no-token, readiness, original invite, and timeout verified.');
})().catch(e=>{console.error(e);process.exitCode=1;});
