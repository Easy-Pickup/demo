const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path');
const {chromium}=require(path.join(process.env.USERPROFILE,'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright'));
const root=__dirname,db=path.join(root,'route-list-e2e-'+Date.now()+'.sqlite'),py=path.join(process.env.USERPROFILE,'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe');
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
 const payloads=[
 {kind:'departure',dispatch_original:'12/23 BR765 08:30送機\n測試科技\n王小明處長 0900-000001\n上車地點\n測試路99號',dispatch_time:'08:30',flight:'BR765',flight_day:'2026-12-23',details:{pickup:'新竹縣竹北市測試路99號',dropoff:'桃園機場 第二航廈',rider_name:''}},
 {kind:'arrival',dispatch_original:'12/23 B7501 12:30接機\n測試科技\n李小美\n行動電話\n0900000001\n下車地點\n測試路99號',dispatch_time:'12:30',flight:'B7501',details:{pickup:'松山機場',dropoff:'新竹市測試路99號',rider_name:''}},
 {kind:'business',dispatch_time:'15:30',flight:'',details:{pickup:'桃園市觀音區測試路99號',dropoff:'新竹縣測試路99號',rider_name:'陳*仁'}}
 ];const result=[];
 for(const p of payloads){const resp=await fetch('/api/driver/rides',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...p,day:'2026-12-23',plate:'TEST-123',phone:'0900000001'})});if(!resp.ok)throw Error('create '+resp.status);result.push(await resp.json());}return result;});
 await page.locator('#refresh').click();await page.waitForFunction(()=>document.querySelectorAll('#trip-tabs button').length===3);
 const labels=await page.locator('#trip-tabs button .trip-list-terminal').allTextContents();
 assert.deepEqual(labels,['新竹縣 → 桃機 T2','松山 → 新竹市','桃園市 → 新竹縣']);
 const names=await page.locator('#trip-tabs .trip-list-first').allTextContents();assert(names[0].includes('王*明')&&!names[0].includes('王小明')&&names[0].trim().endsWith('BR765'));assert(names[1].includes('李*美')&&!names[1].includes('李小美')&&names[1].trim().endsWith('B7501'));assert(names[2].includes('陳*仁'));
 await page.locator('#trip-tabs button').first().click();await page.locator('#manage').waitFor({state:'visible'});assert((await page.locator('#trip').innerText()).includes('王*明'));await page.locator('#overview-tab').click();
 assert(!(await page.locator('#trip-tabs').innerText()).includes('測試路'));
 await page.evaluate(async id=>{const r=await fetch('/api/driver/rides/'+id+'/details',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({details:{dropoff:'苗栗縣頭份市測試路99號',rider_name:'林怡君'}})});if(!r.ok)throw Error('edit '+r.status);},rides[1].id);
 await page.locator('#refresh').click();await page.waitForFunction(()=>document.querySelector('#trip-tabs').textContent.includes('松山 → 苗栗縣')&&document.querySelector('#trip-tabs').textContent.includes('林*君'));
 await page.reload();await page.locator('#console').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#trip-tabs').textContent.includes('松山 → 苗栗縣')&&document.querySelector('#trip-tabs').textContent.includes('林*君'));
 assert.deepEqual(errors,[]);console.log('PASS: three mobile route labels, terminal, edit/refresh and reload; no street addresses on list');
}finally{if(browser)await browser.close();server.kill();}})().catch(e=>{console.error(e);process.exitCode=1;});
