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
    ['資料來源','桃園國際機場即時航班'],['本站讀取時間',viewTime(f.fetched_at || f.source_updated)]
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
if (document.body.dataset.role === 'passenger') {
  const key = location.hash.slice(1);
  let mapEnabled=false, point=null, expiryTimer=null;
  function hideMap() {
    $('mapframe').hidden=true;
    $('mapframe').removeAttribute('src');
  }
  function clearLocation() {
    clearTimeout(expiryTimer);
    point=null;mapEnabled=false;
    $('map').hidden=true;$('pointnote').hidden=true;
    tell('map','顯示頁內地圖');hideMap();
  }
  function paintMap() {
    if(!mapEnabled||!point){hideMap();return;}
    const url=osmUrl(point);
    if(!url){hideMap();return;}
    if($('mapframe').getAttribute('src')!==url)$('mapframe').src=url;
    $('mapframe').hidden=false;
  }
  $('map').onclick=()=>{
    if(!point)return;
    mapEnabled=!mapEnabled;
    tell('map',mapEnabled?'收起頁內地圖':'顯示頁內地圖');paintMap();
  };
  async function update() {
    if (!key) { tell('position','缺少專屬連結。請從司機原本傳的訊息重新開啟。'); return; }
    try {
      const d = await api('/api/passenger',key);
      tell('trip',d.day+'　'+d.flight);
      $('plane').hidden=false;
      paintFlight(d.flight_status,'flightstate','flighttimes');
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
      clearLocation();$('plane').hidden=true;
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
  let admin='', current=null, token='', watch=null, session=0, pending=false, last=0, stream='', flightTimer=null;
  const command=(c,p={},id=current?.id)=>api('/api/driver/rides/'+id+'/'+c,admin,p);
  const stopWatch=()=>{session++;if(watch!==null) navigator.geolocation.clearWatch(watch);watch=null;stream='';};
  const feedback=e=>tell('feedback',e.message||'操作失敗');
  const refresh=async()=>{
    const {rides}=await api('/api/driver/rides',admin);
    $('rides').replaceChildren(...rides.map(r=>{
      const li=document.createElement('li'),b=document.createElement('button');
      b.className='quiet';b.textContent=r.day+'　'+r.flight+(r.active?'（分享中）':'');
      b.onclick=async()=>{if(current?.id===r.id)return;if(watch!==null){tell('feedback','先暫停目前行程，再切換。');return;}show(r);};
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
    current=r;token=passenger;$('manage').hidden=false;
    tell('trip',r.day+'　'+r.flight);
    clearTimeout(flightTimer);$('driver-flight-times').replaceChildren();$('allow-map').checked=false;tell('driver-flight','正在查桃機抵達資料…');driverFlight(r.id);
    tell('gps',r.active?'伺服器仍標示分享中；可暫停，或重新啟動定位。':'位置未分享');
    const url = token ? new URL('/p#'+token,location.origin).href : '';
    $('link').value=url;
    $('message').value=url ? '您好，我是 '+r.flight+' 的接機司機。這是您這一趟的位置分享連結：\n'+url+'\n到了會面點請回覆號碼，謝謝。' : '';
    $('sms').disabled=!url;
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
    try{const r=await api('/api/driver/rides',admin,{day:$('day').value,flight:$('flight').value});show(r,r.passenger);await refresh();tell('feedback','已建立。還沒分享位置或送出簡訊。');}catch(err){feedback(err);}
  };
  $('renew').onclick=async()=>{
    if(!confirm('重發後，先前傳出的連結會立即失效。確定重發？'))return;
    stopWatch();
    try{const r=await command('renew');show({...current,active:false},r.passenger);await refresh();tell('feedback','已重發，舊連結失效。');}catch(e){feedback(e);}
  };
  $('sms').onclick=async()=>{
    try{await navigator.clipboard.writeText($('message').value);tell('feedback','已複製，請貼到簡訊或 LINE。尚未傳送。');}
    catch{tell('feedback','瀏覽器未允許複製，可從上方選取簡訊草稿。');}
  };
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
      if(action==='end'){clearTimeout(flightTimer);$('manage').hidden=true;current=null;token='';tell('feedback','已結束，乘客連結失效。');}
      await refresh();
    }catch(e){tell('gps','手機已停止上傳，伺服器尚未確認。舊位置最多保留 45 秒；請保持連線後重試。');}
  };
}
