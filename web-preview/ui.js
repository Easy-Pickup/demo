const $ = (id) => document.getElementById(id);
const tell = (id, text) => { $(id).textContent = text; };
const taipei = new Intl.DateTimeFormat('zh-TW', {
  timeZone:'Asia/Taipei', month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
async function api(path, key, data) {
  const h = {'Authorization':'Bearer ' + key};
  const options = {headers:h,cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(14000)};
  if (data !== undefined) {
    options.method='POST';h['Content-Type']='application/json';options.body=JSON.stringify(data);
  }
  const res = await fetch(path, options);
  const payload = await res.json();
  if (!res.ok) throw Object.assign(new Error(payload.error || '連線失敗'),{status:res.status});
  return payload;
}
const viewTime = v => v ? taipei.format(new Date(v)) : '尚無資料';

const flightMessages = {
  refreshing:'正在讀取桃機看板，請稍候。',
  not_found:'桃機看板找不到這個日期的航班，請核對日期及機票上的實際執飛航班。',
  ambiguous:'桃機看板有多筆可能符合，暫不顯示，以免抓錯。',
  unavailable:'桃機航班資料暫時取不到，請用下方官方看板。'
};
function paintFlight(f, stateId, rowsId) {
  tell(stateId,f.state === 'available' ? (f.remark || '已取得桃機航班資料') : (flightMessages[f.state] || '暫無航班資料'));
  const rows = f.state === 'available' ? [
    ['出發地',f.departure || '尚無資料'],['抵達航廈',f.terminal || '尚無資料'],
    ['表定抵達',viewTime(f.scheduled)],['桃機預計抵達',viewTime(f.estimated)],
    ...(f.actual ? [['實際抵達',viewTime(f.actual)]] : []),
    ['資料來源',f.source || '桃園國際機場即時航班'],['本站讀取時間',viewTime(f.fetched_at || f.source_updated)]
  ] : [];
  $(rowsId).replaceChildren(...rows.flatMap(([label,val])=>{
    const a=document.createElement('dt'),b=document.createElement('dd');
    a.textContent=label;b.textContent=val;return [a,b];
  }));
}
function osmUrl({lat,lon}) {
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85||Math.abs(lon)>180)return null;
  const clamp=(x,m)=>Math.max(-m,Math.min(m,x)).toFixed(5);
  const url=new URL('https://www.openstreetmap.org/export/embed.html');
  url.search=new URLSearchParams({
    bbox:[clamp(lon-.007,180),clamp(lat-.005,85),clamp(lon+.007,180),clamp(lat+.005,85)].join(','),
    layer:'mapnik',marker:lat.toFixed(5)+','+lon.toFixed(5)
  });
  return url.href;
}
function smsDraft(r,url) {
    const v=r.vehicle||{};
    const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    const today=['year','month','day'].map(k=>parts.find(p=>p.type===k).value).join('-');
    const day=r.day===today?'今天':(r.day?r.day.replaceAll('-','/'):'');
    const contact=[v.plate?'車牌：'+v.plate:'',v.phone?'手機：'+v.phone:''].filter(Boolean).join('｜');
    return url ? ['歡迎回國！我是'+(day?day+' ':'')+r.flight+' 班機的接機司機。',
      contact,'可以先在連結分享目前在機場的位置，也可以到了會面點再填幾號。位置只分享一次，不會持續追蹤。',url,'限同一瀏覽器開啟；接機結束後失效。'].filter(Boolean).join('\n') : '';
}
if (document.body.dataset.role === 'passenger') {
  const key = location.hash.slice(1);
  let mapEnabled=false, point=null, expiryTimer=null;
  function hideMap() {
    $('mapframe').hidden=true;
    $('mapframe').removeAttribute('src');
  }
  function clearLocation(reset=false) {
    clearTimeout(expiryTimer);
    point=null;
    if(reset)mapEnabled=false;
    $('map').hidden=!mapEnabled;$('pointnote').hidden=true;
    if(!mapEnabled)tell('map','顯示頁內地圖');
    hideMap();
  }
  function paintMap() {
    if(!mapEnabled||!point){hideMap();return;}
    const url=osmUrl(point);
    if(!url){hideMap();return;}
    if($('mapframe').getAttribute('src')!==url)$('mapframe').src=url;
    $('mapframe').hidden=false;
  }
  $('map').onclick=()=>{
    if(!point&&!mapEnabled)return;
    mapEnabled=!mapEnabled;
    tell('map',mapEnabled?'收起頁內地圖':'顯示頁內地圖');paintMap();
  };
  let flightTimer=null, seenMeeting=null;
  function showMeeting(m) {
    if(!m){seenMeeting=null;tell('meeting-readback','尚未回報會面點。');return;}
    if(seenMeeting===m.updated)return;
    seenMeeting=m.updated;
    if(document.activeElement!==$('meeting-number'))$('meeting-number').value=String(m.number);
    tell('meeting-readback','已回報：我在 '+m.number+' 號會面點。要更改可重新送出。');
  }
  $('meeting-form').onsubmit=async e=>{
    e.preventDefault();
    const number=Number($('meeting-number').value.trim());
    if(!Number.isInteger(number)||number<1||number>99){tell('meeting-readback','請填會面點號碼（1–99）。');return;}
    $('meeting-send').disabled=true;
    try{showMeeting((await api('/api/passenger/meeting',key,{number})).meeting);}
    catch(err){tell('meeting-readback',err.message);}
    finally{$('meeting-send').disabled=false;}
  };
  async function updateFlight() {
    try {
      const d=await api('/api/passenger',key);
      if($('rider').hidden)return;
      paintFlight(d.flight_status,'flightstate','flighttimes');
    } catch {
      if($('rider').hidden)return;
      paintFlight({state:'unavailable'},'flightstate','flighttimes');
    }
    flightTimer=setTimeout(updateFlight,30000);
  }
  $('send-point').onclick=()=>{
    if(!navigator.geolocation){tell('rider-feedback','這個瀏覽器沒有定位功能。');return;}
    $('send-point').disabled=true;tell('rider-feedback','正在取得你的位置…');
    const shareMap=$('rider-allow-map').checked;
    navigator.geolocation.getCurrentPosition(async({coords:c})=>{
      try{
        await api('/api/passenger/point',key,{lat:c.latitude,lon:c.longitude,accuracy:c.accuracy,map_allowed:shareMap});
        $('clear-point').hidden=false;tell('rider-feedback','位置已傳給這趟司機，兩分鐘後失效。');
      }catch(e){tell('rider-feedback',e.message);}
      finally{$('send-point').disabled=false;}
    },()=>{$('send-point').disabled=false;tell('rider-feedback','無法取得定位。請允許定位，或回覆原訊息告知會面點。');},
    {enableHighAccuracy:true,maximumAge:0,timeout:15000});
  };
  $('clear-point').onclick=async()=>{
    try{await api('/api/passenger/point',key,{clear:true});$('clear-point').hidden=true;tell('rider-feedback','已撤回位置。');}
    catch(e){tell('rider-feedback',e.message);}
  };
  async function update() {
    if (!key) { tell('position','缺少專屬連結。請從司機原本傳的訊息重新開啟。'); return; }
    try {
      const d = await api('/api/passenger/state',key);
      tell('trip',d.day+'　'+d.flight);
      if($('plane').hidden) {
        $('plane').hidden=false;
        $('rider').hidden=false;
        tell('flightstate','正在讀取桃機資料…');
        clearTimeout(flightTimer);updateFlight();
      }
      const v=d.vehicle||{};
      $('vehicle').hidden=!v.plate;
      tell('vehicle',v.plate?'接機車牌：'+v.plate:'');
      $('call').hidden=!v.phone;
      if(v.phone)$('call').href='tel:'+v.phone;else $('call').removeAttribute('href');
      $('clear-point').hidden=!d.passenger_shared;
      if(!$('meeting-send').disabled)showMeeting(d.meeting);
      if (d.location && d.location.ttl_ms > 0) {
        tell('position','司機正在分享位置。最後更新 '+viewTime(d.location.received)+'，定位精度約 '+d.location.accuracy+' 公尺。');
        clearTimeout(expiryTimer);
        expiryTimer=setTimeout(()=>{clearLocation();tell('position','暫時收不到新位置，請回覆原訊息確認。');},Math.min(d.location.ttl_ms,45000));
        point=d.map_allowed?d.location:null;
        if(!point){
          mapEnabled=false;tell('map','顯示頁內地圖');
        }
        $('map').hidden=!point;$('pointnote').hidden=!point;
        if(!point) tell('position','司機已回報位置，尚未開放地圖。請回覆原訊息確認會面點。');
        paintMap();
      } else {
        clearLocation();
        tell('position',d.sharing ? '暫時收不到新位置，請回覆原訊息確認。' : '司機目前沒有分享位置。');
      }
    } catch(e) {
      clearLocation(e.status===404||e.status===401);
      $('vehicle').hidden=true;$('call').hidden=true;$('call').removeAttribute('href');
      $('plane').hidden=true;$('rider').hidden=true;clearTimeout(flightTimer);
      tell('position',e.status===404 ? '這個連結無效、未到分享日、已關閉或已過期。' : '暫時無法更新，請回覆原訊息聯絡司機。');
      if(e.status===404||e.status===401){$('claim').hidden=false;return;}
    }
    setTimeout(update,10000);
  }
  if(!key){$('claim').hidden=true;tell('position','請從司機原本傳的訊息開啟專屬連結。');}
  $('claim').onclick=async()=>{
    $('claim').disabled=true;
    try{await api('/api/passenger/claim',key,{});$('claim').hidden=true;update();}
    catch(e){tell('position',e.message||'暫時無法確認分享連結，請稍後再試。');}
    finally{$('claim').disabled=false;}
  };
} else {
  const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const today=['year','month','day'].map(k=>parts.find(p=>p.type===k).value).join('-');
  $('day').value=today;
  try {
    const saved=JSON.parse(localStorage.getItem('ep-driver-contact')||'null');
    if(saved){$('plate').value=saved.plate;$('phone').value=saved.phone;$('remember').checked=true;}
  } catch {}
  let riderTimer=null, riderOpen=false, riderUrl=null;
  function paintRiderMap() {
    const active=riderOpen && riderUrl;
    $('rider-map').hidden=!riderUrl;
    tell('rider-map',riderOpen?'收起乘客地圖':'在此頁查看乘客位置');
    $('rider-frame').hidden=!active;
    if(!active)$('rider-frame').removeAttribute('src');
    else if($('rider-frame').getAttribute('src')!==riderUrl)$('rider-frame').src=riderUrl;
  }
  function resetRiderMap(){riderOpen=false;riderUrl=null;paintRiderMap();}
  $('rider-map').onclick=()=>{if(riderUrl){riderOpen=!riderOpen;paintRiderMap();}};
  async function riderPoint(id){
    if(current?.id!==id)return;
    try{
      const {point,meeting}=await api('/api/driver/rides/'+id+'/passenger-point',admin);
      if(current?.id!==id)return;
      tell('meeting-driver',meeting?'乘客在 '+meeting.number+' 號會面點（'+viewTime(meeting.updated)+' 回報）':'尚未收到會面點。');
      tell('passenger-point',point?'最近回傳 '+viewTime(point.received)+'；座標 '+point.lat+', '+point.lon+'（約 '+point.accuracy+' 公尺）':'乘客尚未回傳位置，或已失效。');
      riderUrl=point?.map_allowed?osmUrl(point):null;
      if(!riderUrl)riderOpen=false;
      paintRiderMap();
    }catch{
      if(current?.id!==id)return;
      resetRiderMap();
      tell('meeting-driver','暫時無法讀取會面點。');
      tell('passenger-point','暫時無法讀取乘客位置。');
    }
    riderTimer=setTimeout(()=>riderPoint(id),5000);
  }
  let admin='', current=null, token='', watch=null, session=0, pending=false, last=0, stream='', flightTimer=null;
  const command=(c,p={},id=current?.id)=>api('/api/driver/rides/'+id+'/'+c,admin,p);
  const stopWatch=()=>{session++;if(watch!==null) navigator.geolocation.clearWatch(watch);watch=null;stream='';};
  const feedback=e=>tell('feedback',e.message||'操作失敗');
  let selectedTab=null;
  function setTab(id){
    selectedTab=id;
    $('overview').hidden=id!==null;
    $('manage').hidden=id===null;
    $('overview-tab').setAttribute('aria-pressed',String(id===null));
    for(const b of $('trip-tabs').querySelectorAll('button'))
      b.setAttribute('aria-pressed',String(b.dataset.ride===id));
  }
  $('overview-tab').onclick=()=>setTab(null);
  function openRide(r){
    if(current?.id===r.id){setTab(r.id);if(!token)recoverShare(r.id);return;}
    if(watch!==null){tell('feedback','先暫停目前行程，再切換。');return;}
    show(r);
  }
  const refresh=async()=>{
    const {rides}=await api('/api/driver/rides',admin);
    $('trip-tabs').replaceChildren(...rides.map(r=>{
      const b=document.createElement('button');b.type='button';b.className='quiet';
      b.textContent=r.flight+' '+r.day.slice(5);b.dataset.ride=r.id;
      b.setAttribute('aria-pressed',String(selectedTab===r.id));b.onclick=()=>openRide(r);return b;
    }));
    $('rides').replaceChildren(...rides.map(r=>{
      const li=document.createElement('li'),b=document.createElement('button');
      b.className='quiet';b.textContent=r.day+'　'+r.flight+(r.active?'（分享中）':'');
      b.onclick=()=>openRide(r);
      li.append(b);return li;
    }));
  };
  const driverFlight=async(id)=>{
    if(current?.id!==id)return;
    try {
      const f=await api('/api/driver/rides/'+id+'/flight',admin);
      if(current?.id!==id)return;
      paintFlight(f,'driver-flight','driver-flight-times');
    } catch {
      if(current?.id!==id)return;
      paintFlight({state:'unavailable'},'driver-flight','driver-flight-times');
    }
    flightTimer=setTimeout(()=>driverFlight(id),15000);
  };
  function show(r, passenger='') {
    current=r;token=passenger;setTab(r.id);
    clearTimeout(riderTimer);resetRiderMap();tell('meeting-driver','正在讀取會面點…');tell('passenger-point','讀取中…');riderPoint(r.id);
    tell('trip',r.day+'　'+r.flight);
    clearTimeout(flightTimer);$('driver-flight-times').replaceChildren();$('allow-map').checked=false;tell('driver-flight','正在查桃機抵達資料…');driverFlight(r.id);
    tell('gps',r.active?'伺服器仍標示分享中；可暫停，或重新啟動定位。':'位置未分享');
    paintShare(r,token);
    if(!token)recoverShare(r.id);
  }
  function paintShare(r,invite){
    const url=invite?new URL('/p#'+invite,location.origin).href:'';
    $('link').value=url;$('message').value=smsDraft(r,url);
    $('sms').disabled=!url;$('copy-link').disabled=!url;
  }
  async function recoverShare(id){
    try{
      const r=await api('/api/driver/rides/'+id+'/link',admin);
      if(current?.id!==id||token)return;
      token=r.passenger;current.vehicle=r.vehicle;paintShare(current,token);
    }catch(err){if(current?.id===id&&!token)tell('feedback','暫時無法讀取連結。請回司機管理重新整理，再開此單。');}
  }
  $('login').onsubmit=async(e)=>{
    e.preventDefault();admin=$('secret').value.trim();$('secret').value='';
    try{await refresh();$('login').hidden=true;$('console').hidden=false;tell('feedback','');}
    catch(err){admin='';feedback(err);}
  };
  $('refresh').onclick=()=>refresh().catch(feedback);
  $('book').onsubmit=async(e)=>{
    e.preventDefault();
    if(watch!==null){tell('feedback','先暫停目前行程，再建立另一單。');return;}
    try{
      const v={plate:$('plate').value.trim(),phone:$('phone').value.trim()};
      const r=await api('/api/driver/rides',admin,{day:$('day').value,flight:$('flight').value,...v});
      try{if($('remember').checked)localStorage.setItem('ep-driver-contact',JSON.stringify(v));else localStorage.removeItem('ep-driver-contact');}catch{}
      show(r,r.passenger);await refresh();tell('feedback','已建立。還沒分享位置或送出簡訊。');
    }catch(err){feedback(err);}
  };
  $('renew').onclick=async()=>{
    if(!confirm('重發後，先前傳出的連結會立即失效。確定重發？'))return;
    stopWatch();
    try{const r=await command('renew');show({...current,active:false,vehicle:r.vehicle},r.passenger);await refresh();tell('feedback','已重發，舊連結失效。');}catch(e){feedback(e);}
  };
  async function copyField(id){
    const field=$(id);
    if(!field.value)return;
    try{await navigator.clipboard.writeText(field.value);tell('feedback','已複製，可貼到簡訊或 LINE。尚未傳送。');}
    catch{field.focus();field.select();try{field.setSelectionRange(0,field.value.length);}catch{}tell('feedback','已選取。若手機未顯示選單，請長按欄位再選「複製」。');}
  }
  $('sms').onclick=()=>copyField('message');
  $('copy-link').onclick=()=>copyField('link');
  $('start').onclick=async()=>{
    if(!window.isSecureContext||!navigator.geolocation){tell('gps','手機定位需要 HTTPS；請不要用未加密的區網網址。');return;}
    stopWatch();
    const id=current.id, seq=session;
    try{
      stream=(await command('start',{map_allowed:$('allow-map').checked},id)).stream;
      current.active=true;last=0;pending=false;
      tell('gps','等待手機允許定位…');
      watch=navigator.geolocation.watchPosition(async(p)=>{
        if(seq!==session||Date.now()-last<8000||pending)return;
        pending=true;last=Date.now();
        try{
          const {latitude,longitude,accuracy}=p.coords;
          await command('point',{lat:latitude,lon:longitude,accuracy,stream},id);
          if(seq===session)tell('gps','位置已更新 '+viewTime(new Date().toISOString())+'，請維持此頁在前景。');
        }catch(err){if(seq===session)tell('gps',err.message);}
        finally{if(seq===session)pending=false;}
      },async()=>{
        if(seq!==session)return;
        stopWatch();
        try{await command('pause',{},id);current.active=false;}catch{}
        tell('gps','未取得定位。請確認手機權限，再手動開始。');
      },{enableHighAccuracy:true,maximumAge:10000,timeout:20000});
    }catch(e){feedback(e);}
  };
  for(const action of ['pause','end']) $(''+action).onclick=async()=>{
    if(action==='end'&&!confirm('結束後乘客無法再開啟這一單。確定結束？'))return;
    stopWatch();
    try{
      await command(action);current.active=false;
      tell('gps',action==='end'?'已結束，乘客連結失效。':'已暫停並清空位置。');
      if(action==='end'){clearTimeout(flightTimer);clearTimeout(riderTimer);resetRiderMap();setTab(null);current=null;token='';tell('feedback','已結束，乘客連結失效。');}
      await refresh();
    }catch(e){tell('gps','手機已停止上傳，伺服器尚未確認。舊位置最多保留 45 秒；請保持連線後重試。');}
  };
}
