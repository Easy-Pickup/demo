const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {chromium}=require(process.env.EP_PLAYWRIGHT||'playwright');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ep-completion-'));
const server=spawn(process.env.EP_PYTHON||'python3',['-B',path.join(__dirname,'test_dispatch_server.py'),path.join(temp,'fixture.sqlite')],{cwd:__dirname,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'}});
let output='';server.stdout.on('data',x=>output+=x);server.stderr.on('data',x=>process.stderr.write(String(x)));
(async()=>{let browser;try{
 for(let i=0;i<100&&!/PORT (\d+)/.test(output);i++)await new Promise(r=>setTimeout(r,100));
 const port=output.match(/PORT (\d+)/)?.[1];assert(port,output);const origin='http://127.0.0.1:'+port;
 browser=await chromium.launch({headless:true,...(process.env.EP_CHROME?{executablePath:process.env.EP_CHROME}:{})});
 const driver=await browser.newContext(),d=await driver.newPage();
 await d.goto(origin+'/');await d.locator('#secret').fill('isolated-test-secret-20261223');await d.locator('#sign-in').click();await d.locator('#console').waitFor({state:'visible'});
 const post=async(p,data)=>{const r=await driver.request.post(origin+p,{data});assert(r.ok(),await r.text());return r.json()};
 for(const scenario of ['complete','complete-legacy','renew','renew-legacy']){
 const legacy=scenario.endsWith('legacy'),renew=scenario.startsWith('renew'),expected=renew?'invalid':'complete';
 const ride=await post('/api/driver/rides',{kind:'departure',day:'2026-12-23',dispatch_time:'17:00',flight:'ZZ111',phone:'0900000001',plate:'TEST-123',line:'https://lin.ee/TestContact'});
 const pctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await pctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 let release,entered;const hold=new Promise(r=>release=r),arrived=new Promise(r=>entered=r);
 let first=true;
 await pctx.route('**/api/passenger/opened',async r=>{
   if(first){first=false;entered();await hold;const upstream=await r.fetch();assert.equal(upstream.status(),404);const body=await upstream.json();assert.equal(body.code,renew?'invite_invalid':'trip_completed');await r.fulfill({response:upstream,json:legacy?{error:'not found'}:body});}
   else await r.continue();
 });
 let delayContact=false;
 await pctx.route('**/api/passenger/contact',async r=>{if(delayContact)await new Promise(res=>setTimeout(res,2500));await r.continue()});
 const p=await pctx.newPage(),errs=[];p.on('pageerror',e=>errs.push(String(e)));
 await p.goto(origin+'/p#'+ride.passenger.slice(0,22));await p.locator('#claim').click();await p.locator('#rider').waitFor({state:'visible'});await arrived;
 await p.evaluate(()=>{window.bad=[];new MutationObserver(()=>{const card=document.querySelector('#contact-fallback'),s=card.dataset.state;
 if(s==='update_error')window.bad.push(s);
 if(['complete','invalid','network','update_error'].includes(s)&&['driver-panel','rider'].some(id=>getComputedStyle(document.getElementById(id)).display!=='none'))window.bad.push('overlap');
 }).observe(document.body,{subtree:true,attributes:true,childList:true,characterData:true});});
 delayContact=true;
 const result=await post('/api/driver/rides/'+ride.id+(renew?'/renew':'/end'),renew?{}:{line:'https://lin.ee/TestContact'});release();
 await p.waitForFunction(expected=>document.querySelector('#contact-fallback').dataset.state===expected,expected,{timeout:4000});
 assert.equal(await p.locator('#status-heading').textContent(),renew?'此行程連結已失效':'謝謝您的搭乘');
 assert(!(await p.locator('#rider').isVisible()));assert(!(await p.locator('#driver-panel').isVisible()));
 // Ensure exactly one card and fallback contacts even during delayed contact lookup.
 await p.waitForTimeout(3000);assert(await p.locator('#fallback-call').isVisible());assert(await p.locator('#fallback-line').isVisible());
 assert.deepEqual(await p.evaluate(()=>window.bad),[]);assert.deepEqual(errs,[]);
 if(renew){
   const fresh=await pctx.newPage();await fresh.goto(origin+'/p#'+result.passenger.slice(0,22));await fresh.locator('#claim').click();await fresh.locator('#rider').waitFor({state:'visible'});
   assert(!(await fresh.locator('#contact-fallback').isVisible()));
   if(legacy){
     let failOnce=true;
     await fresh.route('**/api/passenger/opened',async r=>{if(failOnce){failOnce=false;await r.fulfill({status:503,json:{error:'temporary'}});}else await r.continue();});
     await fresh.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
     await fresh.waitForFunction(()=>document.querySelector('#contact-fallback').dataset.state==='update_error');
     assert(!(await fresh.locator('#driver-panel').isVisible()));assert(!(await fresh.locator('#rider').isVisible()));
     await fresh.locator('#passenger-retry').click();await fresh.locator('#rider').waitFor({state:'visible'});
     assert(!(await fresh.locator('#contact-fallback').isVisible()));
     console.log('PASS: genuine transient error single card and retry recovery');
   }
 }
 console.log('PASS: '+scenario+'; no generic error or overlap, contact retained');
 await pctx.close();
 }
 }finally{if(browser)await browser.close();server.kill();await new Promise(r=>server.once('exit',r));fs.rmSync(temp,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
