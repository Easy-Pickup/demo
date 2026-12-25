const assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),os=require('node:os'),fs=require('node:fs');const {chromium}=require(process.env.EP_PLAYWRIGHT||'playwright');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ep-cover-'));
const server=spawn(process.env.EP_PYTHON||'python3',['-B',path.join(__dirname,'test_dispatch_server.py'),path.join(temp,'fixture.sqlite')],{cwd:__dirname,windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'}});
let output='';server.stdout.on('data',x=>output+=x);
(async()=>{let browser;try{
for(let i=0;i<100&&!/PORT (\d+)/.test(output);i++)await new Promise(r=>setTimeout(r,100));const port=output.match(/PORT (\d+)/)?.[1];assert(port,output);const origin='http://127.0.0.1:'+port;
browser=await chromium.launch({headless:true,executablePath:process.env.EP_CHROME});
for(const [w,h] of [[320,568],[390,844],[594,806],[1280,900]]){
 const page=await browser.newPage({viewport:{width:w,height:h},reducedMotion:'reduce'});await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());await page.goto(origin+'/');await page.locator('#login').waitFor({state:'visible'});await page.locator('.driver-welcome img').evaluate(i=>i.decode());
 const info=await page.evaluate(()=>{const img=document.querySelector('.driver-welcome img'),cap=document.querySelector('.driver-welcome figcaption'),form=document.querySelector('#login'),input=document.querySelector('#secret'),btn=document.querySelector('#sign-in'),im=img.getBoundingClientRect(),c=cap.getBoundingClientRect(),b=btn.getBoundingClientRect();return {ratio:im.width/im.height,native:img.naturalWidth/img.naturalHeight,top:(c.top-im.top)/im.height,captionBottom:c.bottom,imageBottom:im.bottom,formColor:getComputedStyle(form).backgroundColor,inputColor:getComputedStyle(input).backgroundColor,bodyWidth:document.documentElement.scrollWidth,buttonBottom:b.bottom}});
 assert(Math.abs(info.ratio-info.native)<0.005,JSON.stringify(info));assert(info.top>=.715,JSON.stringify(info));assert(Math.abs(info.captionBottom-info.imageBottom)<2);assert.equal(info.formColor,info.inputColor);assert(info.bodyWidth<=w+1);assert(info.buttonBottom<=h+2,JSON.stringify({w,h,info}));
 if(w===390||w===594)await page.screenshot({path:path.join(process.env.USERPROFILE,'Downloads','EasyPickup_0.15.34_login_'+w+'.png'),fullPage:true});
 if(w===390){await page.locator('#secret').fill('isolated-test-secret-20261223');await page.locator('#sign-in').click();await page.locator('#console').waitFor({state:'visible'});}
 await page.close();console.log('PASS '+w+'x'+h+' full cover, unified input, visible sign-in');
}
}finally{if(browser)await browser.close();server.kill();await new Promise(r=>server.once('exit',r));const resolved=fs.realpathSync(temp);assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));assert(path.basename(resolved).startsWith('ep-cover-'));fs.rmSync(resolved,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1});
