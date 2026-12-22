// 背景程式：收到頁面「使用者按了愛心／儲存」→ 每張圖先確認原圖在不在 → 一張一張下載 → 記下存過哪些。
// 只連 i.pinimg.com（另外每天最多一次問 api.github.com 有沒有新版）；不讀 cookie、不呼叫 Pinterest API、不上傳任何東西。
importScripts('lib.js', 'update.js');

const SUBDIR = 'Pinterest備份';
const RECENT_MAX = 10;
const MAX_IMAGES = 30;
const HEAD_TIMEOUT_MS = 10000;
const DL_WAIT_MS = 60000;         // 一張最多等它下載完 60 秒，再開始下一張
const GAP_MIN_MS = 500;           // 張和張之間隔 0.5～1 秒
const GAP_MAX_MS = 1000;
const FROM_PINTEREST = /^https:\/\/([a-z0-9-]+\.)*pinterest\.com\//i;

const getL = (k) => chrome.storage.local.get(k);
const setL = (o) => chrome.storage.local.set(o);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 一次只處理一件，避免兩個 pin 同時下載、同時改紀錄
let chain = Promise.resolve();
const serial = (fn) => (...a) => { const p = chain.then(() => fn(...a)); chain = p.catch(() => {}); return p; };

async function head(url) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), HEAD_TIMEOUT_MS);
  try {
    const r = await fetch(url, { method: 'HEAD', credentials: 'omit', cache: 'no-store', signal: ac.signal });
    return { ok: r.ok, status: r.status, type: r.headers.get('content-type') || '' };
  } finally { clearTimeout(t); }
}

// 等某個下載結束：回 'complete'、'interrupted' 或 'timeout'
function waitDownload(id, ms) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (s) => { if (done) return; done = true; chrome.downloads.onChanged.removeListener(onCh); clearTimeout(t); resolve(s); };
    const onCh = (d) => { if (d.id === id && d.state && (d.state.current === 'complete' || d.state.current === 'interrupted')) finish(d.state.current); };
    const t = setTimeout(() => finish('timeout'), ms);
    chrome.downloads.onChanged.addListener(onCh);
    chrome.downloads.search({ id }).then(([it]) => { if (it && (it.state === 'complete' || it.state === 'interrupted')) finish(it.state); }, () => {});
  });
}

// 原出處清單：每個 pin 一筆 src:<pin編號>，清除「已存紀錄」時不會一起清掉
async function updateLog(pinId, source, addFiles, removeFile) {
  const k = 'src:' + pinId;
  const old = (await getL(k))[k];
  if (!old && !(addFiles && addFiles.length)) return;
  const log = old || { pinId, pinUrl: `https://www.pinterest.com/pin/${pinId}/`, source: '', files: [], at: 0 };
  if (source && !log.source) log.source = source;
  if (addFiles && addFiles.length) {
    for (const f of addFiles) { log.files = log.files.filter((x) => x.file !== f.file); log.files.push(f); }
    log.files.sort((a, b) => (a.index || 0) - (b.index || 0));
    log.at = Date.now();
  }
  if (removeFile) log.files = log.files.filter((x) => x.file !== removeFile);
  if (!log.files.length) await chrome.storage.local.remove(k); else await setL({ [k]: log });
}

async function addRecent(entry, n) {
  const { recent = [], total = 0 } = await getL(['recent', 'total']);
  await setL({ recent: [entry].concat(recent.filter((r) => r.pinId !== entry.pinId)).slice(0, RECENT_MAX), total: total + n });
}

