// 共用的純函式：網址轉換、退回順序、檔名、挑可用網址。
// 背景程式（importScripts）、頁面腳本（content_scripts）和測試（node vm）都載入這一份。
(function (root) {
  'use strict';

  // i.pinimg.com/<尺寸>/ab/cd/ef/<檔名>；尺寸像 236x、736x、60x60、75x75_RS、originals
  const PINIMG_RE = /^https:\/\/i\.pinimg\.com\/(originals|\d+x\d*(?:_RS)?)\/((?:[0-9a-f]{2}\/){3}[^/?#\s]+\.([A-Za-z0-9]{2,5}))(?:[?#].*)?$/i;
  // 影片封面：i.pinimg.com/videos/thumbnails/originals/ab/cd/ef/<檔名>，本身就是原尺寸
  const VIDEO_THUMB_RE = /^https:\/\/i\.pinimg\.com\/videos\/thumbnails\/originals\/(?:[0-9a-f]{2}\/){3}[^/?#\s]+\.[A-Za-z0-9]{2,5}$/i;
  const EXTS = ['png', 'jpg', 'gif', 'webp'];

  function parsePinimg(url) {
    const m = PINIMG_RE.exec(String(url || '').trim());
    if (!m) return null;
    return { size: m[1].toLowerCase() === 'originals' ? 'originals' : m[1], path: m[2], ext: m[3].toLowerCase() };
  }

  function isPinimgUrl(url) {
    return /^https:\/\/i\.pinimg\.com\/[^\s]+$/i.test(String(url || ''));
  }

  // srcset 拆成網址清單
  function srcsetUrls(srcset) {
    return String(srcset || '').split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
  }

  function withExt(path, ext) {
    return path.replace(/\.[A-Za-z0-9]{2,5}$/, '.' + ext);
  }

  // 依序要試的網址：{url, size}；size 是 'originals' 或 '736x'、'564x'
  function candidates(imgUrl, srcset, opts) {
    const o = opts || {};
    const out = [];
    const add = (url, size) => { if (!out.some((c) => c.url === url)) out.push({ url, size }); };
    const urls = [imgUrl].concat(srcsetUrls(srcset));
    // 影片封面網址本身就是原尺寸
    for (const u of urls) if (VIDEO_THUMB_RE.test(u)) { add(u, 'originals'); return out; }
    let base = null;
    // srcset 裡已經有 originals 就先用（副檔名最準）
    for (const u of urls) {
      const p = parsePinimg(u);
      if (!p) continue;
      if (p.size === 'originals') { add('https://i.pinimg.com/originals/' + p.path, 'originals'); if (!base) base = p; }
    }
    if (!base) for (const u of urls) { const p = parsePinimg(u); if (p) { base = p; break; } }
    if (!base) return out;
    const exts = [];
    if (o.gif) exts.push('gif');
    exts.push(base.ext === 'jpeg' ? 'jpg' : base.ext);
    for (const e of EXTS) if (!exts.includes(e)) exts.push(e);
    for (const e of exts) add('https://i.pinimg.com/originals/' + withExt(base.path, e), 'originals');
    add('https://i.pinimg.com/736x/' + base.path, '736x');
    add('https://i.pinimg.com/564x/' + base.path, '564x');
    return out;
  }

  // 一個一個問「有沒有」，第一個有圖的就用；全部失敗回 null
  async function pickUrl(cands, head) {
    for (const c of cands) {
      let r;
      try { r = await head(c.url); } catch (e) { r = null; }
      if (r && r.ok && /^image\//i.test(r.type || '')) return c;
    }
    return null;
  }

  function isPinId(id) {
    return /^\d{1,30}$/.test(String(id || ''));
  }

  function pinIdFromHref(href) {
    const m = /\/pin\/(\d{1,30})(?:[/?#]|$)/.exec(String(href || ''));
    return m ? m[1] : null;
  }

  // 同一張圖不管哪個尺寸、哪個副檔名，都算同一個 key（ab/cd/ef/<hash>）
  // 75x75_RS、140x140_RS 這種「寬x高」方形小圖是頭像、看板封面，不是 pin 的圖
  function isAvatarSize(url) {
    const p = parsePinimg(url);
    return !!(p && /^\d+x\d+/.test(p.size));
  }

  function imageKey(url) {
    const u = String(url || '').trim();
    const p = parsePinimg(u);
    if (p) return p.path.replace(/\.[A-Za-z0-9]{2,5}$/, '');
    if (VIDEO_THUMB_RE.test(u)) return u.replace(/^https:\/\/i\.pinimg\.com\//i, '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
    return null;
  }

  // 一個 pin 有哪些圖要存：images=[{imgUrl,srcset}]（照順序），complete=是否確定拿到全部張，rec=之前的紀錄
  // 回傳 { todo:[{index,key,imgUrl,srcset}], already, multi, found }
  function plan(images, complete, rec) {
    const seen = new Set();
    const list = [];
    for (const im of images || []) {
      const key = imageKey(im && im.imgUrl);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({ key, imgUrl: im.imgUrl, srcset: im.srcset || '' });
    }
    const multi = list.length > 1 || !complete;
    const done = (rec && rec.files) || {};
    const todo = [];
    let already = 0;
    list.forEach((it, i) => {
      if (done[it.key]) already++;
      else todo.push(Object.assign({ index: multi ? i + 1 : 0 }, it));
    });
    return { todo, already, multi, found: list.length };
  }

  // 右下角提示文字；r = { saved:[size…], failed, already, found, multi, complete, cover, reason }
  function summary(r) {
    const saved = r.saved || [];
    if (!r.multi) {
      if (saved.length) {
        const s = saved[0];
        if (r.cover) return '影片沒存，只存封面' + (s === 'originals' ? '原圖' : ` ${s}`);
        return s === 'originals' ? '已存原圖' : `已存 ${s}（沒有原圖）`;
      }
      if (r.failed) return '沒存到：' + (r.reason || '原圖、736x、564x 都拿不到');
      return '已經存過';
    }
    const partial = r.complete ? '' : `，只找到 ${r.found} 張`;
    if (!saved.length && !r.failed) return '已經存過' + (r.complete ? '' : `（只找到 ${r.found} 張）`);
    if (!saved.length) return `沒存到：${r.failed} 張都拿不到` + partial;
    const small = [];
    const n736 = saved.filter((s) => s === '736x').length;
    const n564 = saved.filter((s) => s === '564x').length;
    if (n736) small.push(`${n736} 張是 736x`);
    if (n564) small.push(`${n564} 張是 564x`);
    let t = `已存 ${saved.length} 張原圖`;
    if (small.length) t += `（其中 ${small.join('、')}）`;
    if (r.already) t += '，補上次沒存到的';
    if (r.failed) t += `，${r.failed} 張沒存到`;
    return t + partial;
  }

  // pinterest_<pin編號>[_<第幾張>]_<原檔名>[_736x|_564x][_封面].<副檔名>
  function fileName(pinId, url, opts) {
    const o = opts || {};
    const last = String(url).split(/[?#]/)[0].split('/').pop() || 'image';
    const dot = last.lastIndexOf('.');
    let stem = dot > 0 ? last.slice(0, dot) : last;
    let ext = dot > 0 ? last.slice(dot + 1) : 'jpg';
    stem = stem.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'image';
    ext = (ext.replace(/[^A-Za-z0-9]/g, '') || 'jpg').toLowerCase().slice(0, 5);
    let suffix = '';
    if (o.size && o.size !== 'originals') suffix += '_' + o.size;
    if (o.cover) suffix += '_封面';
    const idx = o.index > 0 ? `${Math.floor(o.index)}_` : '';
    return `pinterest_${pinId}_${idx}${stem}${suffix}.${ext}`;
  }

  // 從 Pinterest 頁面內嵌的 JSON 資料找某個 pin 的全部張（輪播 carousel、故事型 story）。
  // 只讀頁面上已經有的資料，不發任何請求。回傳 { urls:[…], total, complete } 或 null
  const ANY_PINIMG_RE = /^https:\/\/i\.pinimg\.com\/(?:originals|\d+x\d*(?:_RS)?)\/(?:[0-9a-f]{2}\/){3}[^/?#\s]+\.[A-Za-z0-9]{2,5}$/i;
  const SIZE_RANK = (u) => { const p = parsePinimg(u); if (!p) return -1; if (p.size === 'originals') return 1e9; return parseInt(p.size, 10) || 0; };
  // 一個子樹裡每張圖挑最大的那個網址，照第一次出現的順序
  function collectImages(node, limit) {
    const order = [];
    const best = new Map();
    let steps = 0;
    (function walk(v) {
      if (steps++ > 20000) return;
      if (typeof v === 'string') {
        if (!ANY_PINIMG_RE.test(v) || isAvatarSize(v)) return;
        const k = imageKey(v);
        if (!best.has(k)) { if (order.length < limit) { order.push(k); best.set(k, v); } } else if (SIZE_RANK(v) > SIZE_RANK(best.get(k))) best.set(k, v);
        return;
      }
      if (!v || typeof v !== 'object') return;
      if (Array.isArray(v)) { for (const x of v) walk(x); return; }
      for (const key of Object.keys(v)) walk(v[key]);
    })(node);
    return order.map((k) => best.get(k));
  }
  function findPinMedia(jsonRoots, pinId, limit) {
    const max = limit || 30;
    const id = String(pinId);
    let single = null;
    for (const rootObj of jsonRoots) {
      let steps = 0;
      let hit = null;
      (function walk(v) {
        if (hit || steps++ > 200000 || !v || typeof v !== 'object') return;
        if (Array.isArray(v)) { for (const x of v) walk(x); return; }
        if (String(v.id) === id || String(v.entityId) === id || String(v.pinId) === id) {
          const car = v.carousel_data || v.carouselData;
          const slots = car && (car.carousel_slots || car.carouselSlots);
          if (Array.isArray(slots) && slots.length) {
            const urls = [];
            for (const s of slots.slice(0, max)) { const u = collectImages(s, 1)[0]; if (u) urls.push(u); }
            hit = { urls, total: slots.length, complete: urls.length === slots.length && slots.length <= max };
            return;
          }
          const story = v.story_pin_data || v.storyPinData;
          if (story && typeof story === 'object') {
            const urls = collectImages(story.pages || story, max);
            if (urls.length) { hit = { urls, total: urls.length, complete: urls.length < max }; return; }
          }
          if (!single && v.images && typeof v.images === 'object') {
            const urls = collectImages(v.images, 1);
            if (urls.length) single = { urls, total: 1, complete: true };
          }
        }
        for (const key of Object.keys(v)) walk(v[key]);
      })(rootObj);
      if (hit) return hit;
    }
    return single;
  }

  // ---------- 原出處（pin 上「前往網站」的連結） ----------
  // 整理成乾淨的外部網址；Pinterest 自己的轉址（/offsite/?url=…）解開；不是 http(s) 或是 Pinterest 自己的網址就回空白
  function cleanSource(href, base) {
    let u;
    try { u = new URL(String(href || '').trim(), base || 'https://www.pinterest.com/'); } catch (e) { return ''; }
    if (/(^|\.)pinterest\.[a-z.]+$/i.test(u.hostname) && /^\/offsite\/?$/i.test(u.pathname) && u.searchParams.get('url')) {
      try { u = new URL(u.searchParams.get('url')); } catch (e) { return ''; }
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    if (/(^|\.)(pinterest\.[a-z.]+|pinimg\.com|pin\.it)$/i.test(u.hostname)) return '';
    const s = u.href;
    return s.length > 2000 ? '' : s;
  }

  // 從頁面內嵌資料找這個 pin 的 link 欄位
  function findPinLink(jsonRoots, pinId) {
    const id = String(pinId);
    for (const rootObj of jsonRoots) {
      let steps = 0;
      let hit = '';
      (function walk(v) {
        if (hit || steps++ > 200000 || !v || typeof v !== 'object') return;
        if (Array.isArray(v)) { for (const x of v) walk(x); return; }
        if (String(v.id) === id || String(v.entityId) === id || String(v.pinId) === id) {
          for (const k of ['link', 'sourceLink', 'source_link']) {
            const c = typeof v[k] === 'string' ? cleanSource(v[k]) : '';
            if (c) { hit = c; return; }
          }
        }
        for (const key of Object.keys(v)) walk(v[key]);
      })(rootObj);
      if (hit) return hit;
    }
    return '';
  }

  // ---------- 匯出清單（1.2.0：縮圖畫廊） ----------
  const SIZE_NAME = (s) => (s === 'originals' ? '原圖' : s || '');
  function two(n) { return String(n).padStart(2, '0'); }
  function fmtTime(t) {
    const d = new Date(t);
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  }
  // logs：[{ pinId, pinUrl, source, files:[{file,size,index,url,path}], at }]，新的在前
  function sortLogs(logs) { return (logs || []).slice().sort((a, b) => (b.at || 0) - (a.at || 0)); }
  const pinUrlOf = (id) => `https://www.pinterest.com/pin/${id}/`;

  // 小縮圖：同一張圖的 236x（Pinterest 縮圖一律 jpg）；影片封面直接用原網址
  function thumbUrl(url) {
    const p = parsePinimg(url);
    if (p) return 'https://i.pinimg.com/236x/' + withExt(p.path, 'jpg');
    return isPinimgUrl(url) ? String(url) : '';
  }

  // 小視窗最近清單的縮圖：新版筆數有 thumb；1.1.0 以前存的沒有，從檔名裡的 32 碼組回 236x（影片封面也是一張 pinimg 圖）
  function recentThumb(r) {
    if (!r) return '';
    if (r.thumb && /^https:\/\/i\.pinimg\.com\//.test(r.thumb)) return String(r.thumb);
    const m = /^pinterest_\d{1,30}_(?:\d{1,3}_)?([0-9a-f]{32})(?:_|\.| )/.exec(String(r.file || ''));
    if (!m) return '';
    const h = m[1];
    return `https://i.pinimg.com/236x/${h.slice(0, 2)}/${h.slice(2, 4)}/${h.slice(4, 6)}/${h}.jpg`;
  }

  // 以圖搜圖（使用者自己點才開）
  function searchLinks(url) {
    if (!isPinimgUrl(url)) return [];
    const e = encodeURIComponent(url);
    return [
      { name: 'SauceNAO', href: 'https://saucenao.com/search.php?url=' + e },
      { name: 'ascii2d', href: 'https://ascii2d.net/search/url/' + e },
      { name: 'Google Lens', href: 'https://lens.google.com/uploadbyurl?url=' + e },
    ];
  }

  // 從這個擴充存的檔名拆出 pin 編號和圖片網址（舊下載沒有紀錄時用）
  // pinterest_<pin>[_<第幾張>]_<32 碼>[_736x|_564x][_封面][ (n)].<副檔名>
  function parseSavedName(name) {
    const m = /^pinterest_(\d{1,30})_(?:(\d{1,3})_)?([0-9a-f]{32})(?:_(736x|564x))?(_封面)?(?: \(\d+\))?\.([A-Za-z0-9]{2,5})$/.exec(String(name || ''));
    if (!m) {
      const p = /^pinterest_(\d{1,30})_/.exec(String(name || ''));
      return p ? { pinId: p[1], pinUrl: pinUrlOf(p[1]), url: '' } : null;
    }
    const h = m[3];
    const cover = !!m[5];
    const url = cover ? '' : `https://i.pinimg.com/${m[4] || 'originals'}/${h.slice(0, 2)}/${h.slice(2, 4)}/${h.slice(4, 6)}/${h}.${m[6].toLowerCase()}`;
    return { pinId: m[1], pinUrl: pinUrlOf(m[1]), index: m[2] ? +m[2] : 0, size: m[4] || 'originals', url };
  }

  // 資料夾裡有、但清單裡沒有的舊檔（names：檔名清單，來自 Chrome 下載紀錄和舊版紀錄）
  function oldItems(names, logs) {
    const known = new Set();
    for (const l of logs || []) for (const f of l.files || []) known.add(f.file);
    const seen = new Set();
    const out = [];
    for (const n of names || []) {
      if (!n || known.has(n) || seen.has(n)) continue;
      const p = parseSavedName(n);
      if (!p) continue;
      seen.add(n);
      out.push(Object.assign({ file: n }, p));
    }
    return out;
  }

  function csvCell(v) {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // 避免 Excel 把網頁來的字當公式
    return '"' + s.replace(/"/g, '""') + '"';
  }
  // 檔名格：知道本機完整路徑就做成 Excel 的 HYPERLINK（點了開那個檔）
  function fileCell(f) {
    const path = String(f.path || '');
    if (/^[A-Za-z]:\\[^"\r\n]{1,240}$/.test(path) && /^[^"\r\n]+$/.test(f.file || '')) {
      return '"' + `=HYPERLINK("${path}","${f.file}")`.replace(/"/g, '""') + '"';
    }
    return csvCell(f.file);
  }
  // 一張圖一列（每列都能點開檔案、看到圖片網址）
  function toCsv(logs) {
    const head = ['時間', 'pin 編號', 'pin 網址', '原出處', '第幾張', '檔名', '尺寸', '圖片網址'].map(csvCell).join(',');
    const rows = [head];
    for (const l of sortLogs(logs)) {
      const fs = (l.files || []).length ? l.files : [{}];
      fs.forEach((f, i) => {
        rows.push([csvCell(fmtTime(l.at)), csvCell(l.pinId), csvCell(l.pinUrl), csvCell(l.source || ''),
          csvCell(fs.length > 1 ? (f.index || i + 1) : ''), f.file ? fileCell(f) : csvCell(''), csvCell(SIZE_NAME(f.size)), csvCell(f.url || '')].join(','));
      });
    }
    return '﻿' + rows.join('\r\n') + '\r\n';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const safeHref = (u) => (/^https?:\/\//i.test(u || '') ? esc(u) : '');
  const fileHref = (name) => esc(encodeURIComponent(String(name || '')).replace(/%2F/gi, '_'));
  const findHtml = (url) => {
    const ls = searchLinks(url);
    if (!ls.length) return '';
    return '找原圖：' + ls.map((l) => `<a data-e="${esc(l.name)}" href="${esc(l.href)}" target="_blank" rel="noopener noreferrer">${esc(l.name)}</a>`).join('');
  };

  function cardHtml(l) {
    const fs = (l.files || []).filter((f) => f.file);
    if (!fs.length) return '';
    const f0 = fs[0];
    const strip = fs.length > 1 ? `<div class="strip">${fs.map((f, i) => {
      const ls = searchLinks(f.url);
      return `<button type="button" class="${i ? '' : 'on'}" data-file="${fileHref(f.file)}" data-remote="${safeHref(f.url)}" data-size="${esc(SIZE_NAME(f.size))}" data-pos="${i + 1}/${fs.length}"` +
        ls.map((x) => ` data-${x.name === 'SauceNAO' ? 'sauce' : x.name === 'ascii2d' ? 'ascii' : 'lens'}="${esc(x.href)}"`).join('') +
        ` title="第 ${i + 1} 張：${esc(f.file)}"><img src="${fileHref(f.file)}" data-remote="${safeHref(thumbUrl(f.url))}" alt="" loading="lazy"></button>`;
    }).join('')}</div>` : '';
    return `<div class="card">
<a class="main" href="${fileHref(f0.file)}" target="_blank" title="開原檔：${esc(f0.file)}"><img src="${fileHref(f0.file)}" data-remote="${safeHref(f0.url)}" alt="" loading="lazy"></a>
${strip}<div class="meta">${esc(fmtTime(l.at))}<span class="pos">${fs.length > 1 ? ` · 1/${fs.length}` : ''}</span> · <span class="sz">${esc(SIZE_NAME(f0.size))}</span></div>
<div class="acts"><a class="btn" href="${safeHref(l.pinUrl)}" target="_blank" rel="noopener noreferrer">Pinterest 原 pin</a>${l.source ? `<a class="btn src" href="${safeHref(l.source)}" target="_blank" rel="noopener noreferrer" title="${esc(l.source)}">原出處</a>` : ''}</div>
<div class="find">${findHtml(f0.url)}</div>
</div>`;
  }

  function oldHtml(old) {
    if (old === null || old === undefined) return `<h2>舊下載（沒有紀錄）</h2><p class="note">讀不到資料夾裡的舊檔：擴充不能直接看資料夾，只能從 Chrome 的下載紀錄和自己的舊紀錄找，這兩個都沒有資料。</p>`;
    if (!old.length) return '';
    return `<h2>舊下載（沒有紀錄）</h2>
<p class="note">共 ${old.length} 張。這些是記原出處之前下載的，只知道 pin 編號；點縮圖開 Pinterest 的 pin 頁。</p>
<div class="grid old">${old.map((o) => `<div class="card"><a class="main" href="${safeHref(o.pinUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(o.file)}"><img src="${fileHref(o.file)}" data-remote="${safeHref(o.url)}" alt="" loading="lazy"></a>${o.url ? `<div class="find">${findHtml(o.url)}</div>` : ''}</div>`).join('\n')}</div>`;
  }

  const PAGE_JS = `(function(){
function fall(img){if(!img.dataset.remote||img.dataset.fell)return;img.dataset.fell='1';img.src=img.dataset.remote;}
document.querySelectorAll('img[data-remote]').forEach(function(img){img.addEventListener('error',function(){fall(img);});if(img.complete&&img.naturalWidth===0)fall(img);});
document.querySelectorAll('.strip button').forEach(function(b){b.addEventListener('click',function(){
var c=b.closest('.card'),m=c.querySelector('.main'),mi=m.querySelector('img');
c.querySelectorAll('.strip button').forEach(function(x){x.classList.toggle('on',x===b);});
m.href=b.dataset.file;mi.dataset.fell='';mi.dataset.remote=b.dataset.remote||'';mi.src=b.dataset.file;
c.querySelector('.sz').textContent=b.dataset.size;c.querySelector('.pos').textContent=' · '+b.dataset.pos;
var f=c.querySelector('.find');f.querySelectorAll('a').forEach(function(a){var k=a.dataset.e==='SauceNAO'?'sauce':a.dataset.e==='ascii2d'?'ascii':'lens';if(b.dataset[k])a.href=b.dataset[k];});
});});})();`;

  function toHtml(logs, now, old) {
    const list = sortLogs(logs).filter((l) => (l.files || []).some((f) => f.file));
    const withSrc = list.filter((l) => l.source).length;
    const nImg = list.reduce((n, l) => n + (l.files || []).length, 0);
    return `<!doctype html>
<html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pinterest 原出處清單</title>
<style>
:root{--bg:#f7f7f5;--card:#fff;--line:#dcdcd8;--text:#222;--muted:#767676;--accent:#b0262b;--link:#1f4e79}
*{box-sizing:border-box}
body{margin:0;padding:16px;background:var(--bg);color:var(--text);font:14px/1.5 "Microsoft JhengHei","Noto Sans TC",sans-serif}
h1{font-size:18px;margin:0 0 2px}h2{font-size:16px;margin:28px 0 4px}
.note{margin:0 0 12px;color:var(--muted);font-size:13px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:4px;overflow:hidden;display:flex;flex-direction:column}
.main{display:block;background:#efefec}
.main img{display:block;width:100%;height:240px;object-fit:contain}
.strip{display:flex;gap:4px;padding:6px 8px 0;overflow-x:auto}
.strip button{flex:none;width:40px;height:40px;padding:0;border:1px solid var(--line);border-radius:3px;background:#efefec;cursor:pointer}
.strip button.on{border:2px solid var(--accent)}
.strip img{display:block;width:100%;height:100%;object-fit:cover}
.meta{padding:6px 8px 0;color:var(--muted);font-size:12px}
.acts{display:flex;flex-wrap:wrap;gap:6px;padding:6px 8px 0}
.btn{display:inline-block;padding:2px 8px;border:1px solid #c4c4bf;border-radius:3px;background:#fff;color:var(--text);text-decoration:none;font-size:12px}
.btn:hover{background:#f0f0ec}.btn.src{border-color:var(--accent);color:var(--accent)}
.find{padding:6px 8px 8px;color:var(--muted);font-size:12px}
.find a{display:inline-block;white-space:nowrap;color:var(--link);margin-right:8px;text-decoration:none}.find a:hover{text-decoration:underline}
.old{grid-template-columns:repeat(auto-fill,minmax(130px,1fr))}
.old .main img{height:130px;object-fit:cover}
.old .find{padding:4px 6px 6px;font-size:11px}
.card.has-src{border:2px solid var(--accent)}
.others{margin:12px 0 0;padding-left:20px;color:var(--muted);font-size:12px}.others a{color:var(--link)}
</style></head><body>
<h1>Pinterest 原出處清單</h1>
<p class="note">匯出時間 ${esc(fmtTime(now || Date.now()))}。共 ${list.length} 個 pin、${nImg} 張，${withSrc} 個有原出處。點圖開原檔；沒有原出處的，可以按「找原圖」用以圖搜圖找作者。</p>
<div class="grid">
${list.map(cardHtml).join('\n')}
</div>
${oldHtml(old)}
<script>${PAGE_JS}</script>
</body></html>
`;
  }
  const EXPORT_BASE = '原出處清單';
  function exportName(ext) { return `${EXPORT_BASE}.${ext}`; }

  const api = { cleanSource, findPinLink, toCsv, toHtml, exportName, fmtTime, thumbUrl, recentThumb, searchLinks, parseSavedName, oldItems, parsePinimg, isPinimgUrl, srcsetUrls, candidates, pickUrl, isPinId, pinIdFromHref, fileName, imageKey, isAvatarSize, plan, summary, findPinMedia };
  root.PDL = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
