const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'ui.js'),'utf8');
const context=vm.createContext({URL,URLSearchParams,console});
vm.runInContext(code.split('if (document.body.dataset.role')[0],context);
const point={lat:25.12345,lon:121.23456};
const legacy=new URL(context.osmUrl(point)),closer=new URL(context.osmUrl(point,true));
assert.equal(legacy.searchParams.get('marker'),closer.searchParams.get('marker'));
assert.notEqual(legacy.searchParams.get('bbox'),closer.searchParams.get('bbox'));
const paint=code.slice(code.indexOf('  function paintDriverMapGuide'),code.indexOf('  let seenMeeting'));
const fixture=new Function(`let point={lat:25.12345,lon:121.23456,received:'2026-12-26T12:00:00+08:00'},driverMapUntil=Date.now()+45000;
let google='https://example.test/embedded';let document={hidden:false,prerendering:false};const nodes={};const $=id=>nodes[id]??(nodes[id]={hidden:true,attrs:{},removeAttribute(k){delete this.attrs[k];if(k==='href')delete this.href},getAttribute(k){return this.attrs[k]},textContent:''});
const tell=(id,x)=>$(id).textContent=x;const taipeiClock={format:()=> '12:00'};const paintETA=()=>google;const osmUrl=()=>point?'https://www.openstreetmap.org/export/embed.html':null;const driverPanel=()=>{};const markerMapEnabled=false,key="",passengerMarkerArt="";const markerMap={suspend(){$("mapframe").hidden=true;},paint(url,provider){$("mapframe").hidden=!url;return !!provider;}};${paint}
paintMap();if($('driver-map-guide').hidden||!$('driver-map-last').hidden||!$('driver-map-open').href.includes('google.com/maps/search')||$('driver-map-time').textContent!=='位置更新 12:00')throw Error('fresh Google');
google=null;driverMapUntil=0;paintMap();if($('driver-map-guide').hidden||$('driver-map-last').hidden||!$('driver-map-open').href.includes('openstreetmap.org')||$('driver-map-time').textContent!=='最後分享 12:00')throw Error('stale OSM');
point=null;paintMap();if(!$('driver-map-guide').hidden||$('driver-map-open').href||$('driver-map-time').textContent)throw Error('revoked location');
point={lat:25.1,lon:121.2};document.hidden=true;paintMap();if(!$('driver-map-guide').hidden||$('driver-map-open').href)throw Error('background privacy');
return true;`);
assert(fixture());
console.log('PASS: map label, provider-specific map link, fresh/stale indicator, revoked location and background privacy');

const anchor=1000000;assert.equal(context.etaCountdownText(8,anchor,anchor),'約 8 分鐘');assert.equal(context.etaCountdownText(8,anchor,anchor+120000),'約 6 分鐘');assert.equal(context.etaCountdownText(8,anchor,anchor+420000),'1 分鐘內');assert.equal(context.etaCountdownText(8,anchor,anchor+480000),'預估時間已到，請稍候');assert.equal(context.etaCountdownText(8,anchor,anchor+720000),'預估時間已到，請稍候');assert.equal(context.etaCountdownText(8,anchor,anchor-1000),'約 8 分鐘');console.log('PASS: local ETA countdown uses absolute elapsed time, never negative, no arrived claim');
