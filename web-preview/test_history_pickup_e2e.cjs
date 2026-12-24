const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {chromium}=require(process.env.EP_PLAYWRIGHT||'playwright');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ep-history-'));
const server=spawn(process.env.EP_PYTHON||'python3',['-B',path.join(__dirname,'test_dispatch_server.py'),path.join(temp,'fixture.sqlite')],{cwd:__dirname,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'}});
let output='';server.stdout.on('data',x=>output+=x);server.stderr.on('data',x=>process.stderr.write(String(x)));
(async()=>{let browser;try{
 for(let i=0;i<100&&!/PORT (\d+)/.test(output);i++)await new Promise(r=>setTimeout(r,100));
 const port=output.match(/PORT (\d+)/)?.[1];assert(port,output);const origin='http://127.0.0.1:'+port;
 browser=await chromium.launch({headless:true,...(process.env.EP_CHROME?{executablePath:process.env.EP_CHROME}:{})});
 const session=async()=>{const c=await browser.newContext({viewport:{width:375,height:812},isMobile:true,hasTouch:true});await c.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());return c};
 const driver=await session(),page=await driver.newPage(),errs=[];page.on('pageerror',e=>errs.push(String(e)));
 await page.goto(origin+'/');await page.locator('#secret').fill('isolated-test-secret-20261223');await page.locator('#sign-in').click();await page.locator('#console').waitFor({state:'visible'});
 const post=async(p,data)=>{const r=await driver.request.post(origin+p,{data});assert(r.ok(),await r.text());return r.json()};
 const ride=await post('/api/driver/rides',{kind:'arrival',day:'2026-12-23',dispatch_time:'17:00',flight:'ZZ111',details:{pickup:'松山機場',dropoff:'新竹縣竹北市測試路99號',rider_name:'測試甲',recipient:'0900000001'}});
 await page.locator('#refresh').click();await page.locator('#trip-tabs button').filter({hasText:'測試甲'}).click();await page.locator('#manage').waitFor({state:'visible'});
 const passengerContext=await session(),passenger=await passengerContext.newPage();passenger.on('pageerror',e=>errs.push(String(e)));
 await passenger.goto(origin+'/p#'+ride.passenger);await passenger.locator('#claim').waitFor({state:'visible'});await passenger.locator('#claim').click();
 await passenger.locator('[data-stage=ready_for_pickup]').click();assert(!(await passenger.locator('#meeting-picker').isVisible()));
 const sent=[];passenger.on('request',r=>{if(r.method()==='POST'&&/passenger\/(progress|meeting)$/.test(r.url()))sent.push(r.url())});
 await passenger.locator('#hall-step').click();assert(await passenger.locator('#meeting-picker').isVisible());assert.equal(sent.length,0);assert.equal(await passenger.locator('#meeting-unknown').count(),0);
 await passenger.locator('#meeting-grid button').filter({hasText:/^15$/}).click();await passenger.locator('#meeting-picker').waitFor({state:'hidden'});
 assert.equal(sent.length,1);assert(sent[0].endsWith('/meeting'));
 assert(!(await passenger.locator('#arrival-receipt').textContent()).includes('前往'));const progressTop=await passenger.locator('#progress-options').evaluate(x=>x.getBoundingClientRect().top+scrollY);assert(!(await passenger.locator('#arrival-receipt').getAttribute('class')).includes('driver-receipt-confirmed'));
 await page.waitForFunction(()=>document.querySelector('#meeting-driver').textContent.includes('15'),null,{timeout:18000});await page.locator('#passenger-update-seen').waitFor({state:'visible',timeout:18000});await page.locator('#passenger-update-seen').click();
 // Older unseen progress may have been superseded by the meeting just sent.
 await passenger.waitForFunction(()=>document.querySelector('#arrival-receipt').textContent.includes('司機已收到，正前往 15 號中，請稍候。'),null,{timeout:18000});
 assert.equal(await passenger.locator('#progress-options').evaluate(x=>x.getBoundingClientRect().top+scrollY),progressTop,'driver acknowledgement cannot move progress');
 await passenger.reload();await passenger.waitForFunction(()=>document.querySelector('#arrival-receipt').textContent.includes('司機已收到，正前往 15 號中，請稍候。')&&document.querySelector('#arrival-receipt').classList.contains('driver-receipt-confirmed'),null,{timeout:18000});
 await post('/api/driver/history/import',{records:[{id:'history-e2e-000001',kind:'departure',day:'2026-12-23',dispatch_time:'12:30',flight:'ZZ112',start_at:'2026-12-23T12:00',end_at:'2026-12-23T13:30',pay:'500',count:1,original:'12/23 送機 桃園機場\n上車地址：苗栗縣竹南鎮測試路99號'}]});
 await page.reload();await page.locator('#console').waitFor({state:'visible'});
 if(!(await page.locator('#history-list').isVisible()))await page.locator('#trip-history > summary').click();
 await page.locator('.history-row > summary').first().click();
 assert.equal(await page.locator('.history-edit label').filter({hasText:'起點地區'}).locator('input').inputValue(),'竹南');
 assert.equal(await page.locator('.history-edit label').filter({hasText:'終點地區'}).locator('input').inputValue(),'桃機');
 for(const width of [320,375,390,520,768]){
  await page.setViewportSize({width,height:812});
  const bounds=await page.locator('.history-edit').evaluate(form=>{const box=form.getBoundingClientRect();const fields=[...form.querySelectorAll('input,select')].map(x=>{const r=x.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom}});return{box:{left:box.left,right:box.right},fields,scroll:document.documentElement.scrollWidth,view:document.documentElement.clientWidth}});
  for(const f of bounds.fields){assert(f.left>=bounds.box.left-1&&f.right<=bounds.box.right+1,JSON.stringify({width,bounds}));}
  for(let a=0;a<bounds.fields.length;a++)for(let b=a+1;b<bounds.fields.length;b++){const x=bounds.fields[a],y=bounds.fields[b];assert(!(x.left<y.right-1&&x.right>y.left+1&&x.top<y.bottom-1&&x.bottom>y.top+1),JSON.stringify({width,x,y}));}
  assert(bounds.scroll<=bounds.view+1,JSON.stringify({width,scroll:bounds.scroll,view:bounds.view}));
 }
 await page.setViewportSize({width:375,height:812});await page.locator('.history-edit button[type=submit]').click();await page.waitForFunction(()=>!document.querySelector('.history-row').open);
 assert.deepEqual(errs,[]);console.log('PASS: arrival mandatory number and acknowledgement persistence; history route recovery, no field overlap 320/375/390/520/768 CSS pixels, save');
 }finally{if(browser)await browser.close();server.kill();await new Promise(r=>server.once('exit',r));fs.rmSync(temp,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
