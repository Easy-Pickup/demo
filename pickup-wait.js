(() => {
  'use strict';
  const backend = 'https://easy-pickup-preview.onrender.com';
  const fragment=location.hash.slice(1);
  const [invite,query='']=fragment.split('?',2);
  const headline = document.getElementById('headline');
  const english = document.getElementById('english');
  const status = document.getElementById('status');
  const fallback = document.getElementById('fallback');
  const retry = document.getElementById('retry');
  const card=document.getElementById('wait-card'),marker=document.getElementById('marker'),label=document.getElementById('label');
  function notice(state,title,detail){
    card.dataset.state=state;marker.textContent=state==='loading'?'…':'!';
    label.textContent=state==='network'?'連線異常':'接送服務';
    headline.textContent=title;english.hidden=state!=='loading';
    status.textContent=detail;status.hidden=!detail;retry.hidden=state!=='network';
    document.getElementById('wait-contacts').hidden=!['missing','network'].includes(state);
  }
  // Identical branded LINE icon behavior to the active passenger contact row.
  // If the bundled image is unavailable, retain the verified LINE link and text.
  const lineImage=document.getElementById('wait-line-brand'),lineAlt=document.getElementById('wait-line-alt');
  const syncLineBrand=()=>{const failed=lineImage.complete&&!lineImage.naturalWidth;lineImage.hidden=failed;lineAlt.hidden=!failed;};
  lineImage.addEventListener('load',syncLineBrand);lineImage.addEventListener('error',syncLineBrand);syncLineBrand();
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  if (!/^(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{43})$/.test(invite)) {
    notice('missing','請從原簡訊開啟行程','請點選司機傳送的完整連結。');
    fallback.textContent='目前無法取得司機的聯絡資料，請直接回覆原本的簡訊或 LINE。';
    return;
  }

  const params=new URLSearchParams(invite.length===43?query:'');
  const phone=params.get('phone')||'',line=params.get('line')||'';
  const safePhone=/^\+?[0-9]{8,15}$/.test(phone)?phone:'';
  const safeLine=line.length<=200&&/^https:\/\/(?:lin\.ee\/[A-Za-z0-9_-]+|line\.me\/(?:ti\/p\/|R\/ti\/p\/)(?:~|@|%40)?[A-Za-z0-9._-]+)$/.test(line)?line:'';
  if(safePhone||safeLine){
    document.getElementById('wait-contact-actions').hidden=false;
    document.getElementById('wait-note').hidden=false;
    fallback.textContent='若需立即確認接送，可直接聯絡司機。';
    for(const [id,href] of [['wait-call',safePhone?'tel:'+safePhone:''],['wait-sms',safePhone?'sms:'+safePhone:''],['wait-line',safeLine]]){
      const el=document.getElementById(id);el.hidden=!href;if(href)el.href=href;
    }
  }

  let waiting = false;
  async function openWhenReady() {
    if (waiting) return;
    waiting = true;
    fallback.hidden=false;notice('loading','正在開啟接送協助…','請稍候，我們正在連線。');
    const deadline = Date.now() + 75000;
    try {
      do {
        const ctl = new AbortController();
        const timeout = setTimeout(() => ctl.abort(), 6500);
        try {
          // Only a public readiness probe: no token, cookies, or customer data.
          const res = await fetch(backend + '/pickup-ready', {
            mode: 'cors', cache: 'no-store', credentials: 'omit',
            redirect: 'error', referrerPolicy: 'no-referrer', signal: ctl.signal
          });
          if (res.ok && /^application\/json\b/i.test(res.headers.get('content-type') || '')) {
            const result = await res.json();
            if (result.service === 'easy-pickup' && result.ready === true) {
              location.replace(backend + '/p#' + fragment);
              return;
            }
          }
        } catch {}
        finally { clearTimeout(timeout); }
        if (Date.now() < deadline) await pause(3500);
      } while (Date.now() < deadline);
      notice('network','暫時無法連線','目前接送服務尚未回應，請稍後再試。');
      if(!safePhone&&!safeLine)fallback.textContent=invite.length===22?'請直接回覆原本的訊息，或撥打訊息中的手機號碼。':'目前無法取得司機的聯絡資料，請直接回覆原本的簡訊或 LINE。';
    } finally {
      waiting = false;
    }
  }
  retry.onclick = openWhenReady;
  openWhenReady();
})();
