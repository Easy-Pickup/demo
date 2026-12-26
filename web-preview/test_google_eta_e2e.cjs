const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {chromium}=require(process.env.EP_PLAYWRIGHT||'playwright');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ep-google-eta-'));
const server=spawn(process.env.EP_PYTHON||'python3',['-B',path.join(__dirname,'test_dispatch_server.py'),path.join(temp,'fixture.sqlite'),'--fake-eta'],{cwd:__dirname,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'}});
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
   await c.route('https://www.google.com/maps/embed/**',r=>r.fulfill({status:200,contentType:'text/html',body:'Google map mock'}));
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
 await post(prefix+'/point',{lat:25,lon:121,accuracy:12,stream});
 await p.waitForFunction(()=>document.querySelector('#driver-eta-text').textContent.includes('8 分鐘')&&!document.querySelector('#driver-eta').hidden,null,{timeout:15000});
 let url=new URL(await p.locator('#mapframe').getAttribute('src'));assert.equal(url.hostname,'www.google.com');assert.equal(url.searchParams.get('q'),'25,121');
 assert(!(await p.locator('#driver-update-seen').isVisible()));
 assert(!(await p.locator('#driver-panel').evaluate(e=>e.classList.contains('trip-has-update'))));
 assert.equal(await p.locator('.google-attribution').textContent(),'Google Maps');
 await post(prefix+'/point',{lat:25.01,lon:121.01,accuracy:12,stream});
 await p.waitForFunction(()=>document.querySelector('#mapframe').src.includes('25.01%2C121.01'),null,{timeout:15000});
 assert.equal(new URL(await p.locator('#mapframe').getAttribute('src')).hostname,'www.google.com');
 assert(!(await p.locator('#driver-update-seen').isVisible()));
 await post(prefix+'/pause',{});await p.locator('#driver-eta').waitFor({state:'hidden',timeout:15000});await p.locator('#mapframe').waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);
 // Google fake rejects T1. Existing OSM is preserved and page stays active.
 const failed=await post('/api/driver/rides',{kind:'arrival',day:'2026-12-23',flight:'ZZ112',dispatch_time:'17:00',phone:'0900000001',plate:'TEST-123',details:{pickup:'桃園國際機場第一航廈'}});
 await d.locator('#overview-tab').click();await d.locator('#refresh').click();await d.locator('#trip-tabs button').filter({hasText:'ZZ112'}).click();
 const p2=await pctx.newPage();p2.on('pageerror',e=>errors.push(String(e)));
 await p2.goto(origin+'/p#'+failed.passenger.slice(0,22));await p2.locator('#claim').click();await p2.locator('#rider').waitFor({state:'visible'});
 await p2.locator('#ready-step').click();await d.locator('#passenger-update-seen').waitFor({state:'visible',timeout:15000});await d.locator('#passenger-update-seen').click();
 const prefix2='/api/driver/rides/'+failed.id, stream2=(await post(prefix2+'/start',{map_allowed:true})).stream;
 const etaResponse=p2.waitForResponse(r=>r.url().endsWith('/api/passenger/eta'),{timeout:15000});
 await post(prefix2+'/point',{lat:25,lon:121,accuracy:12,stream:stream2});
 assert.equal((await (await etaResponse).json()).eta,null);
 assert.equal(new URL(await p2.locator('#mapframe').getAttribute('src')).hostname,'www.openstreetmap.org');
 assert(!(await p2.locator('#driver-eta').isVisible()));assert(await p2.locator('#rider').isVisible());
 assert.deepEqual(errors,[]);
 console.log('PASS: T2 traffic estimate and Google-only map with quiet GPS; pause clears; failed T1 query silent OSM fallback');
 }finally{if(browser)await browser.close();server.kill();await new Promise(r=>server.once('exit',r));const resolved=fs.realpathSync(temp);assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));assert(path.basename(resolved).startsWith('ep-google-eta-'));fs.rmSync(resolved,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
