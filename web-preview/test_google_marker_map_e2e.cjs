const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {chromium}=require(process.env.EP_PLAYWRIGHT||'playwright');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ep-marker-map-'));
const server=spawn(process.env.EP_PYTHON||'python3',['-B',path.join(__dirname,'test_dispatch_server.py'),path.join(temp,'fixture.sqlite'),'--fake-eta'],{cwd:__dirname,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8',PICKUP_GOOGLE_JS_KEY:'fake-browser-js-key-000000000000',PICKUP_GOOGLE_MAP_ID:'fake-test-mapid'}});
let output='';server.stdout.on('data',x=>output+=x);server.stderr.on('data',x=>process.stderr.write(String(x)));
(async()=>{let browser;try{
 for(let i=0;i<100&&!/PORT (\d+)/.test(output);i++)await new Promise(r=>setTimeout(r,100));
 const port=output.match(/PORT (\d+)/)?.[1];assert(port,output);const origin='http://127.0.0.1:'+port;
 browser=await chromium.launch({headless:true,...(process.env.EP_CHROME?{executablePath:process.env.EP_CHROME}:{})});
 const dctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const pctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 let sdkLoads=0,configCalls=0,etaCalls=0,fallbackLoads=0;
 const sdk=`window.google={maps:{importLibrary:async n=>n==='maps'?{Map:class{constructor(node,opt){this.node=node;node.dataset.loads=String(Number(node.dataset.loads||0)+1);node.dataset.center=JSON.stringify(opt.center);window.__map=node}panTo(pos){this.node.dataset.center=JSON.stringify(pos)}addListener(n,fn){if(n==="tilesloaded")queueMicrotask(fn)}}}:{AdvancedMarkerElement:class{constructor(opt){window.__map.append(opt.content);window.__map.dataset.marker=opt.title;this.map=opt.map;this.position=opt.position}}}}};window.epGoogleReady();`;
 for(const c of [dctx,pctx]){
  await c.addInitScript(()=>{const start=Date.now(),base=Date.parse('2026-12-23T17:50:00+08:00'),real=Date.now.bind(Date);Date.now=()=>base+real()-start});
  await c.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
  await c.route('https://maps.googleapis.com/maps/api/js?*',r=>{sdkLoads++;if(process.env.EP_FAIL_MAP)return r.abort();return r.fulfill({status:200,contentType:'application/javascript',body:sdk})});
  await c.route('https://www.google.com/maps/embed/**',r=>r.fulfill({status:200,contentType:'text/html',body:'Google embed mock'}));
  await c.route('https://www.openstreetmap.org/**',r=>{fallbackLoads++;return r.fulfill({status:200,contentType:'text/html',body:'OSM mock'})});
 }
 const d=await dctx.newPage(),p=await pctx.newPage(),errors=[];for(const page of [d,p]){page.on('pageerror',e=>errors.push(String(e)));page.on('request',r=>{if(r.url().endsWith('/map-config'))configCalls++;if(r.url().endsWith('/api/passenger/eta'))etaCalls++;});}
 await d.goto(origin+'/');await d.locator('#secret').fill('isolated-test-secret-20261223');await d.locator('#sign-in').click();await d.locator('#console').waitFor({state:'visible'});
 const post=async(p,data)=>{const r=await dctx.request.post(origin+p,{data});assert(r.ok(),await r.text());return r.json()};
 const ride=await post('/api/driver/rides',{kind:'arrival',day:'2026-12-23',flight:'ZZ111',dispatch_time:'17:00',phone:'0900000001',plate:'TEST-123',details:{pickup:'桃園國際機場第二航廈'}});
 await d.locator('#refresh').click();await d.locator('#trip-tabs button').filter({hasText:'ZZ111'}).click();await d.locator('#manage').waitFor({state:'visible'});
 await p.goto(origin+'/p#'+ride.passenger.slice(0,22));await p.locator('#claim').click();await p.locator('#rider').waitFor({state:'visible'});
 const prefix='/api/driver/rides/'+ride.id;
 await dctx.grantPermissions(['geolocation']);await dctx.setGeolocation({latitude:25.0600,longitude:121.2300,accuracy:10});
 if(!(await d.locator('#start').isVisible()))await d.locator('#driver-location summary').click();
 await d.locator('#start').click();
 if(process.env.EP_FAIL_MAP){
   await p.locator('#driver-map-unavailable').waitFor({state:'visible',timeout:30000});
   assert.equal(await p.locator('#mapframe').getAttribute('src'),null);
   assert((await p.locator('#driver-map-open').getAttribute('href')).startsWith('https://www.google.com/maps/search/'));
   await pctx.grantPermissions(['geolocation']);await pctx.setGeolocation({latitude:25.0797,longitude:121.2342,accuracy:10});
   await p.locator('#send-point').click();await p.locator('#clear-point').waitFor({state:'visible'});
   await d.locator('#rider-map-unavailable').waitFor({state:'visible',timeout:30000});
   assert.equal(await d.locator('#rider-frame').getAttribute('src'),null);
   assert((await d.locator('#rider-map-unavailable a').getAttribute('href')).startsWith('https://www.google.com/maps/search/'));
   assert.equal(fallbackLoads,0);assert.equal(configCalls,2);
   await d.locator('#pause').click();await p.locator('#driver-map-unavailable').waitFor({state:'hidden',timeout:15000});
   assert.equal(await p.locator('#driver-map-open').getAttribute('href'),null);
   await p.locator('#clear-point').click();await d.locator('#rider-map-unavailable').waitFor({state:'hidden',timeout:20000});
   assert.equal(await d.locator('#rider-map-unavailable a').getAttribute('href'),null);assert.equal(fallbackLoads,0);
   console.log('PASS: both Google SDK failures preserve direct Google links, never load OSM, revocation removes links');return;
 }
 const pf=p.frameLocator('#mapframe');await pf.locator('.ep-map-marker:not(.person)').waitFor({state:'visible',timeout:25000});
 assert.equal(await pf.locator('#map').getAttribute('data-loads'),'1');assert.equal(etaCalls,0);assert.equal(configCalls,1);await pf.locator('#map[data-center*="25.06"]').waitFor();
 // Passenger GPS override is isolated from the driver's browser GPS source.
 await pctx.grantPermissions(['geolocation']);await pctx.setGeolocation({latitude:25.0797,longitude:121.2342,accuracy:10});
 await p.locator('#send-point').click();await p.locator('#clear-point').waitFor({state:'visible'});
 const df=d.frameLocator('#rider-frame');await df.locator('.ep-map-marker.person').waitFor({state:'visible',timeout:25000});
 assert.equal(await df.locator('#map').getAttribute('data-loads'),'1');assert.equal(configCalls,2);assert.equal(sdkLoads,2);assert.equal(fallbackLoads,0);
 await df.locator('#map[data-center*="25.0797"]').waitFor();
 assert.equal(await pf.locator('.ep-map-marker.person').count(),0);
 assert.equal(await df.locator('.ep-map-marker:not(.person)').count(),0);
 // GPS watch throttles to eight seconds; wait before simulating another fix.
 await new Promise(r=>setTimeout(r,8500));
 await dctx.setGeolocation({latitude:25.0797,longitude:121.2342,accuracy:10});
 await pf.locator('#map[data-center*="25.0797"]').waitFor({timeout:20000});assert.equal(await pf.locator('#map').getAttribute('data-loads'),'1');assert.equal(configCalls,2);
 await df.locator('#map[data-center*="25.0797"]').waitFor();
 await d.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
 await d.locator('#rider-frame').waitFor({state:'hidden'});
 assert.equal(await d.locator('#rider-frame').getAttribute('src'),'/google-marker-map.html');
 await d.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));});
 await df.locator('.ep-map-marker.person').waitFor({state:'visible'});assert.equal(await df.locator('#map').getAttribute('data-loads'),'1');assert.equal(configCalls,2);assert.equal(sdkLoads,2);
 await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
 await p.locator('#mapframe').waitFor({state:'hidden'});assert.equal(await p.locator('#mapframe').getAttribute('src'),'/google-marker-map.html');
 // Leave the simulated vehicle at the airport through at least one GPS resample.
 await new Promise(r=>setTimeout(r,25000));
 await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));});
 await pf.locator('.ep-map-marker:not(.person)').waitFor({state:'visible'});
 await pf.locator('#map[data-center*="25.0797"]').waitFor();assert.equal(await pf.locator('#map').getAttribute('data-loads'),'1');
 assert.equal(configCalls,2);assert.equal(sdkLoads,2);assert.equal(fallbackLoads,0);
 await d.locator('#pause').click();await p.locator('#mapframe').waitFor({state:'hidden',timeout:15000});assert.equal(await p.locator('#mapframe').getAttribute('src'),null);
 const clear=await pctx.request.post(origin+'/api/passenger/point',{headers:{Authorization:'Bearer '+ride.passenger.slice(0,22)},data:{clear:true}});assert(clear.ok());await d.locator('#rider-frame').waitFor({state:'hidden',timeout:20000});
 assert.deepEqual(errors,[]);assert.equal(etaCalls,0);console.log('PASS: real browser, sandboxed mocked Google SDK: both roles, no ETA calls before readiness, separate passenger/driver GPS overrides, tab suspend/resume, 25-second resample without position reversal or map reload, revoke clears both');
 }finally{if(browser)await browser.close();server.kill();await new Promise(r=>server.once('exit',r));const resolved=fs.realpathSync(temp);assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));assert(path.basename(resolved).startsWith('ep-marker-map-'));fs.rmSync(resolved,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
