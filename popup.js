// 工具列小視窗：開關、最近 10 筆（縮圖）、匯出原出處清單、清除紀錄（只清紀錄，不刪檔案）
const $ = (id) => document.getElementById(id);

function fmt(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function render() {
  const { enabled = true, recent = [], total = 0 } = await chrome.storage.local.get(['enabled', 'recent', 'total']);
  $('enabled').checked = enabled;
  $('total').textContent = String(total);
  const box = $('recent');
  box.textContent = '';
  for (const r of recent) {
    const a = document.createElement('a');
    const pinUrl = r.pinUrl || `https://www.pinterest.com/pin/${r.pinId}/`;
    a.title = r.file + (r.count > 1 ? `（這次共 ${r.count} 張）` : '') + (r.failed ? '（下載中斷，可再按一次）' : '');
    if (r.failed) a.className = 'bad';
    // 縮圖直接用 pinimg 的 236x 網址，不另外下載；1.1.0 存的筆數沒記縮圖，從檔名組回來
    const noimg = () => {
      const d = document.createElement('div');
      d.className = 'noimg';
      d.textContent = r.pinId;
      return d;
    };
    const thumb = PDL.recentThumb(r);
    if (thumb) {
      const img = document.createElement('img');
      img.alt = '';
      img.addEventListener('error', () => img.replaceWith(noimg()), { once: true });
      img.src = thumb;
      a.appendChild(img);
    } else {
      a.appendChild(noimg());
    }
    a.appendChild(document.createTextNode(fmt(r.at) + (r.count > 1 ? ` ×${r.count}` : '')));
    a.addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: pinUrl }); });
    box.appendChild(a);
  }
  $('empty').style.display = recent.length ? 'none' : '';
  const logs = await getLogs();
  $('srcCount').textContent = String(logs.length);
  $('srcHas').textContent = String(logs.filter((l) => l.source).length);
}

async function getLogs() {
  const all = await chrome.storage.local.get(null);
  return Object.keys(all).filter((k) => k.startsWith('src:')).map((k) => all[k]);
}

// 資料夾裡有哪些這個擴充存的圖：擴充不能直接看資料夾，只能用 Chrome 下載紀錄＋自己的舊紀錄拼出來
async function knownFiles() {
  const names = new Map(); // 檔名 → 完整路徑（不知道就空白）
  let ok = false;
  try {
    const items = await chrome.downloads.search({ filenameRegex: 'Pinterest備份[\\\\/]pinterest_\\d+_', exists: true, state: 'complete', limit: 0 });
    ok = true;
    for (const it of items) { const n = it.filename.split(/[\\/]/).pop(); if (n) names.set(n, it.filename); }
  } catch (e) { /* 讀不到下載紀錄 */ }
  const all = await chrome.storage.local.get(null);
  for (const k of Object.keys(all)) {
    if (!k.startsWith('pin:')) continue;
    const r = all[k];
    if (r && r.file && !names.has(r.file)) names.set(r.file, '');
    if (r && r.files) for (const f of Object.values(r.files)) if (f && f.file && !names.has(f.file)) names.set(f.file, '');
  }
  return { names, ok };
}

// 匯出：原出處清單.html（縮圖畫廊）＋原出處清單.csv，存到 下載\Pinterest備份\，每次覆蓋同一個檔
$('export').addEventListener('click', async () => {
  const logs = await getLogs();
  const { names, ok } = await knownFiles();
  if (!logs.length && !names.size) { $('msg').textContent = '還沒有紀錄可以匯出'; return; }
  // 舊版紀錄沒有完整路徑：從下載紀錄補上，CSV 的檔名才能做成可點的連結
  for (const l of logs) for (const f of l.files || []) if (!f.path && names.get(f.file)) f.path = names.get(f.file);
  const old = names.size || ok ? PDL.oldItems([...names.keys()].sort().reverse(), logs) : null;
  const now = Date.now();
  const save = async (text, type, ext) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    try {
      await chrome.downloads.download({ url, filename: `Pinterest備份/${PDL.exportName(ext)}`, conflictAction: 'overwrite', saveAs: false });
    } finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
  };
  try {
    await save(PDL.toHtml(logs, now, names.size ? old : null), 'text/html;charset=utf-8', 'html');
    await save(PDL.toCsv(logs), 'text/csv;charset=utf-8', 'csv');
    $('msg').textContent = `已匯出 ${logs.length} 個 pin` + (old && old.length ? `＋${old.length} 張舊下載` : '') + '（原出處清單.html／.csv）';
  } catch (e) {
    $('msg').textContent = '匯出失敗：' + String((e && e.message) || e).slice(0, 60);
  }
});

// 新版：開關、目前版本、查到的新版或上次查不到的原因
async function renderUpdate() {
  const U = PDLUpdate;
  const got = await chrome.storage.local.get([U.STATE_KEY, U.ENABLED_KEY]);
  const state = got[U.STATE_KEY] || {};
  const current = chrome.runtime.getManifest().version;
  const enabled = got[U.ENABLED_KEY] !== false;
  $('updateEnabled').checked = enabled;
  $('updateNow').disabled = !enabled || U.isPending(state);
  const next = enabled ? U.newerRelease(state, current) : null;
  const note = $('updateNote');
  note.hidden = !next;
  note.textContent = '';
  if (next) {
    const a = document.createElement('a');
    a.href = next.url;
    a.textContent = '開啟下載頁';
    a.addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: next.url }); });
    note.append(`有新版 ${next.version}：`, a);
  }
  let info = `目前版本 ${current}。`;
  if (!enabled) info += '已關閉查新版。';
  else if (U.isPending(state)) info += '正在查…';
  else if (state.lastCheck && !next) {
    if (state.lastError) info += `上次查不到：${state.lastError}`;
    else if (state.latestTag) info += '已經是最新版。';
  }
  $('updateInfo').textContent = info;
}

// 背景查完時跟著更新
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (PDLUpdate.STATE_KEY in changes || PDLUpdate.ENABLED_KEY in changes)) renderUpdate();
});

$('updateEnabled').addEventListener('change', async (e) => {
  await chrome.storage.local.set({ [PDLUpdate.ENABLED_KEY]: e.target.checked });
  renderUpdate();
});

$('updateNow').addEventListener('click', async () => {
  const b = $('updateNow');
  b.disabled = true;
  b.textContent = '查詢中…';
  try { await PDLUpdate.checkNow({ storage: chrome.storage.local }); } finally {
    b.textContent = '現在檢查';
    renderUpdate();
  }
});

$('enabled').addEventListener('change', async (e) => {
  await chrome.storage.local.set({ enabled: e.target.checked });
  $('msg').textContent = e.target.checked ? '已開啟' : '已暫停';
});

$('clear').addEventListener('click', async () => {
  if (!confirm('清除「已存過」的紀錄？\n清掉後同一張 pin 再按會重新下載。已下載的檔案不會被刪，原出處清單也會保留。')) return;
  const r = await chrome.runtime.sendMessage({ type: 'pdl-clear' });
  $('msg').textContent = `已清除 ${r && r.cleared != null ? r.cleared : 0} 筆紀錄`;
  render();
});

render();
renderUpdate();
