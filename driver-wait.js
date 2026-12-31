(() => {
  'use strict';
  const backend = 'https://easy-pickup-preview.onrender.com';
  const card = document.getElementById('wait-card');
  const marker = document.getElementById('marker');
  const headline = document.getElementById('headline');
  const status = document.getElementById('status');
  const retry = document.getElementById('retry');
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  let waiting = false;
  async function openWhenReady() {
    if (waiting) return;
    waiting = true;
    card.dataset.state = 'loading';
    marker.textContent = '…';
    headline.textContent = '正在開啟司機登入…';
    status.textContent = '請稍候，服務就緒後將自動進入登入頁。';
    retry.hidden = true;
    const deadline = Date.now() + 75000;
    try {
      do {
        const ctl = new AbortController();
        const timeout = setTimeout(() => ctl.abort(), 6500);
        try {
          const res = await fetch(backend + '/pickup-ready', {
            mode: 'cors', cache: 'no-store', credentials: 'omit',
            redirect: 'error', referrerPolicy: 'no-referrer', signal: ctl.signal
          });
          if (res.ok && /^application\/json\b/i.test(res.headers.get('content-type') || '')) {
            const result = await res.json();
            if (result && result.service === 'easy-pickup' && result.ready === true) {
              // Fixed destination; never forward incoming query/hash or credentials.
              location.replace(backend + '/');
              return;
            }
          }
        } catch {}
        finally { clearTimeout(timeout); }
        if (Date.now() < deadline) await pause(3500);
      } while (Date.now() < deadline);
      card.dataset.state = 'network';
      marker.textContent = '!';
      headline.textContent = '暫時無法連線';
      status.textContent = '服務尚未回應，請稍後再試。';
      retry.hidden = false;
    } finally { waiting = false; }
  }
  retry.onclick = openWhenReady;
  openWhenReady();
})();
