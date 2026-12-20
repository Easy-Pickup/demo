(() => {
  'use strict';
  const backend = 'https://easy-pickup-preview.onrender.com';
  const invite = location.hash.slice(1);
  const headline = document.getElementById('headline');
  const english = document.getElementById('english');
  const status = document.getElementById('status');
  const fallback = document.getElementById('fallback');
  const retry = document.getElementById('retry');
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  if (!/^[A-Za-z0-9_-]{43}$/.test(invite)) {
    english.hidden = true;
    status.hidden = false;
    headline.textContent = '請從簡訊開啟行程';
    status.textContent = '請點原簡訊裡的完整連結。';
    fallback.hidden = false;
    return;
  }

  let waiting = false;
  async function openWhenReady() {
    if (waiting) return;
    waiting = true;
    fallback.hidden = retry.hidden = true;
    headline.textContent = '正在開啟您的接機行程…';
    english.hidden = false;
    status.hidden = true;
    status.textContent = '';
    const showFallback = setTimeout(() => { fallback.hidden = false; }, 9000);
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
              location.replace(backend + '/p#' + invite);
              return;
            }
          }
        } catch {}
        finally { clearTimeout(timeout); }
        if (Date.now() < deadline) await pause(3500);
      } while (Date.now() < deadline);
      headline.textContent = '行程暫時載不出來';
      english.hidden = true;
      status.hidden = true;
      fallback.hidden = retry.hidden = false;
    } finally {
      clearTimeout(showFallback);
      waiting = false;
    }
  }
  retry.onclick = openWhenReady;
  openWhenReady();
})();
