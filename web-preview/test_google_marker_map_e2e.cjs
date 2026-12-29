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
 const genericArt=await pf.locator('.ep-map-marker img').getAttribute('src');
 const syntheticPhoto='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';
 await post(prefix+'/vehicle-photo',{plate:'TEST-123',jpeg:syntheticPhoto});
 await p.locator('#passenger-car-photo').waitFor({state:'visible'});
 await pf.locator('.ep-map-marker img').waitFor({state:'visible'});
 for(let i=0;i<30&&(await pf.locator('.ep-map-marker img').getAttribute('src'))===genericArt;i++)await new Promise(r=>setTimeout(r,500));
 const configuredArt=await pf.locator('.ep-map-marker img').getAttribute('src');
 assert.notEqual(configuredArt,genericArt);assert(configuredArt.startsWith('data:image/png;base64,'));assert.equal(configCalls,1);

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
 assert.equal(await pf.locator('.ep-map-marker img').getAttribute('src'),configuredArt);
 await post(prefix+'/vehicle-photo',{jpeg:null});
 for(let i=0;i<30&&(await pf.locator('.ep-map-marker img').getAttribute('src'))!==genericArt;i++)await new Promise(r=>setTimeout(r,500));
 assert.equal(await pf.locator('.ep-map-marker img').getAttribute('src'),genericArt);assert.equal(configCalls,2);
 await d.locator('#pause').click();await p.locator('#mapframe').waitFor({state:'hidden',timeout:15000});assert.equal(await p.locator('#mapframe').getAttribute('src'),null);
 const clear=await pctx.request.post(origin+'/api/passenger/point',{headers:{Authorization:'Bearer '+ride.passenger.slice(0,22)},data:{clear:true}});assert(clear.ok());await d.locator('#rider-frame').waitFor({state:'hidden',timeout:20000});
 assert.deepEqual(errors,[]);assert.equal(etaCalls,0);console.log('PASS: real browser, sandboxed mocked Google SDK: both roles, no ETA calls before readiness, separate passenger/driver GPS overrides, tab suspend/resume, configured photo updates/revokes without reload, 25-second resample without position reversal, revoke clears both');
 }finally{if(browser)await browser.close();server.kill();await new Promise(r=>server.once('exit',r));const resolved=fs.realpathSync(temp);assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));assert(path.basename(resolved).startsWith('ep-marker-map-'));fs.rmSync(resolved,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
