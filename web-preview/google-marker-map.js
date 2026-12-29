/* Only the isolated map document sees the public Maps key and the displayed point.
   No ride identifiers, passenger details, ETA request, or storage access. */
(() => {
  'use strict';
  const host=new URL(location.href).origin;
  const node=document.getElementById('map');
  const nonce=document.currentScript?.nonce||'';
  let sdk=null,map=null,marker=null,latest=null,loading=false,failed=false;
  const send=(type)=>parent.postMessage({type},host);
  const valid=p=>p&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=85&&Math.abs(p.lon)<=180;
  const car='M5 11l2-5h10l2 5M3 11h18v7H3zM5 18v2m14-2v2M6.5 14.5h2m7 0h2';
  const person='M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 8v-2a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v2';
  function glyph(kind){
    const el=document.createElement('div');
    el.className='ep-map-marker'+(kind==='person'?' person':'');
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.9','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(k,v);
    const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',kind==='person'?person:car);
    svg.append(path);el.append(svg);return el;
  }
  function error(){if(failed)return;failed=true;latest=null;if(marker)marker.map=null;send('ep-map-error');}
  function draw(){
    if(!map||!marker||!valid(latest)||failed)return;
    const position={lat:latest.lat,lng:latest.lon};
    marker.position=position;marker.map=map;map.panTo(position);
  }
  window.gm_authFailure=error;
  async function start(config){
    if(loading||map||failed)return;
    if(!/^[A-Za-z0-9_-]{20,100}$/.test(config?.key||'')||!/^[A-Za-z0-9_-]{3,100}$/.test(config?.map_id||'')||!valid(latest))return error();
    loading=true;
    const timeout=setTimeout(error,12000);
    try{
      if(!window.google?.maps?.importLibrary){
        await new Promise((resolve,reject)=>{
          const script=document.createElement('script');
          script.referrerPolicy='strict-origin-when-cross-origin';script.nonce=nonce;
          script.src='https://maps.googleapis.com/maps/api/js?'+new URLSearchParams({key:config.key,v:'quarterly',loading:'async',callback:'epGoogleReady',language:'zh-TW',region:'TW'});
          window.epGoogleReady=resolve;script.onerror=reject;document.head.append(script);
        });
      }
      const {Map}=await google.maps.importLibrary('maps');
      const {AdvancedMarkerElement}=await google.maps.importLibrary('marker');
      if(failed||!valid(latest))return;
      const position={lat:latest.lat,lng:latest.lon};
      map=new Map(node,{center:position,zoom:16,mapId:config.map_id,mapTypeControl:false,streetViewControl:false,fullscreenControl:false,gestureHandling:'cooperative',clickableIcons:false});
      marker=new AdvancedMarkerElement({map,position,title:config.kind==='person'?'乘客的位置':'司機的位置',content:glyph(config.kind)});
      // Do not declare the map drawn until real map tiles load; auth/CSP
      // failures or network timeouts must leave the original map as fallback.
      map.addListener('tilesloaded',()=>{if(!failed&&valid(latest))send('ep-map-drawn');});
      draw();
    }catch{error();}finally{clearTimeout(timeout);loading=false;}
  }
  addEventListener('message',e=>{
    if(e.source!==parent||e.origin!==host)return;
    const d=e.data;
    if(!d||typeof d!=='object')return;
    if(d.type==='ep-map-clear'){latest=null;if(marker)marker.map=null;return;}
    if(d.type!=='ep-map-point'||!valid(d.point))return;
    latest={lat:d.point.lat,lon:d.point.lon};
    if(map){draw();return;}
    if(d.config)void start(d.config);
  });
  send('ep-map-ready');
})();