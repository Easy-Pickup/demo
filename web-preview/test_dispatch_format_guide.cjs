const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/ui.js','utf8'),html=fs.readFileSync(__dirname+'/driver.html','utf8');
const today='2026-12-25';
const elements={};
const element=id=>elements[id]??={id,hidden:true,value:'',textContent:'',children:[],focus(){this.focused=true;},select(){this.selected=true;},replaceChildren(...children){this.children=children;},append(...children){this.children.push(...children);}};
let copied='', status='',draft=null,batch=null;
const c=vm.createContext({URL,URLSearchParams,console,today,$:element,tell:(id,text)=>element(id).textContent=text,
 navigator:{clipboard:{writeText:async text=>{copied=text;}}},
 document:{getElementById:element,createElement:tag=>element('mock-'+tag+'-'+Object.keys(elements).length)},
 dispatchStatus:text=>{status=text;},hideDraft:()=>{},showDraft:r=>{draft=r;},showBusinessBatch:r=>{batch=r;},
 api:async()=>({orders:[{index:1,text:'12/25 BR123 (08:30) 接機'},{index:2,error:'unreadable'}]})});
vm.runInContext(source.split("if (document.body.dataset.role")[0],c);
c.api=async()=>({orders:[{index:1,text:'12/25 BR123 (08:30) 接機'},{index:2,error:'unreadable'}]});
for(const kind of ['接機','送機','商務接送']){
 const template=c.dispatchFormatExample(kind,today);
 const rows=c.parseDispatch(template,today).rows;
 assert.equal(rows.length,1);assert.equal(rows[0].eligible,true);assert.equal(rows[0].type,kind);assert.equal(rows[0].date,today);
 assert.match(rows[0].time,/^\d\d:\d\d$/);assert(!/09\d{8}/.test(template),'no real phone in example');
}
assert.equal(c.dispatchFormatKind('不完整送機'), '送機');
const collection=c.dispatchRecoveryDraft('送機',today,null,'收1200元，附收據',true);assert(collection.text.includes('收1200元,附收據'));
assert(!c.dispatchRecoveryDraft('送機',today,null,'收1200元\n收2000元',true).text.includes('收1200元'));
assert(!c.dispatchRecoveryDraft('接機',today,null,'收1200元',false).text.includes('1200'));
assert.equal(c.dispatchFormatKind('混合接機送機',[{type:'商務接送',eligible:false}]),'商務接送');
for(const id of ['dispatch-format-guide','dispatch-format-kind','dispatch-format-example','dispatch-format-copy','dispatch-format-edit'])assert(html.includes('id="'+id+'"'));
assert(/id="dispatch-format-guide"[^>]*hidden/.test(html));
assert(!/id="dispatch-format-example"[^>]*readonly/.test(html));
const slice=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
vm.runInContext("let dispatchCandidates=[],dispatchUnresolved=[];"+slice('  let dispatchFormatSources=[]','  function showDraft(r)')+slice('  const hasUfirstLink','  let riderTimer='),c);
(async()=>{
 const raw='不完整送機派單';
 element('dispatch-text').value=raw;
 await element('parse-dispatch').onclick();
 assert.equal(element('dispatch-text').value,raw);assert.equal(element('dispatch-format-guide').hidden,false);assert.equal(element('dispatch-format-kind').value,'送機');assert(element('dispatch-format-example').value.includes('搭乘日期: \n'));
 await element('dispatch-format-copy').onclick();assert.equal(copied,element('dispatch-format-example').value);assert.equal(element('dispatch-text').value,raw);
 element('dispatch-format-edit').onclick();assert(element('dispatch-text').focused);
 c.navigator.clipboard=undefined;await element('dispatch-format-copy').onclick();assert(element('dispatch-format-example').selected);assert.equal(element('dispatch-text').value,raw);
 const partiallyParsed='12/25 (08:30) 接機\n範例乘客\n上車地點: 桃園國際機場第二航廈\n下車地點: 範例下車地址';
 element('dispatch-text').value=partiallyParsed;await element('parse-dispatch').onclick();
 assert.equal(element('dispatch-format-guide').hidden,false);
 assert(element('dispatch-format-example').value.includes('搭乘日期: 2026/12/25'));
 assert(element('dispatch-format-example').value.includes('抵達時間: 08:30'));
 assert(element('dispatch-format-example').value.includes('航班編號: \n'));
 assert(element('dispatch-format-missing').textContent.includes('航班編號'));
 element('dispatch-format-apply').onclick();assert.equal(element('dispatch-format-guide').hidden,false);
 element('dispatch-format-example').value=c.dispatchFormatExample('接機',today);
 element('dispatch-format-apply').onclick();assert.equal(element('dispatch-format-guide').hidden,true);
 assert.equal(element('dispatch-text').value,partiallyParsed);assert.equal(draft.rawOrder,partiallyParsed);assert.equal(draft.flight,'BR123');assert(draft.correctedOrder.includes('航班編號: BR123'));
 // An actual-form-equivalent example: MM/DD + flight, airport and ETA unknown.
 const partialMinimal='接機\n搭乘日期: 12/26\n抵達時間:\n航班編號: BR123\n上車航廈:\n下車地址: 測試市測試路142號\n貴賓姓名: 測試乘客\n聯絡電話: 0900000001';
 const min=c.parseDispatch(partialMinimal,today).rows[0];assert(min.eligible);assert.equal(min.date,'2026-12-26');assert.equal(min.flight,'BR123');assert.equal(min.pickup,'');assert.equal(min.time,'');assert.equal(min.dropoff,'測試市測試路142號');
 const req=c.dispatchRecoveryDraft('接機',today,min,partialMinimal,true);assert.equal(req.missing.length,0);assert(req.optional.some(x=>x.includes('抵達時間')));assert(req.optional.some(x=>x.includes('航廈')));
 assert.equal(c.parseDispatch(partialMinimal.replace('12/26','1/1'),'2026-12-31').rows[0].date,'2027-01-01');
 assert(!c.parseDispatch(partialMinimal.replace('12/26','2/30'),today).rows[0].eligible);
 assert(!c.parseDispatch(partialMinimal.replace('12/26','12/28'),today).rows[0].eligible);
 assert(!c.parseDispatch(partialMinimal.replace('BR123',''),today).rows[0].eligible);
 element('dispatch-text').value='接機\n收單';await element('parse-dispatch').onclick();assert.equal(element('dispatch-format-guide').hidden,false);
 element('dispatch-format-example').value=partialMinimal;element('dispatch-format-example').oninput();
 assert(element('dispatch-format-missing').textContent.includes('必要資料已備齊'));element('dispatch-format-apply').onclick();
 assert.equal(element('dispatch-format-guide').hidden,true);assert.equal(draft.date,'2026-12-26');assert.equal(draft.time,'');assert.equal(draft.pickup,'');assert(draft.correctedOrder.includes('12/26'));
 element('dispatch-text').value=partialMinimal;await element('parse-dispatch').onclick();assert.equal(element('dispatch-format-guide').hidden,true);assert.equal(draft.flight,'BR123');
 console.log('PASS: MM/DD year rollover, date and flight only, optional missing fields, repair and direct recognition');
 const valid='12/25 BR123 (08:30) 接機';
 element('dispatch-text').value=valid;await element('parse-dispatch').onclick();assert.equal(element('dispatch-format-guide').hidden,true);assert.equal(draft.flight,'BR123');
 const mixed=valid+'\n12/28 BR234 (09:00) 接機';
 element('dispatch-text').value=mixed;await element('parse-dispatch').onclick();assert.equal(element('dispatch-text').value,mixed);assert.equal(element('dispatch-format-guide').hidden,false);assert.equal(element('dispatch-options').children.length,2);
 assert.equal(element('dispatch-options').children[0].children[0].disabled,false);assert.equal(element('dispatch-options').children[1].children[0].disabled,true);
 const links=['https://driver.canlead.com.tw/orderdetail.aspx?id=1','https://driver.canlead.com.tw/orderdetail.aspx?id=2'];
 const input=links.join('\n');element('dispatch-text').value=input;await element('parse-dispatch').onclick();
 assert.equal(element('dispatch-text').value,input);assert.equal(element('dispatch-format-guide').hidden,false);
 assert.equal(vm.runInContext('dispatchUnresolved[0]',c),links[1]);assert.equal(vm.runInContext('dispatchCandidates.length',c),1);assert.equal(vm.runInContext('dispatchCandidates[0].ufirstSource',c),links[0]);
 assert.equal(element('dispatch-options').children[0].children[0].disabled,false);
 // Correct just the failed link; successful import remains distinct, no source overwrite.
 element('dispatch-format-example').value=c.dispatchFormatExample('送機',today);element('dispatch-format-apply').onclick();
 assert.equal(element('dispatch-text').value,input);assert.equal(vm.runInContext('dispatchCandidates.length',c),2);assert.equal(vm.runInContext('dispatchUnresolved.length',c),0);
 console.log('PASS: three standard templates parse; total/partial failures and U.first preserve input; copy/select/edit; successful retry hides guidance');
})().catch(e=>{console.error(e);process.exitCode=1});