const handleSave = serial(async (msg, sender) => {
  if (!sender || !sender.tab || !FROM_PINTEREST.test(sender.url || '')) return { status: 'fail', text: '沒存到：不是從 Pinterest 頁面來的' };
  const { enabled = true } = await getL('enabled');
  if (!enabled) return { status: 'off' };
  const pinId = String(msg.pinId || '');
  if (!PDL.isPinId(pinId)) return { status: 'fail', text: '沒存到：找不到 pin 編號' };
  const key = 'pin:' + pinId;
  let rec = (await getL(key))[key];
  // 背景服務重新啟動時可能漏掉完成事件。再次操作時只核對這個 pin。
  for (const file of Object.values(rec?.files || {})) {
    if (file.downloadId == null) continue;
    const [item] = await chrome.downloads.search({ id: file.downloadId }).catch(() => []);
    if (item && ['complete', 'interrupted'].includes(item.state)) {
      await finishLate({ id: file.downloadId, state: { current: item.state } });
    }
  }
  rec = (await getL(key))[key];
  // 舊版（1.0.0）紀錄沒有 files，一律當整個存過
  const source = typeof msg.source === 'string' ? PDL.cleanSource(msg.source) : '';
  if (rec && (!rec.files || rec.complete)) {
    if (source) await updateLog(pinId, source); // 之前沒拿到原出處，這次拿到就補上
    return { status: 'dup', text: '已經存過' };
  }
  const images = (Array.isArray(msg.images) ? msg.images : []).slice(0, MAX_IMAGES)
    .filter((im) => im && PDL.isPinimgUrl(im.imgUrl))
    .map((im) => ({ imgUrl: String(im.imgUrl), srcset: typeof im.srcset === 'string' ? im.srcset.slice(0, 4000) : '' }));
  const complete = msg.complete !== false;
  const p = PDL.plan(images, complete, rec);
  if (!p.found) return { status: 'fail', text: '沒存到：找不到圖片網址' };
  const isVideo = !!msg.isVideo;
  const res = { saved: [], failed: 0, already: p.already, found: p.found, multi: p.multi, complete, cover: isVideo };
  const files = Object.assign({}, rec && rec.files);
  const save = (extra) => setL(Object.assign({ [key]: { pinId, files, complete: false, found: p.found, at: Date.now() } }, extra || {}));
  let first = ''; let firstUrl = '';
  const got = [];
  for (let n = 0; n < p.todo.length; n++) {
    const it = p.todo[n];
    if (n > 0) await sleep(GAP_MIN_MS + Math.random() * (GAP_MAX_MS - GAP_MIN_MS));
    const cands = PDL.candidates(it.imgUrl, it.srcset, { gif: !!msg.isGif && !p.multi });
    const picked = cands.length ? await PDL.pickUrl(cands, head) : null;
    if (!picked) { res.failed++; continue; }
    const name = PDL.fileName(pinId, picked.url, { size: picked.size, cover: isVideo, index: it.index });
    let id;
    try {
      id = await chrome.downloads.download({ url: picked.url, filename: `${SUBDIR}/${name}`, conflictAction: 'uniquify', saveAs: false });
    } catch (e) { res.failed++; res.reason = '開始下載失敗'; continue; }
    files[it.key] = { file: name, size: picked.size, downloadId: id };
    await save({ ['dl:' + id]: { pinId, key: it.key, tracked: true, source, index: it.index, url: picked.url, cover: isVideo } });
    const st = await waitDownload(id, DL_WAIT_MS);
    if (st === 'interrupted') {
      delete files[it.key];
      res.failed++;
      res.reason = '下載中斷，再按一次可以重抓';
      await chrome.storage.local.remove('dl:' + id);
      await save();
      continue;
    }
    // 記實際存成的檔名和完整路徑（同名時 Chrome 會自動加 (1)），匯出時用
    let saved = name; let path = '';
    if (st === 'complete') {
      await chrome.storage.local.remove('dl:' + id);
      try {
        const [item] = await chrome.downloads.search({ id });
        if (item && item.filename) { path = item.filename; saved = item.filename.split(/[\\/]/).pop() || name; }
      } catch (e) { /* 拿不到就用原本的檔名 */ }
      files[it.key] = { file: saved, size: picked.size };
    }
    // 逾時只保留待核對的編號，直到確認完成才計數和匯出。
    if (st === 'timeout') continue;
    res.saved.push(picked.size);
    got.push({ file: saved, size: picked.size, index: it.index, url: picked.url, path });
    if (!first) { first = saved; firstUrl = picked.url; }
  }
  const pending = Object.values(files).filter(f => f.downloadId != null).length;
  const allDone = !pending && complete && Object.keys(files).length >= p.found && res.failed === 0 &&
    p.todo.every((it) => files[it.key]);
  await setL({ [key]: { pinId, files, complete: allDone, found: p.found, at: Date.now() } });
  if (got.length || source) await updateLog(pinId, source, got);
  if (res.saved.length) await addRecent({ pinId, pinUrl: `https://www.pinterest.com/pin/${pinId}/`, file: first, thumb: PDL.thumbUrl(firstUrl), count: res.saved.length, size: res.saved[0], cover: isVideo, at: Date.now() }, res.saved.length);
  else if (!Object.keys(files).length) await chrome.storage.local.remove(key);
  if (pending) return {status: 'pending', text: '仍有 ' + pending + ' 張等待下載結果，完成後才計入已存紀錄' + (res.failed ? '，另有 ' + res.failed + ' 張失敗' : '')};
  const text = PDL.summary(res);
  return { status: res.saved.length ? 'saved' : (res.failed ? 'fail' : 'dup'), text };
});

