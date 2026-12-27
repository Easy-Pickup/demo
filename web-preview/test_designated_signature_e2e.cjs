const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path');
const {chromium}=require(path.join(process.env.USERPROFILE,'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright'));
const root=__dirname,db=path.join(require('node:os').tmpdir(),'ep-designated-signature-e2e-'+Date.now()+'.sqlite'),py=path.join(process.env.USERPROFILE,'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe');
const server=spawn(py,['-B',path.join(root,'test_dispatch_server.py'),db],{cwd:root,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'}});
let output='';server.stdout.on('data',d=>output+=d);server.stderr.on('data',d=>process.stderr.write(String(d)));
(async()=>{let browser;try{
 for(let i=0;i<100&&!/PORT (\d+)/.test(output);i++)await new Promise(r=>setTimeout(r,100));
 const port=output.match(/PORT (\d+)/)?.[1];assert(port);
 const origin='http://127.0.0.1:'+port;
 browser=await chromium.launch({headless:true,executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'});
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(origin+'/');await page.locator('#secret').fill('isolated-test-secret-20261223');await page.locator('#sign-in').click();await page.locator('#console').waitFor({state:'visible'});

 const rides=await page.evaluate(async()=>{
 const items=[{kind:'arrival',flight:'ZZ101',dispatch_time:'12:30',details:{designated_time:'13:10',signature_required:'0',payment_amount:'1200'}},{kind:'departure',flight:'ZZ102',dispatch_time:'11:00',flight_day:'2026-12-23',details:{flight_scheduled:'19:00'}},{kind:'arrival',flight:'ZZ103',dispatch_time:'15:00',details:{}}];
 const result=[];for(const r of items){const response=await fetch('/api/driver/rides',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...r,day:'2026-12-23',plate:'TEST-123',phone:'0900000001',details:{pickup:'桃園機場',dropoff:'測試地區',...r.details}})});assertResponse(response);result.push(await response.json());}return result;
 function assertResponse(r){if(!r.ok)throw Error('create '+r.status);}
 });
 let actual=false;
 await page.route('**/api/driver/rides?summary=1',async route=>{
   const response=await route.fetch();const json=await response.json();
   for(const r of json.rides){if(r.flight==='ZZ101'){r.flight_time={type:actual?'actual':'estimated',at:actual?'2026-12-23T14:35:00+08:00':'2026-12-23T14:20:00+08:00'};r.flight_change={scheduled:'2026-12-23T12:30:00+08:00',[actual?'actual':'estimated']:r.flight_time.at};r.flight_label=actual?'已抵達':'飛行中';}
   if(r.flight==='ZZ103')r.flight_time={type:'estimated',at:'2026-12-23T15:45:00+08:00'};}
   await route.fulfill({response,json});
 });
 await page.locator('#refresh').click();await page.waitForFunction(()=>document.querySelectorAll('#trip-tabs button').length===3);
 const row=flight=>page.locator('#trip-tabs button').filter({hasText:flight});
 assert((await row('ZZ101').innerText()).includes('13:10'));assert((await row('ZZ101').innerText()).includes('14:20'));assert.equal(await row('ZZ101').locator('s').innerText(),'12:30');assert((await row('ZZ101').innerText()).includes('免簽單'));
 assert((await row('ZZ102').innerText()).includes('11:00'));assert((await row('ZZ102').innerText()).includes('需簽單'));
 assert((await row('ZZ103').innerText()).includes('15:45'));
 actual=true;await page.locator('#refresh').click();await page.waitForFunction(()=>document.querySelector('#trip-tabs').textContent.includes('14:35'));
 assert((await row('ZZ101').innerText()).includes('13:10'));assert.equal(await row('ZZ101').locator('s').innerText(),'12:30');assert((await row('ZZ101').innerText()).includes('實際抵達'));
 await row('ZZ102').click();await page.locator('#manage').waitFor({state:'visible'});assert.equal(await page.locator('#trip-signature-note').innerText(),'需簽單');await page.locator('#overview-tab').click();
 await row('ZZ101').click();await page.locator('#manage').waitFor({state:'visible'});assert.equal(await page.locator('#trip-signature-note').innerText(),'免簽單');await page.waitForFunction(()=>document.querySelector('#trip-payment-note').textContent.includes('1200'));assert(await page.locator('#trip-payment-note').isVisible());await page.locator('#designated-edit > summary').click();await page.locator('#designated-value').fill('14:50');await page.locator('#designated-save').click();await page.waitForFunction(()=>document.querySelector('#designated-summary').textContent.includes('14:50'));
 await page.locator('#signature-edit > summary').click();await page.locator('#signature-form input[value="1"]').check();await page.locator('#signature-save').click();await page.waitForFunction(()=>document.querySelector('#signature-summary').textContent==='需簽單'&&document.querySelector('#trip-signature-note').textContent==='需簽單');
 await page.locator('#overview-tab').click();await page.waitForFunction(()=>document.querySelector('#trip-tabs').textContent.includes('14:50'));
 await page.reload();await page.locator('#console').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#trip-tabs').textContent.includes('14:50'));assert((await row('ZZ101').innerText()).includes('需簽單'));await row('ZZ101').click();assert.equal(await page.locator('#trip-signature-note').innerText(),'需簽單');
 const details=await page.evaluate(async id=>await(await fetch('/api/driver/rides/'+id+'/details')).json(),rides[0].id);assert.equal(details.details.designated_time,'14:50');assert.equal(details.details.signature_required,'1');assert.equal(details.dispatch_time,'12:30');
 assert.deepEqual(errors,[]);console.log('PASS: mobile designated priority, changed/actual flight time strike-through, separate persistence and signature edit/reload');
}finally{if(browser)await browser.close();server.kill();}})().catch(e=>{console.error(e);process.exitCode=1;});
