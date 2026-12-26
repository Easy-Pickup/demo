const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {chromium}=require(process.env.EP_PLAYWRIGHT||'playwright');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ep-airport-nav-'));
const server=spawn(process.env.EP_PYTHON||'python3',['-B',path.join(__dirname,'test_dispatch_server.py'),path.join(temp,'fixture.sqlite')],{cwd:__dirname,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'}});
let output='';server.stdout.on('data',x=>output+=x);server.stderr.on('data',x=>process.stderr.write(String(x)));
(async()=>{let browser;try{
 for(let i=0;i<100&&!/PORT (\d+)/.test(output);i++)await new Promise(r=>setTimeout(r,100));
 const port=output.match(/PORT (\d+)/)?.[1];assert(port,output);const origin='http://127.0.0.1:'+port;
 browser=await chromium.launch({headless:true,...(process.env.EP_CHROME?{executablePath:process.env.EP_CHROME}:{})});
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await ctx.addInitScript(()=>{Date.now=()=>Date.parse('2026-12-23T17:50:00+08:00')});
 await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 await ctx.route('https://www.google.com/maps/dir/**',r=>r.fulfill({status:200,contentType:'text/html',body:'<h1>Map preview fixture</h1>'}));
 const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(origin+'/');await page.locator('#secret').fill('isolated-test-secret-20261223');await page.locator('#sign-in').click();await page.locator('#console').waitFor({state:'visible'});
 const payloads=[
 {kind:'departure',flight:'ZZ111',flight_day:'2026-12-23',dispatch_time:'08:30',details:{pickup:'新竹縣測試路1號',dropoff:'桃園機場 第2航廈',rider_name:'測試甲'}},
 {kind:'arrival',flight:'ZZ112',dispatch_time:'09:30',details:{pickup:'松山機場',dropoff:'新竹市測試路2號',rider_name:'測試乙'}},
 {kind:'arrival',flight:'ZZ113',dispatch_time:'10:30',details:{pickup:'桃園機場',dropoff:'新竹市測試路3號',rider_name:'測試丙'}},
 {kind:'business',flight:'',dispatch_time:'11:30',details:{pickup:'桃園市測試路4號',dropoff:'新竹縣測試路4號',rider_name:'測試丁'}},
 {kind:'arrival',flight:'ZZ114',dispatch_time:'13:30',details:{dropoff:'新竹市測試路5號',rider_name:'測試戊'}}
 ];
 const rides=[];
 for(const payload of payloads){const r=await ctx.request.post(origin+'/api/driver/rides',{data:{...payload,day:'2026-12-23',plate:'TEST-123',phone:'0900000001'}});assert(r.ok(),await r.text());rides.push(await r.json());}
 await page.locator('#refresh').click();await page.waitForFunction(()=>document.querySelectorAll('#trip-tabs button').length===5);
 for(let i=0;i<5;i++){
   await page.locator('#trip-tabs button').filter({hasText:payloads[i].flight||'測*丁'}).click();await page.locator('#manage').waitFor({state:'visible'});
   await page.locator('#route-link').waitFor({state:'visible'});
   assert.equal(await page.locator('#route-link').textContent(),payloads[i].kind==='arrival'?'預覽下車路線':'預覽上車路線');
   const target=['桃園國際機場第二航廈','松山機場','桃園機場','',''][i];
   const link=page.locator('#airport-nav');
   if(target){
     await link.waitFor({state:'visible'});const url=new URL(await link.getAttribute('href'));assert.equal(url.searchParams.get('destination'),target);assert.equal(url.searchParams.get('travelmode'),'driving');assert.equal(url.searchParams.has('dir_action'),false);
     assert.equal(new URL(await page.locator('#route-link').getAttribute('href')).searchParams.get('destination'),i===0?payloads[i].details.pickup:payloads[i].details.dropoff);
     const [popup,response]=await Promise.all([page.waitForEvent('popup'),page.waitForResponse(r=>r.url().endsWith('/nav-start')),link.click()]);
     assert.equal(response.status(),200);await popup.waitForLoadState();assert.equal(new URL(popup.url()).searchParams.get('destination'),target);await popup.close();
     assert(await page.locator('#manage').isVisible());
   }else{assert(!(await link.isVisible()));assert.equal(await link.getAttribute('href'),null);assert.equal(await page.locator('#airport-nav-note').isVisible(),i===4);}
   await page.locator('#overview-tab').click();
 }
 assert.deepEqual(errors,[]);console.log('PASS: 390px departure T2, arrival TSA and TPE, direct preview popup, existing route and work start, business and unknown airport guarded');
 }finally{if(browser)await browser.close();server.kill();await new Promise(r=>server.once('exit',r));const resolved=fs.realpathSync(temp);assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));assert(path.basename(resolved).startsWith('ep-airport-nav-'));fs.rmSync(resolved,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