// 延遲事件與一般儲存共用佇列。只有相同下載編號可以更新該筆圖片。
async function finishLate(d) {
  if (!['interrupted', 'complete'].includes(d.state?.current)) return;
  const dk = 'dl:' + d.id;
  const v = (await getL(dk))[dk];
  if (!v) return;
  const pinId = typeof v === 'string' ? v : v.pinId;
  const key = 'pin:' + pinId;
  const rec = (await getL(key))[key];
  const file = rec?.files?.[v.key];
  const forget = () => chrome.storage.local.remove(dk);
  if (!rec || (v.tracked && file?.downloadId !== d.id) ||
      (file?.downloadId != null && file.downloadId !== d.id)) return forget();
  if (!v.tracked) {
    // 舊版逾時先計入已存，只有中斷才須扣回。
    if (d.state.current === 'complete' || (v.key && !file) || (!v.key && rec.files)) return forget();
    if (file) await updateLog(pinId, '', null, file.file);
    const { recent = [], total = 0 } = await getL(['recent', 'total']);
    await setL({ recent: recent.map(r => r.pinId === pinId ? {...r, failed:true} : r), total: Math.max(0, total - 1) });
  }
  if (d.state.current === 'complete') {
    const [info] = await chrome.downloads.search({id:d.id}).catch(()=>[]);
    const path = info?.filename || d.filename?.current;
    if (!path) return;
    const saved = path.split(/[\\/]/).pop();
    const srcKey = 'src:' + pinId;
    const state = await getL([srcKey, 'recent', 'total']);
    const log = state[srcKey] || { pinId, pinUrl:'https://www.pinterest.com/pin/'+pinId+'/', files:[] };
    if (!log.source) log.source = v.source || '';
    log.files = log.files.filter(f=>f.file !== saved);
    log.files.push({file:saved, size:file.size, index:v.index, url:v.url, path});
    log.files.sort((a,b)=>(a.index||0)-(b.index||0));
    log.at = Date.now();
    rec.files[v.key] = {file:saved, size:file.size};
    const entry = {pinId, pinUrl:log.pinUrl, file:saved, thumb:PDL.thumbUrl(v.url), count:1, size:file.size, cover:v.cover, at:log.at};
    const recent = [entry,...(state.recent || []).filter(r=>r.pinId!==pinId)].slice(0,RECENT_MAX);
    await setL({[key]:rec,[srcKey]:log,recent,total:(state.total||0)+1});
  } else if (rec.files && v.key) {
    delete rec.files[v.key];
    rec.complete = false;
    if (Object.keys(rec.files).length) await setL({[key]:rec}); else await chrome.storage.local.remove(key);
  } else await chrome.storage.local.remove(key);
  await forget();
}
chrome.downloads.onChanged.addListener(serial(finishLate));

const clearAll = serial(async () => {
  const all = await getL(null);
  const keys = Object.keys(all).filter((k) => /^(pin|dl):/.test(k));
  await chrome.storage.local.remove(keys.concat(['recent', 'total']));
  return { cleared: keys.filter((k) => k.startsWith('pin:')).length };
});

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.type === 'pdl-save') { handleSave(msg, sender).then(send, (e) => send({ status: 'fail', text: '沒存到：' + String(e).slice(0, 80) })); return true; }
  // 只有擴充自己的頁面（工具列小視窗）可以清紀錄
  if (msg.type === 'pdl-clear' && sender && sender.id === chrome.runtime.id && String(sender.url || '').startsWith(chrome.runtime.getURL(''))) { clearAll().then(send); return true; }
  return false;
});

// ── 查新版：背景啟動時每天最多查一次 GitHub，有新版就在圖示加「新」──
async function refreshBadge() {
  const U = PDLUpdate;
  const got = await chrome.storage.local.get([U.STATE_KEY, U.ENABLED_KEY]);
  const next = got[U.ENABLED_KEY] === false ? null
    : U.newerRelease(got[U.STATE_KEY], chrome.runtime.getManifest().version);
  await chrome.action.setBadgeText({ text: next ? '新' : '' });
  if (next) await chrome.action.setBadgeBackgroundColor({ color: '#b3261e' });
  await chrome.action.setTitle({ title: next ? `Pinterest 原圖下載（有新版 ${next.version}）` : 'Pinterest 原圖下載' });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (PDLUpdate.STATE_KEY in changes || PDLUpdate.ENABLED_KEY in changes)) refreshBadge().catch(() => {});
});
// 瀏覽器開啟時叫醒背景，才查得到；要做的事在下面兩行，每次背景啟動都會跑
chrome.runtime.onStartup.addListener(() => {});

refreshBadge().catch(() => {});
PDLUpdate.maybeCheck({ storage: chrome.storage.local }).catch(() => {});
