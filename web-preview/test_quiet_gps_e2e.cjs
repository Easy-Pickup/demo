const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {chromium}=require(process.env.EP_PLAYWRIGHT||'playwright');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ep-quiet-gps-'));
const server=spawn(process.env.EP_PYTHON||'python3',['-B',path.join(__dirname,'test_dispatch_server.py'),path.join(temp,'fixture.sqlite')],{cwd:__dirname,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'}});
let output='';server.stdout.on('data',x=>output+=x);server.stderr.on('data',x=>process.stderr.write(String(x)));
(async()=>{let browser;try{
 for(let i=0;i<100&&!/PORT (\d+)/.test(output);i++)await new Promise(r=>setTimeout(r,100));
 const port=output.match(/PORT (\d+)/)?.[1];assert(port,output);const origin='http://127.0.0.1:'+port;
 browser=await chromium.launch({headless:true,...(process.env.EP_CHROME?{executablePath:process.env.EP_CHROME}:{})});
 const dctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const pctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 for(const c of [dctx,pctx]){
   await c.addInitScript(()=>{Date.now=()=>Date.parse('2026-12-23T17:50:00+08:00')});
   await c.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 }
 const d=await dctx.newPage(),p=await pctx.newPage(),errors=[];for(const page of [d,p])page.on('pageerror',e=>errors.push(String(e)));
 await d.goto(origin+'/');await d.locator('#secret').fill('isolated-test-secret-20261223');await d.locator('#sign-in').click();await d.locator('#console').waitFor({state:'visible'});
 const post=async(p,data)=>{const r=await dctx.request.post(origin+p,{data});assert(r.ok(),await r.text());return r.json()};
 const ride=await post('/api/driver/rides',{kind:'arrival',day:'2026-12-23',flight:'ZZ111',dispatch_time:'17:00',phone:'0900000001',plate:'TEST-123',details:{pickup:'桃園國際機場第二航廈'}});
 await d.locator('#refresh').click();await d.locator('#trip-tabs button').filter({hasText:'ZZ111'}).click();await d.locator('#manage').waitFor({state:'visible'});
 await p.goto(origin+'/p#'+ride.passenger.slice(0,22));await p.locator('#claim').click();await p.locator('#rider').waitFor({state:'visible'});
 await p.locator('#ready-step').click();await d.locator('#passenger-update-seen').waitFor({state:'visible',timeout:15000});await d.locator('#passenger-update-seen').click();
 await p.waitForFunction(()=>document.querySelector('#arrival-receipt').textContent.includes('正前往'),null,{timeout:15000});
 const prefix='/api/driver/rides/'+ride.id, stream=(await post(prefix+'/start',{map_allowed:true})).stream;
 await post(prefix+'/point',{lat:25,lon:121,accuracy:12,stream});await p.locator('#mapframe').waitFor({state:'visible',timeout:15000});
 const first=await p.locator('#mapframe').getAttribute('src');
 await post(prefix+'/point',{lat:25.02,lon:121.01,accuracy:12,stream});
 await p.waitForFunction(old=>document.querySelector('#mapframe').getAttribute('src')!==old,first,{timeout:15000});
 assert(!(await p.locator('#driver-update-seen').isVisible()));assert(!(await p.locator('#driver-panel').evaluate(e=>e.classList.contains('trip-has-update'))));
 await p.reload();await p.locator('#mapframe').waitFor({state:'visible',timeout:15000});
 assert(!(await p.locator('#driver-update-seen').isVisible()));
 assert(!(await p.locator('#driver-panel').evaluate(e=>e.classList.contains('trip-has-update'))));
 assert.equal(await p.locator('#driver-approach-status').count(),0);
 assert.equal(await d.locator('#driver-approach-controls').count(),0);
 await p.locator('#hall-step').click();await p.locator('#meeting-grid button[data-number="21"]').click();
 await d.locator('#passenger-update-seen').waitFor({state:'visible',timeout:15000});
 await d.locator('#passenger-update-seen').click();
 await p.waitForFunction(()=>document.querySelector('#arrival-receipt').textContent.includes('21 號'),null,{timeout:15000});
 assert.deepEqual(errors,[]);
 console.log('PASS: mobile GPS map refresh no red prompt, reload stays quiet, passenger progress and meeting receipt unchanged, ETA controls absent');
 }finally{if(browser)await browser.close();server.kill();await new Promise(r=>server.once('exit',r));const resolved=fs.realpathSync(temp);assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));assert(path.basename(resolved).startsWith('ep-quiet-gps-'));fs.rmSync(resolved,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
