// Pinterest 頁面：只聽「使用者自己按」的愛心／儲存，找出是哪張 pin、哪張圖，交給背景程式下載。
// 不會自己去按任何東西，不捲動、不掃看板。
(() => {
  'use strict';
  if (window.__pdlLoaded) return;
  window.__pdlLoaded = true;

  const SAVE_WORDS = /^(save|儲存|保存|存|存到|收藏|저장)$/i;
  const SAVED_WORDS = /^(saved|已儲存|已保存|保存済み|保存しました|已收藏|저장됨)$/i;
  const REACT_WORDS = /^(react|like|心情|回應|反應|喜歡|按讚|リアクション|いいね)$/i;
  const CLOSEUP_SEL = [
    '[data-test-id="closeup-image"]', '[data-test-id="pin-closeup-image"]', '[data-test-id="closeup-visual-container"]',
    '[data-test-id="visual-content-container"]', '[data-test-id="closeup-body-image-container"]',
  ].join(',');
  const CLOSEUP_MAIN_SEL = [
    '[data-test-id="closeup-image"]', '[data-test-id="pin-closeup-image"]', '[data-test-id="closeup-visual-container"]',
    '[data-test-id="closeup-body-image-container"]',
  ].join(',');
  const VIDEO_SEL = 'video, [data-test-id="duplo-hls-video"], [data-test-id="pinrep-video"], [data-test-id="story-pin-video-block"]';
  const LAST_CTX_MS = 60000;
  const MAX_IMAGES = 30; // 一個 pin 最多存幾張
  let lastCtx = null; // 最近一次在某張 pin 上按過東西（例如打開選看板），給「看板清單裡的儲存」用

  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const isPinimg = (u) => /^https:\/\/i\.pinimg\.com\//i.test(u || '');
  const pinIdOf = (href) => { const m = /\/pin\/(\d{1,30})(?:[/?#]|$)/.exec(href || ''); return m ? m[1] : null; };

  // 從點到的地方往上找按鈕，判斷是愛心、儲存、已儲存（取消）還是別的
  function classify(target) {
    let n = target instanceof Element ? target : target && target.parentElement;
    for (let i = 0; n && i < 8 && n !== document.body; i++, n = n.parentElement) {
      const dt = n.getAttribute('data-test-id') || '';
      const isBtn = n.matches('button, [role="button"], a[role="button"]');
      const label = norm(n.getAttribute('aria-label'));
      if (dt === 'react-button' || (isBtn && REACT_WORDS.test(label))) {
        return { kind: n.getAttribute('aria-pressed') === 'true' ? 'unheart' : 'heart', el: n, strong: true };
      }
      if (/save-?button/i.test(dt)) {
        const t = label || norm(n.innerText);
        return { kind: SAVED_WORDS.test(t) ? 'unsave' : 'save', el: n, strong: true };
      }
      if (isBtn) {
        const t = label || norm(n.innerText);
        if (SAVED_WORDS.test(t)) return { kind: 'unsave', el: n };
        if (SAVE_WORDS.test(t)) return { kind: 'save', el: n };
        return { kind: 'other', el: n };
      }
    }
    return null;
  }

  // 畫面上真的看得到的面積：跟視窗、和所有會裁切（overflow 不是 visible）的上層取交集
  function visibleArea(el) {
    const r = el.getBoundingClientRect();
    let L = Math.max(r.left, 0); let T = Math.max(r.top, 0);
    let R = Math.min(r.right, innerWidth); let B = Math.min(r.bottom, innerHeight);
    for (let p = el.parentElement; p && p !== document.documentElement && R > L && B > T; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const pr = p.getBoundingClientRect();
      L = Math.max(L, pr.left); T = Math.max(T, pr.top); R = Math.min(R, pr.right); B = Math.min(B, pr.bottom);
    }
    return R > L && B > T ? (R - L) * (B - T) : 0;
  }

  // 範圍裡畫面上露出最多的那張 pinimg 圖（輪播就是正在看的那張）
  function bestImg(scope) {
    const imgs = [];
    if (scope.matches && scope.matches('img')) imgs.push(scope);
    imgs.push(...scope.querySelectorAll('img'));
    let best = null; let bestA = -1;
    for (const img of imgs) {
      const src = img.currentSrc || img.src;
      if (!isPinimg(src) && !isPinimg(img.getAttribute('src'))) continue;
      const a = visibleArea(img);
      if (a > bestA) { best = img; bestA = a; }
    }
    return best;
  }

  // 頁面內嵌的 JSON 資料（只讀已經在頁面上的，不發請求）；只解析有提到這個 pin 編號的
  function pageJson(pinId) {
    const roots = [];
    const sel = 'script[type="application/json"], script#__PWS_DATA__, script#__PWS_INITIAL_PROPS__, script[data-relay-response]';
    for (const s of document.querySelectorAll(sel)) {
      const t = s.textContent || '';
      if (!t || t.length > 8e6 || !t.includes(pinId)) continue;
      try { roots.push(JSON.parse(t)); } catch (e) { /* 不是 JSON 就略過 */ }
    }
    return roots;
  }

  // 範圍裡全部 pinimg 圖（照畫面順序、同一張只算一次）
  function allImgs(scope) {
    const out = [];
    const seen = new Set();
    for (const img of scope.querySelectorAll('img')) {
      let u = img.currentSrc || img.src;
      if (!isPinimg(u)) u = img.getAttribute('src') || '';
      const k = PDL.imageKey(u);
      if (!k || seen.has(k) || PDL.isAvatarSize(u)) continue;
      seen.add(k);
      out.push({ imgUrl: u, srcset: img.getAttribute('srcset') || '' });
    }
    return out;
  }

  const VISIT_WORDS = /(visit|前往|造訪|網站|サイト|訪問|방문)/i;
  const IN_OTHER_CARD = '[data-test-id="pinWrapper"], [data-test-id="pin"], [data-grid-item]';
  // 畫面上的「前往網站」連結（只看已經在頁面上的 a 標籤，不發請求）
  function domSource(scope, wide, pinId) {
    const onCloseup = pinIdOf(location.pathname) === pinId && !scope.closest(IN_OTHER_CARD);
    const pool = onCloseup
      ? [...document.querySelectorAll('a[href]')].filter((a) => !a.closest(IN_OTHER_CARD))
      : [...wide.querySelectorAll('a[href]')];
    let wrap = '';
    for (const a of pool) {
      const u = PDL.cleanSource(a.getAttribute('href'), location.href);
      if (!u) continue;
      const label = norm(a.getAttribute('aria-label')) + ' ' + norm(a.getAttribute('data-test-id')) + ' ' + norm(a.innerText).slice(0, 40);
      if (VISIT_WORDS.test(label) || /visit|link|domain/i.test(a.getAttribute('data-test-id') || '')) return u;
      if (!wrap && (scope.contains(a) || a.contains(scope))) wrap = u; // 包著主圖的外部連結
    }
    return wrap;
  }

  const CAROUSEL_HINT = '[data-test-id*="carousel" i], [aria-roledescription="carousel" i], [aria-label*="carousel" i], [aria-label*="輪播"], [data-test-id*="pagination" i]';

  // hint：判斷影片、輪播時看的範圍（單張 pin 頁要看大一點）
  function mediaInfo(scope, pinId, hint) {
    const wide = hint || scope;
    const v = wide.querySelector(VIDEO_SEL) || (scope.matches && scope.matches(VIDEO_SEL) ? scope : null);
    const isVideo = !!v;
    const img = bestImg(scope);
    let imgUrl = img ? (img.currentSrc || img.src) : '';
    if (!isPinimg(imgUrl) && img) imgUrl = img.getAttribute('src') || '';
    let srcset = img ? (img.getAttribute('srcset') || '') : '';
    if (isVideo) {
      const vid = v.matches('video') ? v : v.querySelector('video');
      const poster = vid && vid.getAttribute('poster');
      if (isPinimg(poster) && (!imgUrl || /\/videos\/thumbnails\//i.test(poster))) { imgUrl = poster; srcset = ''; }
    }
    if (!isPinimg(imgUrl)) return null;
    const typeTxt = norm((wide.querySelector('[data-test-id="PinTypeIdentifier"]') || {}).innerText);
    const isGif = /^gif$/i.test(typeTxt) || !!wide.querySelector('[data-test-id*="gif" i]') || /\.gif(\?|$)/i.test(imgUrl);
    const roots = pageJson(pinId);
    let images = [{ imgUrl, srcset }];
    let complete = true;
    if (!isVideo) {
      // 多張圖：先看頁面內嵌資料（拿得到全部張），再看畫面上的輪播圖，都沒有才當單張
      const data = PDL.findPinMedia(roots, pinId, MAX_IMAGES);
      const dom = allImgs(scope);
      if (data && (data.urls.length > 1 || !data.complete)) {
        images = data.urls.map((u) => ({ imgUrl: u, srcset: '' }));
        complete = data.complete;
        if (!images.length) { images = [{ imgUrl, srcset }]; complete = false; }
      } else if (dom.length > 1) {
        images = dom;
      } else if (wide.querySelector(CAROUSEL_HINT)) {
        complete = false; // 看得出是輪播，但只拿到 1 張
      }
    }
    // 原出處：先看頁內資料的 link 欄位，再看畫面上的「前往網站」連結；都沒有就空白
    const source = PDL.findPinLink(roots, pinId) || domSource(scope, wide, pinId);
    return { pinId, images: images.slice(0, MAX_IMAGES), complete, isVideo, isGif, source };
  }

  // 從按鈕往上找「只有一張 pin」的格子；碰到含多張 pin 的範圍就停
  function findCard(el) {
    const onCloseup = !!pinIdOf(location.pathname);
    let n = el;
    for (let i = 0; n && i < 20 && n !== document.body; i++, n = n.parentElement) {
      // 單張 pin 頁：往上碰到主圖區塊，代表按的是這張 pin 本身，不是下面的相關 pin
      if (onCloseup && n.querySelector(CLOSEUP_MAIN_SEL)) return null;
      const ids = new Set();
      for (const a of n.querySelectorAll('a[href*="/pin/"]')) { const id = pinIdOf(a.getAttribute('href')); if (id) ids.add(id); }
      if (n.matches('a[href*="/pin/"]')) { const id = pinIdOf(n.getAttribute('href')); if (id) ids.add(id); }
      if (ids.size > 1) return null;
      if (ids.size === 1 && bestImg(n)) return { scope: n, pinId: [...ids][0] };
    }
    return null;
  }

  function closeupCtx() {
    const pinId = pinIdOf(location.pathname);
    if (!pinId) return null;
    const boxes = [...document.querySelectorAll(CLOSEUP_SEL)];
    let scope = null; let bestA = -1;
    for (const b of boxes) { const img = bestImg(b); const a = img ? visibleArea(img) : -1; if (img && a > bestA) { scope = b; bestA = a; } }
    if (!scope) {
      // 認不出主圖區塊：用畫面上最大的、不屬於別張 pin 的圖
      let best = null; let bA = 0;
      for (const img of document.querySelectorAll('img')) {
        if (!isPinimg(img.currentSrc || img.src)) continue;
        const link = img.closest('a[href*="/pin/"]');
        if (link && pinIdOf(link.getAttribute('href')) !== pinId) continue;
        const a = visibleArea(img);
        if (a > bA && a >= 150 * 150) { best = img; bA = a; }
      }
      if (!best) return null;
      scope = best.parentElement || best;
    }
    // 影片 pin 的影片有時不在圖片區塊裡，往上兩層一起看
    const wide = scope.parentElement && scope.parentElement.parentElement ? scope.parentElement.parentElement : scope;
    return mediaInfo(scope, pinId, wide);
  }

  function contextFor(el) {
    const card = findCard(el);
    if (card) return mediaInfo(card.scope, card.pinId);
    if (pinIdOf(location.pathname)) return closeupCtx();
    return null;
  }

  // 右下角小提示
  let toastEl = null; let toastTimer = 0;
  function toast(text, bad) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.setAttribute('role', 'status');
      toastEl.id = 'pdl-toast';
      toastEl.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:320px;padding:8px 12px;' +
        'background:#222;color:#fff;font:14px/1.4 "Microsoft JhengHei","Noto Sans TC",sans-serif;border-radius:4px;' +
        'box-shadow:0 2px 8px rgba(0,0,0,.3);pointer-events:none;transition:opacity .2s;';
      document.documentElement.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.style.borderLeft = '4px solid ' + (bad ? '#d33' : '#3a3');
    toastEl.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.opacity = '0'; }, 3000);
  }

  function send(info) {
    if (info.images.length > 1) toast(`存 ${info.images.length} 張中，一張一張下載…`);
    try {
      chrome.runtime.sendMessage(Object.assign({ type: 'pdl-save' }, info), (r) => {
        if (chrome.runtime.lastError || !r) { toast('沒存到：擴充沒回應（重新整理頁面再試）', true); return; }
        if (r.status === 'off') return; // 暫停中，不打擾
        toast(r.text || (r.status === 'dup' ? '已經存過' : '沒存到：' + (r.reason || '不明原因')), r.status === 'fail');
      });
    } catch (e) {
      toast('沒存到：擴充已更新，請重新整理頁面', true);
    }
  }

  window.addEventListener('click', (e) => {
    if (!e.isTrusted) return; // 只認真人按的
    const c = classify(e.target);
    if (!c) return;
    const inDialog = !!c.el.closest('[role="dialog"], [role="listbox"], [role="menu"], [data-test-id*="board-picker" i], [data-test-id*="boardPicker" i]');
    if (c.kind === 'other') {
      // 在某張 pin 上按了別的鈕（例如看板下拉），記下來，等等在看板清單按儲存時用
      if (!inDialog) { const ctx = contextFor(c.el); lastCtx = ctx ? { info: ctx, at: Date.now(), href: location.href } : null; }
      return;
    }
    if (c.kind === 'unheart' || c.kind === 'unsave') return;
    let info = inDialog ? null : contextFor(c.el);
    // 看板清單（彈出視窗）裡的儲存：用剛剛按過看板下拉的那張；只用一次、同一頁、60 秒內
    if (!info && lastCtx && lastCtx.href === location.href && Date.now() - lastCtx.at < LAST_CTX_MS) info = lastCtx.info;
    lastCtx = null;
    if (!info) {
      if (c.strong) toast('找不到這張 pin，沒存', true);
      return; // 只靠文字認出的「儲存」（例如設定頁的儲存鈕）找不到 pin 就安靜略過
    }
    send(info);
  }, true);
})();
