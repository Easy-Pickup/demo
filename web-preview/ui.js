const $ = (id) => document.getElementById(id);
const tell = (id, text) => { $(id).textContent = text; };
function maskedTripName(value){
  if(typeof value!=='string'||!value.trim())return '';
  return value.normalize('NFKC').split(/[、,，;；\/／]/).map(part=>{
    const name=part.trim().replace(/(?:資深工程師|資深專員|資深經理|工程師|專員|副理|經理|副處長|處長|課長|組長|部長|廠長|總監|總經理|董事長|主任|先生|小姐|女士|老師)$/u,'').trim();
    if(!name)return '***';
    if(/^[㐀-鿿]\*+[㐀-鿿]?$/u.test(name))return name;
    if(/^[㐀-鿿]{2,4}$/u.test(name))return name[0]+'*'+(name.length>2?name.slice(-1):'');
    if(/^[A-Za-z][A-Za-z .'-]*[A-Za-z]$/.test(name))return name[0]+'*'+(name.length>2?name.slice(-1):'');
    return '***';
  }).join('、');
}

const taipei = new Intl.DateTimeFormat('zh-TW', {
  timeZone:'Asia/Taipei', month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
const taipeiClock=new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
let onDriverUnauthorized=()=>{}, onPassengerFailure=()=>{};
async function api(path, key, data) {
  const h = key ? {'Authorization':'Bearer ' + key} : {};
  const options = {headers:h,cache:'no-store',credentials:'same-origin',redirect:'error'};
  // Older LINE in-app browsers lack AbortSignal.timeout.
  const ctl=new AbortController(), timeout=setTimeout(()=>ctl.abort(),14000);options.signal=ctl.signal;
  if (data !== undefined) {
    options.method='POST';h['Content-Type']='application/json';options.body=JSON.stringify(data);
  }
  let res,payload;
  try{res=await fetch(path,options);payload=await res.json();}
  catch(e){
    const error=new Error(data===undefined?'重新連線中':'連線中斷，請確認後重試');
    error.network=true;if(path.startsWith('/api/passenger')&&path!=='/api/passenger/contact')onPassengerFailure(path);throw error;
  }finally{clearTimeout(timeout);}
  if(res.status===401&&path.startsWith('/api/driver/')&&path!=='/api/driver/session')onDriverUnauthorized();
  if(!res.ok){
    const error=Object.assign(new Error(payload.error||'連線失敗'),{status:res.status,code:payload.code,opensAt:payload.opens_at,remainingMs:payload.remaining_ms,followupLine:payload.code==='trip_completed'?cleanFollowupLine(payload.line):''});
    if(path.startsWith('/api/passenger')&&path!=='/api/passenger/contact')onPassengerFailure(path,error);
    throw error;
  }
  return payload;
}
const cleanFollowupLine=value=>typeof value==='string'&&value.length<=200&&/^https:\/\/(?:lin\.ee\/[A-Za-z0-9_-]+|line\.me\/(?:ti\/p\/|R\/ti\/p\/)(?:~|@|%40)?[A-Za-z0-9._-]+)$/.test(value)&&!/[\s]/.test(value)?value:'';
function pastedLineLink(value){
  if(cleanFollowupLine(value))return value;
  const links=value.match(/https?:\/\/[^\s<>「」『』。，、，；！？]+/g)||[];
  return links.length===1?cleanFollowupLine(links[0]):'';
}
const taipeiYmd=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const viewTime = v => v ? taipei.format(new Date(v)) : '尚無資料';

const rideKindLabel=kind=>({arrival:'接機',departure:'送機',business:'商務接送'})[kind]||'接機';
const stageLabels=Object.freeze({deplaned:'剛下飛機',passport:'查驗護照',bags:'等行李',bags_collected:'已拿到行李',ready_for_pickup:'乘客請司機出發',shopping:'購物中',customs:'過海關',hall:'到接機大廳',getting_ready:'準備中',at_pickup:'已到上車點'});
const flightMessages = {
  not_found:'找不到航班，請核對日期與航班。',
  ambiguous:'航班不唯一，請查桃機看板。'

};
function terminalLabel(raw){
  const value=String(raw||'').normalize('NFKC').replace(/\s/g,'').toUpperCase();
  if(/^(?:T?1|第[一1]航[廈厦])$/.test(value))return 'T1';
  if(/^(?:T?2|第[二2]航[廈厦])$/.test(value))return 'T2';
  return '';
}
function dispatchTerminal(value){
  const m=String(value||'').normalize('NFKC').match(/(?:桃園(?:國際)?機場|桃機)\s*(?:第([一二12])航[廈厦]|T([12]))/i);
  return m?(['一','1'].includes(m[1]||m[2])?'T1':'T2'):'';
}
const airportNames={TPE:'桃園機場',TSA:'松山機場',RMQ:'臺中機場',KHH:'高雄機場',TNN:'臺南機場',CYI:'嘉義機場',HUN:'花蓮機場',TTT:'臺東機場',MZG:'澎湖機場',KNH:'金門機場',LZN:'南竿機場',MFK:'北竿機場',WOT:'望安機場',CMJ:'七美機場',HCN:'恆春機場',GNI:'綠島機場',KYD:'蘭嶼機場'};
const airportAliases={TPE:'桃園(?:國際)?機場|桃機',TSA:'(?:台北|臺北)?松山(?:國際)?機場',RMQ:'(?:台中|臺中|清泉崗)(?:國際)?機場',KHH:'(?:高雄|小港)(?:國際)?機場',TNN:'(?:台南|臺南)機場',CYI:'嘉義機場',HUN:'花蓮機場',TTT:'(?:台東|臺東|豐年)機場',MZG:'(?:澎湖|馬公)機場',KNH:'(?:金門|尚義)機場',LZN:'(?:馬祖)?南竿機場',MFK:'(?:馬祖)?北竿機場',WOT:'望安機場',CMJ:'七美機場',HCN:'恆春機場',GNI:'綠島機場',KYD:'蘭嶼機場'};
function dispatchAirport(value){
  const text=String(value||'').normalize('NFKC');
  return Object.entries(airportAliases).find(([code,alias])=>new RegExp(alias+'|(?:^|[^A-Z0-9])'+code+'(?![A-Z0-9])','i').test(text))?.[0]||'';
}
function rideAirport(ride){
  return dispatchAirport(ride?.kind==='departure'?ride?.details?.dropoff:ride?.details?.pickup)||ride?.airport||'';
}
function airportNavigationTarget(ride,details=ride?.details||{}){
  if(!ride||!['arrival','departure'].includes(ride.kind))return '';
  const raw=(ride.kind==='arrival'?details.pickup:details.dropoff)||'';
  const code=dispatchAirport(raw)||ride.airport||ride.flight_airport||'';
  const terminal=terminalLabel(ride.terminal)||dispatchTerminal(raw);
  const airport=airportNames[code]||(!code&&terminal?airportNames.TPE:'');
  if(!airport)return '';
  return (code==='TPE'||!code&&terminal)&&terminal?
    '桃園國際機場第'+(terminal==='T1'?'一':'二')+'航廈':airport;
}
function flightLine(terminal,status='',full=false,airportCode=''){
  const t=terminalLabel(terminal);
  const airport=airportCode&&airportCode!=='TPE'?(airportNames[airportCode]||''):t?'桃園機場・'+(full?(t==='T1'?'第一航廈 ':'第二航廈 '):'')+t:airportCode==='TPE'?'桃園機場':'';
  return [airport,status].filter(Boolean).join('｜');
}
function tripTimeline(ride,pastedTime=''){
  const arrival=ride.kind==='arrival';
  let day=ride.day||'',time=pastedTime||'',label=arrival?'派單時間':'';
  const designated=ride.designated_time??ride.details?.designated_time??'';
  if(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(designated)){time=designated;label='指定接送';}
  else if(arrival){
    const candidate=ride.flight_time?.at||(ride.flight_change?.estimated||'');
    const parsed=Date.parse(candidate);
    if(candidate&&Number.isFinite(parsed)){
      const iso=new Date(parsed+8*3600000).toISOString();
      day=iso.slice(0,10);time=iso.slice(11,16);
      label=({actual:'實際抵達',estimated:'預計抵達',scheduled:'表訂抵達'})[ride.flight_time?.type]||'預計抵達';
    }
  }
  const shownTime=time+(ride.kind==='business'&&ride.pickup_until&&time&&label!=='指定接送'?'–'+ride.pickup_until:'');
  return {day,time,label:time?label:'',shownTime:shownTime||'時間待確認',sort:day+'T'+(time||'99:99')};
}
function signatureDispatch(raw){if(/來來(?:租賃)?簽單|需簽單/u.test(String(raw||'')))return '1';return /(?:^|[\s，,。；;])免簽(?:收|單)(?=$|[\s，,。；;])/u.test(String(raw||''))?'0':'1';}
function designatedDispatchTime(raw){
  const times=[...new Set(String(raw||'').normalize('NFKC').split(/\r?\n/).map(line=>line.match(/^\s*指定(?:接送|接機|送機|上車|接客)?時間\s*[:：]?\s*((?:[01]?\d|2[0-3]):[0-5]\d)\s*$/u)?.[1]).filter(Boolean).map(clock24))];
  return times.length===1?times[0]:'';
}
function tripDateHeading(day,expired=false){
  if(!day)return '日期待確認';
  const dt=new Date(day+'T12:00:00+08:00');
  const week=Number.isFinite(dt.getTime())?'日一二三四五六'[dt.getUTCDay()]:'';
  return (expired?'已逾期｜':'')+day.slice(5).replace('-','/')+(week?'（'+week+'）':'');
}
function flightTimeParts(change,kind,time,referenceDay=''){
  const name=kind==='departure'?'起飛':'抵達';
  const changedTime=time?.type==='actual'?time.at:change?.estimated;
  if(change?.scheduled&&changedTime&&change.scheduled.slice(0,16)!==changedTime.slice(0,16)){
    const old=change.scheduled,newTime=changedTime;
    const crossing=old.slice(0,10)!==newTime.slice(0,10);
    const clock=t=>crossing?viewTime(t):t.slice(11,16);
    return {label:(time?.type==='actual'?'實際':'預計')+name,before:clock(old),after:clock(newTime)};
  }
  const labels={scheduled:'表定',estimated:'預計',actual:'實際'};
  if(!time?.at||!labels[time.type])return null;
  const at=referenceDay&&time.at.slice(0,10)!==referenceDay?viewTime(time.at):time.at.slice(11,16);
  return {label:labels[time.type]+name,after:at};
}
function renderFlightChange(target,time){
  target.hidden=!time;
  if(!time){target.replaceChildren();return;}
  const label=document.createElement('span');label.textContent=time.label;
  const value=document.createElement('strong');value.textContent=time.after;
  if(time.before){
    const originalLabel=document.createElement('span');originalLabel.className='sr-only';originalLabel.textContent='原表定時間：';
    const old=document.createElement('s');old.className='flight-time-old';old.textContent=time.before;
    target.replaceChildren(label,originalLabel,old,value);
  }else target.replaceChildren(label,value);
}
function paintFlight(f, stateId, rowsId, kind='passenger', timeInHeader=false) {
  f=f||{};
  tell(stateId,f.state === 'available' ? (f.remark || '') : (flightMessages[f.state] || ''));
  const suffix=kind==='departure'?'起飛':'抵達';
  const bestTime=f.actual?['實際'+suffix,viewTime(f.actual)]:f.estimated?['預計'+suffix,viewTime(f.estimated)]:f.scheduled?['表定'+suffix,viewTime(f.scheduled)]:null;
  const rows = f.state === 'available' ? [
    ...(kind!=='passenger'&&f.source ? [['資料來源',f.source]] : []), ...(kind==='passenger'&&f.terminal ? [['航廈',f.terminal]] : []), ...(kind!=='passenger'&&f.other_end ? [[kind==='departure'?'飛往':'來自',f.other_end]] : []), ...(bestTime&&!timeInHeader ? [bestTime] : [])
  ] : [];
  $(rowsId).replaceChildren(...rows.flatMap(([label,val])=>{
    const a=document.createElement('dt'),b=document.createElement('dd');
    a.textContent=label;b.textContent=val;return [a,b];
  }));
  return Boolean($(stateId).textContent || rows.length);
}
function etaCountdownText(minutes,measuredAt,now=Date.now()){
  const elapsed=Number.isFinite(measuredAt)?Math.max(0,now-measuredAt):0;
  const left=Math.max(0,Math.ceil(minutes-elapsed/60000));
  return left===0?'預估時間已到，請稍候':left===1?'1 分鐘內':'約 '+left+' 分鐘';
}
function osmUrl({lat,lon},closer=false) {
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85||Math.abs(lon)>180)return null;
  const clamp=(x,m)=>Math.max(-m,Math.min(m,x)).toFixed(5);
  const url=new URL('https://www.openstreetmap.org/export/embed.html');
  url.search=new URLSearchParams({
    bbox:[clamp(lon-(closer ? .004 : .007),180),clamp(lat-(closer ? .003 : .005),85),clamp(lon+(closer ? .004 : .007),180),clamp(lat+(closer ? .003 : .005),85)].join(','),
    layer:'mapnik',marker:lat.toFixed(5)+','+lon.toFixed(5)
  });
  return url.href;
}
// Isolated Maps JS iframe. One map instance per visible sharing session;
// subsequent points are messages, never a new map load.
async function requestMarkerConfig(path,key){
  const ctl=new AbortController();const timeout=setTimeout(()=>ctl.abort(),8000);
  try{
    const headers={'Content-Type':'application/json'};
    if(key)headers.Authorization='Bearer '+key;
    const reply=await fetch(path,{method:'POST',headers,body:'{}',credentials:'same-origin',cache:'no-store',redirect:'error',signal:ctl.signal});
    return reply.ok?await reply.json():null;
  }catch{return null;}finally{clearTimeout(timeout);}
}
function createMarkerMap(frame,kind,changed,notice=null){
  let mode='',seq=0,busy=false,failed=false,ready=false,drawn=false,config=null,point=null,last='',timer=null,googlePreferred=false,vehicleArt='',lastArt='';
  const originalSandbox=frame.getAttribute('sandbox');
  const hideNotice=()=>{
    if(!notice)return;
    notice.hidden=true;
    notice.querySelector('a')?.removeAttribute('href');
  };
  function googleUnavailable(p){
    frame.hidden=true;frame.removeAttribute('src');
    if(notice){
      const link=notice.querySelector('a');
      if(link)link.href='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(p.lat+','+p.lon);
      notice.hidden=false;
    }
    return true;
  }
  const clear=()=>{
    seq++;busy=false;ready=false;drawn=false;config=null;point=null;last='';vehicleArt='';lastArt='';clearTimeout(timer);
    if(mode==='dynamic'){
      frame.contentWindow?.postMessage({type:'ep-map-clear'},'*');
      frame.removeAttribute('src');frame.setAttribute('sandbox',originalSandbox);
    }
    mode='';
  };
  const send=()=>{
    if(!ready||!point||mode!=='dynamic')return;
    const coord=point.lat+','+point.lon;
    if(last===coord&&lastArt===vehicleArt)return;
    last=coord;lastArt=vehicleArt;
    frame.contentWindow?.postMessage({type:'ep-map-point',point,config:{...config,kind},...(kind==='car'?{vehicleArt}: {})},'*');
  };
  addEventListener('message',e=>{
    if(e.source!==frame.contentWindow||e.origin!=='null'||mode!=='dynamic')return;
    if(e.data?.type==='ep-map-ready'){ready=true;send();}
    else if(e.data?.type==='ep-map-drawn'){drawn=true;clearTimeout(timer);changed();}
    else if(e.data?.type==='ep-map-error'){failed=true;clear();changed();}
  });
  function paint(url,google,p,enabled,request,art=''){
    if(!url||!p){
      clear();googlePreferred=false;failed=false;hideNotice();frame.hidden=true;frame.removeAttribute('src');return false;
    }
    if(enabled)googlePreferred=true;
    hideNotice();frame.hidden=false;point={lat:p.lat,lon:p.lon};vehicleArt=kind==='car'&&typeof art==='string'&&art.length<=65536&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(art)?art:'';
    if(mode==='dynamic'){
      if(!enabled){clear();point={lat:p.lat,lon:p.lon};}
      else {send();return true;}
    }
    // Prefer the configured map from the start. Do not flash an OSM/Embed
    // iframe while obtaining the Google configuration on every foreground open.
    if(enabled&&!failed){
      if(mode!=='pending'){
        mode='pending';frame.removeAttribute('src');
        busy=true;const epoch=++seq;
        Promise.resolve().then(request).then(result=>{
          if(epoch!==seq||!point||mode!=='pending')return;
          busy=false;
          if(!result?.config){failed=true;mode='';changed();return;}
          config=result.config;mode='dynamic';ready=false;drawn=false;last='';
          frame.setAttribute('sandbox','allow-scripts');frame.referrerPolicy='strict-origin';
          frame.src='/google-marker-map.html';
          timer=setTimeout(()=>{if(mode==='dynamic'&&!drawn){failed=true;clear();changed();}},14000);
          changed();
        }).catch(()=>{if(epoch===seq){failed=true;busy=false;mode='';changed();}});
      }
      return true;
    }
    if(mode==='pending'){clear();point={lat:p.lat,lon:p.lon};}
    // Once configured for Google, never silently change to OSM/Embed. An
    // actual SDK/config failure keeps a direct Google link to the valid point.
    if(googlePreferred){mode='unavailable';return googleUnavailable(p);}
    mode='fallback';frame.referrerPolicy=google?'strict-origin-when-cross-origin':'no-referrer';
    if(frame.getAttribute('src')!==url)frame.src=url;
    return Boolean(google);
  }
  function suspend(){
    hideNotice();frame.hidden=true;
    // Reuse only a successfully loaded, sandboxed map. No new positions
    // while hidden; explicit revoke/expiry/trip change still unloads it.
    if(mode==='dynamic'&&drawn){
      point=null;last='';vehicleArt='';lastArt='';
      frame.contentWindow?.postMessage({type:'ep-map-clear'},'*');
    }else{
      clear();frame.removeAttribute('src');
    }
  }
  return {paint,clear,suspend};
}
// Watch and one-shot position callbacks may arrive out of capture order.
function driverFixIsUsable(next,previous){
  if(!previous||!Number.isFinite(next?.timestamp)||!Number.isFinite(previous.timestamp))return true;
  if(next.timestamp<previous.timestamp)return false;
  const a=next.coords,b=previous.coords;
  if(next.timestamp===previous.timestamp&&(a.latitude!==b.latitude||a.longitude!==b.longitude))return false;
  if(next.timestamp-previous.timestamp<45000&&b.accuracy<=100&&a.accuracy>Math.max(200,b.accuracy*4)){
    const lat=(a.latitude-b.latitude)*111000,lon=(a.longitude-b.longitude)*111000*Math.cos(b.latitude*Math.PI/180);
    if(Math.hypot(lat,lon)>Math.max(200,a.accuracy*2+b.accuracy))return false;
  }
  return true;
}
function passengerUrl(invite, origin, waitPage) {
  if(!/^[A-Za-z0-9_-]{43}$/.test(invite))return '';
  // A 132-bit HMAC alias, resolved to the same canonical invite by the server.
  // Do not include contact data in the URL; the existing contact endpoint handles it.
  const short=invite.slice(0,22);
  if(waitPage&&origin==='https://easy-pickup-preview.onrender.com')
    return 'https://easy-pickup.github.io/demo/p/#'+short;
  return new URL('/p#'+short,origin).href;
}
function cleanVehicleDescription(value) {
  const raw=String(value||'').trim();
  return raw.length<=40&&!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(raw)?raw:null;
}
function carColorAndModel(description){
  const zh='(?:深|淺|霧面|珍珠|金屬)?(?:黑|白|灰|銀|紅|藍|綠|黃|橘|橙|棕|咖啡|米|香檳|金|紫)色';
  const en='(?:(?:dark|light|metallic|pearl) )?(?:black|white|gray|grey|silver|red|blue|green|yellow|orange|brown|beige|gold|purple)';
  const prefix=description.match(new RegExp('^('+zh+'|'+en+'(?= |$))','i'));
  const suffix=prefix?null:description.match(new RegExp(' (?:('+zh+'|'+en+'))$','i'));
  const color=prefix?.[1]||suffix?.[1]||'';
  const model=prefix?description.slice(prefix[0].length).trim():suffix?description.slice(0,suffix.index).trim():description;
  return {color,model};
}
function approachMinutes(value) {
  const text=String(value??'').normalize('NFKC').trim();
  if(!text)return '';
  if(!/^\d{1,3}$/.test(text)||Number(text)<1||Number(text)>180)return null;
  return String(Number(text));
}
function effectiveApproachMinutes(value){return approachMinutes(value)||'15';}
function smsDraft(r,url) {
    const v=r.vehicle||{};
    const day=typeof r.day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(r.day)?r.day.slice(5).replace('-','/'):'';
    const departure=r.kind==='departure';
    const flight=String(r.flight||'').trim();
    const greeting=r.kind==='business'?'您好，我是您的商務接送司機。':departure?
      '您好，我是您的送機司機'+(flight?'（'+flight+' 班機）':'')+'。':
      flight?'您好，我是 '+[day,flight].filter(Boolean).join(' ')+' 班機的接機司機。':
      '您好，我是您的'+(day?' '+day+' ':'')+'接機司機。';
    const description=cleanVehicleDescription(v.description);
    const car=[v.plate?'車牌：'+v.plate:'',description].filter(Boolean).join('｜');
    const lines=(...values)=>values.filter(Boolean).join('\n');
    const sections=(...values)=>values.filter(Boolean).join('\n\n');
    const contact=lines(car,v.phone?'手機（電話／簡訊）：'+v.phone:'');
    if(r.kind!=='arrival'){
      const time=r.kind==='business'&&r.details?.pickup_until&&r.details.pickup_until!==r.dispatchTime?r.dispatchTime+'–'+r.details.pickup_until:r.dispatchTime;
      const when=[day,time].filter(Boolean).join(' ');
      const body=when?'我將於 '+when+' 在約定的上車地點等候。':'我將於約定的時間與上車地點等候。';
      const linkSection=url?lines('接送協助APP連結：','回報等車地點、查看司機分享的位置。',url):'';
      return sections(greeting,body,contact,linkSection);
    }
    const minutes=effectiveApproachMinutes(r.details?.approach_minutes);
    const body=lines('請您通過護照查驗、拿好行李後通知我出發。','到航廈外等車時，再請回報您所在的號碼。',minutes?'我到會面點約需 '+minutes+' 分鐘。':'');
    const linkSection=url?lines('接送協助APP連結：','通知司機出發、回報等車號碼，可讓司機直接前往接您，減少您的等候時間。',url):'';
    return sections(greeting,body,contact,linkSection);
}
function normalizeRecipient(value) {
  const raw=String(value||'').normalize('NFKC').trim();
  if(!/^[+\d() .-]*$/.test(raw))return '';
  const number=raw.replace(/[() .-]/g,'');
  if(/^\+8860[2-9]\d{7,8}$/.test(number))return '+886'+number.slice(5);
  return /^\+?[0-9]{8,15}$/.test(number)?number:'';
}
const carPhotoKey='ep-driver-photo-v1';
const photoPayloadMax=87384;
function photoSource(jpeg){
  return typeof jpeg==='string'&&jpeg.length<=photoPayloadMax&&/^\/9j[A-Za-z0-9+/]+={0,2}$/.test(jpeg)?'data:image/jpeg;base64,'+jpeg:'';
}
// Only a tiny derived image of the already passenger-visible configured photo
// enters the map iframe. No account, plate, trip, or original photo metadata.
function vehicleMarkerThumbnail(img){
  try{
    if(!img?.naturalWidth||!img.naturalHeight)return '';
    const c=document.createElement('canvas'),scale=Math.min(128/img.naturalWidth,88/img.naturalHeight,1);
    c.width=Math.max(1,Math.round(img.naturalWidth*scale));c.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=c.getContext('2d');if(!ctx)return '';
    ctx.drawImage(img,0,0,c.width,c.height);
    // Remove only connected light neutral background, never interior highlights.
    const pixels=ctx.getImageData(0,0,c.width,c.height),a=pixels.data,w=c.width,h=c.height,visited=new Uint8Array(w*h),stack=[];
    for(let x=0;x<w;x++){stack.push(x,(h-1)*w+x);}
    for(let y=0;y<h;y++){stack.push(y*w,y*w+w-1);}
    while(stack.length){
      const i=stack.pop();if(visited[i])continue;visited[i]=1;const k=i*4;
      if(Math.min(a[k],a[k+1],a[k+2])<211||Math.max(a[k],a[k+1],a[k+2])-Math.min(a[k],a[k+1],a[k+2])>23)continue;
      a[k+3]=0;const x=i%w,y=Math.floor(i/w);
      if(x)stack.push(i-1);if(x<w-1)stack.push(i+1);if(y)stack.push(i-w);if(y<h-1)stack.push(i+w);
    }
    let x0=w,y0=h,x1=-1,y1=-1;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(a[(y*w+x)*4+3]){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
    if(x1<x0||y1<y0)return '';
    ctx.putImageData(pixels,0,0);
    const out=document.createElement('canvas');out.width=x1-x0+1;out.height=y1-y0+1;out.getContext('2d').drawImage(c,x0,y0,out.width,out.height,0,0,out.width,out.height);
    const src=out.toDataURL('image/png');return src.length<=65536?src:'';
  }catch{return '';}
}
function paintCarPhoto(id,jpeg){
  const img=$(id), src=photoSource(jpeg);
  img.hidden=!src;
  if(src){if(img.getAttribute('src')!==src)img.setAttribute('src',src);}
  else img.removeAttribute('src');
}
async function resizeCarPhoto(file){
  if(!file||file.size>12*1024*1024||!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type))
    throw new Error('請選擇可讀取的相片（12 MB 以內）。');
  const objectUrl=URL.createObjectURL(file);
  try{
    const image=await new Promise((resolve,reject)=>{
      const img=new Image();
      img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('讀不到這張照片，請試試 JPG 或 PNG。'));
      img.src=objectUrl;
    });
    if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>42000000)
      throw new Error('照片尺寸太大，請縮小後再選。');
    const canvas=document.createElement('canvas');
    const ratio=Math.min(1,480/Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
    const ctx=canvas.getContext('2d',{alpha:false});
    if(!ctx)throw new Error('此瀏覽器無法處理車照。');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    for(const quality of [.84,.72,.60,.46,.32]){
      const jpeg=canvas.toDataURL('image/jpeg',quality).slice('data:image/jpeg;base64,'.length);
      if(photoSource(jpeg))return jpeg;
    }
    throw new Error('照片無法壓縮，請試另一張。');
  }finally{URL.revokeObjectURL(objectUrl);}
}
// One action response per page. Clearing a background task must not erase a newer response.
function makeActionStatus(render){
  let source='', message='';
  const paint=()=>render(message);
  return {
    set(next,text=''){
      if(text){source=next;message=text;}
      else if(source===next){source='';message='';}
      paint();
    },
    clear(){source='';message='';paint();},
    paint
  };
}
function makeRideChat(side, group, callId, toggleId, postStatus){
  if(side==='driver')$('ep-companion-reaction')?.addEventListener('animationend',e=>{
    if(e.target===e.currentTarget&&e.animationName==='ep-companion-hop')
      e.currentTarget.classList.remove('ep-hop');
  });
  const box=$('ride-chat'), toggle=$(toggleId), log=$('chat-log'), input=$('chat-input');
  const send=$('chat-send'), sms=$('chat-sms'), call=$(callId);
  const line=side==='passenger'?$('active-line'):null;
  if(side==='passenger')for(const image of document.querySelectorAll('.line-brand')){
    const alt=image.nextElementSibling;
    if(!alt||!alt.classList.contains('line-brand-alt'))continue;
    const sync=()=>{const failed=image.complete&&!image.naturalWidth;image.hidden=failed;alt.hidden=!failed;};
    image.addEventListener('load',sync);image.addEventListener('error',sync);sync();
  }
  let path='', key=null, scope='', epoch=0, revision='', running=null, ack=0, stamp='', nonce='', nonceText='', nonceRevision='', phoneFallback=false;
  const visible=()=>!document.hidden&&!document.prerendering&&!box.hidden;
  const available=()=>Boolean(path);
  function contact(){
    $(group).hidden=call.hidden&&toggle.hidden&&(!line||line.hidden);
  }
  function syncChatMode(){
    const web=available();
    toggle.hidden=!(web||phoneFallback);
    $('chat-form').hidden=!web;log.hidden=!web;
    const hint=$('chat-unavailable');if(hint)hint.hidden=web||!phoneFallback;
    if(!web&&!phoneFallback){box.hidden=true;toggle.setAttribute('aria-expanded','false');}
    toggle.setAttribute('aria-label',web?'行程訊息':'手機簡訊');
    toggle.title=web?'行程訊息':'手機簡訊';
  }
  function setPhone(value,allowFallback=false){
    const phone=normalizeRecipient(value);
    phoneFallback=side==='driver'&&allowFallback&&!!phone;
    call.hidden=sms.hidden=!phone;
    if(phone){call.href='tel:'+phone;sms.href='sms:'+phone;}
    else {call.removeAttribute('href');sms.removeAttribute('href');}
    syncChatMode();contact();
  }
  let lastBadge=null;
  function setBadge(unread){
    const count=Number.isInteger(unread)&&unread>0?unread:0;
    if(side==='driver'){
      const mascot=$('ep-companion-reaction');
      if(mascot){
        if(!count||!box.hidden)mascot.classList.remove('ep-hop');
        else if(lastBadge!==null&&count>lastBadge&&!document.hidden&&!document.prerendering){
          mascot.classList.remove('ep-hop');
          // Restart only for a fresh increase, never on a refresh or an unchanged poll.
          void mascot.offsetWidth;
          mascot.classList.add('ep-hop');
        }
      }
      lastBadge=count;
    }
    shown('chat-unread',count?String(count):'');
    toggle.setAttribute('aria-label',count?'行程訊息，'+count+' 則未讀':available()?'行程訊息':'手機簡訊');
  }
  function controls(){
    send.disabled=!available()||!revision||Boolean(running)||!input.value.trim();
  }
  function configure(next='',nextKey=null,nextScope=''){
    if(next===path&&nextKey===key&&nextScope===scope)return;
    path=next;key=nextKey;scope=nextScope;epoch++;revision='';ack=0;running=null;stamp='';
    nonce='';nonceText='';nonceRevision='';
    input.value='';log.replaceChildren();
    box.hidden=true;toggle.setAttribute('aria-expanded','false');syncChatMode();
    setBadge(0);lastBadge=null;postStatus('chat','');controls();contact();
  }
  function render(state){
    if(!state||typeof state.revision!=='string'||!Array.isArray(state.messages))
      throw new Error('暫時無法讀取對話。');
    if(revision!==state.revision){revision=state.revision;ack=0;stamp='';}
    setBadge(state.unread);
    const signature=JSON.stringify(state.messages.map(m=>[m.id,m.from,m.text,m.at,m.seen]));
    if(signature!==stamp&&!box.hidden){
      const shouldScroll=!stamp||log.scrollHeight-log.scrollTop-log.clientHeight<44;
      const rows=state.messages.map(m=>{
        const row=document.createElement('div'), body=document.createElement('p'), meta=document.createElement('small');
        const mine=m.from===side;
        row.className='chat-bubble'+(mine?' mine':'');
        body.textContent=m.text;
        const at=Number.isFinite(Date.parse(m.at))?taipeiClock.format(new Date(m.at)):'';
        meta.textContent=[mine?(m.seen?'已讀':''):side==='driver'?'乘客':'司機',at].filter(Boolean).join(' ');
        row.append(body);if(meta.textContent)row.append(meta);return row;
      });
      log.replaceChildren(...rows);stamp=signature;
      if(shouldScroll)log.scrollTop=log.scrollHeight;
    }
    return Math.max(0,...state.messages.filter(m=>m.from!==side).map(m=>m.id));
  }
  async function request(payload){
    if(!available()||running||!visible())return;
    const scope=epoch, url=path, secret=key, lock={};running=lock;controls();
    try{
      const state=await api(url,secret,payload);
      if(epoch!==scope)return;
      if(payload?.text&&input.value.trim()===payload.text){input.value='';nonce='';nonceText='';nonceRevision='';}
      const seen=render(state);
      postStatus('chat','');
      if(visible()&&state.unread>0&&seen>ack){
        const result=await api(url,secret,{revision,seen_through:seen});
        if(epoch!==scope)return;
        ack=seen;
        // Only render a fresh batch when actually opened. A new message arriving
        // during the acknowledgement is picked up and acknowledged on the next poll.
        render(result);
      }
    }catch(e){
      if(epoch!==scope)return;
      if(e.status===401||e.status===404||e.code==='chat_closed'){
        configure();return;
      }
      if(e.code==='chat_changed'){revision='';ack=0;stamp='';log.replaceChildren();}
      postStatus('chat',e.message||'連線中斷，請再試一次。');
    }finally{
      if(running===lock){running=null;controls();}
    }
  }
  function poll(unread){
    if(!available())return;
    if(visible())return request();
    setBadge(unread);
  }
  toggle.onclick=()=>{
    if(!available()&&!phoneFallback)return;
    box.hidden=!box.hidden;toggle.setAttribute('aria-expanded',String(!box.hidden));
    if(!box.hidden){if(side==='driver')$('ep-companion-reaction')?.classList.remove('ep-hop');stamp='';request();}
  };
  $('chat-form').onsubmit=async e=>{
    e.preventDefault();
    if(!available()||!visible()||!revision||running)return;
    const text=input.value.trim();
    if(!text||text.length>300)return;
    try{
      if(nonceText!==text||nonceRevision!==revision){nonce=crypto.randomUUID();nonceText=text;nonceRevision=revision;}
      await request({text,nonce,revision});
    }catch{postStatus('chat','無法傳送，請用電話或手機簡訊聯絡。');}
  };
  input.oninput=controls;
  document.addEventListener?.('visibilitychange',()=>{if(visible())request();});
  function setLine(value){
    if(!line)return;
    const url=cleanFollowupLine(value);
    if(url)line.href=url;else line.removeAttribute('href');
    line.hidden=!url;contact();
  }
  return {configure,setPhone,setLine,poll};
}

function dispatchPhones(raw) {
  const text=raw.normalize('NFKC');
  const found=[];
  for(const m of text.matchAll(/(?<![+\d])(?:\+886[- ()]*0?[- ()]*9|09)(?:[- ()]*\d){8}(?!\d)/g)){
    found.push(normalizeRecipient(m[0]));
  }
  for(const line of text.split(/\r?\n/)){
    const labeled=line.match(/(?:手機|電話|聯絡號碼|Tel)\s*[:：]?\s*(\+?[0-9(][0-9(). -]+)\s*$/i);
    const standalone=line.match(/^\s*(0[2-8][ -]\d{3,4}[ -]\d{3,4})\s*$/);
    if(labeled||standalone)found.push(normalizeRecipient((labeled||standalone)[1]));
  }
  return [...new Map(found.filter(Boolean).map(n=>[n.replace(/^\+886/,'0'),n])).values()];
}
function dispatchAddresses(raw) {
  const lines=raw.split(/\r?\n/);
  const result={pickup:'',dropoff:''};
  const label=/^\s*(上車|下車)\s*(?:地點|地址|位置)\s*[:：]?\s*(.*)$/;
  const stop=/^(?:上車|下車|備註|聯絡|乘客|手機|電話|航班|行李|簽單|來來簽單)/;
  for(let i=0;i<lines.length;i++){
    const m=lines[i].match(label);
    if(!m)continue;
    const key=m[1]==='上車'?'pickup':'dropoff';
    const next=(lines[i+1]||'').trim();
    const value=(m[2]||(!stop.test(next)&&!/^\+?[\d\s()-]{8,}$/.test(next)?next:'')).trim();
    if(value)result[key]=value.slice(0,120);
  }
  return result;
}
function directionsUrl(address) {
  if(!address)return '';
  const url=new URL('https://www.google.com/maps/dir/');
  url.search=new URLSearchParams({api:'1',destination:address,travelmode:'driving'});
  return url.href;
}
function clock24(value) {
  const m=String(value||'').normalize('NFKC').trim().match(/^([01]?\d|2[0-3]):?([0-5]\d)$/);
  if(!m||(!String(value).normalize('NFKC').includes(':')&&m[1].length!==2))return '';
  return m[1].padStart(2,'0')+':'+m[2];
}
function dispatchClock(value){
  const m=value.match(/(?<![0-9])(?:(凌晨|早上|上午|中午|下午|晚上|傍晚|AM|PM)\s*)?(\d{1,2}):([0-5]\d)(?![0-9])(?:\s*(AM|PM)\b)?/i);
  if(!m)return '';
  const period=s=>/^(凌晨|早上|上午|AM)$/i.test(s)?'AM':/^(下午|晚上|傍晚|PM)$/i.test(s)?'PM':s;
  const prefix=period(m[1]||''),suffix=(m[4]||'').toUpperCase();
  if(prefix&&suffix&&prefix!==suffix)return '';
  const half=prefix||suffix;let h=Number(m[2]);
  if(half==='中午'){
    if(h!==12)return '';
  }else if(half){
    if(h>23||(half==='AM'&&h>12)||(half==='PM'&&h===0))return '';
    if(h<=12)h=h%12+(half==='PM'?12:0);
  }
  return clock24(h+':'+m[3]);
}
function parseBusinessDispatch(input,today) {
  const original=input.slice(0,6000).split(/\r?\n/);
  const lines=original.map(v=>v.normalize('NFKC').trim());
  const header=/^(?:(20\d{2})[年/.-])?(\d{1,2})[月/.-](\d{1,2})日?(?!\d)/;
  const starts=lines.flatMap((v,i)=>header.test(v)?[i]:[]);
  const label=/^(上車|停靠|下車)\s*(?:地點|地址|位置)\s*:?\s*(.*)$/;
  const rows=[];
  for(const [j,start] of starts.entries()){
    const end=starts[j+1]??lines.length;
    const h=lines[start].match(header);
    const next=lines.slice(start+1,end).find(x=>x)||'';
    if(!/商務接送/.test(lines[start])&&!/^商務接送$/.test(next))continue;
    const base=Date.parse(today+'T00:00:00Z'),year=Number(today.slice(0,4));
    const suffix='-'+h[2].padStart(2,'0')+'-'+h[3].padStart(2,'0');
    const dates=(h[1]?[Number(h[1])]:[year,year-1,year+1]).map(y=>y+suffix)
      .filter(d=>Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d)
      .sort((a,b)=>Math.abs(Date.parse(a)-base)-Math.abs(Date.parse(b)-base));
    const date=dates[0]||'',delta=(Date.parse(date)-base)/86400000;
    const rawOrder=original.slice(starts.length===1?0:start,end).join('\n');
    const labels=lines.slice(start+1,end).flatMap((v,k)=>{const m=v.match(label);return m?[{i:start+1+k,type:m[1],inline:m[2]}]:[]});
    const stops=labels.filter(x=>x.type==='停靠'),drops=labels.filter(x=>x.type==='下車');
    const cleanAddress=(a)=>a.replace(/[（(]\s*(?:約\s*)?\d{1,2}:\d{2}.*$/,'').trim();
    const valuesFor=(x)=>{
      const lim=labels.find(y=>y.i>x.i)?.i??end;
      return [x.inline,...lines.slice(x.i+1,lim)].filter(Boolean).filter(v=>!/(?:簽單|備註)[。.!！]?\s*$/.test(v));
    };
    const stop=stops.map(x=>valuesFor(x).filter(v=>!/待確認|再跟客人確認/.test(v)).join(' ')).join('；').slice(0,120);
    const dropValues=drops.flatMap(valuesFor);
    const pending=dropValues.some(v=>/待確認|再.{0,8}確認/.test(v));
    const dropoff=dropValues.filter(v=>!/待確認|再.{0,8}確認/.test(v)).join(' ').slice(0,120);
    const picks=labels.filter(x=>x.type==='上車');
    let previousEnd=start;
    for(const [k,x] of picks.entries()){
      const addrIndex=x.inline?x.i:lines.findIndex((v,i)=>i>x.i&&i<end&&!!v);
      const source=x.inline||(addrIndex>=0&&!label.test(lines[addrIndex])?lines[addrIndex]:'');
      const context=lines.slice(previousEnd+1,x.i).filter(Boolean);
      const last=context.at(-1)||'';
      // A phone on a standalone line belongs only to this preceding pickup section.
      const numbers=dispatchPhones(context.join('\n'));
      const who=(/^[+\d() .-]+:?$/.test(last)?context.at(-2)||'':last)
        .replace(/(?:\+886[- ()]*0?[- ()]*9|09)(?:[- ()]*\d){8}/g,'').replace(/^(?:聯絡人|乘客)\s*:?\s*/,'').replace(/[:：\s]+$/,'').trim();
      const times=[...source.matchAll(/\d{1,2}:[0-5]\d/g)].map(m=>clock24(m[0])).filter(Boolean);
      const time=times[0]||(k===0?dispatchClock(lines[start]):'');
      const range=times.length>1&&/[~～–—-]/.test(source)?times[1]:'';
      const reason=!date?'日期無效':delta!==0&&delta!==1?'非今日或明日':'';
      rows.push({date,time,checkTime:!time||numbers.length>1,type:'商務接送',flight:'',reason,eligible:!reason,
        rawOrder,pickup:cleanAddress(source).slice(0,120),dropoff,stop,rider_name:who.slice(0,60),
        recipient:numbers.length===1?numbers[0]:'',pickup_until:range>=time?range:'',dropoff_pending:pending?'1':''});
      previousEnd=Math.max(x.i,addrIndex);
    }
    if(!picks.length)rows.push({date,time:dispatchClock(lines[start]),type:'商務接送',flight:'',reason:'',eligible:delta===0||delta===1,rawOrder,pickup:'',dropoff,stop,rider_name:'',recipient:'',pickup_until:'',dropoff_pending:pending?'1':''});
  }
  return rows.slice(0,20);
}
function parseLegacyDispatch(input,today) {
  const base=Date.parse(today+'T00:00:00Z'), year=Number(today.slice(0,4));
  const seen=new Set(), rows=[];
  const original=input.slice(0,6000).split(/\r?\n/);
  const lines=original.map(line=>line.normalize('NFKC'));
  const dateHeader=/^(?:(20\d{2})[年/.-])?(\d{1,2})[月/.-](\d{1,2})日?(?!\d)/;
  const starts=lines.flatMap((line,i)=>{
    if(!dateHeader.test(line.trim()))return [];
    const continuation=lines.slice(i+1).find(v=>v.trim())?.trim()||'';
    const standaloneKind=/^(接機|送機)(?:\s+[A-Z0-9]{2}[ -]?\d{1,4}[A-Z]?)?$/i.test(continuation);
    return /接機|送機|商務接送/.test(line)||standaloneKind||/^商務接送$/.test(continuation)?[i]:[];
  });
  const ends=new Map(starts.map((i,j)=>[i,starts[j+1]??lines.length]));
  for(const [index,raw] of lines.entries()){
    const line=raw.trim().toUpperCase();
    const m=line.match(dateHeader);
    if(!m)continue;
    if(!ends.has(index))continue;
    const boundary=ends.get(index);
    const continuation=lines.slice(index+1,boundary).map(v=>v.trim().toUpperCase()).filter(Boolean);
    const kindOnLine=line.match(/接機|送機/);
    const extra=kindOnLine?'':continuation.shift()||'';
    const t=kindOnLine||extra.match(/^(接機|送機)(?=\s|$)/);
    if(!t)continue;
    const type=t[0];
    const tail=line.slice(m[0].length)+' '+extra;
    const all=[...tail.matchAll(/(?<![A-Z0-9])([A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])[ -]?(\d{1,4}[A-Z]?)(?![A-Z0-9])/g)];
    // A wrapped LINE header may put a bare flight number on the next nonblank line.
    const rawOrder=original.slice(starts.length===1?0:index,boundary).join('\n');
    const next=continuation[0]||'';
    const wrapped=next.match(/^([A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])[ -]?(\d{1,4}[A-Z]?)$/);
    const flights=[...new Set([...all,...(wrapped?[wrapped]:[])].map(x=>x[1]+x[2]))];

    const explicit=type==='送機'
      ? /(?:上車|出發|到府)\s*時間\s*:?\s*/
      : /(?:預計\s*)?(?:班機\s*)?(?:抵達|到達|降落|到站)\s*時間\s*:?\s*/;
    const labeled=lines.slice(index,boundary).map(value=>{
      const match=explicit.exec(value);
      if(!match)return null;
      return dispatchClock(value.slice(match.index+match[0].length));
    }).filter(value=>value!==null);
    const times=[...new Set(labeled)];
    const headerTime=dispatchClock(tail);
    const headerPickup=type==='送機'&&!flights.length&&headerTime;
    const time=times.length===1?times[0]:!times.length&&(type==='接機'||headerPickup)?headerTime:'';
    const checkTime=times.length>1||times.includes('')||(type==='送機'&&!times.length&&!!headerTime);
    const suffix='-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
    const dates=(m[1]?[Number(m[1])]:[year,year-1,year+1]).map(y=>y+suffix).filter(d=>{
      const n=Date.parse(d+'T00:00:00Z');return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===d;
    }).sort((a,b)=>Math.abs(Date.parse(a)-base)-Math.abs(Date.parse(b)-base));
    const date=dates[0]||'';
    const delta=(Date.parse(date)-base)/86400000;
    const flight=flights.length===1?flights[0]:'';
    const reason=!date?'日期無效':flights.length>1?'請核對航班':
      !flight&&type==='接機'?'找不到航班號':delta!==0&&delta!==1?'非今日或明日':'';
    const dedup=rawOrder;
    if(seen.has(dedup))continue;
    seen.add(dedup);
    const addresses=dispatchAddresses(rawOrder);
    const printedAirport=dispatchAirport(line)||lines.slice(index+1,boundary).map(v=>v.trim()).filter(v=>v.length<=30&&/(?:機場|^[A-Z]{3}$)/.test(v)).map(dispatchAirport).find(Boolean);
    if(printedAirport&&printedAirport!=='TPE'){
      const key=type==='接機'?'pickup':'dropoff';
      if(!addresses[key])addresses[key]=airportNames[printedAirport]||'';
    }else if(printedAirport==='TPE'&&type==='接機'&&!addresses.pickup){
      addresses.pickup='桃園機場';
    }
    if(type==='送機'&&!addresses.dropoff){
      const terminalLine=lines.slice(index+1,boundary).map(x=>x.trim()).find(x=>/^桃園(?:國際)?機場\s*(?:第[一二12]航[廈厦]|T[12])$/i.test(x));
      if(terminalLine)addresses.dropoff=terminalLine.slice(0,120);
    }
    const nameLine=lines.slice(index+1,boundary).map(x=>x.trim()).find(x=>/^.{1,60}?(?:\+886[- ()]*0?9|09)(?:[- ()]*\d){8}\s*[:：]?$/i.test(x));
    const rider_name=nameLine?nameLine.replace(/(?:\+886[- ()]*0?9|09)(?:[- ()]*\d){8}\s*[:：]?$/,'').trim().slice(0,60):'';
    rows.push({date,time,checkTime,type,flight,reason,eligible:!reason,rawOrder,rider_name,...addresses});
    if(rows.length>=20)break;
  }
  return {rows:[...rows,...parseBusinessDispatch(input,today)].slice(0,20)};
}

function dispatchTimestamp(value,today=''){
  const v=String(value||'').normalize('NFKC').trim();
  const full=v.match(/(20\d{2})[\/-](\d{1,2})[\/-](\d{1,2})(?!\d)/);
  const validDate=(y,m,d)=>{
    const date=String(y)+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
    const n=Date.parse(date+'T00:00:00Z');return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===date?date:'';
  };
  if(full){const date=validDate(full[1],full[2],full[3]);return date?{date,time:dispatchClock(v.slice(full.index+full[0].length))}:{date:'',time:''};}
  const partial=v.match(/^(\d{1,2})[\/-](\d{1,2})(?![\d\/-])/);
  if(!partial||!/^20\d{2}-\d{2}-\d{2}$/.test(today))return {date:'',time:''};
  const year=Number(today.slice(0,4)),ref=Date.parse(today);
  const dates=[year-1,year,year+1].map(y=>validDate(y,partial[1],partial[2])).filter(Boolean);
  dates.sort((a,b)=>Math.abs(Date.parse(a)-ref)-Math.abs(Date.parse(b)-ref));
  return dates.length?{date:dates[0],time:dispatchClock(v.slice(partial[0].length))}:{date:'',time:''};
}
function parseServiceOrder(rawOrder,today){
  const lines=rawOrder.split(/\r?\n/).map(v=>v.normalize('NFKC').trim());
  const re=/^(服務項目|起點|終點|航班編號|預定時間|表訂時間|抵達時間|車型|乘客姓名|聯絡電話|手機|電話)\s*:?\s*(.*)$/;
  const fields={};
  for(let i=0;i<lines.length;i++){
    const m=lines[i].match(re);if(!m)continue;
    const next=(lines[i+1]||'').trim();
    fields[m[1]]=m[2]||(!re.test(next)?next:'');
  }
  if(!/機場接送/.test(fields['服務項目']||''))return null;
  const pickup=(fields['起點']||'').slice(0,120),dropoff=(fields['終點']||'').slice(0,120);
  const airport=v=>Boolean(dispatchAirport(v));
  const fromAirport=airport(pickup),toAirport=airport(dropoff);
  const type=fromAirport&&!toAirport?'接機':toAirport&&!fromAirport?'送機':'';
  const flight=String(fields['航班編號']||'').toUpperCase().replace(/[\s-]/g,'');
  const validFlight=/^(?:[A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])\d{1,4}[A-Z]?$/.test(flight);
  const pickupAt=dispatchTimestamp(fields['預定時間'],today), scheduled=dispatchTimestamp(fields['表訂時間'],today), arrived=dispatchTimestamp(fields['抵達時間'],today);
  const chosen=type==='送機'?pickupAt:arrived.date?arrived:scheduled.date?scheduled:pickupAt;
  const date=chosen.date,time=chosen.time;
  const delta=(Date.parse(date)-Date.parse(today))/86400000;
  const flight_day=type==='送機'?(scheduled.date||date):date;
  const reason=!type?'請核對起訖與接送類型':!pickup||!dropoff?'請核對起訖地址':!date?'日期無效':
    delta!==0&&delta!==1?'非今日或明日':flight&&!validFlight?'請核對航班':type==='接機'&&!validFlight?'找不到航班號':
    type==='送機'&&validFlight&&![date,new Date(Date.parse(date)+86400000).toISOString().slice(0,10)].includes(flight_day)?'請核對起飛日':'';
  const name=(fields['乘客姓名']||'').slice(0,60);
  return {date,time,type,flight:validFlight?flight:'',flight_day:validFlight?flight_day:'',scheduled_time:scheduled.time,
    checkTime:!time,reason,eligible:!reason,rawOrder,pickup,dropoff,rider_name:name};
}
// Label-first orders: a standalone ride kind followed by 搭乘日期.
function parseLabeledAirportOrder(rawOrder,today){
  const lines=rawOrder.split(/\r?\n/).map(x=>x.normalize('NFKC').trim()).filter(Boolean);
  const type=lines[0]==='送機'?'送機':lines[0]==='接機'?'接機':'';
  const label=/^(搭乘日期|上車時間|抵達時間|貴賓姓名|乘客姓名|聯絡電話|航班編號|上車地址|下車地址|上車航廈|下車航廈|搭乘人數|托運行李)\s*:\s*(.*)$/;
  const fields={},conflicts=new Set();
  for(let i=1;i<lines.length;i++){
    const m=lines[i].match(label);if(!m)continue;
    const next=lines[i+1]||'';
    const value=m[2]||(!label.test(next)&&!/^免簽收$/.test(next)?next:'');
    if(Object.hasOwn(fields,m[1])&&fields[m[1]]!==value)conflicts.add(m[1]);
    fields[m[1]]=value;
  }
  const date=dispatchTimestamp(fields['搭乘日期'],today).date;
  const time=dispatchClock(fields[type==='送機'?'上車時間':'抵達時間']||'');
  const pickup=(fields['上車航廈']||fields['上車地址']||'').slice(0,120);
  const dropoff=(fields['下車航廈']||fields['下車地址']||'').slice(0,120);
  const flightText=(fields['航班編號']||'').toUpperCase().trim();
  const match=flightText.match(/^([A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])\s*-?\s*(\d{1,4}[A-Z]?)(?:\s*\([^()]*\))?$/);
  const flight=match?match[1]+match[2]:'';
  const delta=(Date.parse(date)-Date.parse(today))/86400000;
  const reason=conflicts.size?'請核對重複欄位':!type?'請核對接送類型':!date?'日期無效':
    delta!==0&&delta!==1?'非今日或明日':
    (flightText&&!flight)||(!flight&&type==='接機')?'請核對航班':
    type==='送機'&&(!pickup||!dropoff)?'請核對起訖地址':
    type==='送機'&&!dispatchAirport(dropoff)?'請核對機場':'';
  return {date,time,type,flight,flight_day:type==='送機'&&flight?date:'',scheduled_time:'',
    checkTime:!time,reason,eligible:!reason,rawOrder,pickup,dropoff,
    rider_name:(fields['貴賓姓名']||fields['乘客姓名']||'').slice(0,60)};
}
// Copyable standard examples are only shown when recognition fails.
function dispatchFormatExample(kind,today){
  const date=String(today).replace(/-/g,'/');
  const examples={
    '接機':['接機','搭乘日期: '+date,'抵達時間: 10:30','航班編號: BR123','上車航廈: 桃園國際機場第二航廈','下車地址: 範例下車地址','貴賓姓名: 範例乘客','聯絡電話: '],
    '送機':['送機','搭乘日期: '+date,'上車時間: 07:30','航班編號: BR123','上車地址: 範例上車地址','下車航廈: 桃園國際機場第一航廈','貴賓姓名: 範例乘客','聯絡電話: '],
    '商務接送':[date+' (09:00) 商務接送','範例乘客','上車地點: 範例上車地址','下車地點: 範例下車地址']
  };
  return (examples[kind]||examples['接機']).join('\n');
}
function dispatchFormatKind(raw,rows=[]){
  const failed=rows.filter(r=>!r.eligible).map(r=>r.type).filter(k=>['接機','送機','商務接送'].includes(k));
  const choices=[...new Set(failed)];
  if(choices.length===1)return choices[0];
  const text=String(raw||'');const hinted=['接機','送機','商務接送'].filter(k=>text.includes(k));
  return hinted.length===1?hinted[0]:'接機';
}
// Recover fields only from the selected source; never merge uncertain orders.
function dispatchFormatLooksSingle(raw){
 const text=String(raw||'').normalize('NFKC'),lines=text.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
 const count=re=>lines.filter(v=>re.test(v)).length;
 return !lines.some(v=>/^(?:={4,}|-{4,})$/.test(v))&&
  count(/^(?:接機|送機|商務接送)$/)<=1&&count(/^搭乘日期\s*:/)<=1&&
  count(/^服務項目(?:\s*:|\s*$)/)<=1&&
  count(/^(?:(?:20\d{2})[年/.-])?\d{1,2}[月/.-]\d{1,2}.*(?:接機|送機|商務接送)/)<=1&&
  (text.match(/https:\/\/driver\.canlead\.com\.tw\/orderdetail\.aspx\?/gi)||[]).length<=1;
}
function dispatchRecoveryDraft(kind,today,row=null,original='',allowRaw=true){
 const raw=allowRaw&&dispatchFormatLooksSingle(original)?String(original||'').normalize('NFKC'):'';
 const lines=raw.split(/\r?\n/).map(v=>v.trim());
 function labeled(names){
  const pattern=new RegExp('^('+names.join('|')+')\\s*:\\s*(.*)$');
  const values=lines.flatMap(v=>{const m=v.match(pattern);return m&&m[2]?[m[2]]:[];});
  const found=[...new Set(values)];return found.length===1?found[0]:'';
 }
 const date=row?.date||dispatchTimestamp(labeled(['搭乘日期','日期','上車日','預定時間']),today).date;
 const time=row?.time||dispatchClock(labeled(kind==='接機'?['抵達時間','到達時間','降落時間']:['上車時間','出發時間','到府時間']));
 const explicitFlight=labeled(['航班編號','航班號']).toUpperCase().trim();
 const flightMatch=explicitFlight.match(/^([A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])\s*-?\s*(\d{1,4}[A-Z]?)(?:\s*\([^()]*\))?$/);
 const flight=row?.flight||(flightMatch?flightMatch[1]+flightMatch[2]:'');
 const pickup=row?.pickup||labeled(['上車地址','上車地點','上車航廈','起點']);
 const dropoff=row?.dropoff||labeled(['下車地址','下車地點','下車航廈','終點']);
 const name=row?.rider_name||labeled(['貴賓姓名','乘客姓名','聯絡人']);
 const explicitPhone=labeled(['聯絡電話','手機','電話']);
 const phones=dispatchPhones(explicitPhone||raw);
 // Preserve one unambiguous, explicit collection instruction exactly as supplied.
 const collectionLines=[...new Set(lines.filter(v=>{
   const m=v.match(/^(?:現場|現金|代)?收(?:款|費)?\s*[:：]?\s*(?:NT\$|NTD|新臺幣|新台幣)?\s*([0-9][0-9,]*)\s*元?(?=\s|[，,。；;、]|$|附收據)/i);
   const amount=m?Number(m[1].replace(/,/g,'')):0;
   return Number.isInteger(amount)&&amount>0&&amount<=999999;
 }))];
 const phone=row?.recipient||(phones.length===1?phones[0]:'');
 const day=String(date||'').replace(/-/g,'/'),missing=[],optional=[];
 const days=(Date.parse(date)-Date.parse(today))/86400000;
 if(!day)missing.push('日期');else if(days!==0&&days!==1)missing.push('日期須為今天或明天');
 if(!time)(kind==='接機'?optional:missing).push(kind==='接機'?'抵達時間（待航班更新）':'上車時間');
 if(kind==='接機'&&!flight)missing.push('航班編號');
 if(!pickup)(kind==='接機'?optional:missing).push('上車地址／航廈');
 if(!dropoff)(kind==='送機'?missing:optional).push('下車地址／航廈');
 if(!name)optional.push('乘客姓名');
 if(!phone)optional.push('聯絡電話');
 let fields;
 if(kind==='商務接送'){
   fields=[(day||'YYYY/MM/DD')+' ('+(time||'HH:MM')+') 商務接送',name||''];
   if(phone)fields.push(phone);
   fields.push('上車地點: '+(pickup||''));
   if(row?.stop)fields.push('停靠地點: '+row.stop);
   fields.push('下車地點: '+(dropoff||''));
 }else{
   const arriving=kind==='接機';
   fields=[kind,'搭乘日期: '+day,(arriving?'抵達時間: ':'上車時間: ')+(time||''),'航班編號: '+flight,
     (arriving?'上車航廈: ':'上車地址: ')+pickup,(arriving?'下車地址: ':'下車航廈: ')+dropoff,'貴賓姓名: '+name,'聯絡電話: '+phone];
 }
 if(collectionLines.length===1)fields.push(collectionLines[0]);
 return {text:fields.join('\n'),missing,optional};
}
function dispatchFormatFailure(rows,unresolved=[]){
  return !rows.length||rows.some(r=>!r.eligible)||unresolved.length>0;
}
function parseDispatch(input,today){
  const original=input.slice(0,6000).split(/\r?\n/);
  const lines=original.map(x=>x.normalize('NFKC').trim());
  const starts=lines.flatMap((v,i)=>/^(送機|接機)$/.test(v)&&/^搭乘日期\s*:/.test(lines.slice(i+1).find(x=>x)||'')?[i]:[]);
  if(!starts.length)return parseExistingDispatch(input,today);
  const rows=[];
  let cursor=0;
  for(let j=0;j<starts.length;j++){
    const start=starts[j],limit=starts[j+1]??lines.length;
    if(cursor<start)rows.push(...parseExistingDispatch(original.slice(cursor,start).join('\n'),today).rows);
    const next=lines.findIndex((v,i)=>i>start&&i<limit&&(/^服務項目(?:\s*:|\s*$)/.test(v)||/^(?:(?:20\d{2})[年/.-])?\d{1,2}[月/.-]\d{1,2}.*(?:接機|送機|商務接送)/.test(v)));
    const end=next>=0?next:limit;
    rows.push(parseLabeledAirportOrder(original.slice(start,end).join('\n').trim(),today));cursor=end;
  }
  if(cursor<original.length)rows.push(...parseExistingDispatch(original.slice(cursor).join('\n'),today).rows);
  return {rows:rows.slice(0,20)};
}
function parseExistingDispatch(input,today){
  const original=input.slice(0,6000).split(/\r?\n/);
  const starts=original.flatMap((line,i)=>/^服務項目(?:\s*[:：]|\s*$)/.test(line.trim())?[i]:[]);
  if(!starts.length)return parseLegacyDispatch(input,today);
  const rows=[];
  if(starts[0])rows.push(...parseLegacyDispatch(original.slice(0,starts[0]).join('\n'),today).rows);
  for(const [j,start] of starts.entries()){
    const end=starts[j+1]??original.length;
    const legacy=original.findIndex((line,i)=>i>start&&i<end&&/^(?:(?:20\d{2})[年/.-])?\d{1,2}[月/.-]\d{1,2}.*(?:接機|送機|商務接送)/.test(line.trim()));
    const raw=original.slice(start,legacy>=0?legacy:end).join('\n').trim();
    const row=parseServiceOrder(raw,today);
    if(row)rows.push(row);
    if(legacy>=0)rows.push(...parseLegacyDispatch(original.slice(legacy,end).join('\n'),today).rows);
  }
  return {rows:rows.slice(0,20)};
}

function passengerReceiptLabel(report){
  if(!report||!Number.isFinite(Date.parse(report.seen_at)))return '';
  if(report.kind==='meeting'&&Number.isInteger(report.number)&&report.number>=1&&report.number<=99)
    return '司機已收到，將前往 '+report.number+' 號。';
  if(report.kind==='progress'&&['ready_for_pickup','bags_collected','customs','hall','at_pickup'].includes(report.stage))return '司機已收到，正前往中，請稍候。';
  if(report.kind==='progress'&&['deplaned','passport','bags','shopping'].includes(report.stage))return '司機已收到。';
  if(report.kind==='progress')return '司機已收到，請稍候。';
  if(report.kind==='location'&&report.location_state==='shared')return '司機已收到您的位置。';
  return '';
}
const receiptRenderState=new WeakMap();
function paintPassengerReceipt(node,text,confirmed,time=''){
  const stamp=confirmed&&text?time:'';
  const combined=text+(stamp?' '+stamp:'');
  if(node.textContent!==combined||(receiptRenderState.get(node)||'')!==stamp){
    if(stamp){
      const timeNode=node.ownerDocument.createElement('span');
      timeNode.className='receipt-time';timeNode.textContent=stamp;
      node.replaceChildren(text+' ',timeNode);
    }else node.textContent=text;
    receiptRenderState.set(node,stamp);
  }
  node.classList.toggle('driver-receipt-confirmed',Boolean(text&&confirmed));
}
function locationNumberLabel(number){
  return Number.isInteger(number)&&number>=1&&number<=99?number+' 號':'';
}
function updateState(){return {seen:new Map(),pending:new Map()};}
function trackUpdate(state,type,version,label,acknowledged){
  if(!version){state.pending.delete(type);return;}
  if(acknowledged&&acknowledged>=version){
    if(!state.seen.has(type)||state.seen.get(type)<=version){
      state.seen.set(type,version);state.pending.delete(type);
    }
    return;
  }
  if(state.seen.has(type)&&state.seen.get(type)>=version)return;
  state.seen.set(type,version);state.pending.set(type,label);
}
function updateVersions(state){return Object.fromEntries([...state.pending.keys()].map(k=>[k,state.seen.get(k)]));}
function applyReceipt(state,versions){
  for(const [kind,v] of Object.entries(versions))if(state.seen.get(kind)===v)state.pending.delete(kind);
}
function shown(id,text){tell(id,text);$(id).hidden=!text;}
function renderUpdate(card,prefix,state){
  const box=$(card),wrapper=$(prefix+'-update'),text=$(prefix+'-update-text');
  const message=[...state.pending.values()].join('、');
  box.classList.toggle('trip-has-update',Boolean(message));
  wrapper.hidden=!message;
  if(text.textContent!==message)text.textContent=message;
}
if (document.body.dataset.role === 'passenger') {
  const [key,contactQuery='']=location.hash.slice(1).split('?',2);
  // Start with the driver's contact snapshot from the original invite, then
  // prefer the server's current contact. No passenger data is cached here.
  const initialContact=new URLSearchParams(/^[A-Za-z0-9_-]{43}$/.test(key)?contactQuery:'');
  let fallbackContact={phone:normalizeRecipient(initialContact.get('phone')),line:cleanFollowupLine(initialContact.get('line'))};
  let fallbackSource='invite', fallbackBusy=false, fallbackVisible=false, fallbackRevision=0;
  function paintContactFallback(visible=true){
    fallbackVisible=visible;
    const panel=$('contact-fallback');
    panel.hidden=!visible;
    const state=panel.dataset.state||'loading';
    const recovery=['missing','invalid','bound','early','complete','network','update_error'].includes(state);
    $('fallback-fields').hidden=!visible||!recovery;
    const phone=normalizeRecipient(fallbackContact.phone),line=cleanFollowupLine(fallbackContact.line);
    for(const [id,href] of [['fallback-call',phone?'tel:'+phone:''],['fallback-sms',phone?'sms:'+phone:''],['fallback-line',line]]){
      const a=$(id);a.hidden=!href;if(href)a.href=href;else a.removeAttribute('href');
    }
    $('fallback-contact-actions').hidden=!recovery||(!phone&&!line);
    $('fallback-note').hidden=!recovery||(!phone&&!line)||fallbackSource!=='invite';
    const contactHelp={
      missing:'請回覆司機原本的簡訊或 LINE，取得完整連結。',
      invalid:'如仍需接送服務，請直接聯絡司機。',
      bound:'若無法使用原瀏覽器，可直接聯絡司機。',
      early:'如需提前確認接送，可聯絡司機。',
      complete:'如有遺失物品或其他需求，可聯絡司機。',
      network:'若需立即確認接送，可直接聯絡司機。',
      update_error:'若無法回報進度，可直接聯絡司機。'
    };
    tell('fallback-contact-help',phone||line?(contactHelp[state]||'您可以使用下方方式聯絡司機。'):
      state==='missing'?'請回覆原本的簡訊或 LINE，取得完整連結。':
      key.length===22?'請直接回覆原本的訊息，或撥打訊息中的手機號碼。':'目前無法取得聯絡資料，請直接回覆原本的簡訊或 LINE。');
  }
  function updateFallbackContact(phone,line,source='server'){
    fallbackContact={phone:normalizeRecipient(phone),line:cleanFollowupLine(line)};
    fallbackSource=source;
    if(fallbackVisible)paintContactFallback();
  }
  async function showContactFallback(show=true){
    if(show)paintContactFallback();
    if(fallbackBusy||!/^(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{43})$/.test(key))return;
    fallbackBusy=true;const rev=fallbackRevision;
    try{
      const contact=await api('/api/passenger/contact',key);
      if(rev===fallbackRevision)updateFallbackContact(contact.phone,contact.line);
    }catch{}finally{fallbackBusy=false;}
  }
  onPassengerFailure=(path,error)=>{
    const state=$('contact-fallback').dataset.state;
    // A delayed failure from chat, photo or presence cannot reopen a finished ride.
    if(['complete','invalid'].includes(state))return;
    if(path==='/api/passenger/state'||path==='/api/passenger/claim'){
      // Fetch contact quietly. The state handler owns the atomic screen transition.
      void showContactFallback(false);return;
    }
    // An ancillary request can cross the driver's End transaction before the
    // next state poll. Never mistake a completed ride for an update failure.
    if(error?.code==='trip_completed'){finishPassenger(error);return;}
    if(error?.code==='invite_invalid'){finishInvalidPassenger();return;}
    // Older servers return an unqualified 404; confirm with the state endpoint.
    if([401,404,410].includes(error?.status)){requestStateCheck();return;}
    if(!$('rider').hidden){setMeetingPicker(false);passengerNotice('update_error');}
    void showContactFallback();
  };
  function hideContactFallback(){
    fallbackRevision++;paintContactFallback(false);
  }
  let latestReceipt='',latestReceiptConfirmed=false,latestReceiptTime='';
  const passengerStatus=makeActionStatus(message=>{
    const text=message||latestReceipt;
    for(const [id,value] of [['arrival-receipt',isDeparture?'':text],['departure-receipt',isDeparture?text:'']])
      paintPassengerReceipt($(id),value,!message&&latestReceiptConfirmed,!message?latestReceiptTime:'');
  });
  const passengerChat=makeRideChat('passenger','driver-contact','call','text-driver',passengerStatus.set);
  let passengerPhotoVersion='', passengerPhotoRequest=0, passengerPhotoReady=false, passengerMarkerArt='';
  async function passengerPhoto(version=''){
    if(version===passengerPhotoVersion)return;
    passengerPhotoVersion=version;
    const request=++passengerPhotoRequest, img=$('passenger-car-photo');
    passengerPhotoReady=false;passengerMarkerArt='';img.removeAttribute('src');paintCarIdentity();if(point)paintMap();
    if(!version)return;
    try{
      const photo=await api('/api/passenger/vehicle-photo',key);
      if(request!==passengerPhotoRequest)return;
      if(version!==photo.version){passengerPhotoVersion='';return;}
      const src=photoSource(photo.jpeg);
      if(!src)return;
      img.setAttribute('src',src);
      if(typeof img.decode==='function'){
        try{await img.decode();}catch{
          if(request===passengerPhotoRequest)img.removeAttribute('src');
          return;
        }
      }
      if(request!==passengerPhotoRequest)return;
      passengerPhotoReady=true;passengerMarkerArt=vehicleMarkerThumbnail(img);paintCarIdentity();if(point)paintMap();
    }catch{if(request===passengerPhotoRequest)passengerPhotoVersion='';}
  }
  let point=null, driverMapUntil=0, driverMapDay='', lastTripDay='', expiryTimer=null, isDeparture=false, markerMapEnabled=false;
  const markerMap=createMarkerMap($('mapframe'),'car',()=>paintMap(),$('driver-map-unavailable'));
  let eta=null, etaTarget='', etaNext=0, etaBusy=false, etaEpoch=0, etaTimer=null, etaCountdownTimer=null, etaSuspendedPoint=null;
  function clearETA(){
    etaEpoch++;eta=null;etaTarget='';etaSuspendedPoint=null;clearTimeout(etaTimer);clearTimeout(etaCountdownTimer);
  }
  function suspendETA(){
    // Retain only the same page's already displayed, still-valid estimate.
    // Do not share anything while the driver is paused; no server-side route cache.
    if(etaTarget){etaSuspendedPoint=point?{lat:point.lat,lon:point.lon}:null;etaEpoch++;etaTarget='';}
  }
  function canRestoreETA(target){
    if(!eta||eta.target!==target||eta.until<=Date.now()||!etaSuspendedPoint||!point)return false;
    const lat=point.lat-etaSuspendedPoint.lat,lon=(point.lon-etaSuspendedPoint.lon)*Math.cos(point.lat*Math.PI/180);
    return Math.hypot(lat,lon)*111000<=200;
  }
  function paintETA(){
    clearTimeout(etaCountdownTimer);
    const valid=eta&&etaTarget===eta.target&&point&&Date.now()<driverMapUntil&&Date.now()<eta.until&&!document.hidden&&!document.prerendering;
    $('driver-eta').hidden=!valid;
    if(!valid)return null;
    tell('driver-eta-text','預估抵達航廈：'+etaCountdownText(eta.minutes,eta.measuredAt));
    etaCountdownTimer=setTimeout(paintETA,1000);
    tell('driver-eta-time',eta.target+' ・ '+eta.time+' 更新');
    return 'https://www.google.com/maps/embed/v1/place?'+new URLSearchParams({key:eta.embed_key,q:point.lat+','+point.lon,zoom:'16',language:'zh-TW',region:'TW'});
  }
  async function updateETA(target,retryAfterMs){
    if(target!==etaTarget){
      if(!canRestoreETA(target))clearETA();
      else {etaEpoch++;etaSuspendedPoint=null;}
      etaTarget=target;etaNext=0;
    }
    // The server holds the original five-minute request deadline; reopening a page
    // or sharing stream must not restart a full interval on the client.
    if(!target||!point||Date.now()>=driverMapUntil||document.hidden||document.prerendering||etaBusy||
        (Number.isFinite(retryAfterMs)&&retryAfterMs>0)||Date.now()<etaNext)return;
    etaBusy=true;etaNext=Date.now()+300000;
    const epoch=etaEpoch;
    // Optional ETA failure must never trigger the passenger page's global error view.
    const ctl=new AbortController(),timeout=setTimeout(()=>ctl.abort(),8000);
    try{
      const reply=await fetch('/api/passenger/eta',{headers:{Authorization:'Bearer '+key},cache:'no-store',credentials:'same-origin',signal:ctl.signal,redirect:'error'});
      const response=reply.ok?await reply.json():{};
      const result=response.eta||null;
      if(epoch!==etaEpoch||passengerTerminal()||$('contact-fallback').dataset.state!=='active'||!point||Date.now()>=driverMapUntil)return;
      if(Number.isFinite(response.retry_after_ms))etaNext=Date.now()+Math.max(1000,Math.min(300000,response.retry_after_ms));
      if(result&&result.target===etaTarget&&Number.isInteger(result.minutes)&&result.minutes>=0&&result.minutes<=360&&/^[A-Za-z0-9_-]{20,100}$/.test(result.embed_key)){
        const validFor=Number.isFinite(response.retry_after_ms)?Math.max(0,Math.min(300000,response.retry_after_ms)):300000;
        const measuredAt=Date.now();
         eta={...result,measuredAt,until:measuredAt+validFor,time:taipeiClock.format(new Date(measuredAt))};
        clearTimeout(etaTimer);etaTimer=setTimeout(()=>{eta=null;paintMap();},validFor);
      }else if(!eta||Date.now()>=eta.until)eta=null;
      paintMap();
    }catch{if(epoch===etaEpoch){eta=null;paintMap();}}
    finally{clearTimeout(timeout);etaBusy=false;}
  }
  const driverUpdates=updateState();
  const paintDriverUpdates=()=>renderUpdate('driver-panel','driver',driverUpdates);
  $('driver-update-seen').onclick=async()=>{
    const versions=updateVersions(driverUpdates);
    if(!Object.keys(versions).length)return;
    try{
      await api('/api/passenger/seen',key,{versions});
      applyReceipt(driverUpdates,versions);paintDriverUpdates();passengerStatus.set('seen');
    }catch{passengerStatus.set('seen','已讀未送出，請再試一次。');}
  };
  let presenceBusy=false, presenceQueued=false;
  async function reportOpened(){
    if(document.hidden||document.prerendering||$('rider').hidden)return;
    if(presenceBusy){presenceQueued=true;return;}
    presenceBusy=true;
    try{await api('/api/passenger/opened',key,{map_viewing:!$('mapframe').hidden});}
    catch{}finally{
      presenceBusy=false;
      if(presenceQueued){presenceQueued=false;reportOpened();}
    }
  }
  function refreshVisibleMap(){
    if(driverMapDay&&driverMapDay!==taipeiYmd())clearLocation();
    else paintMap();
    reportOpened();
  }
  document.addEventListener?.('visibilitychange',refreshVisibleMap);
  document.addEventListener?.('prerenderingchange',refreshVisibleMap);
  let hasVehicle=false, carPlate='', carModel='';
  function paintDriverTitle(vehicle={}){
    carPlate=vehicle.plate||'';
    carModel=(cleanVehicleDescription(vehicle.description)||'').replace(/\s+/gu,' ');
    hasVehicle=Boolean(carPlate||carModel);
    paintCarIdentity();
  }
  function paintCarIdentity(){
    const photo=passengerPhotoReady&&Boolean(carPlate);
    const model=photo?carColorAndModel(carModel).model:carModel;
    const rightPlate=!photo&&!model?carPlate:'';
    const leftPlate=rightPlate?'':carPlate;
    $('driver-car-group').hidden=!(photo||model||rightPlate);
    $('driver-card-photo').hidden=!photo;
    $('passenger-car-photo').hidden=!photo;
    shown('driver-car-model',model);
    shown('driver-plate-right',rightPlate);
    shown('driver-plate',leftPlate);
    $('driver-card-side').hidden=!(model||rightPlate);
    $('driver-title-default').hidden=Boolean(leftPlate);
    $('driver-title').classList.toggle('sr-only',Boolean(rightPlate));
  }
  function driverPanel(){
    const state=$('contact-fallback').dataset.state;
    const exclusive=state!=='active';
    $('driver-panel').hidden=exclusive||($('driver-contact').hidden&&!hasVehicle&&$('mapframe').hidden&&$('driver-map-guide').hidden);
  }
  function showContact(phone,line) {
    passengerChat.setPhone(phone);passengerChat.setLine(line);
    if(phone!==undefined||line!==undefined)updateFallbackContact(phone,line);
  }
  function clearLocation(preserveETA=false) {
    clearTimeout(expiryTimer);
    if(preserveETA)suspendETA();else clearETA();
    point=null;driverMapUntil=0;driverMapDay='';etaNext=0;
    trackUpdate(driverUpdates,'location',null);paintDriverUpdates();
    paintMap();
  }
  function paintDriverMapGuide(url,google) {
    const guide=$('driver-map-guide'),link=$('driver-map-open');
    guide.hidden=!url;
    if(!url||!point){link.removeAttribute('href');tell('driver-map-time','');return;}
    const stamp=Date.parse(point.received);
    const fresh=Date.now()<driverMapUntil;
    tell('driver-map-time',(fresh?'位置更新':'最後分享')+(Number.isFinite(stamp)?' '+taipeiClock.format(new Date(stamp)):''));
    const lat=point.lat.toFixed(5),lon=point.lon.toFixed(5);
    link.href=google?'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(lat+','+lon):
      'https://www.openstreetmap.org/?mlat='+lat+'&mlon='+lon+'#map=16/'+lat+'/'+lon;
  }
  function paintMap() {
    const google=paintETA();
    const hidden=document.hidden||document.prerendering;
    if(hidden&&point){markerMap.suspend();$('driver-map-last').hidden=true;paintDriverMapGuide(null,false);driverPanel();return;}
    const url=google||(!hidden&&point?osmUrl(point,true):null);
    const displayedGoogle=markerMap.paint(url,google,point,markerMapEnabled,()=>requestMarkerConfig('/api/passenger/map-config',key),passengerMarkerArt);
    $('driver-map-last').hidden=!url||Date.now()<driverMapUntil;paintDriverMapGuide(url,displayedGoogle);
    driverPanel();
  }
  let seenMeeting=null, meetingCurrent=null, reportBusy=false, reportEpoch=0, meetingPickerOpen=false;
  function paintLatestReport(report){
    const seen=Number.isFinite(Date.parse(report?.seen_at));
    const pillar=report?.kind==='meeting'&&Number.isInteger(report.number)?report.number+' 號':'';
    let text='';
    if(seen){
      const label=passengerReceiptLabel(report);
      if(label)text=label;
    }
    latestReceiptConfirmed=Boolean(text);
    latestReceiptTime=text?taipeiClock.format(new Date(report.seen_at)):'';
    latestReceipt=text||(!seen&&pillar&&!isDeparture?'已告知司機您在 '+pillar:
      !seen&&report?.kind==='location'&&report.location_state==='shared'?'已分享位置':'');
    passengerStatus.paint();
  }
  function recordLocalReport(result){
    if(Object.hasOwn(result,'latest_report')){reportEpoch++;paintLatestReport(Object.hasOwn(result,'receipt_report')?result.receipt_report:result.latest_report);}
  }
  const progressButtons=[...$('progress-options').querySelectorAll('button'),...$('departure-options').querySelectorAll('button')];
  function setMeetingPicker(open){
    const wasOpen=meetingPickerOpen;
    meetingPickerOpen=Boolean(open)&&!isDeparture;
    $('meeting-picker').hidden=!meetingPickerOpen;
    $('hall-step').setAttribute('aria-expanded',String(meetingPickerOpen));
    document.body.classList.toggle('meeting-modal-open',meetingPickerOpen);
    if(!meetingPickerOpen){
      $('meeting-form').hidden=true;tell('meeting-dialog-status','');
      if(wasOpen)$('hall-step').focus();
      return;
    }
    $('meeting-form').hidden=true;$('meeting-number').value='';
    tell('meeting-dialog-status','');
    for(const b of meetingButtons)b.setAttribute('aria-current',String(Number(b.dataset.number)===meetingCurrent));
    $('meeting-cancel').focus();
  }
  function paintProgress(p,meeting){
    const stage=meeting?'hall':p?.stage==='hall'?'':p?.stage==='bags_collected'?'ready_for_pickup':p?.stage;
    for(const b of progressButtons)
      b.setAttribute('aria-pressed',String(b.dataset.stage===stage));
    const hallText=meeting?'已到航廈外等車・'+meeting.number+' 號':'已到航廈外等車 (回報號碼)';
    if($('hall-step').textContent!==hallText)tell('hall-step',hallText);
  }
  function setReportBusy(value){
    reportBusy=value;
    $('meeting-send').disabled=$('meeting-number').disabled=$('meeting-other').disabled=$('meeting-cancel').disabled=value;
    for(const b of meetingButtons)b.disabled=value;
    for(const b of progressButtons)b.disabled=value;
  }
  function paintRideReports(report){
    const progress=report.passenger_status_kind==='meeting'?null:report.progress;
    const meeting=report.passenger_status_kind==='progress'?null:report.meeting;
    showMeeting(meeting);paintProgress(progress,meeting);
    if(isDeparture&&meetingPickerOpen)setMeetingPicker(false);
  }
  async function submitProgress(stage){
    if(reportBusy||$('rider').hidden)return false;
    setReportBusy(true);passengerStatus.set('progress','正在回報…');
    try{
      const result=await api('/api/passenger/progress',key,{stage});
      paintRideReports(result);setMeetingPicker(false);passengerStatus.set('progress','');recordLocalReport(result);return true;
    }catch(err){passengerStatus.set('progress',err.message);return false;}
    finally{setReportBusy(false);}
  }
  for(const b of progressButtons)b.onclick=async()=>{
    if(reportBusy)return;
    if(!isDeparture&&b.dataset.stage==='hall'){
      setMeetingPicker(!meetingPickerOpen);return;
    }
    await submitProgress(b.dataset.stage);
  };
  function showMeeting(m) {
    if(!m){seenMeeting=null;meetingCurrent=null;return;}
    if(seenMeeting===m.updated)return;
    seenMeeting=m.updated;meetingCurrent=m.number;
  }
  const meetingButtons=[];
  for(let number=1;number<=30;number++){
    const b=document.createElement('button');b.type='button';b.className='quiet';
    b.textContent=String(number);b.dataset.number=String(number);b.setAttribute('aria-label',number+' 號');
    b.onclick=()=>submitPillar(number);$('meeting-grid').appendChild(b);meetingButtons.push(b);
  }
  function cancelMeeting(){if(!reportBusy)setMeetingPicker(false);}
  $('meeting-cancel').onclick=cancelMeeting;
  $('meeting-picker').onclick=e=>{if(e.target===$('meeting-picker'))cancelMeeting();};
  $('meeting-picker').onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();cancelMeeting();return;}
    if(e.key!=='Tab')return;
    const focusable=[$('meeting-cancel'),...meetingButtons,$('meeting-other'),...($('meeting-form').hidden?[]:[$('meeting-number'),$('meeting-send')])].filter(b=>!b.disabled);
    if(!focusable.length){e.preventDefault();return;}
    const first=focusable[0],last=focusable[focusable.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  };
  $('meeting-other').onclick=()=>{
    if(reportBusy)return;
    $('meeting-form').hidden=false;$('meeting-number').focus();
  };
  async function submitPillar(number){
    if(reportBusy||$('rider').hidden||isDeparture||!meetingPickerOpen)return false;
    if(!Number.isInteger(number)||number<1||number>99){tell('meeting-dialog-status','請填 1–99 的位置號碼。');return false;}
    setReportBusy(true);tell('meeting-dialog-status','正在回報…');
    try{
      const result=await api('/api/passenger/meeting',key,{number});
      paintRideReports(result);setMeetingPicker(false);passengerStatus.set('meeting','');
      recordLocalReport(result);return true;
    }catch(err){tell('meeting-dialog-status',err.message);return false;}
    finally{setReportBusy(false);if(!meetingPickerOpen&&!$('rider').hidden)$('hall-step').focus();}
  }
  $('meeting-form').onsubmit=async e=>{
    e.preventDefault();
    await submitPillar(Number($('meeting-number').value.trim()));
  };
  let riderShareBusy=false;
  function paintRiderSharing(shared){
    $('clear-point').hidden=!shared;
    tell('send-point',shared?'更新位置':'分享一次位置給司機');
    $('send-point').setAttribute('aria-label',shared?'更新一次分享給司機的位置':'分享一次位置給司機');
  }
  function setRiderShareBusy(value){
    riderShareBusy=value;$('send-point').disabled=value;$('clear-point').disabled=value;
  }
  $('send-point').onclick=()=>{
    if(riderShareBusy||$('rider').hidden)return;
    if(!navigator.geolocation){passengerStatus.set('location','此瀏覽器無法定位。');return;}
    setRiderShareBusy(true);passengerStatus.set('location','定位中…');
    navigator.geolocation.getCurrentPosition(async({coords:c})=>{
      try{
        if($('rider').hidden)return;
        const result=await api('/api/passenger/point',key,{lat:c.latitude,lon:c.longitude,accuracy:c.accuracy,map_allowed:true,navigation_allowed:true});
        paintRiderSharing(true);passengerStatus.set('location','');recordLocalReport(result);
      }catch(e){passengerStatus.set('location',e.message);}
      finally{setRiderShareBusy(false);}
    },()=>{setRiderShareBusy(false);passengerStatus.set('location',isDeparture?'無法定位，請聯絡司機。':'無法定位，仍可回報進度；到上車點請選位置號碼。');},
    {enableHighAccuracy:true,maximumAge:0,timeout:15000});
  };
  $('clear-point').onclick=async()=>{
    if(riderShareBusy||$('clear-point').hidden)return;
    setRiderShareBusy(true);passengerStatus.set('location','正在撤回…');
    try{const result=await api('/api/passenger/point',key,{clear:true});paintRiderSharing(false);passengerStatus.set('location','');recordLocalReport(result);}
    catch(e){passengerStatus.set('location',e.message);}
    finally{setRiderShareBusy(false);}
  };
  const passengerNotices={
    loading:['…','接送服務','正在開啟接送協助…','請稍候，我們正在連線。'],
    missing:['!','接送服務','請從原簡訊開啟行程','請點選司機傳送的完整連結。'],
    invalid:['!','連結失效','此行程連結已失效','行程可能已結束、過期或連結已更新。'],
    bound:['!','連結已確認','此行程已在其他瀏覽器開啟','請使用最初開啟行程的瀏覽器。'],
    early:['…','尚未開放','行程尚未開放','請於行程當天再開啟連結。'],
    claim:['✓','','接送協助','通知司機來接您，查看司機分享的位置。'],
    complete:['✓','行程已結束','謝謝您的搭乘','本次接送已完成。'],
    network:['!','連線異常','暫時無法連線','我們會自動重新連線，也可稍後再試。'],
    update_error:['!','更新異常','暫時無法更新','請稍候再試。']
  };
  function passengerNotice(kind='',detail=''){
    const panel=$('contact-fallback');
    if(!kind){panel.dataset.state='active';$('passenger-trip').hidden=true;return;}
    if(['complete','invalid'].includes(panel.dataset.state)&&!['complete','invalid'].includes(kind))return;
    const item=passengerNotices[kind]||passengerNotices.update_error;
    // Switch view before setting the heading. In-flight map/photo/chat callbacks
    // cannot unhide old content once this status is committed.
    panel.dataset.state=kind;
    $('driver-panel').hidden=true;$('rider').hidden=true;
    tell('status-marker',item[0]);tell('status-label',item[1]);$('status-label').hidden=!item[1];tell('status-heading',item[2]);
    tell('position',detail||item[3]);$('position').hidden=false;$('passenger-trip').hidden=false;
    $('claim').hidden=kind!=='claim';
    $('passenger-retry').hidden=!['network','update_error'].includes(kind);
    paintContactFallback();
  }
  let completionDeadline=0,updateTimer=null,updateRunning=false,urgentStateCheck=false,lastUrgentCheck=0;
  const passengerTerminal=()=>['complete','invalid'].includes($('contact-fallback').dataset.state);
  function requestStateCheck(){
    if(passengerTerminal()||Date.now()-lastUrgentCheck<1500)return;
    lastUrgentCheck=Date.now();
    if(updateRunning)urgentStateCheck=true;else scheduleUpdate(0);
  }
  function resetPassengerView(){
    $('driver-panel').hidden=true;$('rider').hidden=true;
    lastTripDay='';document.title='Easy Pickup｜接送行程';
    clearLocation();passengerStatus.clear();paintLatestReport();paintDriverTitle();passengerPhoto();passengerChat.configure();showContact();driverPanel();
    setMeetingPicker(false);$('rider').hidden=true;
  }
  function finishInvalidPassenger(){
    if(passengerTerminal())return;
    clearTimeout(updateTimer);urgentStateCheck=false;
    passengerNotice('invalid');resetPassengerView();void showContactFallback();
  }
  function finishPassenger(e){
    if(passengerTerminal())return;
    clearTimeout(updateTimer);urgentStateCheck=false;
    // Commit the exclusive view before any cleanup may repaint a card.
    if(e.followupLine&&!fallbackContact.line)updateFallbackContact(fallbackContact.phone,e.followupLine);
    passengerNotice('complete');resetPassengerView();void showContactFallback();
    if(Number.isFinite(e.remainingMs)){
      const ttl=Math.max(0,Math.min(e.remainingMs,86400000));
      completionDeadline=Date.now()+ttl;hideExpiredCompletion();
      if(completionDeadline)setTimeout(hideExpiredCompletion,ttl);
    }
  }
  function scheduleUpdate(ms){clearTimeout(updateTimer);updateTimer=setTimeout(update,ms);}
  function hideExpiredCompletion(){
    if(!completionDeadline||Date.now()<completionDeadline)return;
    completionDeadline=0;passengerNotice('invalid');void showContactFallback();
  }
  document.addEventListener?.('visibilitychange',hideExpiredCompletion);
  async function update() {
    if(updateRunning||passengerTerminal())return;
    urgentStateCheck=false;clearTimeout(updateTimer);
    if(!/^(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{43})$/.test(key)){passengerNotice('missing');return;}
    updateRunning=true;
    const requestedEpoch=reportEpoch;
    try {
      const d = await api('/api/passenger/state',key);
      if(passengerTerminal())return;
      $('claim').hidden=true;passengerNotice();hideContactFallback();lastTripDay=d.day||'';passengerStatus.set('connection');
      const departure=d.kind!=='arrival';isDeparture=departure;
      document.title='Easy Pickup｜'+rideKindLabel(d.kind)+'進度';
      $('arrival-report').hidden=departure;$('arrival-note').hidden=departure;
      $('departure-report').hidden=!departure;
      $('rider').hidden=false;
      if(requestedEpoch===reportEpoch)paintLatestReport(Object.hasOwn(d,'receipt_report')?d.receipt_report:d.latest_report);
      const v=d.vehicle||{};
      paintDriverTitle(v);passengerPhoto(d.photo_version);
      passengerChat.configure('/api/passenger/chat',key);
      showContact(v.phone,d.line);passengerChat.poll(d.chat_unread);
      if(!riderShareBusy&&requestedEpoch===reportEpoch)paintRiderSharing(d.passenger_shared);
      if(!reportBusy&&requestedEpoch===reportEpoch)paintRideReports(d);
      const displayLocation=d.location||d.last_location;
      if(d.map_allowed && displayLocation && osmUrl(displayLocation)){
        markerMapEnabled=d.google_marker_map===true;point=displayLocation;driverMapDay=d.day||'';
        clearTimeout(expiryTimer);
        const ttl=d.location?Math.max(0,Math.min(d.location.ttl_ms,45000)):0;
        driverMapUntil=ttl?Date.now()+ttl:0;
        if(ttl)expiryTimer=setTimeout(()=>{driverMapUntil=0;paintMap();},ttl);
        // GPS is a quiet live map update, never a new acknowledgement task.
        trackUpdate(driverUpdates,'location',null);
        if(!ttl||!d.eta_target){suspendETA();etaNext=0;}else void updateETA(d.eta_target,d.eta_retry_after_ms);
        paintDriverUpdates();paintMap();
      }else clearLocation(true);
      reportOpened();
    } catch(e) {
      if(passengerTerminal())return;
      if(e.code==='trip_completed'){finishPassenger(e);return;}
      if(e.status===404){finishInvalidPassenger();return;}
      if(!e.status||e.status===429||e.status>=500){
        if(lastTripDay===taipeiYmd()){
          suspendETA();driverMapUntil=0;clearTimeout(expiryTimer);paintMap();
          passengerStatus.set('connection','重新連線中');
        }else{
          clearLocation();passengerChat.configure();driverPanel();setMeetingPicker(false);$('rider').hidden=true;
        }
        setMeetingPicker(false);passengerNotice('network');scheduleUpdate(10000);return;
      }
      resetPassengerView();
      if(e.status===409&&e.code==='not_open_yet'){
        passengerNotice('early',e.message+'，請於行程當天開啟。');
        const wait=Date.parse(e.opensAt)-Date.now()+500;
        scheduleUpdate(Number.isFinite(wait)&&wait>0?Math.max(5000,Math.min(wait,86400000)):60000);
        return;
      }
      const boundElsewhere=e.status===401&&e.code==='browser_bound';
      passengerNotice(boundElsewhere?'bound':e.status===401?'claim':e.status===404?'invalid':'update_error');
      if(e.status===404||e.status===401)return;
    }finally{updateRunning=false;}
    if(!passengerTerminal())scheduleUpdate(urgentStateCheck?0:point&&Date.now()<driverMapUntil&&!document.hidden&&!document.prerendering?8000:10000);
  }
  $('passenger-retry').onclick=()=>{void update();};
  $('claim').onclick=async()=>{
    $('claim').disabled=true;
    try{await api('/api/passenger/claim',key,{});$('claim').hidden=true;await update();}
    catch(e){if(e.status===404||e.status===409)await update();else if(e.network||!e.status||e.status>=500){passengerNotice('network');scheduleUpdate(10000);}else passengerNotice('update_error');}
    finally{$('claim').disabled=false;}
  };
  if(/^(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{43})$/.test(key)){passengerNotice('loading');update();}
  else passengerNotice('missing');
} else {
  const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const today=['year','month','day'].map(k=>parts.find(p=>p.type===k).value).join('-');
  $('day').value=today;
  try {
    const saved=JSON.parse(localStorage.getItem('ep-driver-contact')||'null');
    if(saved){$('plate').value=saved.plate||'';$('phone').value=saved.phone||'';$('vehicle-description').value=cleanVehicleDescription(saved.description)||'';$('driver-line').value=cleanFollowupLine(saved.line);}
  } catch {}
  const dispatchTimes = new Map(), dispatchNotes = new Map(), recipients = new Map();
  let shareHint='', logoutRequested=false;
  function logoutBlockReason(){
    if(gpsStarting||gpsStopping||watch!==null)return '請先停止分享';
    return standbyUntil>Date.now()?'請先停止待命':'';
  }
  const driverStatus=makeActionStatus(message=>{
    const blocker=logoutRequested?logoutBlockReason():'';
    if(!blocker)logoutRequested=false;
    const text=blocker||message||shareHint;
    const units=[...text].reduce((width,char)=>width+(/[\x20-\x7e]/.test(char)?.65:1),0);
    $('driver-toolbar').dataset.feedbackSize=units<=6?'short':units<=9?'medium':'long';
    $('feedback').classList.toggle('action-blocked',Boolean(blocker));
    if($('feedback').textContent!==text)tell('feedback',text);
  });
  const driverChat=makeRideChat('driver','ride-contact','call-rider','text-rider',driverStatus.set);
  const recipientKey=id=>'ep-recipient-'+id;
  function recipientOf(id){
    if(current?.id===id&&Object.hasOwn(current.details||{},'recipient'))return current.details.recipient;
    try{return normalizeRecipient(recipients.get(id)||sessionStorage.getItem(recipientKey(id)));}catch{return normalizeRecipient(recipients.get(id));}
  }
  function saveRecipient(id,number){
    if(number)recipients.set(id,number);else recipients.delete(id);
    try{if(number)sessionStorage.setItem(recipientKey(id),number);else sessionStorage.removeItem(recipientKey(id));}catch{}
  }
  function paintRecipient(id) {
    const number=id?recipientOf(id):'';
    $('recipient').value=number;
    driverChat.setPhone(number,Boolean(id&&current?.id===id&&!current.link_expired&&current.day>taipeiYmd()));
    syncSmsLink(id);
  }
  function syncSmsLink(id=current?.id){
    const link=$('open-messages');
    const saved=id?recipientOf(id):'';
    const valid=id===current?.id&&!$('sms').disabled&&!!saved&&normalizeRecipient($('recipient').value)===saved;
    link.setAttribute('aria-disabled',String(!valid));
    if(valid)link.href='sms:'+saved;else link.removeAttribute('href');
  }
  $('recipient').oninput=()=>syncSmsLink();
  $('recipient-form').onsubmit=async e=>{
    e.preventDefault();
    if(!current)return;
    const raw=$('recipient').value.trim(), number=normalizeRecipient(raw);
    if(raw&&!number){driverStatus.set('feedback','請核對收件號碼。');return;}
    const r=current;
    if(isLocal(r)){saveRecipient(r.id,number);paintRecipient(r.id);return;}
    if(await writeDetails(r,{recipient:number})&&current===r)paintRecipient(r.id);
  };
  const departures=new Map(), addresses=new Map();
  const isLocal=r=>departures.has(r.id);
  const departureKey='ep-local-departures';
  const tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  function persistDepartures() {
    try{sessionStorage.setItem(departureKey,JSON.stringify([...departures.values()]));}catch{}
  }
  try{
    for(const r of JSON.parse(sessionStorage.getItem(departureKey)||'[]')){
      departures.set(r.id,r);
    }
    persistDepartures();
  }catch{}
  const addressKey=id=>'ep-address-'+id;
  function saveAddress(id,pickup,dropoff) {
    const value={pickup:pickup.trim().slice(0,120),dropoff:dropoff.trim().slice(0,120)};
    if(value.pickup||value.dropoff)addresses.set(id,value);else addresses.delete(id);
    try{if(value.pickup||value.dropoff)sessionStorage.setItem(addressKey(id),JSON.stringify(value));else sessionStorage.removeItem(addressKey(id));}catch{}
    return value;
  }
  function addressesOf(id) {
    try{return addresses.get(id)||JSON.parse(sessionStorage.getItem(addressKey(id))||'{}')||{};}catch{return addresses.get(id)||{};}
  }
  function paintAirportRoute(r,saved={...addressesOf(r.id),...(r.details||{})}){
    const link=$('airport-nav'),target=airportNavigationTarget(r,saved);
    link.hidden=!target;
    if(target){link.href=directionsUrl(target);link.textContent='機場導航預覽｜'+target;}
    else{link.removeAttribute('href');link.textContent='機場導航預覽';}
    $('airport-nav-note').hidden=r.kind==='business'||Boolean(target);
  }
  function paintRoute(r) {
    const saved={...addressesOf(r.id),...(r.details||{})};
    paintAirportRoute(r,saved);
    $('route-pickup').value=saved.pickup||'';
    $('route-dropoff').value=saved.dropoff||'';
    const link=$('route-link');
    const business=r.kind==='business';
    $('business-route-edit').hidden=!business;
    $('route-stop').value=saved.stop||'';$('route-rider-name').value=saved.rider_name||'';$('route-dropoff-pending').checked=saved.dropoff_pending==='1';
    $('business-route').hidden=!business||!(saved.stop||saved.dropoff);
    for(const [id,address] of [['stop',saved.stop],['dropoff',saved.dropoff]]){
      const row=$('business-'+id+'-row'),nav=$('business-'+id+'-nav');row.hidden=!business||!address;
      tell('business-'+id+'-address',address||'');
      if(address)nav.href=directionsUrl(address);else nav.removeAttribute('href');
    }
    tell('business-dropoff-label',saved.dropoff_pending==='1'?'下車地點（待確認）':'下車地點');
    const departure=r.kind!=='arrival', address=(departure?saved.pickup:saved.dropoff)||'';
    tell('route-label',departure?'上車地點':'下車地點');
    tell('route-link',departure?'預覽上車路線':'預覽下車路線');
    tell('route-address',address);
    $('route-preview').hidden=!address;
    link.hidden=!address;
    if(address)link.href=directionsUrl(address);else link.removeAttribute('href');
  }
  $('route-form').onsubmit=async e=>{
    e.preventDefault();if(!current)return;
    const r=current, patch={pickup:$('route-pickup').value.trim(),dropoff:$('route-dropoff').value.trim(),rider_name:$('route-rider-name').value.trim()};
    if(r.kind==='business')Object.assign(patch,{stop:$('route-stop').value.trim(),rider_name:$('route-rider-name').value.trim(),dropoff_pending:$('route-dropoff-pending').checked?'1':''});
    if(isLocal(r)){saveAddress(r.id,patch.pickup,patch.dropoff);paintRoute(r);return;}
    if(await writeDetails(r,patch)&&current===r){paintDetails(r);}
  };
  $('route-pickup').oninput=$('route-dropoff').oninput=()=>{
    $('route-preview').hidden=true;$('route-link').hidden=true;$('route-link').removeAttribute('href');
    $('airport-nav').hidden=true;$('airport-nav').removeAttribute('href');$('airport-nav-note').hidden=true;
  };
  function oldDetails(r) {
    // Old per-device storage is only a source for the explicit import.
    const {pickup='',dropoff=''}=addressesOf(r.id);
    let recipient=recipients.get(r.id)||'', time=dispatchTimes.get(r.id)||'';
    try{
      recipient=recipient||sessionStorage.getItem(recipientKey(r.id))||'';
      time=time||sessionStorage.getItem('ep-dispatch-time-'+r.id)||'';
    }catch{}
    return {details:{pickup,dropoff,recipient:normalizeRecipient(recipient)},dispatch_time:r.dispatch_time||time};
  }
  function syncStatus(message=''){
    driverStatus.set('dispatch-sync-status',message);
  }
  function paintDetailControls(r){
    const local=isLocal(r), draft=oldDetails(r);
    const busy=Boolean(r.detailsBusy);
    $('dispatch-sync').hidden=local||!r.detailsReady||!((!r.dispatch_time&&draft.dispatch_time)||
      Object.entries(draft.details).some(([k,v])=>v&&!Object.hasOwn(r.details||{},k)));
    $('payment-edit').hidden=local;
    $('signature-edit').hidden=local;for(const el of $('signature-form').querySelectorAll('input,button'))el.disabled=local||busy||!r.detailsReady;
    $('designated-edit').hidden=local;
    $('designated-value').disabled=$('designated-save').disabled=local||busy||!r.detailsReady;
    $('payment-amount').disabled=$('payment-save').disabled=local||busy||!r.detailsReady;
    $('dispatch-sync').disabled=busy;
    $('pickup-time-edit').disabled=!local&&(busy||!r.detailsReady);
    $('pickup-time-save').disabled=$('pickup-time-edit').disabled;
    $('approach-minutes').disabled=local||busy||!r.detailsReady;
    $('approach-save').disabled=$('approach-minutes').disabled;
    for(const id of ['route-pickup','route-dropoff','route-stop','route-rider-name','route-dropoff-pending','pickup-until-edit','recipient'])$(id).disabled=!local&&(busy||!r.detailsReady);
  }
  function paintTripSignature(r){
    const required=(r.details?.signature_required??r.signature_required??'1')!=='0';
    tell('trip-signature-note',required?'需簽單':'免簽單');
    $('trip-signature-note').classList.toggle('signature-exempt',!required);
  }
  function paintDetails(r){
    paintRecipient(r.id);paintRoute(r);
    shown('trip-payment-note',r.payment_note||'');paintTripSignature(r);
    const signature=r.details?.signature_required??r.signature_required??'1';
    tell('signature-summary',signature==='0'?'免簽單':'需簽單');if(!$('signature-edit').open)$('signature-form').querySelector('input[value="'+signature+'"]').checked=true;
    const designated=r.details?.designated_time??r.designated_time??'';
    tell('designated-summary',designated?'指定接送時間 '+designated:'指定接送時間');
    if(!$('designated-value').matches?.(':focus'))$('designated-value').value=designated;
    if(!$('payment-amount').matches?.(':focus'))$('payment-amount').value=r.details?.payment_amount||'';
    $('approach-form').hidden=r.kind!=='arrival'||isLocal(r)||r.link_expired;
    tell('trip',[r.flight,rideKindLabel(r.kind),r.day.slice(5).replace('-','/'),maskedTripName(r.details?.rider_name||r.rider_name||'')].filter(Boolean).join('　'));if(r.kind!=='arrival')paintPickupTime(r);
    if(!$('approach-minutes').matches?.(':focus'))$('approach-minutes').value=effectiveApproachMinutes(r.details?.approach_minutes);
    paintDetailControls(r);
  }
  function applyDetails(r, result, oldTime=r.dispatch_time){
    const oldApproach=r.details?.approach_minutes||'';
    const oldAirportAddress=r.kind==='arrival'?r.details?.pickup:r.details?.dropoff;
    r.details=result.details||{};r.detailsReady=true;r.designated_time=r.details.designated_time||'';r.signature_required=r.details.signature_required||'1';
    const newAirportAddress=r.kind==='arrival'?r.details.pickup:r.details.dropoff;
    if(r.kind!=='business'&&oldAirportAddress!==undefined&&oldAirportAddress!==newAirportAddress){
      r.airport=dispatchAirport(newAirportAddress);r.terminal=dispatchTerminal(newAirportAddress);r.flight_airport='';
    }
    if(typeof result.payment_note==='string')r.payment_note=result.payment_note;
    r.dispatch_time=result.dispatch_time??r.dispatch_time;
    if(current===r&&oldTime!==r.dispatch_time){
      paintPickupTime(r);
      paintDriverTerminal(r.terminal,r.flight_label,r.flight_change,r.kind,r.flight_time);
    }
    if(current===r&&(r.kind==='business'||oldTime!==r.dispatch_time||oldApproach!==(r.details.approach_minutes||'')))paintShare(r,token);
  }
  const mascotWaits=new Map();
  function beginMascotWait(id, stillRelevant){
    const el=$(id);if(!el)return ()=>{};
    mascotWaits.get(id)?.();
    el.hidden=true;
    const end=()=>{
      clearTimeout(timer);
      if(mascotWaits.get(id)===end){el.hidden=true;mascotWaits.delete(id);}
    };
    const timer=setTimeout(()=>{
      if(mascotWaits.get(id)===end&&stillRelevant())el.hidden=false;
    },280);
    mascotWaits.set(id,end);
    return end;
  }
  async function readDetails(r){
    if(isLocal(r)||r.detailsBusy)return;
    r.detailsBusy=true;paintDetailControls(r);
    const endWait=!r.detailsReady
      ?beginMascotWait('trip-detail-loading',()=>current===r&&!$('manage').hidden)
      :()=>{};
    try{
      const result=await api('/api/driver/rides/'+r.id+'/details',null);
      if(current!==r)return;
      applyDetails(r,result);paintPickupTime(r);paintDetails(r);syncStatus();
    }catch{
      if(current===r)syncStatus('明細暫時讀不到。回行程清單再開一次。');
    }finally{
      endWait();r.detailsBusy=false;if(current===r)paintDetailControls(r);
    }
  }
  async function writeDetails(r,details,extra={}){
    if(r.detailsBusy||!r.detailsReady||isLocal(r))return false;
    r.detailsBusy=true;paintDetailControls(r);
    try{
      const result=await command('details',{details,...extra},r.id);
      applyDetails(r,result);
      if(current===r)syncStatus(extra.mode==='fill'?'已同步這筆行程':'已儲存');
      return true;
    }catch{
      if(current===r)syncStatus('未確認儲存，請重試。');
      return false;
    }finally{
      r.detailsBusy=false;if(current===r)paintDetailControls(r);
    }
  }
  $('signature-form').onsubmit=async e=>{
    e.preventDefault();const r=current;if(!r||isLocal(r)||!r.detailsReady)return;const value=$('signature-form').querySelector('input:checked').value;
    if(await writeDetails(r,{signature_required:value})&&current===r){$('signature-edit').open=false;paintDetails(r);tell('signature-status','已儲存');await refresh().catch(()=>{});}else if(current===r)tell('signature-status','未確認儲存，請重試。');
  };
  $('designated-form').onsubmit=async e=>{
    e.preventDefault();const r=current;if(!r||isLocal(r)||!r.detailsReady)return;
    const time=$('designated-value').value;if(time&&!clock24(time)){tell('designated-status','請輸入有效時間');return;}
    if(await writeDetails(r,{designated_time:time})&&current===r){paintDetails(r);tell('designated-status','已儲存');await refresh().catch(()=>{});}
    else if(current===r)tell('designated-status','未確認儲存，請重試。');
  };
  $('payment-form').onsubmit=async e=>{
    e.preventDefault();const r=current;
    if(!r||isLocal(r)||!r.detailsReady)return;
    const amount=$('payment-amount').value.trim();
    if(amount&&!/^[1-9][0-9]{0,5}$/.test(amount)){tell('payment-status','請輸入 1–999999 元，或留空。');return;}
    if(await writeDetails(r,{payment_amount:amount})&&current===r){
      paintDetails(r);tell('payment-status','已儲存');await refresh().catch(()=>{});
    }else if(current===r)tell('payment-status','未確認儲存，請重試。');
  };
  $('approach-form').onsubmit=async e=>{
    e.preventDefault();const r=current;
    if(!r||r.kind!=='arrival'||isLocal(r)||r.link_expired)return;
    const minutes=approachMinutes($('approach-minutes').value);
    if(minutes===null){driverStatus.set('approach-check','請填 1–180 分鐘，或留空。');return;}
    driverStatus.set('approach-check','');
    if(await writeDetails(r,{approach_minutes:minutes})&&current===r)
      $('approach-minutes').value=effectiveApproachMinutes(r.details.approach_minutes);
  };
  $('dispatch-sync').onclick=async()=>{
    const r=current;if(!r)return;const old=oldDetails(r);
    if(await writeDetails(r,old.details,{mode:'fill',dispatch_time:old.dispatch_time})&&current===r)paintDetails(r);
  };
  function rideTime(r){
    try{return r.dispatch_time||dispatchTimes.get(r.id)||sessionStorage.getItem('ep-dispatch-time-'+r.id)||'';}
    catch{return r.dispatch_time||dispatchTimes.get(r.id)||'';}
  }
  function paintPickupTime(r){
    const departure=r.kind==='departure', business=r.kind==='business', time=rideTime(r);
    $('edit-pickup-time').hidden=!(departure||business);
    $('pickup-until-edit').hidden=!business;$('pickup-until-label').hidden=!business;
    $('pickup-until-edit').value=r.details?.pickup_until||'';
    const dateHint=departure&&r.flight&&!isLocal(r)&&!r.link_expired?
      (!r.flight_day?' · 起飛日待確認':r.flight_day!==r.day?' · 隔日起飛':''):'';
    tell('pickup-time-summary',(time?'上車時間 '+time+(business&&r.details?.pickup_until?'–'+r.details.pickup_until:''):'設定上車時間')+dateHint);
    $('pickup-time-edit').value=time;
  }
  $('pickup-time-form').onsubmit=async e=>{
    e.preventDefault();
    const r=current;if(!r||r.kind==='arrival')return;
    const time=clock24($('pickup-time-edit').value);
    if(r.kind==='business'&&$('pickup-until-edit').value&&clock24($('pickup-until-edit').value)<time){driverStatus.set('pickup-time-status','請核對上車時間區間');return;}
    if(!time){driverStatus.set('pickup-time-status','請輸入 24 小時制時間，例如 06:00。');return;}
    driverStatus.set('pickup-time-status','');
    if(isLocal(r)){
      r.dispatch_time=time;dispatchTimes.set(r.id,time);persistDepartures();paintShare(r,token);
    }else if(!await writeDetails(r,r.kind==='business'?{pickup_until:clock24($('pickup-until-edit').value)||''}:{},{dispatch_time:time})){
      if(current===r)driverStatus.set('pickup-time-status','未確認儲存，請重試。');
      return;
    }
    if(current===r){
      paintPickupTime(r);
      $('edit-pickup-time').open=false;
      syncStatus();driverStatus.set('feedback','上車時間已更新');
    }
    refresh().catch(()=>{});
  };
  function timeLabel(departure){return departure?'上車時間':'預計班機到達時間';}
  $('ride-kind').onchange=()=>{
    const isDeparture=$('ride-kind').value==='departure';
    const business=$('ride-kind').value==='business';
    tell('date-label',isDeparture||business?'上車日':'抵達日');
    tell('time-label',timeLabel(isDeparture||business));
    $('ride-time').required=isDeparture||business;
    $('flight-field').hidden=business;$('flight').required=!business&&!isDeparture;
    tell('flight-label',isDeparture?'航班（選填）':'航班');
    $('business-fields').hidden=!business;
    syncDraftFlightDay();
  };
  function syncDraftFlightDay(){
    const need=$('ride-kind').value==='departure'&&!!$('flight').value.trim();
    $('departure-flight-day').hidden=!need;$('flight-day').required=need;$('flight-scheduled-draft').disabled=!need;
    if(need&&!$('flight-day').value)$('flight-day').value=$('day').value;
  }
  $('flight').oninput=syncDraftFlightDay;
  $('day').onchange=()=>{if($('ride-kind').value==='departure')$('flight-day').value=$('day').value;syncDraftFlightDay();};
  $('ride-kind').addEventListener('change',()=>{
    $('ride-time').value='';driverStatus.set('time-check');
  });
  function driverContact(){
    const plate=$('plate').value.trim().toUpperCase(), phone=$('phone').value.trim().replace(/[\s()-]/g,'');
    if((plate&&!/^[0-9A-Z-]{2,12}$/.test(plate))||(phone&&!/^\+?[0-9]{8,15}$/.test(phone)))throw Error('請核對我的車牌與電話。');
    const description=cleanVehicleDescription($('vehicle-description').value);
    if(description===null)throw Error('車型／顏色限 40 字，請用單行。');
    return description?{plate,phone,description}:{plate,phone};
  }
  const noteKey=id=>'ep-dispatch-note-'+id;
  function saveDispatchNote(id,value) {
    const note=value.slice(0,6000);
    if(note.trim())dispatchNotes.set(id,note);
    else dispatchNotes.delete(id);
    try{if(note.trim())sessionStorage.setItem(noteKey(id),note);else sessionStorage.removeItem(noteKey(id));}catch{}
    return note;
  }
  function legacyDispatchNote(id){
    const saved=dispatchNotes.get(id);
    try{return saved||sessionStorage.getItem(noteKey(id))||'';}catch{return saved||'';}
  }
  let noteEpoch=0,noteTimer=null,notePending=false;
  function paintDispatchNote(note,allowRestore=false){
    if($('trip-note-view').textContent!==(note||''))shown('trip-note-view',note||'');
    else $('trip-note-view').hidden=!note;
    $('restore-dispatch').hidden=!allowRestore||Boolean(note);
    if(note)$('restore-dispatch-text').value='';
  }
  function resetDispatchNote(available=false){
    noteEpoch++;notePending=false;clearTimeout(noteTimer);noteTimer=null;
    $('trip-note').open=false;$('trip-note').hidden=!available;
    $('restore-dispatch-text').value='';paintDispatchNote('');
    driverStatus.set('restore-dispatch-status','');
  }
  const noteVisible=()=>Boolean(current&&!$('manage').hidden&&!$('trip-note').hidden&&$('trip-note').open&&!document.hidden);
  async function syncDispatchNote(original=''){
    if(!noteVisible()||notePending)return;
    clearTimeout(noteTimer);noteTimer=null;
    const r=current,scope=noteEpoch,active=()=>current===r&&scope===noteEpoch&&noteVisible();
    const legacy=legacyDispatchNote(r.id);
    if(isLocal(r)){
      if(original)saveDispatchNote(r.id,original);
      paintDispatchNote(original||legacy,true);
      if(original)driverStatus.set('restore-dispatch-status','已儲存原文');
      return;
    }
    const route='/api/driver/rides/'+r.id+'/dispatch-original';
    notePending=true;
    try{
      let result=await api(route,null,original?{original}:undefined);
      if(!active())return;
      // Existing orders migrate only from a browser that still has the original.
      if(!original&&!result.original&&legacy){
        result=await api(route,null,{original:legacy});
        if(!active())return;
      }
      if(result.original)saveDispatchNote(r.id,'');
      paintDispatchNote(result.original,true);
      driverStatus.set('restore-dispatch-status',original?'已儲存原文':'');
    }catch(err){
      if(!active())return;
      if(err.status===404){
        saveDispatchNote(r.id,'');resetDispatchNote();
      }else{
        // Keep an explicitly pasted, unsaved draft visible so it can be retried.
        paintDispatchNote('',Boolean(original));
        driverStatus.set('restore-dispatch-status',err.status===401?'請重新登入':'原文未同步，請重試。');
      }
    }finally{
      if(scope===noteEpoch){
        notePending=false;
        if(active())noteTimer=setTimeout(syncDispatchNote,8000);
      }
    }
  }
  $('trip-note').ontoggle=()=>{
    if(noteVisible())return syncDispatchNote();
    noteEpoch++;notePending=false;clearTimeout(noteTimer);noteTimer=null;
    paintDispatchNote('');$('restore-dispatch-text').value='';
    driverStatus.set('restore-dispatch-status','');
  };
  document.addEventListener?.('visibilitychange',()=>{
    if(!current||!$('trip-note').open)return;
    if(document.hidden){
      noteEpoch++;notePending=false;clearTimeout(noteTimer);noteTimer=null;
      shown('trip-note-view','');
    }else syncDispatchNote();
  });
  globalThis.addEventListener?.('pagehide',()=>{shown('trip-note-view','');});
  globalThis.addEventListener?.('pageshow',e=>{if(e.persisted&&noteVisible())syncDispatchNote();});
  $('restore-dispatch').onsubmit=async e=>{
    e.preventDefault();
    if(!noteVisible()||$('restore-dispatch').hidden||notePending)return;
    const note=$('restore-dispatch-text').value;
    if(!note.trim()){driverStatus.set('restore-dispatch-status','請先貼上原始派單。');return;}
    await syncDispatchNote(note);
  };
  let draftOriginal='',draftRow=null,dispatchCandidates=[],dispatchUnresolved=[],paymentDraftEdited=false;
  function draftPaymentAmount(original){
    for(const raw of String(original||'').split(/\r?\n/)){
      const line=raw.trim().normalize('NFKC');
      const m=line.match(/^(?:現場|現金|代)?收(?:款|費)?\s*[:：]?\s*(?:NT\$|NTD|新臺幣|新台幣)?\s*([0-9][0-9,]*)\s*元?(?=\s|[，,。；;、]|$|附收據)/i);
      if(m){const n=Number(m[1].replaceAll(',',''));if(Number.isInteger(n)&&n>0&&n<=999999)return String(n);}
    }
    return '';
  }
  $('payment-draft').oninput=()=>{paymentDraftEdited=true;};
  function dispatchStatus(message=''){
    driverStatus.set('dispatch-result',message);
  }
  let dispatchFormatSources=[];
  function hideDispatchFormatGuide(){
    $('dispatch-format-guide').hidden=true;dispatchFormatSources=[];tell('dispatch-format-copy-status','');
  }
  function selectedDispatchFormatSource(){return dispatchFormatSources[Number($('dispatch-format-source').value)||0];}
  function updateDispatchFormatExample(){
    const source=selectedDispatchFormatSource();if(!source)return;
    const draft=dispatchRecoveryDraft($('dispatch-format-kind').value,today,source.row,source.raw,source.safeOriginal);
    $('dispatch-format-example').value=draft.text;
    paintDispatchFormatRequirements(draft);
    tell('dispatch-format-copy-status','');
  }
  function paintDispatchFormatRequirements(draft){
    const required=draft.missing.length?'必填／需核對：'+draft.missing.join('、'):'必要資料已備齊，可繼續開單。';
    const optional=draft.optional?.length?' 可後續補填：'+draft.optional.join('、')+'。':'';
    tell('dispatch-format-missing',required+optional);
  }
  $('dispatch-format-example').oninput=()=>{
    const raw=$('dispatch-format-example').value,rows=parseDispatch(raw,today).rows;
    const row=rows.length===1?rows[0]:null;
    paintDispatchFormatRequirements(dispatchRecoveryDraft($('dispatch-format-kind').value,today,row,raw,dispatchFormatLooksSingle(raw)));
    tell('dispatch-format-copy-status','');
  };
  function selectDispatchFormatSource(){
    const source=selectedDispatchFormatSource();if(!source)return;
    $('dispatch-format-kind').value=dispatchFormatKind(source.raw,source.row?[source.row]:[]);
    updateDispatchFormatExample();
  }
  function showDispatchFormatGuide(reason,raw=$('dispatch-text').value,rows=dispatchCandidates){
    dispatchFormatSources=rows.flatMap((row,index)=>row.eligible?[]:[{row,raw:row.rawOrder||'',label:'第 '+(index+1)+' 筆',safeOriginal:dispatchFormatLooksSingle(row.rawOrder||'')&&rows.filter(r=>r.rawOrder===row.rawOrder).length===1}]);
    dispatchFormatSources.push(...dispatchUnresolved.map((part,index)=>({raw:part,unresolved:part,label:'未辨識來源 '+(index+1),safeOriginal:dispatchFormatLooksSingle(part)&&!hasUfirstLink(part)})));
    if(!dispatchFormatSources.length)dispatchFormatSources.push({raw,label:'原始派單',safeOriginal:dispatchFormatLooksSingle(raw)&&!hasUfirstLink(raw)});
    const sourceSelect=$('dispatch-format-source');
    sourceSelect.replaceChildren(...dispatchFormatSources.map((source,index)=>{const option=document.createElement('option');option.value=String(index);option.textContent=source.label;return option;}));
    sourceSelect.value='0';$('dispatch-format-source-wrap').hidden=dispatchFormatSources.length<=1;
    selectDispatchFormatSource();tell('dispatch-format-reason',reason);$('dispatch-format-guide').hidden=false;
  }
  $('dispatch-format-kind').onchange=updateDispatchFormatExample;
  $('dispatch-format-source').onchange=selectDispatchFormatSource;
  $('dispatch-format-edit').onclick=()=>$('dispatch-text').focus();
  $('dispatch-format-copy').onclick=async()=>{
    const example=$('dispatch-format-example');
    try{if(!navigator.clipboard?.writeText)throw new Error('clipboard unavailable');await navigator.clipboard.writeText(example.value);tell('dispatch-format-copy-status','已複製格式，原派單未變更。');}
    catch{example.focus();example.select();tell('dispatch-format-copy-status','請長按或按 Ctrl+C 複製選取的格式。');}
  };
  $('dispatch-format-apply').onclick=()=>{
    const source=selectedDispatchFormatSource(),draft=$('dispatch-format-example').value;
    if(!source)return;
    if(!source.row&&!dispatchFormatLooksSingle(source.raw)){
      tell('dispatch-format-copy-status','原文可能含多筆，請先將要修正的一筆單獨貼回上方輸入欄，再辨識。');return;
    }
    const rows=parseDispatch(draft,today).rows,r=rows[0];
    if(rows.length!==1||!r?.eligible||(r.type!=='接機'&&(!r.time||!r.pickup||(r.type==='送機'&&!r.dropoff)))){
      tell('dispatch-format-copy-status','修正後仍有必要欄位缺失或格式無效，請核對後再試。');return;
    }
    r.correctedOrder=r.rawOrder;
    if(source.safeOriginal&&source.raw.trim())r.rawOrder=source.raw;
    if(source.row?.ufirstSource)r.ufirstSource=source.row.ufirstSource;
    if(source.row){dispatchCandidates=dispatchCandidates.map(row=>row===source.row?r:row);}
    else{
      if(source.unresolved!==undefined)dispatchUnresolved=dispatchUnresolved.filter(part=>part!==source.unresolved);
      dispatchCandidates.push(r);
    }
    hideDraft();renderDispatchCandidates();
  };
  function showDraft(r){
    draftRow=r||null;
    const departure=r?.type==='送機';
    $('ride-kind').value=r?.type==='商務接送'?'business':departure?'departure':'arrival';$('ride-kind').onchange();
    $('day').value=r?.date||today;$('flight').value=r?.flight||'';
    $('flight-day').value=departure&&r?.flight?(r.flight_day||$('day').value):'';$('flight-scheduled-draft').value=departure&&r?.flight?(r.scheduled_time||''):'';syncDraftFlightDay();
    $('ride-time').value=r?.time?r.time.padStart(5,'0'):'';

    $('pickup-draft').value=r?.pickup||'';$('dropoff-draft').value=r?.dropoff||'';
    $('name-draft').value=r?.rider_name||'';$('stop-draft').value=r?.stop||'';$('until-draft').value=r?.pickup_until||'';$('pending-draft').checked=r?.dropoff_pending==='1';
    draftOriginal=r?.rawOrder||(!r?$('dispatch-text').value:'');
    $('designated-draft').value=(designatedDispatchTime(r?.correctedOrder)||designatedDispatchTime(draftOriginal));
    $('book').querySelector('input[name=signature-draft][value="'+signatureDispatch((r?.correctedOrder||'')+'\n'+draftOriginal)+'"]').checked=true;
    $('payment-draft').value=draftPaymentAmount(r?.correctedOrder||draftOriginal);paymentDraftEdited=Boolean(r?.correctedOrder)&&$('payment-draft').value!==draftPaymentAmount(draftOriginal);
    tell('dispatch-note',draftOriginal);
    $('dispatch-review').open=false;$('dispatch-review').hidden=!draftOriginal.trim();
    const numbers=r?.type==='商務接送'?(r.recipient?[r.recipient]:[]):dispatchPhones(r?.correctedOrder||draftOriginal);
    $('recipient-options').replaceChildren(...numbers.map(number=>{
      const option=document.createElement('option');option.value=number;return option;
    }));
    $('recipient-draft').value=numbers.length===1?numbers[0]:'';
    $('book').hidden=false;
    dispatchStatus(numbers.length>1?'請選聯絡電話。':r?.checkTime?
      (departure?'請確認上車時間，不是航班起飛時間。':'抵達時間可留空，待航班資訊更新。'):'');
    $('day').focus();
  }
  let businessNonce='',businessOriginal='',businessBusy=false;
  function showBusinessBatch(rows){
    businessNonce=crypto.randomUUID();businessOriginal=rows[0].rawOrder;
    const form=$('business-batch'),container=$('business-rows');
    container.replaceChildren(...rows.map((r,index)=>{
      const fs=document.createElement('fieldset');fs.className='entry-section';
      const legend=document.createElement('legend');legend.textContent='第 '+(index+1)+' 筆';fs.append(legend);
      const fields=[['day','上車日','date',r.date,true,10],['time','上車時間','time',r.time,true,5],
        ['designated','指定接送時間（選填）','time',rows.length===1?(designatedDispatchTime(r.correctedOrder)||designatedDispatchTime(r.rawOrder)):'',false,5],['until','至（選填）','time',r.pickup_until,false,5],['name','乘客／聯絡人','text',r.rider_name,false,60],
        ['recipient','聯絡電話','tel',r.recipient,false,28],['payment','收款金額（元，選填）','text',rows.length===1?draftPaymentAmount(r.correctedOrder||r.rawOrder):'',false,6],['pickup','上車地址','text',r.pickup,true,120],
        ['stop','停靠地點','text',r.stop,false,120],['dropoff','下車地址','text',r.dropoff,false,120]];
      for(const [key,title,type,value,required,max] of fields){
        const label=document.createElement('label'),input=document.createElement('input');
        label.textContent=title;input.type=type;input.name=key;input.id='business-'+index+'-'+key;label.htmlFor=input.id;
        input.value=value||'';input.required=required;input.maxLength=max;input.autocomplete='off';if(key==='payment'){input.inputMode='numeric';input.pattern='[1-9][0-9]{0,5}';input.placeholder='請核對各筆應收金額';}fs.append(label,input);
      }
      const signature=document.createElement('fieldset');signature.className='entry-section';const signatureLegend=document.createElement('legend');signatureLegend.textContent='簽單';signature.append(signatureLegend);for(const [value,title] of [['1','需簽單'],['0','免簽單']]){const l=document.createElement('label'),radio=document.createElement('input');radio.type='radio';radio.name='signature-'+index;radio.value=value;radio.checked=value===(rows.length===1?signatureDispatch((r.correctedOrder||'')+'\n'+(r.rawOrder||'')):'1');l.append(radio,' '+title);signature.append(l);}fs.append(signature);
      const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.name='pending';check.checked=r.dropoff_pending==='1';label.append(check,document.createTextNode(' 下車地點待確認'));fs.append(label);
      return fs;
    }));
    $('business-create').textContent='建立 '+rows.length+' 筆行程';
    tell('dispatch-note',businessOriginal);$('dispatch-review').hidden=false;$('dispatch-review').open=false;
    form.hidden=false;dispatchStatus('請確認 '+rows.length+' 筆行程');
  }
  $('business-batch').onsubmit=async e=>{
    e.preventDefault();if(businessBusy||$('business-batch').hidden)return;
    if(watch!==null){dispatchStatus('先暫停位置分享。');return;}
    const rows=[];
    for(const [i,fs] of [...$('business-rows').children].entries()){
      const field=key=>fs.querySelector('[name="'+key+'"]');
      const day=field('day').value,time=clock24(field('time').value),until=clock24(field('until').value);
      const recipient=normalizeRecipient(field('recipient').value);
      if(!time||(until&&until<time)||!field('pickup').value.trim()||(field('recipient').value.trim()&&!recipient)||![today,tomorrow].includes(day)){
        dispatchStatus('請確認第 '+(i+1)+' 筆日期、時間及聯絡資料');return;
      }
      rows.push({day,dispatch_time:time,details:{recipient,pickup:field('pickup').value.trim(),stop:field('stop').value.trim(),
        dropoff:field('dropoff').value.trim(),rider_name:field('name').value.trim(),pickup_until:until,designated_time:field('designated').value,signature_required:fs.querySelector('input[name=signature-'+i+']:checked').value,
        ...(field('payment').value.trim()?{payment_amount:field('payment').value.trim()}:{}),
        dropoff_pending:field('pending').checked?'1':''}});
    }
    if(profileSaving){dispatchStatus('車輛儲存中');return;}
    businessBusy=true;
    const controls=[...$('business-batch').querySelectorAll('input,button'),$('dispatch-text'),$('parse-dispatch'),$('manual-dispatch')];
    controls.forEach(c=>c.disabled=true);
    try{
      const v=syncedProfile?savedDriverVehicle():driverContact(),photo=photoForPlate(v.plate);
      const result=await api('/api/driver/rides',null,{business_batch:rows,batch_nonce:businessNonce,dispatch_original:businessOriginal,
        line:savedFollowupLine(),...v,...(photo?{photo_jpeg:photo}:{})});
      $('dispatch-text').value='';dispatchCandidates=[];dispatchUnresolved=[];hideDispatchFormatGuide();hideDraft();$('new-ride').open=false;
      dispatchStatus('已新增 '+result.rides.length+' 筆行程');await refresh().catch(()=>{});
    }catch(err){dispatchStatus(err.message||'未確認儲存，請重試。');}
    finally{businessBusy=false;controls.forEach(c=>c.disabled=false);}
  };
  function hideDraft(){
    $('business-batch').hidden=true;$('business-rows').replaceChildren();businessOriginal='';businessNonce='';
    $('book').hidden=true;$('dispatch-review').hidden=true;$('dispatch-review').open=false;
    tell('dispatch-note','');draftOriginal='';draftRow=null;
  }
  $('dispatch-text').oninput=()=>{
    hideDraft();dispatchCandidates=[];dispatchUnresolved=[];hideDispatchFormatGuide();$('dispatch-options').replaceChildren();$('dispatch-options').hidden=true;dispatchStatus();
  };
  const hasUfirstLink=text=>/driver\.canlead\.com\.tw\/orderdetail\.aspx\?/i.test(text);
  const ufirstLinks=text=>[...new Set((text.match(/https:\/\/driver\.canlead\.com\.tw\/orderdetail\.aspx\?[^\s<>"'\]\)。，、]+/gi)||[]))];
  let importingDispatch=false;
  $('manual-dispatch').onclick=()=>{
    if(importingDispatch)return;
    if(hasUfirstLink($('dispatch-text').value)){dispatchStatus('請先辨識派單連結，或清空連結後手動填寫。');showDispatchFormatGuide('連結尚未辨識，亦可改貼整理後的派單文字。');return;}
    hideDraft();dispatchCandidates=[];dispatchUnresolved=[];hideDispatchFormatGuide();$('dispatch-options').replaceChildren();$('dispatch-options').hidden=true;showDraft(null);
  };
  $('parse-dispatch').onclick=async()=>{
    if(importingDispatch)return;
    hideDraft();dispatchCandidates=[];dispatchUnresolved=[];hideDispatchFormatGuide();
    const raw=$('dispatch-text').value,links=ufirstLinks(raw);
    if(!links.length){if(hasUfirstLink(raw)){dispatchStatus('請貼上完整 HTTPS 派單連結');showDispatchFormatGuide('連結不完整，可改貼完整派單文字。',raw);return;}dispatchCandidates=parseDispatch(raw,today).rows;renderDispatchCandidates();return;}
    if(links.length>5){dispatchStatus('一次最多 5 個 U.first 派單連結');showDispatchFormatGuide('請分批辨識連結，或整理成派單文字。',raw);return;}
    importingDispatch=true;
    const controls=['dispatch-text','parse-dispatch','manual-dispatch'].map($);
    controls.forEach(el=>el.disabled=true);
    $('dispatch-options').replaceChildren();$('dispatch-options').hidden=true;
    dispatchStatus('讀取派單中');
    try{
      const response=await api('/api/driver/import-ufirst',null,{urls:links});
      const orders=response.orders||[],good=orders.filter(o=>typeof o.text==='string'&&o.text);
      const obtained=new Set(good.map(o=>o.index));
      const rest=links.reduce((v,link)=>v.split(link).join(''),raw).trim().replace(/^[\[\]()\s]+$/,'');
      if(hasUfirstLink(rest)){dispatchStatus('請移除無效 U.first 連結後重試');showDispatchFormatGuide('連結不完整，可改貼派單文字。',raw);return;}
      // Preserve original input whenever any source fails. Successful imports
      // remain selectable, and an unrecognized source survives adding other rows.
      dispatchCandidates=rest?parseDispatch(rest,today).rows:[];
      if(rest&&!dispatchCandidates.length)dispatchUnresolved.push(rest);
      for(const item of good){
        const rows=parseDispatch(item.text,today).rows;
        if(rows.length===1&&links[item.index-1])rows[0].ufirstSource=links[item.index-1];
        if(!rows.length)dispatchUnresolved.push(item.text);
        dispatchCandidates.push(...rows);
      }
      const failedLinks=links.filter((_,i)=>!obtained.has(i+1));
      dispatchUnresolved.push(...failedLinks);
      if(!dispatchFormatFailure(dispatchCandidates,dispatchUnresolved)){
        $('dispatch-text').value=[rest,...good.map(o=>o.text)].filter(Boolean).join('\n\n');
      }
      renderDispatchCandidates();
      if(failedLinks.length){
        const reason='有 '+failedLinks.length+' 個連結無法讀取；可保留原連結重試，或改貼派單文字。';
        dispatchStatus(reason);showDispatchFormatGuide(reason,raw);
      }
    }catch(e){dispatchStatus(e.message||'無法讀取派單連結');showDispatchFormatGuide('未能讀取連結。請重試或整理貼上派單文字。',raw);}
    finally{importingDispatch=false;controls.forEach(el=>el.disabled=false);}
  };
  function renderDispatchCandidates(){
    const parsed={rows:dispatchCandidates};
    const eligible=parsed.rows.filter(r=>r.eligible);
    const options=$('dispatch-options');options.replaceChildren();options.hidden=true;
    const failure=dispatchFormatFailure(parsed.rows,dispatchUnresolved);
    if(failure){
      const reasons=[...new Set(parsed.rows.filter(r=>!r.eligible).map(r=>r.reason).filter(Boolean))];
      const reason=eligible.length?'部分派單無法辨識，請核對未辨識的內容。':parsed.rows.length?'請核對派單資料。':'找不到可辨識的派單。';
      showDispatchFormatGuide([reason,...reasons].join('　'),$('dispatch-text').value,parsed.rows);
      dispatchStatus(reason);
    }else hideDispatchFormatGuide();
    if(!failure&&parsed.rows.length>0&&parsed.rows.every(r=>r.type==='商務接送'&&r.eligible)&&new Set(parsed.rows.map(r=>r.rawOrder)).size===1){showBusinessBatch(parsed.rows);return;}
    if(!failure&&parsed.rows.length===1&&eligible.length===1){showDraft(eligible[0]);return;}
    if(!failure)dispatchStatus('選一筆行程');
    options.replaceChildren(...parsed.rows.map(r=>{
      const li=document.createElement('li');
      const b=document.createElement('button');b.type='button';b.className='quiet';
      b.textContent=[r.date,r.time,r.type,r.flight,r.rider_name,r.reason].filter(Boolean).join('　');
      b.disabled=!r.eligible;b.onclick=()=>showDraft(r);li.append(b);return li;
    }));
    options.hidden=!parsed.rows.length;
  }
  let riderTimer=null, riderRevision=0, riderUrl=null, riderMapUntil=0, riderMapTimer=null, remoteSharingTimer=null, riderMapPoint=null, riderMarkerEnabled=false;
  const riderMarkerMap=createMarkerMap($('rider-frame'),'person',()=>paintRiderMap(),$('rider-map-unavailable'));
  function paintRiderMap() {
    const active=riderUrl&&!document.hidden&&!document.prerendering&&!$('manage').hidden;
    const frame=$('rider-frame');
    frame.title=active&&Date.now()>=riderMapUntil?'乘客最後分享的位置':'乘客回傳位置地圖';
    if(!active&&riderUrl&&riderMapPoint&&!$('manage').hidden&&(document.hidden||document.prerendering)){
      riderMarkerMap.suspend();return;
    }
    riderMarkerMap.paint(active?riderUrl:null,false,riderMapPoint,riderMarkerEnabled,
      ()=>requestMarkerConfig('/api/driver/rides/'+current.id+'/map-config',null));
  }
  function clearRiderNav(){
    const nav=$('rider-nav');nav.hidden=true;nav.removeAttribute('href');
  }
  function resetRiderMap(){
    clearTimeout(riderMapTimer);riderMapTimer=null;riderMapUntil=0;riderUrl=null;riderMapPoint=null;riderMarkerEnabled=false;
    paintRiderMap();clearRiderNav();
  }
  function paintRiderLocation(point,enabled=false){
    const url=point?.map_allowed?osmUrl(point):null;
    if(!url){resetRiderMap();return;}
    const age=Math.max(0,Math.min(120000,point.ttl_ms||0));
    riderUrl=url;riderMapPoint=point;riderMarkerEnabled=enabled;riderMapUntil=age?Date.now()+age:0;
    clearTimeout(riderMapTimer);
    if(age)riderMapTimer=setTimeout(markRiderLocationStale,age);
    paintRiderMap();
    clearRiderNav();
    if(age&&point.navigation_allowed){
      const nav=$('rider-nav');nav.href=directionsUrl(point.lat+','+point.lon);nav.hidden=false;
    }
  }
  function markRiderLocationStale(){riderMapUntil=0;clearRiderNav();paintRiderMap();}
  $('rider-nav').onclick=e=>{
    if(Date.now()>=riderMapUntil){e.preventDefault();markRiderLocationStale();}
  };
  const navRecorded=new Set(),navPending=new Set();
  for(const id of ['route-link','airport-nav','rider-nav','business-stop-nav','business-dropoff-nav']){
    $(id).addEventListener('click',e=>{
      const r=current;
      if(e.defaultPrevented||!r||isLocal(r)||r.link_expired||r.day!==taipeiYmd()||!$(id).getAttribute('href')||navRecorded.has(r.id)||navPending.has(r.id))return;
      navPending.add(r.id);
      fetch('/api/driver/rides/'+r.id+'/nav-start',{method:'POST',credentials:'same-origin',cache:'no-store',keepalive:true,headers:{'Content-Type':'application/json'},body:'{}'})
        .then(async res=>{const data=await res.json();if(!res.ok)throw Error(data.error||'工時未記錄');navRecorded.add(r.id);if(current?.id===r.id)driverStatus.set('feedback','工時已開始');})
        .catch(()=>{if(current?.id===r.id)driverStatus.set('feedback','開始時間未確認，結束後可補填');})
        .finally(()=>navPending.delete(r.id));
    });
  }
  document.addEventListener?.('visibilitychange',paintRiderMap);
  document.addEventListener?.('prerenderingchange',paintRiderMap);
  function paintRiderReportTime(updated){
    const valid=Number.isFinite(Date.parse(updated));
    $('progress-driver-time').hidden=!valid;
    tell('progress-driver-time',valid?'更新 '+taipeiClock.format(new Date(updated)):'');
  }
  function paintRiderProgress(progress){
    const stage=progress?stageLabels[progress.stage]:'';
    const text=stage||'';
    if($('progress-driver').textContent!==text)tell('progress-driver',text);
    $('progress-driver').hidden=!text;
    paintRiderReportTime(text?progress.updated:null);
  }
  const tripUpdates=new Map();
  function riderUpdates(id){
    if(!tripUpdates.has(id))tripUpdates.set(id,updateState());
    return tripUpdates.get(id);
  }
  const drawRiderUpdates=state=>renderUpdate('arrival-progress','passenger',state);
  $('passenger-update-seen').onclick=async()=>{
    if(!current)return;
    const id=current.id,state=riderUpdates(id),versions=updateVersions(state);
    if(!Object.keys(versions).length)return;
    try{
      const result=await command('seen',{versions},id);
      applyReceipt(state,result.accepted||{});
      if(current?.id===id)drawRiderUpdates(state);
    }catch{if(current?.id===id)driverStatus.set('feedback','已讀未送出，請再試一次。');}
  };
  function paintRiderPresence(ride, status){
    const inactive=ride.link_expired||isLocal(ride);
    const opened=status?.opened_at;
    const page=ride.link_expired?'連結已到期':isLocal(ride)?'尚未啟用連結':status?.page_online?'已開啟頁面':opened?'曾開啟頁面':'尚未開啟頁面';
    tell('rider-opened',page);
    shown('rider-map-state',inactive||!opened||!status?.page_online?'':status.map_viewing?'位置資訊開啟':'未查看位置');
  }
  async function riderPoint(id){
    if(current?.id!==id)return;
    const revision=riderRevision;
    try{
      const status=await api('/api/driver/rides/'+id+'/passenger-point',null);
      const {meeting,progress}=status, point=status.point||status.last_point;
      if(current?.id!==id||revision!==riderRevision)return;
      driverStatus.set('rider-connection');
      if(typeof status.driver_sharing==='boolean'&&watch===null&&!gpsStarting&&!gpsStopping)current.active=status.driver_sharing;
      setRemoteSharing(current,status.remote_location_ttl_ms);
      const pillar=current.kind==='arrival'&&status.passenger_status_kind!=='progress'&&meeting?.number?locationNumberLabel(meeting.number):'';
      paintRiderProgress(pillar?null:progress);paintRiderLocation(point,status.google_marker_map===true);
      paintRiderPresence(current,status);
      if(status.chat_open===false)driverChat.configure('',null,id);
      else if(!$('manage').hidden){
        if(status.chat_open===true&&!current.link_expired&&current.day===taipeiYmd())driverChat.configure('/api/driver/rides/'+id+'/chat',null,id);
        driverChat.poll(status.chat_unread);
      }
      if($('meeting-driver').textContent!==pillar)tell('meeting-driver',pillar);
      $('meeting-driver').hidden=!pillar;
      if(pillar)paintRiderReportTime(meeting.updated);
      tell('passenger-point',point&&!point.map_allowed?point.lat+', '+point.lon:'');
      $('arrival-progress').hidden=!(progress||pillar||point);
      const state=riderUpdates(id);
      trackUpdate(state,'progress',pillar?null:progress?.updated,'乘客進度有更新',status.driver_seen?.progress);
      trackUpdate(state,'meeting',pillar?meeting.updated:null,'會面點有更新',status.driver_seen?.meeting);
      trackUpdate(state,'location',point?.received,'乘客分享了位置',status.driver_seen?.location);
      drawRiderUpdates(state);
    }catch(e){
      if(current?.id!==id||revision!==riderRevision)return;
      if(e.status===404){driverChat.configure();setRemoteSharing(current,0);}
      tell('rider-opened','暫時讀不到乘客狀態');shown('rider-map-state','');
      if(!e.status||e.status===429||e.status>=500){
        driverStatus.set('rider-connection','重新連線中');
        if(current.day===taipeiYmd()){
          if(riderUrl){clearTimeout(riderMapTimer);markRiderLocationStale();}
          riderTimer=setTimeout(()=>riderPoint(id),5000);return;
        }
      }
      resetRiderMap();
      $('arrival-progress').hidden=true;
      drawRiderUpdates(updateState());
      paintRiderProgress(null);
      $('meeting-driver').hidden=true;tell('meeting-driver','');
      tell('passenger-point','');
    }
    riderTimer=setTimeout(()=>riderPoint(id),5000);
  }
  let current=null, token='', watch=null, linkRevision=0, renewingId=null, session=0, pending=false, last=0, stream='', flightTimer=null;
  const command=(c,p={},id=current?.id)=>api('/api/driver/rides/'+id+'/'+c,null,p);
  const vehicleProfileKey='ep-driver-contact';
  let syncedProfile=null, profileRevision=null, profilePersistent=null, profileSaving=false, profileEpoch=0;
  let homePhoto=null, hasSavedPhotoField=false, draftPhoto, homePhotoChoice=0, homePhotoLoading=false;
  try{
    const profile=JSON.parse(localStorage.getItem(vehicleProfileKey)||'null');
    hasSavedPhotoField=Boolean(profile&&Object.hasOwn(profile,'photo'));
    const saved=hasSavedPhotoField?profile.photo:
      JSON.parse(localStorage.getItem(carPhotoKey)||'null');
    if(saved&&/^[A-Z0-9-]{2,12}$/.test(saved.plate)&&photoSource(saved.jpeg))homePhoto=saved;
  }catch{}
  const homePlate=()=>$('plate').value.trim().toUpperCase();
  const photoForPlate=plate=>homePhoto&&homePhoto.plate===plate?homePhoto.jpeg:'';
  function paintHomePhoto(){
    const candidate=draftPhoto===undefined?homePhoto:draftPhoto;
    const visible=candidate&&candidate.plate===homePlate()?candidate.jpeg:'';
    paintCarPhoto('home-photo',visible);
    tell('choose-home-photo',visible?'更換':'選擇照片');
    $('remove-home-photo').hidden=!visible;
    for(const id of ['choose-home-photo','remove-home-photo','vehicle-photo-input','driver-profile-save'])
      $(id).disabled=homePhotoLoading||profileSaving;
  }
  $('plate').oninput=()=>{
    homePhotoChoice++;homePhotoLoading=false;
    if(draftPhoto&&draftPhoto.plate!==homePlate())draftPhoto=undefined;
    if(draftPhoto===null&&homePhoto?.plate!==homePlate())draftPhoto=undefined;
    driverStatus.set('home-photo-status','');paintHomePhoto();
  };
  $('choose-home-photo').onclick=()=>$('vehicle-photo-input').click();
  $('vehicle-photo-input').onchange=async()=>{
    const picker=$('vehicle-photo-input'), file=picker.files?.[0];
    if(!file)return;
    picker.value='';
    const plate=homePlate();
    if(!/^[A-Z0-9-]{2,12}$/.test(plate)){driverStatus.set('home-photo-status','請先填寫車牌。');return;}
    const choice=++homePhotoChoice;
    homePhotoLoading=true;driverStatus.set('driver-profile-status','');driverStatus.set('home-photo-status','處理照片中…');paintHomePhoto();
    try{
      const jpeg=await resizeCarPhoto(file);
      if(choice!==homePhotoChoice||plate!==homePlate())return;
      draftPhoto={plate,jpeg};
      driverStatus.set('home-photo-status','');
    }catch(e){if(choice===homePhotoChoice)driverStatus.set('home-photo-status',e.message||'無法處理車照。');}
    finally{if(choice===homePhotoChoice){homePhotoLoading=false;paintHomePhoto();}}
  };
  $('remove-home-photo').onclick=()=>{
    draftPhoto=homePhoto?.plate===homePlate()?null:undefined;
    driverStatus.set('home-photo-status','');driverStatus.set('driver-profile-status','');paintHomePhoto();
    $('choose-home-photo').focus();
  };
  function renderProfile(record){
    homePhotoChoice++;homePhotoLoading=false;
    homePhoto=record.photo||null;draftPhoto=undefined;hasSavedPhotoField=Object.hasOwn(record,'photo');
    $('plate').value=record.plate||'';$('phone').value=record.phone||'';
    $('vehicle-description').value=record.description||'';$('driver-line').value=cleanFollowupLine(record.line);
    paintHomePhoto();
  }
  async function refreshVehicleProfile(){
    if(profileSaving)return;
    const epoch=++profileEpoch;
    try{
      const data=await api('/api/driver/profile',null);
      if(epoch!==profileEpoch)return;
      profilePersistent=data.persistent;profileRevision=data.revision;syncedProfile=data.profile||null;
      if(syncedProfile)renderProfile(syncedProfile);
    }catch(err){
      if(err.status===401)throw err;
      // A failed network read must not be mistaken for an empty shared profile.
      if(epoch===profileEpoch){profileRevision=null;driverStatus.set('driver-profile-status','暫時無法同步車輛');}
    }
  }
  $('driver-profile').onsubmit=async e=>{
    e.preventDefault();
    if(homePhotoLoading||profileSaving)return;
    if(profileRevision===null){driverStatus.set('driver-profile-status','請先重新整理，確認最新車輛設定');return;}
    try{
      const rawLine=$('driver-line').value.trim(), line=pastedLineLink(rawLine);
      if(rawLine&&!line)throw new Error('請貼上 LINE 分享連結');
      const v={...driverContact(),...(line?{line}:{})};
      const candidate=draftPhoto===undefined?homePhoto:draftPhoto;
      const next=candidate?.plate===v.plate?candidate:null;
      if(profilePersistent){
        // Cancel outstanding reads so an older response cannot repaint a saved profile.
        const epoch=++profileEpoch;
        profileSaving=true;paintHomePhoto();
        const data=await api('/api/driver/profile',null,{...v,revision:profileRevision,photo:next});
        if(epoch!==profileEpoch)return;
        profileRevision=data.revision;syncedProfile=data.profile;
        renderProfile(syncedProfile);
        driverStatus.set('home-photo-status','');driverStatus.set('driver-profile-status','已同步');
        return;
      }
      // One write commits the contact fields and photo together. Keep reading legacy photos until the next save.
      const record=next||draftPhoto===null||hasSavedPhotoField?{...v,photo:next}:v;
      localStorage.setItem(vehicleProfileKey,JSON.stringify(record));
      if(next||draftPhoto===null){try{localStorage.removeItem(carPhotoKey);}catch{}}
      $('driver-line').value=line;
      hasSavedPhotoField=Object.hasOwn(record,'photo');homePhoto=next;draftPhoto=undefined;
      $('plate').value=v.plate;$('phone').value=v.phone;$('vehicle-description').value=v.description||'';
      driverStatus.set('home-photo-status','');driverStatus.set('driver-profile-status','只儲存在這台裝置');paintHomePhoto();
    }catch(err){driverStatus.set('driver-profile-status',err.name==='Error'?err.message:'這個瀏覽器無法儲存');}
    finally{profileSaving=false;paintHomePhoto();}
  };
  async function paintTripPhoto(r){
    if(current!==r||$('manage').hidden||isLocal(r)||r.link_expired||renewingId===r.id||
      r.photo_version||r.photo_auto!==true||r.photoSaving||r.photoAutoAttempt===homePhoto)return;
    const plate=r.vehicle?.plate, jpeg=photoForPlate(plate);
    if(!jpeg)return;
    r.photoAutoAttempt=homePhoto;r.photoSaving=true;
    try{
      const photo=await command('vehicle-photo',{plate,jpeg,mode:'fill'},r.id);
      r.photo_version=photo.version;r.photo_auto=photo.photo_auto===true;
      if(current===r)driverStatus.set('trip-photo-status','');
    }catch(e){if(current===r)driverStatus.set('trip-photo-status','這單的車照未帶入，請返回行程列表後重新開啟。');}
    finally{r.photoSaving=false;}
  }
  paintHomePhoto();

  let pushDriverPosition=null, gpsTimer=null, gpsFreshTimer=null, resumeFixTimer=null, driverGPSUpdated=0, gpsStarting=false, gpsStopping=false, autoResuming=false;
  const locationResumeKey='ep-location-resume-v1';
  let tabIdentity='';
  function rememberLocationResume(id){
    try{if(tabIdentity)sessionStorage.setItem(locationResumeKey,JSON.stringify({tab:tabIdentity,id,at:Date.now()}));}catch{}
  }
  function forgetLocationResume(){
    try{sessionStorage.removeItem(locationResumeKey);}catch{}
  }
  function resumeLocationAfterReload(ride){
    let saved;
    try{saved=JSON.parse(sessionStorage.getItem(locationResumeKey)||'null');}catch{}
    forgetLocationResume();
    const reload=globalThis.performance?.getEntriesByType?.('navigation')?.[0]?.type==='reload';
    const age=Date.now()-saved?.at;
    if(!reload||!ride?.active||saved?.id!==ride.id||!saved.tab||!Number.isFinite(age)||age<0||age>120000||document.hidden||document.prerendering)return;
    return startDriverPosition(saved.tab);
  }
  const remoteSharing=()=>Boolean(current&&current.remoteUntil>Date.now());
  function setRemoteSharing(ride,remaining){
    clearTimeout(remoteSharingTimer);
    const ttl=Number.isFinite(remaining)?Math.max(0,Math.min(45000,remaining)):0;
    ride.remoteUntil=ttl?Date.now()+ttl:0;
    if(ttl)remoteSharingTimer=setTimeout(()=>{if(current===ride)paintDriverSharing();},ttl+5);
    paintDriverSharing();
  }
  function paintDriverSharing(){
    const enabled=Boolean(current&&!isLocal(current)&&!current.link_expired);
    const watching=watch!==null;
    const elsewhere=enabled&&!watching&&remoteSharing();
    const sharing=enabled&&(gpsStarting||gpsStopping||watching||current.active===true||elsewhere);
    const busy=gpsStarting||gpsStopping;
    $('start').disabled=!enabled||busy||watching||elsewhere;
    $('start').hidden=busy||watching||elsewhere;
    tell('start',enabled&&current.active?'繼續更新位置':'開始分享');
    $('pause').disabled=!sharing||gpsStarting||gpsStopping||elsewhere;
    $('pause').hidden=!sharing||elsewhere;
    const live=watching&&!document.hidden&&driverGPSUpdated>0&&Date.now()-driverGPSUpdated<45000;
    const label=!sharing||$('manage').hidden?'':
      gpsStopping?'停止中…':autoResuming?'恢復定位中…':gpsStarting?'正在開啟…':
      elsewhere?'另一台分享中':
      !watching||document.hidden?'更新已暫停':
      live?'LIVE':driverGPSUpdated?'等新位置':'等待定位';
    $('driver-sharing-state').classList.toggle('sharing-live',label==='LIVE'||label==='另一台分享中');
    if($('driver-sharing-state').textContent!==label)tell('driver-sharing-state',label);
    driverStatus.paint();
  }
  const stopWatch=()=>{
    session++;forgetLocationResume();clearTimeout(resumeFixTimer);resumeFixTimer=null;autoResuming=false;clearTimeout(gpsTimer);gpsTimer=null;clearTimeout(gpsFreshTimer);gpsFreshTimer=null;
    driverGPSUpdated=0;gpsStarting=false;
    if(watch!==null)navigator.geolocation.clearWatch(watch);
    watch=null;stream='';pushDriverPosition=null;
  };
  const feedback=e=>driverStatus.set('feedback',e.message||'操作失敗');
  function setTab(id){
    if(id===null||$('manage').hidden){resetDispatchNote();shareHint='';driverStatus.clear();}
    driverChat.configure(id&&current?.id===id&&!isLocal(current)&&!current.link_expired&&current.day===taipeiYmd()?'/api/driver/rides/'+id+'/chat':'',null,id||'');
    if(id===null)mascotWaits.get('trip-detail-loading')?.();
    else if($('trip-end-mascot'))$('trip-end-mascot').hidden=true;
    $('overview').hidden=id!==null;
    $('manage').hidden=id===null;paintDriverSharing();paintRiderMap();
    $('overview-tab').hidden=id===null;
    $('rider-presence').hidden=id===null;
    try{if(id===null)sessionStorage.removeItem('ep-open-ride');else sessionStorage.setItem('ep-open-ride',id);}catch{}
  }
  $('overview-tab').onclick=()=>{setTab(null);refresh().catch(feedback);};
  const historyBox=$('trip-history'),historyKinds={arrival:'接機',departure:'送機',business:'商務'};
  $('history-from').value=taipeiYmd().slice(0,7)+'-01';$('history-to').value=taipeiYmd();
  let historyRev=0,historyBusy=false;
  const contactBook=$('driver-contacts'),contactForm=$('contact-form');
  let contacts=[],contactEditing=null,contactLoadRevision=0,contactBusy=false;
  function clearContactForm(){contactForm.reset();contactEditing=null;contactForm.hidden=true;tell('contact-save','儲存');}
  function editContact(c){
    contactEditing=c||null;contactForm.hidden=false;
    $('contact-plate').value=c?.plate||'';$('contact-name').value=c?.name||'';$('contact-phone').value=c?.phone||'';
    tell('contact-save','儲存');$('contact-plate').focus();
  }
  function drawContacts(){
    const list=$('contact-list');list.replaceChildren();
    const q=$('contact-search').value.normalize('NFKC').toUpperCase().replace(/[\s-]/g,'');
    const filtered=contacts.filter(c=>[c.plate_key,c.name,c.phone].some(v=>String(v||'').normalize('NFKC').toUpperCase().replace(/[\s-]/g,'').includes(q)));
    if(!filtered.length){list.append(historyNode('p',contacts.length?'沒有符合的司機':'尚未新增司機','history-note'));return;}
    for(const c of filtered){
      const row=historyNode('div',undefined,'contact-book-row'),identity=historyNode('div',undefined,'contact-book-identity');
      identity.append(historyNode('strong',c.plate+(c.name?'｜'+c.name:'')));
      if(c.phone)identity.append(historyNode('small',c.phone));
      const actions=historyNode('div',undefined,'contact-book-actions');
      if(c.phone){const call=historyNode('a','電話','button quiet');call.href='tel:'+c.phone;call.setAttribute('aria-label','撥打 '+(c.name||c.plate));actions.append(call);}
      const edit=historyNode('button','編輯','quiet');edit.type='button';edit.onclick=()=>editContact(c);
      const del=historyNode('button','刪除','quiet');del.type='button';del.onclick=async()=>{
        if(!confirm('刪除這位司機的聯絡資料？不影響已建立的行程。'))return;
        del.disabled=true;try{await api('/api/driver/contacts/'+c.id,null,{action:'delete',revision:c.revision});if(contactEditing?.id===c.id)clearContactForm();await loadContacts();historyStatus('聯絡人已刪除');}
        catch(e){historyStatus(e.message);}finally{del.disabled=false;}
      };
      actions.append(edit,del);row.append(identity,actions);list.append(row);
    }
  }
  async function loadContacts(){
    if(!contactBook.open)return;const rev=++contactLoadRevision;$('contact-refresh').disabled=true;
    try{const r=await api('/api/driver/contacts');if(rev!==contactLoadRevision||!contactBook.open)return;contacts=r.contacts||[];drawContacts();}
    catch(e){if(rev===contactLoadRevision)historyStatus(e.message);}
    finally{if(rev===contactLoadRevision)$('contact-refresh').disabled=false;}
  }
  function clearContacts(){
    contactLoadRevision++;contacts=[];$('contact-list').replaceChildren();$('contact-search').value='';clearContactForm();$('contact-refresh').disabled=false;
  }
  contactBook.addEventListener('toggle',()=>{if(contactBook.open)loadContacts();else clearContacts();});
  $('contact-search').oninput=drawContacts;$('contact-refresh').onclick=loadContacts;$('contact-new').onclick=()=>editContact(null);$('contact-cancel').onclick=clearContactForm;
  contactForm.onsubmit=async e=>{
    e.preventDefault();if(contactBusy)return;contactBusy=true;$('contact-save').disabled=true;
    const fields={plate:$('contact-plate').value.trim(),name:$('contact-name').value.trim(),phone:$('contact-phone').value.trim()};
    try{if(contactEditing)await api('/api/driver/contacts/'+contactEditing.id,null,{action:'edit',revision:contactEditing.revision,...fields});
        else await api('/api/driver/contacts',null,fields);
      clearContactForm();$('contact-search').value='';await loadContacts();historyStatus('聯絡人已儲存');
    }catch(e){historyStatus(e.message);}finally{contactBusy=false;$('contact-save').disabled=false;}
  };

  const historyStatus=msg=>driverStatus.set('feedback',msg||'');
  function historyNode(tag,txt,cls){const n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;if(cls)n.className=cls;return n;}
  function historyEdit(r,manual=false){
    const box=historyNode('details',undefined,'history-row');
    const head=historyNode('summary');
    const headingText=historyNode('span',(r.day||'')+' '+(r.dispatch_time||'時間待補')+'｜'+(historyKinds[r.kind]||'商務')+(r.flight?' '+r.flight:''));
    headingText.append(historyNode('span',(r.pickup_city||'待補')+' → '+(r.dropoff_city||'待補'),'history-route'));
    head.append(headingText,historyNode('span',r.start_at&&r.end_at?'已記工時':'待補工時'));
    box.append(head);const form=historyNode('form',undefined,'history-edit');box.append(form);
    const fields=[['day','派單日期','date'],['kind','行程類型','select'],['dispatch_time','派單時間','time'],['flight','航班','text'],
                  ['start_at','實際開始（台灣時間）','datetime-local'],['end_at','實際結束（台灣時間）','datetime-local'],
                  ['pickup_city','起點地區','text'],['dropoff_city','終點地區','text'],['count','計薪單數','number'],['pay','本單薪資（元）','number']];
    const inputs={};
    for(const [key,title,type] of fields){const label=historyNode('label',title, type==='datetime-local'?'history-wide':undefined);let el=historyNode(type==='select'?'select':'input');
      if(type==='select'){for(const [value,name] of Object.entries(historyKinds)){const op=historyNode('option',name);op.value=value;el.append(op);}}
      else el.type=type;el.value=r[key]??'';if(key==='day')el.required=true;
      if(type==='number'){el.min='0';el.max=key==='count'?'20':'9999999';el.step='1';if(key==='count')el.required=true;}
      if(key==='flight')el.maxLength=7;
      if(key==='pickup_city'||key==='dropoff_city'){el.maxLength=20;el.placeholder=r.kind==='business'?'縣市，例如 新竹市':'地區，例如 竹北、桃機';}
      inputs[key]=el;label.append(el);form.append(label);}

    if(r.original){const original=historyNode('details',undefined,'history-original');original.append(historyNode('summary','原始派單（已遮蔽）'),historyNode('pre',r.original,'history-original'));form.append(original);}
    const buttons=historyNode('div',undefined,'history-buttons'),save=historyNode('button','儲存'),remove=historyNode('button',manual?'取消':'刪除','quiet');
    save.type='submit';remove.type='button';buttons.append(save,remove);form.append(buttons);
    remove.onclick=async()=>{if(manual){box.remove();return;}if(!confirm('刪除這筆歷史紀錄？統計與薪資將不再包含本單。'))return;
      remove.disabled=true;try{await api('/api/driver/history/'+r.id,null,{action:'delete',revision:r.revision});await loadHistory();historyStatus('歷史已刪除');}catch(e){historyStatus(e.message);}finally{remove.disabled=false;}};
    form.onsubmit=async e=>{e.preventDefault();if(save.disabled)return;save.disabled=true;
      const values=Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,key==='count'?Number(input.value):key==='flight'?input.value.trim().toUpperCase():input.value]));
      try{if(manual){await api('/api/driver/history/import',null,{records:[{...r,...values}]});}
          else await api('/api/driver/history/'+r.id,null,{action:'edit',revision:r.revision,...values});
        await loadHistory();historyStatus('歷史已儲存');}catch(e){historyStatus(e.message);}finally{save.disabled=false;}};
    return box;
  }
  async function loadHistory(){
    if(!historyBox.open)return;
    const revision=++historyRev;const from=$('history-from').value,to=$('history-to').value;
    if(!from||!to||from>to){historyStatus('請核對日期區間');return;}
    $('history-refresh').disabled=true;
    try{
      const result=await api('/api/driver/history?from='+encodeURIComponent(from)+'&to='+encodeURIComponent(to));
      if(revision!==historyRev||!historyBox.open)return;
      const summary=result.summary,stats=$('history-summary');stats.replaceChildren();
      for(const [kind,label] of Object.entries(historyKinds)){const card=historyNode('div',undefined,'history-stat');card.append(historyNode('span',label),historyNode('strong',String(summary.counts[kind])+' 單'));stats.append(card);}
      const hours=Math.floor(summary.minutes/60),minutes=summary.minutes%60;
      $('history-work-note').hidden=false;tell('history-work-note',
        '已填工時 '+hours+' 小時 '+minutes+' 分｜薪資 NT$'+summary.pay.toLocaleString('zh-TW')+
        (summary.incomplete?'｜'+summary.incomplete+' 筆工時待補':'')+(summary.unpaid?'｜'+summary.unpaid+' 筆薪資待補':'')+
        (result.persistent?'':'｜尚未設定永久資料庫，重啟會清空'));
      const list=$('history-list');list.replaceChildren();
      if(!result.records.length)list.append(historyNode('p','此區間沒有紀錄','history-note'));
      for(const r of result.records)list.append(historyEdit(r));
    }catch(e){if(revision===historyRev)historyStatus(e.message);}
    finally{if(revision===historyRev)$('history-refresh').disabled=false;}
  }
  historyBox.addEventListener('toggle',()=>{if(historyBox.open)loadHistory();else{historyRev++;$('history-refresh').disabled=false;$('history-list').replaceChildren();$('history-summary').replaceChildren();$('history-work-note').hidden=true;}});
  $('history-refresh').onclick=loadHistory;
  $('history-add').onclick=()=>{const id='manual-'+(globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random().toString(36).slice(2));const row=historyEdit({id,day:taipeiYmd(),kind:'business',count:1,dispatch_time:'',flight:'',start_at:'',end_at:'',pay:'',original:''},true);$('history-list').prepend(row);row.open=true;};
  $('history-import').onclick=async()=>{
    if(historyBusy)return;const file=$('history-file').files?.[0];if(!file){historyStatus('請先選擇歷史 JSON');return;}
    if(file.size>256*1024){historyStatus('檔案超過 256 KB');return;}
    historyBusy=true;$('history-import').disabled=true;
    try{const payload=JSON.parse(await file.text());if(!Array.isArray(payload.records))throw Error('歷史檔案格式錯誤');
      const r=await api('/api/driver/history/import',null,payload.mode==='locations'?{mode:'locations',records:payload.records}:{records:payload.records});$('history-file').value='';
      await loadHistory();historyStatus((r.locations?'起訖地區已更新 ':'已匯入 ')+r.added+' 筆，略過 '+r.skipped+' 筆');}
    catch(e){historyStatus(e.message||'無法匯入');}finally{historyBusy=false;$('history-import').disabled=false;}
  };

  function openRide(r){
    if(gpsStarting||gpsStopping)return;
    if(current?.id===r.id&&Boolean(current.link_expired)!==Boolean(r.link_expired)){stopWatch();show(r);return;}
    if(current?.id===r.id){if(watch===null){current.active=r.active;paintDriverSharing();}setTab(r.id);readDetails(current);if(!isLocal(r)&&!r.link_expired&&renewingId!==r.id)recoverShare(r.id);return;}
    if(watch!==null){driverStatus.set('feedback','先暫停位置分享。');return;}
    show(r);
  }
  let listRevision=0,listBusy=false,waitPage=false;
  const refresh=async()=>{
    const revision=++listRevision;
    const endWait=$('trip-tabs').dataset.signature===undefined
      ?beginMascotWait('trip-list-loading',()=>!$('overview').hidden&&!$('console').hidden)
      :()=>{};
    let remote;
    try{remote=await api('/api/driver/rides?summary=1',null);}
    finally{endWait();}
    if(revision===listRevision){
      $('storage-warning').hidden=remote.persistent!==false;
      if(waitPage!==(remote.wait_page===true)){
        waitPage=remote.wait_page===true;
        if(current)paintShare(current,token);
      }
    }
    const rides=[...remote.rides,...[...departures.values()].map(r=>({...r,link_expired:r.day<today}))];
    const timeOf=r=>{
      try{return r.dispatch_time||dispatchTimes.get(r.id)||sessionStorage.getItem('ep-dispatch-time-'+r.id)||'';}catch{return dispatchTimes.get(r.id)||'';}
    };
    rides.sort((a,b)=>Number(!!a.link_expired)-Number(!!b.link_expired)||tripTimeline(a,timeOf(a)).sort.localeCompare(tripTimeline(b,timeOf(b)).sort)||a.flight.localeCompare(b.flight));
    if(revision!==listRevision)return rides;
    $('trip-empty').hidden=rides.length!==0;
    const buttons=[];let previous='';
    for(const r of rides){
      const timeline=tripTimeline(r,timeOf(r)),group=String(!!r.link_expired)+':'+timeline.day;
      if(group!==previous){const heading=document.createElement('div');heading.className='trip-date-heading';heading.textContent=tripDateHeading(timeline.day,!!r.link_expired);buttons.push(heading);previous=group;}
      const b=document.createElement('button');b.type='button';b.className='quiet';
      const route=document.createElement('span');
      const status=document.createElement('span');status.className='trip-list-status';
      const change=flightTimeParts(r.flight_change,r.kind,r.flight_time,r.flight_day||r.day)||
        (r.kind==='arrival'&&timeOf(r)?{label:'派單抵達',after:timeOf(r)}:null)||
        (r.kind==='departure'&&r.flight&&r.flight_scheduled?{label:'派單表訂起飛',after:r.flight_scheduled}:null);
      route.className='trip-list-first';
      const clock=document.createElement('strong');clock.className='trip-list-time';clock.textContent=timeline.shownTime;route.append(clock);
      if(timeline.label==='指定接送'){const badge=document.createElement('small');badge.className='trip-time-source';badge.textContent=' 指定';route.append(badge);}
      route.append('　');
      route.append([rideKindLabel(r.kind),maskedTripName(r.rider_name)].filter(Boolean).join('　'));
      if(r.flight)route.append('　',r.flight);
      let from=r.route_from||'',to=r.route_to||'';
      const terminal=terminalLabel(r.terminal);
      if(terminal&&(!r.airport||r.airport==='TPE')){
        if(r.kind==='arrival'&&(from==='機場'||from==='桃機'))from='桃機 '+terminal;
        if(r.kind==='departure'&&(to==='機場'||to==='桃機'))to='桃機 '+terminal;
      }
      const summary=from||to?(from||'待確認')+' → '+(to||'待確認'):flightLine(r.terminal,'',false,r.airport||'');
      const pillar=r.kind==='arrival'&&r.passenger_status_kind!=='progress'&&Number.isInteger(r.meeting_number)&&r.meeting_number>=1&&r.meeting_number<=99?locationNumberLabel(r.meeting_number):'';
      status.textContent=r.link_expired?'已逾期':pillar||stageLabels[r.passenger_stage]||(r.opened_at?'乘客已開啟':'');
      status.hidden=!status.textContent;
      const rightFirst=document.createElement('span');rightFirst.className='trip-list-right';
      if(r.payment_note){const cash=document.createElement('strong');cash.className='trip-payment-note';cash.textContent=r.payment_note;rightFirst.append(cash);}
      const signatureBadge=document.createElement('small');signatureBadge.className='trip-time-source';signatureBadge.textContent=r.signature_required==='0'?'免簽單':'需簽單';rightFirst.append(signatureBadge,status);b.replaceChildren(route,rightFirst);
      if(summary||r.flight_label||change){
        const meta=document.createElement('span');meta.className='flight-meta trip-list-meta';
        if(summary){
          const location=document.createElement('small');location.className='trip-list-terminal';
          location.textContent=summary;meta.append(location);
        }
        if(r.flight_label||change){
          const right=document.createElement('span');right.className='flight-data-right';
          if(r.flight_label){
            const state=document.createElement('small');state.className='flight-state-badge';
            state.textContent=r.flight_label;right.append(state);
          }
          if(change&&r.kind!=='business'){
            const time=document.createElement('small');time.className='flight-change';renderFlightChange(time,change);right.append(time);
          }
          meta.append(right);
        }
        b.append(meta);
      }
      b.onclick=()=>openRide(r);buttons.push(b);
    }
    const list=$('trip-tabs');
    const signature=JSON.stringify(rides.map((r,i)=>[r.id,r.kind,r.rider_name,r.designated_time,r.signature_required,r.pickup_until,r.link_expired,r.active,timeOf(r),r.passenger_stage,r.meeting_number,r.passenger_status_kind,r.opened_at,r.flight_label,r.terminal,r.airport,r.flight_day,r.flight_change,r.flight_time,r.flight_scheduled,r.payment_note,r.route_from,r.route_to]));
    if(list.dataset.signature!==signature){list.replaceChildren(...buttons);list.dataset.signature=signature;}
    return rides;
  };
  async function pollList(){
    if(!listBusy&&!document.hidden&&!$('console').hidden&&!$('overview').hidden){
      listBusy=true;
      try{await refresh();}catch{}finally{listBusy=false;}
    }
    setTimeout(pollList,20000);
  }
  setTimeout(pollList,20000);
  function paintDriverLoad(r){
    const panel=$('driver-flight-load');
    if(!r||r.kind!=='arrival'||r.flight_label==='已取消'){panel.hidden=true;return;}
    const seatText=(lo,hi)=>Number.isInteger(lo)&&Number.isInteger(hi)&&lo>0&&hi>=lo?
      '約 '+lo.toLocaleString('zh-TW')+(lo===hi?'':'–'+hi.toLocaleString('zh-TW'))+' 席':'';
    const parts=[r.aircraft,seatText(r.seat_min,r.seat_max),r.baggage_claim?'行李轉盤 '+r.baggage_claim:''].filter(Boolean);
    const group=r.arrival_window;
    const context=Number.isInteger(group?.flight_count)&&group.flight_count>0?
      ['前後1小時 約 '+group.flight_count+' 班',seatText(group.seat_min,group.seat_max),
       Number.isInteger(group.same_belt_count)?'同轉盤 '+group.same_belt_count+' 班':''].filter(Boolean).join('　'):'';
    tell('driver-aircraft-capacity',parts.join('　'));
    $('driver-aircraft-capacity').hidden=!parts.length;
    tell('driver-arrival-window',context);
    $('driver-arrival-window').hidden=!context;
    panel.hidden=!parts.length&&!context;
  }
  function paintDriverTerminal(raw,status='',change=null,kind='arrival',flightTime=null){
    const summary=flightLine(raw||dispatchTerminal(kind==='departure'?current?.details?.dropoff:current?.details?.pickup),'',false,rideAirport(current));
    const manual=kind==='arrival'&&current&&status!=='已取消'&&!['已抵達','已出發'].includes(status)?rideTime(current):'';
    const pastedSchedule=kind==='departure'&&current?.flight&&status!=='已取消'&&!['已抵達','已出發'].includes(status)?current.details?.flight_scheduled:'';
    let time=flightTimeParts(change,kind,flightTime,current?.flight_day||current?.day)||
      (manual?{label:'派單預估',after:manual}:pastedSchedule?{label:'派單表訂起飛',after:pastedSchedule}:null);
    if(time&&flightTime?.type==='actual'&&
      (kind==='arrival'&&status==='已抵達'||kind==='departure'&&status==='已出發')){
      time={...time,label:status};status='';
    }
    tell('driver-terminal',summary);$('driver-terminal').hidden=!summary;
    tell('driver-flight-status',status);$('driver-flight-status').hidden=!status;
    renderFlightChange($('driver-flight-change'),time);
    $('driver-flight-right').hidden=!(status||time);
    $('driver-flight-meta').hidden=!(summary||status||time);
    return Boolean(time);
  }
  let flightRevision=0;
  const driverFlight=async(id)=>{
    if(current?.id!==id||!current.flight)return;
    const airport=rideAirport(current)||'TPE';
    const day=current.kind==='departure'?current.flight_day:current.day;
    if(airport!=='TPE'&&day!==taipeiYmd()){
      shown('driver-flight-note',day>taipeiYmd()?'當日更新航班':'');
      if(day>taipeiYmd())flightTimer=setTimeout(()=>driverFlight(id),60000);
      return;
    }
    const revision=++flightRevision;
    try {
      const f=await api('/api/driver/rides/'+id+'/flight',null);
      if(current?.id!==id||revision!==flightRevision)return;
      Object.assign(current,{terminal:f.terminal,flight_label:f.flight_label,flight_change:f.flight_change,flight_time:f.flight_time,
        aircraft:f.aircraft,seat_min:f.seat_min,seat_max:f.seat_max,seat_basis:f.seat_basis,baggage_claim:f.baggage_claim,arrival_window:f.arrival_window});
      if(f.state==='available'&&airportNames[f.airport])current.flight_airport=f.airport;
      paintAirportRoute(current);
      paintDriverLoad(current);
      paintDriverTerminal(f.terminal,f.flight_label,f.flight_change,current.kind,f.flight_time);
      const note=f.state!=='available'?
        ({refreshing:'',not_available_today:'當日更新航班',unavailable:'暫時讀不到航班資訊',not_found:'查無符合航班',ambiguous:'有多筆符合，請核對官方看板'})[f.state]??'暫時讀不到航班資訊':
        airport==='TPE'&&!terminalLabel(f.terminal)?'未提供航廈':'';
      shown('driver-flight-note',note);
    } catch {
      if(current?.id!==id||revision!==flightRevision)return;
      paintDriverTerminal(current.terminal,current.flight_label,current.flight_change,current.kind,current.flight_time);
      shown('driver-flight-note','暫時讀不到航班資訊');
    }
    flightTimer=setTimeout(()=>driverFlight(id),15000);
  };

  $('flight-day-form').onsubmit=async e=>{
    e.preventDefault();
    if(!current||current.kind!=='departure'||isLocal(current)||current.link_expired)return;
    const id=current.id;
    try{
      const f=await command('flight-day',{flight_day:$('flight-day-value').value},id);
      if(current?.id!==id)return;
      current.flight_day=f.flight_day;paintPickupTime(current);paintShare(current,token);
      clearTimeout(flightTimer);paintDriverTerminal('','',null,current.kind);shown('driver-flight-note','');
      driverFlight(id);driverStatus.set('feedback','已更新起飛日');
    }catch(error){feedback(error);}
  };
  function show(r, passenger='') {
    for(const panel of $('manage').querySelectorAll?.('details[open]')||[])panel.open=false;
    tell('payment-status','');$('payment-edit').open=false;
    linkRevision++;shareHint='';driverStatus.clear();current=r;token=passenger;setTab(r.id);driverStatus.set('trip-photo-status','');driverStatus.set('approach-check','');r.detailsReady=Boolean(r.details);paintDetails(r);syncStatus();
    const departure=r.kind==='departure';
    shown('driver-flight-note','');
    $('arrival-progress').hidden=true;drawRiderUpdates(riderUpdates(r.id));
    $('meeting-driver').hidden=true;
    const local=isLocal(r);
    const original=$('ufirst-original');
    original.hidden=local||r.ufirst_original!==true;
    if(original.hidden)original.removeAttribute('href');else original.href='/api/driver/rides/'+r.id+'/ufirst-original';
    $('edit-flight-day').hidden=!departure||!r.flight||local||r.link_expired;
    $('flight-day-value').value=r.flight_day||r.day;
    $('enable-link').hidden=!local||r.link_expired;
    clearTimeout(riderTimer);riderRevision++;resetRiderMap();paintRiderProgress(null);tell('meeting-driver','');tell('passenger-point','');if(!local&&!r.link_expired)riderPoint(r.id);
    tell('trip',[r.flight,rideKindLabel(r.kind),r.day.slice(5).replace('-','/'),maskedTripName(r.details?.rider_name||r.rider_name||'')].filter(Boolean).join('　'));
    paintTripSignature(r);$('edit-pickup-time').open=false;$('signature-edit').open=false;tell('signature-status','');tell('signature-summary',r.signature_required==='0'?'免簽單':'需簽單');$('signature-form').querySelector('input[value="'+(r.signature_required||'1')+'"]').checked=true;$('designated-edit').open=false;tell('designated-status','');tell('designated-summary',(r.details?.designated_time||r.designated_time)?'指定接送時間 '+(r.details?.designated_time||r.designated_time):'指定接送時間');$('designated-value').value=r.details?.designated_time||r.designated_time||'';driverStatus.set('pickup-time-status','');paintPickupTime(r);
    resetDispatchNote(true);
    paintDriverTerminal(r.terminal,r.flight_label,r.flight_change,r.kind,r.flight_time);
    paintDriverLoad(r);
    clearTimeout(flightTimer);if(r.kind!=='business'&&r.flight&&!local&&!r.link_expired&&(!departure||r.flight_day))driverFlight(r.id);
    $('driver-location').open=Boolean(r.active&&!r.link_expired);
    paintDriverSharing();driverStatus.set('gps','');
    paintRiderPresence(r,{opened_at:r.opened_at});
    smsStatus();paintShare(r,token);
    if(!local&&!r.detailsReady)readDetails(r);
    if(!token&&!local&&!r.link_expired)recoverShare(r.id);
    else if(token)fillMissingVehicle(r);
  }
  function paintShare(r,invite){
    paintTripPhoto(r);
    const url=invite&&!r.link_expired&&renewingId!==r.id?passengerUrl(invite,location.origin,waitPage):'';
    const dispatchTime=rideTime(r);
    const vehicle=r.vehicle||{},needsVehicle=!vehicle.plate||!vehicle.phone;
    const profile=savedDriverVehicle();
    const different=profile.plate&&profile.phone&&!needsVehicle&&(profile.plate!==vehicle.plate||
      profile.phone!==vehicle.phone||Boolean(profile.description&&Object.hasOwn(vehicle,'description')&&profile.description!==vehicle.description));
    $('apply-home-vehicle').hidden=!different||isLocal(r)||r.link_expired||renewingId!==null;
    $('message').value=smsDraft({...r,dispatchTime},url);
    const missingLink=!url&&!isLocal(r);
    $('sms').disabled=renewingId===r.id||r.link_expired||missingLink||needsVehicle;
    const hint=r.link_expired?'乘客連結已到期':renewingId===r.id?'':
      needsVehicle?'請到「我的車輛」補齊車牌與電話。':missingLink?'尚未取得乘客連結':'';
    shareHint=hint;driverStatus.paint();
    syncSmsLink(r.id);
    $('renew-sms').hidden=isLocal(r)||r.link_expired;
    $('renew-sms').disabled=renewingId!==null;
  }
  $('apply-home-vehicle').onclick=async()=>{
    const r=current, button=$('apply-home-vehicle'), profile=savedDriverVehicle();
    if(!r||button.hidden||button.disabled||isLocal(r)||r.link_expired||renewingId!==null||!profile.plate||!profile.phone)return;
    button.disabled=true;
    try{
      const result=await command('vehicle',profile,r.id);
      if(current!==r)return;
      linkRevision++;r.vehicle=result.vehicle;r.photo_version=result.photo_version||'';r.photo_auto=result.photo_auto===true;paintShare(r,token);smsStatus('已套用首頁車輛。');
      if(!token)recoverShare(r.id);
    }catch(err){if(current===r)smsStatus(err.message||'未確認更新，請重試。');}
    finally{button.disabled=false;}
  };
  function smsStatus(message=''){
    driverStatus.set('sms-status',message);
  }
  const fillingVehicle=new Set();
  function savedDriverVehicle(){
    try{
      const saved=syncedProfile||JSON.parse(localStorage.getItem(vehicleProfileKey)||'null');
      const plate=String(saved?.plate||'').trim().toUpperCase();
      const phone=normalizeRecipient(saved?.phone);
      return {plate:/^[A-Z0-9-]{2,12}$/.test(plate)?plate:'',phone,description:cleanVehicleDescription(saved?.description)||''};
    }catch{return {};}
  }
  async function fillMissingVehicle(r){
    const vehicle=r.vehicle||{};
    if(isLocal(r)||r.link_expired||fillingVehicle.has(r.id))return;
    const profile=savedDriverVehicle();
    const plate=vehicle.plate||profile.plate,phone=vehicle.phone||profile.phone;
    const description=!Object.hasOwn(vehicle,'description')&&profile.description?profile.description:'';
    if(!plate||!phone||(vehicle.plate&&vehicle.phone&&!description))return;
    fillingVehicle.add(r.id);
    const revision=linkRevision;
    try{
      const result=await command('vehicle',{plate,phone,mode:'fill',...(description?{description}:{})},r.id);
      if(current===r&&linkRevision===revision&&renewingId!==r.id){
        r.vehicle=result.vehicle;r.photo_version=result.photo_version||'';r.photo_auto=result.photo_auto===true;
        paintShare(r,token);
      }
    }catch{
      if(current===r&&(!r.vehicle?.plate||!r.vehicle?.phone))
        driverStatus.set('vehicle','未能帶入首頁資料，請回清單再開這筆行程。');
    }finally{fillingVehicle.delete(r.id);}
  }
  async function recoverShare(id){
    const revision=++linkRevision;
    try{
      const r=await api('/api/driver/rides/'+id+'/link',null);
      if(current?.id!==id||revision!==linkRevision||renewingId===id)return false;
      token=r.passenger;current.vehicle=r.vehicle;if(!current.photoSaving){current.photo_version=r.photo_version||'';current.photo_auto=r.photo_auto===true;if(current.photo_auto)current.photoAutoAttempt=null;}paintShare(current,token);await fillMissingVehicle(current);return true;
    }catch(err){
      if(current?.id===id&&revision===linkRevision){
        if(err.status===409){stopWatch();show({...current,link_expired:true});}
        else if(!token)smsStatus('無法讀取連結，可重產簡訊。');
      }
      return false;
    }
  }
  $('renew-sms').onclick=async()=>{
    if(!current||isLocal(current)||current.link_expired||renewingId!==null||gpsStarting||gpsStopping||$('apply-home-vehicle').disabled)return;
    if(!confirm('舊連結會失效，位置分享會暫停，乘客需用新連結重新開啟。要更新嗎？'))return;
    const id=current.id;
    renewingId=id;driverChat.configure();linkRevision++;riderRevision++;clearTimeout(riderTimer);resetRiderMap();stopWatch();
    $('share-details').open=true;
    // Until the server confirms the replacement (or a subsequent read),
    // don't leave a potentially revoked link available for copying.
    token='';paintShare(current,token);
    smsStatus('更新中…');
    try{
      const fresh=await command('renew',{},id);
      if(current?.id!==id)return;
      token=fresh.passenger;current.vehicle=fresh.vehicle;current.active=false;
      current.opened_at='';paintRiderPresence(current,{});
      resetRiderMap();$('arrival-progress').hidden=true;tripUpdates.delete(id);drawRiderUpdates(updateState());
      paintDriverSharing();driverStatus.set('gps','');
      smsStatus('已更新。請複製簡訊，把新連結傳給乘客。');
    }catch{
      if(current?.id===id){current.active=false;paintDriverSharing();driverStatus.set('gps','已停止更新');smsStatus('未確認更新，正在重新讀取連結。');}
    }finally{
      renewingId=null;
      if(current?.id===id){
        if(!$('manage').hidden)setTab(id);riderPoint(id);
        if(token)paintShare(current,token);
        else {
          // Recover after an uncertain response without rotating a second time.
          paintShare(current,'');
          smsStatus(await recoverShare(id)?'已讀取目前的連結。':'無法確認連結，請稍後再試。');
        }
      }else if(current)paintShare(current,token);
    }
  };
  const standbyInterval=10*60*1000, standbyLimit=2*60*60*1000;
  let standbyUntil=0, standbyTimer=null, standbyProbe=null;
  const standbyKey='ep-standby-until';
  function saveStandby(until){
    try{if(until===null)sessionStorage.removeItem(standbyKey);else sessionStorage.setItem(standbyKey,String(until));}catch{}
  }
  function stopStandby(remember=true){
    clearTimeout(standbyTimer);standbyTimer=null;
    standbyUntil=0;standbyProbe?.abort();standbyProbe=null;
    $('standby-toggle').setAttribute('aria-pressed','false');
    tell('standby-toggle','開始待命');
    if(remember)saveStandby(0);
    driverStatus.paint();
  }
  function checkStandby(){
    clearTimeout(standbyTimer);standbyTimer=null;
    if(!standbyUntil)return;
    const remaining=standbyUntil-Date.now();
    if(remaining<=0||$('console').hidden){stopStandby();return;}
    if(!document.hidden&&!standbyProbe){
      const ctl=new AbortController();
      standbyProbe=ctl;
      const deadline=setTimeout(()=>ctl.abort(),12000);
      fetch('/pickup-ready',{cache:'no-store',credentials:'omit',redirect:'error',signal:ctl.signal})
        .catch(()=>{}).finally(()=>{
          clearTimeout(deadline);
          if(standbyProbe===ctl)standbyProbe=null;
        });
    }
    standbyTimer=setTimeout(checkStandby,Math.min(standbyInterval,remaining));
  }
  function startStandby(until=Date.now()+standbyLimit){
    if($('console').hidden)return;
    standbyUntil=until;
    saveStandby(until);
    $('standby-toggle').setAttribute('aria-pressed','true');
    tell('standby-toggle','停止待命');
    checkStandby();
  }
  function resumeStandby(){
    let saved=null;
    try{saved=sessionStorage.getItem(standbyKey);}catch{}
    if(saved===null){startStandby();return;}
    const until=Number(saved);
    if(until>Date.now()&&until<=Date.now()+standbyLimit)startStandby(until);
    else stopStandby();
  }
  $('standby-toggle').onclick=()=>{if(standbyUntil)stopStandby();else startStandby();driverStatus.paint();};
  document.addEventListener?.('visibilitychange',()=>{
    if(!standbyUntil)return;
    if(document.hidden){
      clearTimeout(standbyTimer);standbyTimer=null;
      standbyProbe?.abort();standbyProbe=null;
    }else checkStandby();
  });
  function showLogin(message=''){
    logoutRequested=false;stopStandby(false);
    profileEpoch++;profileRevision=null;profilePersistent=null;syncedProfile=null;
    driverChat.configure();driverChat.setPhone('');
    stopWatch();clearTimeout(flightTimer);clearTimeout(riderTimer);resetRiderMap();
    current=null;token='';resetDispatchNote();$('ufirst-original').hidden=true;$('ufirst-original').removeAttribute('href');
    $('console').hidden=true;$('login').hidden=false;resetPersonalArt();
    shareHint='';driverStatus.clear();paintDriverSharing();
    shown('login-feedback',message);
  }
  const personalArt=new Map(['dot','mei'].map(role=>[role,{revision:null,busy:false,persistent:false}]));
  let personalArtSession=0;
  const artPath=role=>'/api/driver/characters/'+role;
  function paintPersonalArt(role,record){
    const item=personalArt.get(role), image=$('private-'+role+'-art');
    if(!item||!image)return;
    if(record){
      item.revision=Number.isSafeInteger(record.revision)?record.revision:null;
      item.persistent=record.persistent===true;
      item.png=typeof record.png==='string'&&/^[A-Za-z0-9+/]+=*$/.test(record.png)?record.png:null;
    }
    if(item.png)image.src='data:image/png;base64,'+item.png;else image.removeAttribute('src');
    image.hidden=!item.png;
    const choose=$('choose-private-'+role), reset=$('reset-private-'+role);
    choose.disabled=reset.disabled=item.busy||!item.persistent||item.revision===null;
    reset.hidden=!item.png;
  }
  function resetPersonalArt(){
    personalArtSession++;
    for(const [role,item] of personalArt){
      Object.assign(item,{revision:null,png:null,persistent:false,busy:false});
      paintPersonalArt(role);
    }
    shown('private-art-feedback','');
  }
  async function refreshPersonalArt(){
    const session=personalArtSession;
    const results=await Promise.all([...personalArt].map(async([role,item])=>{
      const revision=item.revision;
      if(item.busy)return null;
      try{
        const record=await api(artPath(role),null);
        if(personalArtSession===session&&!item.busy&&item.revision===revision&&!$('console').hidden){
          paintPersonalArt(role,record);
          return item.persistent;
        }
      }catch(err){
        if(personalArtSession===session&&!$('console').hidden)
          shown('private-art-feedback',err.message||'無法同步角色，請再更新一次。');
      }
      return null;
    }));
    if(personalArtSession===session&&results.includes(false))
      shown('private-art-feedback','此環境未啟用資料庫，角色暫時不能同步。');
  }
  async function preparePrivateArt(file){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>10*1024*1024)
      throw new Error('請選 10 MB 以下的 PNG、JPG 或 WebP。');
    const url=URL.createObjectURL(file);
    try{
      const image=new Image();
      await new Promise((ok,no)=>{image.onload=ok;image.onerror=no;image.src=url;});
      if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>36e6)
        throw new Error('圖片尺寸太大，請先縮小。');
      const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
      if(!ctx)throw new Error('此瀏覽器無法處理圖片。');
      for(const max of [240,192,144]){
        const k=Math.min(1,max/Math.max(image.naturalWidth,image.naturalHeight));
        canvas.width=Math.max(1,Math.round(image.naturalWidth*k));
        canvas.height=Math.max(1,Math.round(image.naturalHeight*k));
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const url=canvas.toDataURL('image/png'), prefix='data:image/png;base64,';
        if(url.startsWith(prefix)&&url.length-prefix.length<=((150*1024+2)/3|0)*4)return url.slice(prefix.length);
      }
      throw new Error('圖片無法縮小，請改用另一張。');
    }finally{URL.revokeObjectURL(url);}
  }
  async function savePersonalArt(role,file){
    const item=personalArt.get(role), session=personalArtSession;
    if(item.busy||!item.persistent||item.revision===null||$('console').hidden)return;
    item.busy=true;paintPersonalArt(role);
    shown('private-art-feedback','');
    try{
      const png=file?await preparePrivateArt(file):null;
      if(personalArtSession!==session||$('console').hidden)return;
      const record=await api(artPath(role),null,{png,revision:item.revision});
      if(personalArtSession!==session||$('console').hidden)return;
      paintPersonalArt(role,record);
      shown('private-art-feedback',file?'角色已同步':'角色已移除');
    }catch(err){
      if(personalArtSession===session&&!$('console').hidden)
        shown('private-art-feedback',err.message||'未能儲存角色圖。');
    }finally{
      if(personalArtSession===session){item.busy=false;paintPersonalArt(role);}
    }
  }
  for(const [role] of personalArt){
    const input=$('private-'+role+'-file'), choose=$('choose-private-'+role), reset=$('reset-private-'+role);
    if(!input||!choose||!reset)continue;
    paintPersonalArt(role);
    choose.onclick=()=>input.click();
    reset.onclick=()=>savePersonalArt(role,null);
    input.onchange=()=>{const file=input.files?.[0];input.value='';if(file)savePersonalArt(role,file);};
  }

  onDriverUnauthorized=()=>showLogin($('console').hidden?'':'登入已過期');
  async function resumeDriver(){
    const rides=await refresh();
    $('login').hidden=true;shown('login-feedback','');$('console').hidden=false;driverStatus.set('feedback','');
    resumeStandby();
    refreshPersonalArt().catch(()=>{});
    await refreshVehicleProfile();
    let selected='';
    try{selected=sessionStorage.getItem('ep-open-ride');}catch{}
    const ride=rides.find(x=>x.id===selected);
    if(ride)show(ride);else setTab(null);
    return resumeLocationAfterReload(ride);
  }
  $('login').onsubmit=async(e)=>{
    e.preventDefault();
    $('sign-in').disabled=true;
    try{
      await api('/api/driver/session',null,{password:$('secret').value.trim()});
      saveStandby(null);await resumeDriver();
    }catch(err){showLogin(err.message);}
    finally{$('secret').value='';$('sign-in').disabled=false;}
  };
  $('sign-out').onclick=async()=>{
    if($('sign-out').disabled)return;
    if(logoutBlockReason()){
      logoutRequested=true;driverStatus.paint();return;
    }
    logoutRequested=false;driverStatus.paint();
    historyBox.open=false;contactBook.open=false;clearContacts();$('history-list').replaceChildren();$('history-summary').replaceChildren();$('history-file').value='';
    $('sign-out').disabled=true;forgetLocationResume();
    try{
      // This sign-out only closes the local session. Never pause the trip from here.
      await api('/api/driver/logout',null,{});
      saveStandby(null);setTab(null);showLogin();
    }catch(err){feedback(err);}
    finally{$('sign-out').disabled=false;}
  };
  resumeDriver().catch(err=>showLogin(err.status===401?'':err.message));
  $('refresh').onclick=()=>Promise.all([refresh(),refreshVehicleProfile(),refreshPersonalArt()]).catch(feedback);
  let bookingBusy=false;
  $('book').onsubmit=async(e)=>{
    e.preventDefault();
    if($('book').hidden||bookingBusy)return;
    if(watch!==null){driverStatus.set('feedback','先暫停位置分享。');return;}
    try{
      if(profileSaving){driverStatus.set('feedback','車輛儲存中');return;}
      const v=syncedProfile?savedDriverVehicle():driverContact();
      const rawTime=$('ride-time').value.trim(), time=clock24(rawTime), note=draftOriginal, rawRecipient=$('recipient-draft').value.trim();
      if(rawTime&&!time){driverStatus.set('time-check','請輸入 24 小時制時間，例如 06:00。');$('ride-time').focus();return;}
      const recipient=normalizeRecipient(rawRecipient);
      if(rawRecipient&&!recipient){driverStatus.set('feedback','請核對聯絡電話。');return;}
      const kind=$('ride-kind').value, departure=kind==='departure',business=kind==='business', day=$('day').value, flight=business?'':$('flight').value.trim().toUpperCase();
      if(departure&&(day!==today&&day!==tomorrow)){driverStatus.set('feedback','上車日限今天或明天。');return;}
      if(departure&&(!time||flight&&!/^([A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])\d{1,4}[A-Z]?$/.test(flight))){driverStatus.set('feedback','請核對時間與航班。');return;}
      const details={
        pickup:$('pickup-draft').value.trim(),dropoff:$('dropoff-draft').value.trim(),
        recipient,rider_name:$('name-draft').value.trim(),designated_time:$('designated-draft').value,signature_required:$('book').querySelector('input[name=signature-draft]:checked').value,
        ...(paymentDraftEdited||$('payment-draft').value?{payment_amount:$('payment-draft').value.trim()}:{}),
        ...(departure&&flight&&$('flight-scheduled-draft').value?{flight_scheduled:$('flight-scheduled-draft').value}:{})
      };
      if(business){
        const until=clock24($('until-draft').value);if(!time||!details.pickup||(until&&until<time)){dispatchStatus('請核對上車時間與地址');return;}
        Object.assign(details,{rider_name:$('name-draft').value.trim(),stop:$('stop-draft').value.trim(),pickup_until:until,dropoff_pending:$('pending-draft').checked?'1':''});
      }
      const photo=photoForPlate(v.plate), line=savedFollowupLine();
      bookingBusy=true;$('book').querySelector('button').disabled=true;
      const r=await api('/api/driver/rides',null,{line,day,flight,details,kind,dispatch_time:time,flight_day:departure?(flight?$('flight-day').value:''):business?'':day,...v,...(photo?{photo_jpeg:photo}:{}),...(note.trim()?{dispatch_original:note}:{}),...(draftRow?.ufirstSource?{ufirst_source:draftRow.ufirstSource}:{})});
      $('pickup-draft').value='';$('dropoff-draft').value='';
      if(time){
        dispatchTimes.set(r.id,time);
        try{sessionStorage.setItem('ep-dispatch-time-'+r.id,time);}catch{}
      }
      $('recipient-draft').value='';$('recipient-options').replaceChildren();
      const selected=draftRow;
      dispatchCandidates=selected?dispatchCandidates.filter(row=>row!==selected):[];
      hideDraft();$('ride-time').value='';
      $('dispatch-options').replaceChildren();$('dispatch-options').hidden=true;
      if(dispatchCandidates.length||dispatchUnresolved.length){
        $('dispatch-text').value=[...new Set([...dispatchCandidates.map(row=>row.correctedOrder||row.rawOrder),...dispatchUnresolved])].join('\n\n');
        renderDispatchCandidates();
        dispatchStatus(dispatchFormatFailure(dispatchCandidates,dispatchUnresolved)?'已新增 1 筆；其餘未辨識內容仍保留，請核對格式。':'已新增 1 筆，請確認其餘行程');
        await refresh().catch(()=>{});
      }else{
        $('dispatch-text').value='';hideDispatchFormatGuide();dispatchStatus();
        show(r,r.passenger);driverStatus.set('feedback','');await refresh();
      }
    }catch(err){feedback(err);}
    finally{bookingBusy=false;$('book').querySelector('button').disabled=false;}
  };
  $('enable-link').onclick=async()=>{
    const old=current;
    if(!old||!isLocal(old))return;
    const button=$('enable-link');button.disabled=true;
    try{
      const vehicle={plate:$('plate').value.trim(),phone:$('phone').value.trim()};
      const legacy=oldDetails(old);
      const next=await api('/api/driver/rides',null,{day:old.day,flight:old.flight,kind:'departure',...legacy,...vehicle});
      for(const prefix of ['ep-dispatch-time-','ep-dispatch-note-','ep-recipient-','ep-address-']){
        try{const value=sessionStorage.getItem(prefix+old.id);if(value!==null)sessionStorage.setItem(prefix+next.id,value);sessionStorage.removeItem(prefix+old.id);}catch{}
      }
      for(const map of [dispatchTimes,dispatchNotes,recipients,addresses]){
        if(map.has(old.id)){map.set(next.id,map.get(old.id));map.delete(old.id);}
      }
      departures.delete(old.id);persistDepartures();
      if(current?.id===old.id)show(next,next.passenger);
      await refresh();driverStatus.set('feedback','已啟用乘客連結');
    }catch(e){feedback(e);}
    finally{button.disabled=false;}
  };
  async function copyField(id){
    const field=$(id);
    if(!field.value||renewingId===current?.id)return;
    try{await navigator.clipboard.writeText(field.value);driverStatus.set('feedback','已複製，未送出');}
    catch{const details=field.closest('details');if(details)details.open=true;field.focus();field.select();try{field.setSelectionRange(0,field.value.length);}catch{}driverStatus.set('feedback','請長按選取的文字，再複製。');}
  }
  $('sms').onclick=()=>{if(!$('sms').disabled) return copyField('message');};
  function requestDriverPosition(push,error=()=>{}, fresh=false){
    navigator.geolocation.getCurrentPosition?.(push,error,
      {enableHighAccuracy:true,maximumAge:0,timeout:15000});
  }
  $('start').onclick=()=>startDriverPosition();
  async function startDriverPosition(resumeTab=''){
    if(!current||isLocal(current)||current.link_expired||renewingId===current.id||gpsStarting||gpsStopping||watch!==null||remoteSharing()||document.hidden)return;
    if(!window.isSecureContext||!navigator.geolocation){driverStatus.set('gps','此頁無法定位，請看使用說明。');return;}
    const id=current.id, seq=++session;
    try{tabIdentity=resumeTab||globalThis.crypto?.randomUUID?.()||'';}catch{tabIdentity=resumeTab||'';}
    let autoUntilFirst=Boolean(resumeTab);
    function failedResume(){
      if(seq!==session||current?.id!==id||!autoUntilFirst)return;
      autoUntilFirst=false;stopWatch();paintDriverSharing();
      driverStatus.set('gps','請手動繼續定位');
    }
    let firstPoint=null, firstError=null, locate=null, reportError=null, lastAcceptedFix=null;
    // Begin the first fresh GPS request during the click, even before the server responds.
    function firstFix(p){
      if(seq!==session||current?.id!==id||document.hidden)return;
      if(locate)return locate(p);
      firstPoint=p;
    }
    function firstFailure(e){
      if(seq!==session||current?.id!==id)return;
      if(reportError)return reportError(e);
      firstError=e;
    }
    gpsStarting=true;autoResuming=autoUntilFirst;driverStatus.set('gps');paintDriverSharing();
    try{
      if(autoUntilFirst){
        let permission;
        try{permission=await navigator.permissions?.query?.({name:'geolocation'});}catch{}
        if(seq!==session||current?.id!==id)return;
        if((permission&&permission.state!=='granted')||document.hidden||document.prerendering){failedResume();return;}
      }else requestDriverPosition(firstFix,firstFailure,true);
      const result=await (autoUntilFirst?command('resume-location',{tab:tabIdentity},id):command('start',{map_allowed:true,...(tabIdentity?{tab:tabIdentity}:{})},id));
      if(seq!==session||current?.id!==id)return;
      stream=result.stream;current.active=true;last=0;pending=false;
      const pushPosition=async(p)=>{
        if(seq!==session||document.hidden||Date.now()-last<8000||pending)return;
        if(!driverFixIsUsable(p,lastAcceptedFix))return;
        pending=true;
        try{
          const {latitude,longitude,accuracy}=p.coords;
          await command('point',{lat:latitude,lon:longitude,accuracy,stream},id);
          lastAcceptedFix=p;
          if(seq===session&&!document.hidden){
            autoUntilFirst=false;autoResuming=false;clearTimeout(resumeFixTimer);resumeFixTimer=null;rememberLocationResume(id);
            last=Date.now();driverGPSUpdated=last;clearTimeout(gpsFreshTimer);
            gpsFreshTimer=setTimeout(paintDriverSharing,45000);paintDriverSharing();driverStatus.set('gps');
          }
        }catch(err){
          if(seq===session){
            if(autoUntilFirst){failedResume();return;}
            if(!err.status||err.status===429||err.status>=500){
              driverGPSUpdated=0;clearTimeout(gpsFreshTimer);paintDriverSharing();
              if(current?.id===id)driverStatus.set('gps','重新連線中');
              return;
            }
            if(err.status===409){
              stopWatch();paintDriverSharing();
              try{
                const row=(await refresh()).find(r=>r.id===id);
                if(current?.id===id&&seq+1===session&&!gpsStopping&&!gpsStarting){
                  current.active=Boolean(row?.active);paintDriverSharing();
                }
              }catch{}
              if(seq+1!==session)return;
            }
            if(current?.id===id)driverStatus.set('gps',err.message||'位置未送出，會繼續嘗試。');
          }
        }
        finally{if(seq===session)pending=false;}
      };
      const locationError=async error=>{
        if(seq!==session||document.hidden)return;
        if(autoUntilFirst){failedResume();return;}
        if(error?.code!==1){
          if(!driverGPSUpdated||Date.now()-driverGPSUpdated>=45000)
            driverStatus.set('gps','暫時取不到定位，會繼續嘗試。');
          return;
        }
        gpsStopping=true;stopWatch();paintDriverSharing();
        try{await command('pause',{},id);if(current?.id===id)current.active=false;}catch{}
        finally{gpsStopping=false;paintDriverSharing();}
        if(current?.id===id)driverStatus.set('gps','定位失敗，請確認權限。');
      };
      if(firstError?.code===1){await locationError(firstError);return;}
      const resample=()=>{
        if(seq!==session||watch===null)return;
        if(!document.hidden&&Date.now()-last>=20000)
          requestDriverPosition(pushPosition,locationError);
        gpsTimer=setTimeout(resample,20000);
      };
      pushDriverPosition=pushPosition;locate=pushPosition;reportError=locationError;
      if(document.hidden&&autoUntilFirst){failedResume();return;}
      watch=navigator.geolocation.watchPosition(pushPosition,locationError,
        {enableHighAccuracy:true,maximumAge:0,timeout:20000});
      if(autoUntilFirst){
        resumeFixTimer=setTimeout(failedResume,16000);
        requestDriverPosition(pushPosition,locationError,true);
      }
      if(firstPoint)pushPosition(firstPoint);
      else if(firstError)locationError(firstError);
      gpsTimer=setTimeout(resample,20000);
    }catch(e){
      if(seq===session){
        if(autoUntilFirst){failedResume();return;}
        // Ignore a late callback for a failed start attempt; a retry has its own stream.
        session++;gpsStarting=false;paintDriverSharing();
        driverStatus.set('gps',e.message||'未能開啟位置分享，請重試。');
      }
    }
    finally{if(seq===session){gpsStarting=false;paintDriverSharing();}}
  }
  document.addEventListener?.('visibilitychange',()=>{
    if(watch===null)return;
    driverGPSUpdated=0;clearTimeout(gpsFreshTimer);paintDriverSharing();
    if(!document.hidden&&pushDriverPosition){last=0;requestDriverPosition(pushDriverPosition);}
  });
  let doneMascotTimer=null;
  function showDoneMascot(){
    const scene=$('trip-end-mascot');if(!scene||document.hidden)return;
    clearTimeout(doneMascotTimer);scene.hidden=false;
    doneMascotTimer=setTimeout(()=>{scene.hidden=true;},2600);
  }
  function savedFollowupLine(){
    try{return cleanFollowupLine((syncedProfile||JSON.parse(localStorage.getItem(vehicleProfileKey)||'null'))?.line);}
    catch{return '';}
  }
  for(const action of ['pause','end']) $(''+action).onclick=async()=>{
    if(!current||renewingId===current.id||gpsStarting||gpsStopping||(action==='pause'&&remoteSharing()))return;
    const local=isLocal(current);
    if(action==='end'&&!confirm(local?'結束這筆送機？':'結束後會將已遮蔽派單及工時存入歷史，並停止位置與對話分享。要結束嗎？'))return;
    gpsStopping=true;stopWatch();paintDriverSharing();
    try{
      let result;
      if(local){if(action!=='end')return;departures.delete(current.id);persistDepartures();}
      else result=await command(action,action==='end'?{line:savedFollowupLine()}:{});
      current.active=false;
      paintDriverSharing();driverStatus.set('gps','');
      if(action==='end'){stopStandby();tripUpdates.delete(current.id);saveAddress(current.id,'','');saveRecipient(current.id,'');paintRecipient(null);saveDispatchNote(current.id,'');resetDispatchNote();dispatchTimes.delete(current.id);try{sessionStorage.removeItem('ep-dispatch-time-'+current.id);}catch{}clearTimeout(flightTimer);clearTimeout(riderTimer);resetRiderMap();setTab(null);current=null;token='';driverStatus.set('feedback','');}
      if(action==='end'){showDoneMascot();if(historyBox.open)await loadHistory();}
      if(result?.receipt==='line_shared')driverStatus.set('feedback','感謝頁已附 LINE');
      if(result?.receipt==='no_viewer')driverStatus.set('feedback','乘客端未保留 LINE');
      await refresh();
    }catch(e){driverStatus.set('gps',e.status===400?e.message:'未確認停止，請連線重試。');}
    finally{gpsStopping=false;paintDriverSharing();}
  };
}
