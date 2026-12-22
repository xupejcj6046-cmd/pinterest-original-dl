// 擴充實測：無頭 Chrome 載入擴充，www.pinterest.com、jp.pinterest.com、i.pinimg.com 全部指到本機假伺服器。
// 不連真的 Pinterest；下載存到暫存資料夾，不碰你真實的下載資料夾。
// 用法：node 測試/實測.js
const PW = process.env.PW_CORE || 'playwright-core'; // npm install 之後直接用；也可用環境變數 PW_CORE 指到 playwright-core 的資料夾
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');
const { chromium } = require(PW);

const root = path.join(__dirname, '..');
const stamp = Date.now();
const ext = path.join(os.tmpdir(), 'pdl-ext-' + stamp);
const profile = path.join(os.tmpdir(), 'pdl-profile-' + stamp);
const DL = path.join(os.tmpdir(), 'pdl-dl-' + stamp);
const OUT = path.join(DL, 'Pinterest備份');
fs.mkdirSync(ext, { recursive: true });
for (const f of fs.readdirSync(root)) if (/\.(js|json|html|png)$/.test(f)) fs.copyFileSync(path.join(root, f), path.join(ext, f));
fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: DL, prompt_for_download: false, directory_upgrade: true } }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, pass, detail) => { results.push(pass); console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? ' | ' + detail : '')); };

// ---------- 假圖庫 ----------
const hx = (c) => c.repeat(32).slice(0, 32);
const H = { p111: hx('1'), p555: hx('5'), p556: hx('6a'), p600: hx('60'), p666: hx('7'), p444: hx('4'), p2a: hx('2a'), p2b: hx('2b'), p2c: hx('2c'), p333: hx('3'), p777: hx('77'), p888: hx('8'), p999: hx('9'), p1000: hx('10'), p1100: hx('b1'),
  m1a: hx('c1'), m1b: hx('c2'), m1c: hx('c3'), m3a: hx('d1'), m3b: hx('d2'), m3c: hx('d3'), m4a: hx('e1'), m4b: hx('e2'), m4c: hx('e3'), old: hx('f5') };
const dir = (h) => `${h.slice(0, 2)}/${h.slice(2, 4)}/${h.slice(4, 6)}/${h}`;
const PNG = fs.readFileSync(path.join(root, 'icon128.png'));
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
// 假圖：每張圖依 32 碼代號產生不同顏色的真圖片（PNG 內容；瀏覽器會自己認格式），截圖才看得出是哪張
const zlib = require('zlib');
const imgCache = new Map();
function crc32(b) { let c; const t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); }
function fakeImg(seedPath) {
  const m = /([0-9a-f]{32})/.exec(seedPath || '');
  const seed = m ? m[1] : 'ffffff';
  if (imgCache.has(seed)) return imgCache.get(seed);
  const W = 180; const Hh = 240;
  const r0 = parseInt(seed.slice(0, 2), 16); const g0 = parseInt(seed.slice(2, 4), 16); const b0 = parseInt(seed.slice(4, 6), 16);
  const hue = (parseInt(seed.slice(0, 6), 16) * 37) % 360;
  const col = (h, l) => { const a = l * 0.5; const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return [f(0), f(8), f(4)]; };
  const px = Buffer.alloc(Hh * (W * 3 + 1));
  for (let y = 0; y < Hh; y++) {
    px[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const band = Math.abs(((x + y + (r0 ^ g0 ^ b0)) % 80) - 40) < 8;
      const [r, g, b] = col(hue, band ? 0.85 : 0.45 + 0.3 * (y / Hh));
      const o = y * (W * 3 + 1) + 1 + x * 3; px[o] = r; px[o + 1] = g; px[o + 2] = b;
    }
  }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(Hh, 4); ih[8] = 8; ih[9] = 2;
  const out = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(px)), chunk('IEND', Buffer.alloc(0))]);
  imgCache.set(seed, out);
  return out;
}
const JPG = null; // 用 fakeImg 依路徑產生
const store = new Map(); // 路徑 → { type, body, broken }
const put = (p, type, body, extra) => store.set('/' + p, Object.assign({ type, body: body || fakeImg(p) }, extra || {}));
put(`originals/${dir(H.p111)}.png`, 'image/png', null);          // 縮圖 jpg、原圖其實是 png
put(`736x/${dir(H.p555)}.jpg`, 'image/jpeg', JPG);              // 沒有原圖，只有 736x
put(`564x/${dir(H.p555)}.jpg`, 'image/jpeg', JPG);
put(`originals/${dir(H.p600)}.jpg`, 'image/jpeg', JPG);         // GIF pin：jpg、gif 都有，要拿 gif
put(`originals/${dir(H.p600)}.gif`, 'image/gif', GIF);
put(`videos/thumbnails/originals/${dir(H.p666)}.0000000.jpg`, 'image/jpeg', JPG);
put(`originals/${dir(H.m1a)}.jpg`, 'image/jpeg', JPG);                // 多張 1200：第 1 張原圖、第 2 張只有 736x、第 3 張原圖是 png
put(`736x/${dir(H.m1b)}.jpg`, 'image/jpeg', JPG);
put(`originals/${dir(H.m1c)}.png`, 'image/png', null);
for (const k of ['p444', 'p2a', 'p2b', 'p2c', 'p333', 'p777', 'p888', 'p1000', 'p1100', 'm3a', 'm3b', 'm3c', 'm4a', 'm4c', 'old']) put(`originals/${dir(H[k])}.jpg`, 'image/jpeg', JPG);
put(`originals/${dir(H.p999)}.jpg`, 'image/jpeg', JPG, { broken: true }); // 下載到一半斷線

const thumb = (h, ext) => `https://i.pinimg.com/236x/${dir(h)}.${ext || 'jpg'}`;
function card(id, h, extra) {
  return `<div data-test-id="pinWrapper" class="card" id="c${id}"><a href="/pin/${id}/"><img alt="" src="${thumb(h)}" srcset="${thumb(h)} 1x, https://i.pinimg.com/474x/${dir(h)}.jpg 2x"></a>${extra || ''}
  <div class="bar"><button class="board" aria-label="選看板">動漫 ▾</button><div role="button" tabindex="0" class="save">儲存</div></div></div>`;
}
const STYLE = `<style>body{font:14px sans-serif;margin:0}.card{display:inline-block;width:240px;margin:6px;vertical-align:top}.card img{width:236px;height:150px;display:block}
#picker{position:fixed;left:500px;top:100px;background:#fff;border:1px solid #999;padding:8px;display:none}</style>`;
function multiPage() {
  const slots = (hs) => hs.map((h) => ({ images: { '236x': { url: thumb(h) }, '474x': { url: `https://i.pinimg.com/474x/${dir(h)}.jpg` } } }));
  const data = { props: { initialReduxState: { pins: {
    1200: { id: '1200', link: 'https://www.pixiv.net/artworks/1200', images: { '236x': { url: thumb(H.m1a) } }, carousel_data: { carousel_slots: slots([H.m1a, H.m1b, H.m1c]) } },
    1400: { id: '1400', link: 'https://www.pinterest.com/offsite/?token=t&url=https%3A%2F%2Fx.com%2Fartist%2Fstatus%2F1400', images: { '236x': { url: thumb(H.m4a) } }, carousel_data: { carousel_slots: slots([H.m4a, H.m4b, H.m4c]) } },
  } } } };
  return `<!doctype html><html><head><meta charset="utf-8"><title>假 Pinterest 多張</title>${STYLE}</head><body>
  <div id="grid">${card(1200, H.m1a)}${card(1300, H.m3a, '<div data-test-id="carousel-indicator">1/3</div>')}${card(1400, H.m4a)}</div>
  <script id="__PWS_DATA__" type="application/json">${JSON.stringify(data)}</script></body></html>`;
}
function gridPage(host) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>假 Pinterest</title>${STYLE}</head><body>
  <div id="grid">${card(111, H.p111)}${card(555, H.p555)}${card(556, H.p556)}
  ${card(600, H.p600, '<div data-test-id="PinTypeIdentifier">GIF</div>')}
  ${card(666, H.p666, `<video muted poster="https://i.pinimg.com/videos/thumbnails/originals/${dir(H.p666)}.0000000.jpg" style="width:236px;height:60px"></video>`)}
  ${card(444, H.p444)}${card(999, H.p999)}${card(1000, H.p1000)}${card(1100, H.p1100)}${host.startsWith('jp.') ? card(888, H.p888) : ''}</div>
  <div class="settings"><button id="settingsSave">儲存</button></div>
  <div role="dialog" id="picker"><div data-test-id="board-row"><span>看板 A</span> <div role="button" tabindex="0" id="pickSave">儲存</div></div></div>
  <div id="picker2" style="position:fixed;left:800px;top:100px;background:#fff;border:1px solid #999;padding:8px;display:none"><span>看板 B</span> <div role="button" tabindex="0" id="pickSave2">儲存</div></div>
  <script>for(const b of document.querySelectorAll('.board'))b.onclick=()=>{document.getElementById(b.closest('#c1100')?'picker2':'picker').style.display='block'};</script>
  </body></html>`;
}
function closeupPage(id, imgs, pressed, source) {
  const slides = imgs.map((h) => `<img alt="" src="${thumb(h)}" style="width:400px;height:300px;flex:none;display:block">`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>假 pin</title>${STYLE}</head><body>
  <div style="display:flex;gap:20px;padding:20px">
    <div data-test-id="closeup-image" style="width:400px;height:300px;overflow:hidden">
      <div style="display:flex;width:${400 * imgs.length}px;transform:translateX(-${imgs.length > 1 ? 400 : 0}px)">${slides}</div>
      <img alt="作者" src="https://i.pinimg.com/75x75_RS/${dir(H.p777)}.jpg" style="width:30px;height:30px">
    </div>
    <div data-test-id="closeup-action-items">
      <button data-test-id="react-button" aria-label="React" aria-pressed="${pressed ? 'true' : 'false'}" id="heart">♥</button>
      <button id="closeSave">Save</button>
      ${source ? `<a href="${source}" rel="nofollow" aria-label="前往網站">前往網站</a>` : ''}
    </div>
  </div>
  <div id="related">${card(777, H.p777)}</div>
  <script>const h=document.getElementById('heart');h.addEventListener('click',()=>h.setAttribute('aria-pressed',h.getAttribute('aria-pressed')==='true'?'false':'true'));</script>
  </body></html>`;
}

const log = [];
const SEARCH_HOSTS = ['saucenao.com', 'lens.google.com', 'ascii2d.net']; // 畫廊「找原圖」送出去的請求，指到本機假伺服器收下，不真的連出去
const searchLog = [];
// 假的 GitHub：查新版的回應，測試中途換內容；hang 是一直不回（測逾時）
let ghReply = { status: 200, body: { tag_name: 'v' + require(path.join(__dirname, '..', 'manifest.json')).version } };
function startServer() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pdl-cert-'));
  const openssl = fs.existsSync('C:/Program Files/Git/usr/bin/openssl.exe') ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl';
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(d, 'k.pem'), '-out', path.join(d, 'c.pem'), '-days', '1', '-subj', '/CN=fake.test'],
    { stdio: 'ignore', env: Object.assign({}, process.env, { MSYS_NO_PATHCONV: '1' }) });
  const srv = https.createServer({ key: fs.readFileSync(path.join(d, 'k.pem')), cert: fs.readFileSync(path.join(d, 'c.pem')) }, (req, res) => {
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    const url = req.url.split('?')[0];
    log.push({ host, method: req.method, url, cookie: req.headers.cookie || '', t: Date.now() });
    if (host === 'api.github.com') {
      if (ghReply.hang) return; // 不回，讓擴充自己逾時
      res.writeHead(ghReply.status, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(ghReply.body));
    }
    if (SEARCH_HOSTS.includes(host)) {
      const parts = [];
      req.on('data', (c) => parts.push(c));
      req.on('end', () => { searchLog.push({ host, method: req.method, url: req.url, body: Buffer.concat(parts) }); res.writeHead(200, { 'content-type': 'text/html' }); res.end('<p>ok</p>'); });
      return;
    }
    if (host === 'i.pinimg.com') {
      if (/^\/(236x|474x)\//.test(url)) { res.writeHead(200, { 'content-type': 'image/png', 'set-cookie': 'trk=1; Path=/; Secure; SameSite=None' }); return res.end(fakeImg(url)); }
      const f = store.get(url);
      if (!f) { res.writeHead(403, { 'content-type': 'application/xml' }); return res.end(req.method === 'HEAD' ? undefined : '<Error>AccessDenied</Error>'); }
      if (req.method === 'HEAD') { res.writeHead(200, { 'content-type': f.type, 'content-length': f.body.length }); return res.end(); }
      if (f.broken) { res.writeHead(200, { 'content-type': f.type, 'content-length': 500000 }); res.write(Buffer.alloc(2000, 1)); return setTimeout(() => req.socket.destroy(), 300); }
      res.writeHead(200, { 'content-type': f.type, 'content-length': f.body.length });
      return res.end(f.body);
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    const m = /^\/pin\/(\d+)\/?$/.exec(url);
    if (m && m[1] === '222') return res.end(closeupPage(222, [H.p2a, H.p2b, H.p2c], false, 'https://example.org/art/222'));
    if (m && m[1] === '333') return res.end(closeupPage(333, [H.p333], true));
    if (m && m[1] === '1300') return res.end(closeupPage(1300, [H.m3a, H.m3b, H.m3c], false));
    if (url === '/multi/') return res.end(multiPage());
    if (url === '/settings/') return res.end(`<!doctype html><meta charset="utf-8"><title>設定</title><form><input value="名字"><button type="button" id="s">儲存</button></form>`);
    res.end(gridPage(host));
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

const files = () => (fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((f) => !/\.crdownload$|\.tmp$/.test(f)).sort() : []);
async function waitFile(name, ms) { const end = Date.now() + (ms || 8000); while (Date.now() < end) { if (files().includes(name)) return true; await sleep(200); } return false; }
const heads = (since) => log.filter((l) => l.t >= since && l.host === 'i.pinimg.com' && l.method === 'HEAD');

(async () => {
  const srv = await startServer();
  const port = srv.address().port;
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chrome', headless: true, viewport: { width: 1400, height: 900 }, acceptDownloads: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--ignore-certificate-errors',
      `--host-resolver-rules=MAP www.pinterest.com 127.0.0.1:${port}, MAP jp.pinterest.com 127.0.0.1:${port}, MAP i.pinimg.com 127.0.0.1:${port}, MAP saucenao.com 127.0.0.1:${port}, MAP lens.google.com 127.0.0.1:${port}, MAP ascii2d.net 127.0.0.1:${port}, MAP api.github.com 127.0.0.1:${port}`],
  });
  const cdp = await ctx.browser().newBrowserCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' }); // 照 Preferences 的下載資料夾存，不被 Playwright 攔走
  await cdp.send('Extensions.loadUnpacked', { path: ext });
  const W = async () => ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  const sw = await W();
  const extId = new URL(sw.url()).host;
  const evalSW = async (fn, arg) => { for (let k = 0; k < 3; k++) { try { return await (await W()).evaluate(fn, arg); } catch (e) { await sleep(800); } } return undefined; };
  const getL = (keys) => evalSW((k) => chrome.storage.local.get(k), keys);

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const toast = () => page.evaluate(() => { const t = document.getElementById('pdl-toast'); return t && t.style.opacity !== '0' ? t.textContent : ''; });
  const waitToast = async (re, ms) => { const end = Date.now() + (ms || 8000); let t = ''; while (Date.now() < end) { t = await toast(); if (re.test(t)) return t; await sleep(150); } return t; };
  const clearToast = () => page.evaluate(() => { const t = document.getElementById('pdl-toast'); if (t) { t.textContent = ''; t.style.opacity = '0'; } });
  const click = async (sel) => { await clearToast(); await page.click(sel); };

  await page.goto('https://www.pinterest.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#c111 .save');
  await sleep(500);

  // 1. 格子裡按「儲存」：原圖其實是 png
  let t0 = Date.now();
  await click('#c111 .save');
  const f111 = `pinterest_111_${H.p111}.png`;
  ok('格子按儲存：下載原圖（縮圖 jpg、原圖 png 也找得到）', await waitFile(f111), files().join(','));
  ok('提示「已存原圖」', /已存原圖/.test(await waitToast(/已存原圖/)));
  ok('只問了 2 個網址就找到', heads(t0).length === 2, heads(t0).map((l) => l.url).join(' '));

  // 2. 同一張再按：不重複
  t0 = Date.now();
  await click('#c111 .save');
  ok('同一張再按：提示「已經存過」', /已經存過/.test(await waitToast(/已經存過/)));
  await sleep(800);
  ok('同一張再按：沒有再下載、也沒有再問網址', files().filter((f) => f.startsWith('pinterest_111_')).length === 1 && heads(t0).length === 0);

  // 3. 沒有原圖退回 736x
  await click('#c555 .save');
  const f555 = `pinterest_555_${H.p555}_736x.jpg`;
  ok('沒有原圖：退回 736x，檔名標 _736x', await waitFile(f555), files().join(','));
  ok('提示「已存 736x（沒有原圖）」', /736x/.test(await waitToast(/736x/)));

  // 4. 都拿不到
  t0 = Date.now();
  await click('#c556 .save');
  ok('原圖、736x、564x 都沒有：提示沒存到', /沒存到/.test(await waitToast(/沒存到/)));
  ok('都沒有：一次最多 7 個請求、不重試', heads(t0).length > 0 && heads(t0).length <= 7, String(heads(t0).length));
  ok('都沒有：不記成已存（之後還能再試）', !(await getL('pin:556'))['pin:556'] && !files().some((f) => f.includes('_556_')));

  // 5. GIF
  await click('#c600 .save');
  ok('GIF pin：存 .gif 動圖', await waitFile(`pinterest_600_${H.p600}.gif`), files().join(','));

  // 6. 影片 pin
  await click('#c666 .save');
  ok('影片 pin：只存封面原圖，檔名加 _封面', await waitFile(`pinterest_666_${H.p666}.0000000_封面.jpg`), files().join(','));
  ok('影片 pin：提示「影片沒存，只存封面」', /影片沒存/.test(await waitToast(/影片沒存/)));

  // 7. 從看板清單按儲存（先按看板下拉，再在彈出的清單按儲存）
  await page.click('#c444 .board');
  await click('#pickSave');
  ok('先開選看板、再在清單按儲存：存的是那張 pin', await waitFile(`pinterest_444_${H.p444}.jpg`), files().join(','));

  // 8. 不是 pin 的「儲存」按鈕（剛剛才用過看板清單，也不能被當成那張）
  const before = files().length;
  await click('#settingsSave');
  await sleep(1000);
  ok('不在 pin 上的「儲存」鈕：不下載、不跳提示', files().length === before && (await toast()) === '');

  // 8b. 看板清單不是彈出視窗標記（直接掛在頁面上）也認得
  await page.click('#c1100 .board');
  await click('#pickSave2');
  ok('看板清單沒有 dialog 標記也認得那張 pin', await waitFile(`pinterest_1100_${H.p1100}.jpg`), files().join(','));
  const b8 = files().length;
  await click('#pickSave2');
  await sleep(1000);
  ok('記下的 pin 只用一次：再按一次清單的儲存不會重存', files().length === b8 && (await toast()) === '');

  // 9. 程式假裝按（不是真人）
  await clearToast();
  await page.evaluate(() => document.querySelector('#c1000 .save').click());
  await sleep(1000);
  ok('不是真人按的點擊不理', !files().some((f) => f.includes('_1000_')) && (await toast()) === '');

  // 10. 下載到一半斷線
  await click('#c999 .save');
  ok('下載中斷：提示「下載中斷，再按一次可以重抓」', /下載中斷/.test(await waitToast(/下載中斷/, 15000)), await toast());
  const r999 = await getL(['pin:999', 'recent']);
  ok('下載中斷：不記成已存、不算進最近清單', !r999['pin:999'] && !(r999.recent || []).some((x) => x.pinId === '999'));

  // 11. 單張 pin 頁：輪播 3 張全部存；愛心也算
  await page.goto('https://www.pinterest.com/pin/222/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#heart');
  await sleep(400);
  await click('#heart');
  ok('單張 pin 頁按愛心：輪播 3 張全部存，檔名 _1、_2、_3', await waitFile(`pinterest_222_3_${H.p2c}.jpg`, 15000) &&
    files().includes(`pinterest_222_1_${H.p2a}.jpg`) && files().includes(`pinterest_222_2_${H.p2b}.jpg`), files().filter((f) => f.includes('_222_')).join(','));
  ok('提示「已存 3 張原圖」', /已存 3 張原圖/.test(await waitToast(/已存 3 張/)));
  ok('沒有存到下面的相關 pin、也沒把作者頭像當成第 4 張', !files().some((f) => f.includes('_777_')) && files().filter((f) => f.includes('_222_')).length === 3, files().filter((f) => f.includes('_222_')).join(','));
  await click('#closeSave');
  ok('同一張再按 Save：已經存過', /已經存過/.test(await waitToast(/已經存過/)));
  await click('#c777 .save');
  ok('單張 pin 頁下面的相關 pin：存那張相關 pin', await waitFile(`pinterest_777_${H.p777}.jpg`), files().join(','));

  // 12. 取消愛心不下載；再按一次（變成按愛心）才下載
  await page.goto('https://www.pinterest.com/pin/333/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#heart');
  await sleep(400);
  await click('#heart');
  await sleep(1000);
  ok('取消愛心：不下載', !files().some((f) => f.includes('_333_')) && (await toast()) === '');
  await click('#heart');
  ok('再按一次愛心：下載', await waitFile(`pinterest_333_${H.p333}.jpg`), files().join(','));

  // 13. 子網域 jp.pinterest.com
  await page.goto('https://jp.pinterest.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#c888 .save');
  await sleep(300);
  await click('#c888 .save');
  ok('jp.pinterest.com 也能用', await waitFile(`pinterest_888_${H.p888}.jpg`), files().join(','));

  // 13b. 多張圖的 pin（格子，頁面內嵌資料有全部張）
  await page.goto('https://www.pinterest.com/multi/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#c1200 .save');
  await sleep(300);
  let tm = Date.now();
  await click('#c1200 .save');
  const m1 = [`pinterest_1200_1_${H.m1a}.jpg`, `pinterest_1200_2_${H.m1b}_736x.jpg`, `pinterest_1200_3_${H.m1c}.png`];
  ok('格子按儲存：從頁內資料拿到 3 張全部存（各自找原圖、找不到退 736x）', await waitFile(m1[2], 15000) && m1.every((f) => files().includes(f)), files().filter((f) => f.includes('_1200_')).join(','));
  ok('提示「已存 3 張原圖（其中 1 張是 736x）」', /已存 3 張原圖（其中 1 張是 736x）/.test(await waitToast(/已存 3 張/)), await toast());
  {
    const gets = log.filter((l) => l.t >= tm && l.host === 'i.pinimg.com' && l.method === 'GET' && !/^\/(236x|474x)\//.test(l.url)).map((l) => l.t);
    const gaps = gets.slice(1).map((t, i) => t - gets[i]);
    ok('一張一張下載，張和張之間至少隔約 0.5 秒', gets.length === 3 && gaps.every((g) => g >= 450), gaps.join(','));
  }
  // 格子裡看得出是輪播、但只拿到 1 張 → 只存拿得到的；點進 pin 頁再按補齊
  await click('#c1300 .save');
  ok('只拿到 1 張：存那張（_1），提示「只找到 1 張」', await waitFile(`pinterest_1300_1_${H.m3a}.jpg`) && /只找到 1 張/.test(await waitToast(/只找到/)), await toast());
  ok('只拿到部分：紀錄標「不完整」', (await getL('pin:1300'))['pin:1300'].complete === false);
  await page.goto('https://www.pinterest.com/pin/1300/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#closeSave');
  await sleep(300);
  await click('#closeSave');
  ok('點進 pin 頁再按：只補第 2、3 張', await waitFile(`pinterest_1300_3_${H.m3c}.jpg`, 15000) && files().includes(`pinterest_1300_2_${H.m3b}.jpg`) && files().filter((f) => f.includes('_1300_')).length === 3, files().filter((f) => f.includes('_1300_')).join(','));
  ok('提示「已存 2 張原圖，補上次沒存到的」', /已存 2 張原圖，補上次沒存到的/.test(await waitToast(/補上次/)), await toast());
  await click('#closeSave');
  ok('全部存齊後再按：已經存過', /^已經存過$/.test(await waitToast(/已經存過/)), await toast());
  // 有一張暫時拿不到 → 存其他張；之後拿得到了再按，只補那張
  await page.goto('https://www.pinterest.com/multi/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#c1400 .save');
  await sleep(300);
  await click('#c1400 .save');
  ok('有一張拿不到：其他張照存，提示「1 張沒存到」', await waitFile(`pinterest_1400_3_${H.m4c}.jpg`, 15000) && /已存 2 張原圖，1 張沒存到/.test(await waitToast(/沒存到/)), await toast());
  put(`originals/${dir(H.m4b)}.jpg`, 'image/jpeg', JPG);
  tm = Date.now();
  await click('#c1400 .save');
  ok('再按一次：只補第 2 張', await waitFile(`pinterest_1400_2_${H.m4b}.jpg`, 15000) && files().filter((f) => f.includes('_1400_')).length === 3, files().filter((f) => f.includes('_1400_')).join(','));
  ok('補的時候不再問已經存過的那幾張', heads(tm).every((l) => l.url.includes(H.m4b)), heads(tm).map((l) => l.url).join(' '));
  await click('#c1400 .save');
  ok('補齊後再按：已經存過', /^已經存過$/.test(await waitToast(/已經存過/)), await toast());

  // 14. 設定頁的「儲存」
  await page.goto('https://www.pinterest.com/settings/', { waitUntil: 'domcontentloaded' });
  await sleep(300);
  const b2 = files().length;
  await click('#s');
  await sleep(800);
  ok('設定頁的「儲存」：不下載、不跳提示', files().length === b2 && (await toast()) === '');

  // 15. 工具列小視窗：數量、最近清單、暫停、清除
  // 模擬 1.1.0 以前的舊下載：Chrome 下載紀錄裡有、但原出處清單沒有
  await evalSW((u) => chrome.downloads.download({ url: u.url, filename: u.name, saveAs: false }), { url: `https://i.pinimg.com/originals/${dir(H.old)}.jpg`, name: `Pinterest備份/pinterest_1500_${H.old}.jpg` });
  ok('（準備）舊下載的檔在資料夾裡', await waitFile(`pinterest_1500_${H.old}.jpg`));
  const pop = await ctx.newPage();
  pop.on('dialog', (d) => d.accept());
  await pop.goto(`chrome-extension://${extId}/popup.html`);
  await pop.waitForSelector('#recent');
  await sleep(800);
  const total = await pop.textContent('#total');
  const items = await pop.$$eval('#recent a', (l) => l.map((x) => ({ title: x.title, img: (x.querySelector('img') || {}).src || '', ok: !!(x.querySelector('img') && x.querySelector('img').naturalWidth > 0), text: x.textContent })));
  ok('小視窗：總數＝擴充下載的張數', total === String(files().length - 1), `${total} / ${files().length - 1}`);
  ok('小視窗：最近 10 筆改成縮圖，最新的在最前、多張的標 ×N', items.length === 10 && items[0].title.includes('pinterest_1400_') && items.some((x) => / ×3$/.test(x.text)), items.slice(0, 3).map((x) => x.text).join(' / '));
  ok('小視窗：縮圖直接用 pinimg 的 236x 網址、有顯示出來', items.every((x) => /^https:\/\/i\.pinimg\.com\/(236x|videos)\//.test(x.img) && x.ok), items.map((x) => x.img.slice(20, 40)).join(' '));
  {
    const [np] = await Promise.all([ctx.waitForEvent('page'), pop.click('#recent a')]);
    await np.waitForLoadState('domcontentloaded').catch(() => {});
    ok('小視窗：點縮圖開那個 pin 的頁面', np.url() === 'https://www.pinterest.com/pin/1400/', np.url());
    await np.close();
  }
  await pop.screenshot({ path: path.join(os.tmpdir(), 'pdl-shot-1.2.1-小視窗.png'), clip: await pop.evaluate(() => { const r = document.body.getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(r.width), height: Math.ceil(r.height) }; }) });
  // 15a. 1.2.1：1.1.0 存的最近清單沒有 thumb／pinUrl（使用者 12/07 實測 10 格全灰），要從檔名組回縮圖
  {
    const keep = (await getL(['recent'])).recent;
    const t0 = Date.now() - 60000;
    const legacy = [
      { pinId: '1500', file: `pinterest_1500_${H.old}.jpg`, count: 1, size: 'originals', cover: false, at: t0 },
      { pinId: '1200', file: `pinterest_1200_1_${H.m1a}.png`, count: 3, size: 'originals', cover: false, at: t0 - 1000 },
      { pinId: '1201', file: `pinterest_1201_2_${H.m1b}_736x (1).jpg`, count: 1, size: '736x', cover: false, at: t0 - 2000 },
      { pinId: '666', file: `pinterest_666_${H.p666}_封面.jpg`, count: 1, size: 'originals', cover: true, at: t0 - 3000 },
    ];
    await evalSW((r) => chrome.storage.local.set({ recent: r }), legacy);
    await pop.reload();
    await pop.waitForSelector('#recent a');
    await sleep(800);
    const li = await pop.$$eval('#recent a', (l) => l.map((x) => ({ img: (x.querySelector('img') || {}).src || '', ok: !!(x.querySelector('img') && x.querySelector('img').naturalWidth > 0), gray: !!x.querySelector('.noimg') })));
    ok('小視窗：1.1.0 存的舊筆數（沒記縮圖）也從檔名組回 236x 縮圖、有顯示出來', li.length === 4 && li.every((x) => !x.gray && x.ok && /^https:\/\/i\.pinimg\.com\/236x\//.test(x.img)) && li[0].img === `https://i.pinimg.com/236x/${dir(H.old)}.jpg` && li[3].img === `https://i.pinimg.com/236x/${dir(H.p666)}.jpg`, JSON.stringify(li.map((x) => x.img.slice(22, 40) + (x.ok ? '' : '(沒圖)') + (x.gray ? '(灰)' : ''))));
    {
      const [np] = await Promise.all([ctx.waitForEvent('page'), pop.click('#recent a:nth-child(2)')]);
      await np.waitForLoadState('domcontentloaded').catch(() => {});
      ok('小視窗：舊筆數點縮圖也開對的 pin 頁', np.url() === 'https://www.pinterest.com/pin/1200/', np.url());
      await np.close();
    }
    await pop.screenshot({ path: path.join(os.tmpdir(), 'pdl-shot-1.2.1-小視窗舊筆數.png'), clip: await pop.evaluate(() => { const r = document.body.getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(r.width), height: Math.ceil(r.height) }; }) });
    await evalSW((r) => chrome.storage.local.set({ recent: r }), keep);
    await pop.reload();
    await pop.waitForSelector('#recent');
    await sleep(500);
  }
  // 15b. 原出處清單
  const logsNow = await getL(null);
  const src = (id) => (logsNow['src:' + id] || {});
  ok('原出處：頁內資料的 link 有記下', src(1200).source === 'https://www.pixiv.net/artworks/1200', src(1200).source);
  ok('原出處：Pinterest 轉址解開成 x.com', src(1400).source === 'https://x.com/artist/status/1400', src(1400).source);
  ok('原出處：單張 pin 頁的「前往網站」連結有記下', src(222).source === 'https://example.org/art/222', src(222).source);
  ok('原出處：拿不到的留空白；相關 pin 不會拿到主 pin 的連結', src(111).pinId === '111' && src(111).source === '' && src(777).source === '');
  ok('原出處清單：記了 pin 網址、多張全部檔名和尺寸、時間', src(1200).pinUrl === 'https://www.pinterest.com/pin/1200/' && src(1200).files.length === 3 && src(1200).files[1].size === '736x' && src(1200).at > 0, JSON.stringify(src(1200)));
  ok('原出處清單：補存的張數合在同一筆、下載中斷的不記', src(1400).files.length === 3 && src(1300).files.length === 3 && !logsNow['src:999']);
  ok('小視窗：顯示幾個 pin、幾個有原出處', (await pop.textContent('#srcCount')) === String(Object.keys(logsNow).filter((k) => k.startsWith('src:')).length) && (await pop.textContent('#srcHas')) === '3', `${await pop.textContent('#srcCount')} / ${await pop.textContent('#srcHas')}`);
  await pop.click('#export');
  const HTMLF = '原出處清單.html'; const CSVF = '原出處清單.csv';
  ok('匯出：Pinterest備份 出現「原出處清單.html」「原出處清單.csv」', (await waitFile(HTMLF)) && (await waitFile(CSVF)), files().filter((f) => f.startsWith('原出處')).join(','));
  ok('匯出後提示匯出幾個 pin、幾張舊下載', /已匯出 \d+ 個 pin＋1 張舊下載/.test(await pop.textContent('#msg')), await pop.textContent('#msg'));
  await sleep(500);
  const htmlStat1 = fs.statSync(path.join(OUT, HTMLF)).mtimeMs;
  await sleep(1100);
  await pop.click('#export');
  for (let i = 0; i < 30 && fs.statSync(path.join(OUT, HTMLF)).mtimeMs === htmlStat1; i++) await sleep(200);
  await sleep(500);
  ok('再匯出一次：覆蓋同一個檔，不會多出 (1)', files().filter((f) => f.startsWith('原出處')).length === 2 && fs.statSync(path.join(OUT, HTMLF)).mtimeMs !== htmlStat1, files().filter((f) => f.startsWith('原出處')).join(','));
  {
    const csv = fs.readFileSync(path.join(OUT, CSVF), 'utf8');
    const html = fs.readFileSync(path.join(OUT, HTMLF), 'utf8');
    const rows = csv.split('\r\n');
    const f1 = `pinterest_1200_1_${H.m1a}.jpg`;
    ok('匯出 CSV：有 BOM、一張圖一列、有圖片網址', csv.charCodeAt(0) === 0xfeff && rows.filter((l) => l.includes('"1200"')).length === 3 && rows.some((l) => l.includes(`"https://i.pinimg.com/736x/${dir(H.m1b)}.jpg"`)));
    ok('匯出 CSV：檔名是點了開本機檔的 HYPERLINK', rows.some((l) => l.includes('https://www.pixiv.net/artworks/1200') && l.includes(`"=HYPERLINK(""${path.join(OUT, f1)}"",""${f1}"")"`)), rows.find((l) => l.includes(f1)));
    ok('匯出 HTML：原出處按鈕連到 x.com、example.org', html.includes('href="https://x.com/artist/status/1400"') && html.includes('href="https://example.org/art/222"'));
    ok('匯出 HTML：舊下載區列出沒紀錄的那張', html.includes('舊下載（沒有紀錄）') && html.includes(`<img src="pinterest_1500_${H.old}.jpg"`) && html.includes('href="https://www.pinterest.com/pin/1500/"'));
    // 用瀏覽器打開匯出的 HTML，確認圖真的顯示、多張可以切換，順便截圖
    const view = await ctx.newPage();
    await view.setViewportSize({ width: 1100, height: 900 });
    await view.goto('file:///' + path.join(OUT, HTMLF).replace(/\\/g, '/'));
    await sleep(1500);
    const st = await view.evaluate(() => {
      const imgs = [...document.querySelectorAll('.grid img')];
      return { n: imgs.length, shown: imgs.filter((i) => i.complete && i.naturalWidth > 0).length, local: imgs.filter((i) => i.currentSrc.startsWith('file:')).length, cards: document.querySelectorAll('.grid:not(.old) > .card').length };
    });
    ok('打開 HTML：縮圖都顯示、用的是資料夾裡的檔', st.n > 0 && st.shown === st.n && st.local === st.n, JSON.stringify(st));
    const card = view.locator('.card', { has: view.locator('.strip') }).filter({ has: view.locator('a[href="https://www.pixiv.net/artworks/1200"]') });
    await card.locator('.strip button').nth(1).click();
    const sw = await card.evaluate((c) => ({ src: c.querySelector('.main img').getAttribute('src'), pos: c.querySelector('.pos').textContent, sz: c.querySelector('.sz').textContent, sauce: c.querySelector('.find a[data-e="SauceNAO"]').href }));
    ok('打開 HTML：多張的卡片按小圖切換主圖、尺寸、找原圖連結', sw.src === `pinterest_1200_2_${H.m1b}_736x.jpg` && sw.pos === ' · 2/3' && sw.sz === '736x' && sw.sauce === 'https://saucenao.com/search.php?url=' + encodeURIComponent(`https://i.pinimg.com/736x/${dir(H.m1b)}.jpg`), JSON.stringify(sw));
    await card.locator('.strip button').nth(0).click();
    await view.screenshot({ path: path.join(os.tmpdir(), 'pdl-shot-1.2.1-匯出畫廊.png'), fullPage: true });
    await view.close();
  }
  await pop.click('#enabled');
  await sleep(300);
  await page.goto('https://www.pinterest.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#c1000 .save');
  await sleep(300);
  await click('#c1000 .save');
  await sleep(1200);
  ok('暫停時按儲存：不下載、不跳提示', !files().some((f) => f.includes('_1000_')) && (await toast()) === '');
  await pop.click('#enabled');
  await pop.click('#clear');
  await sleep(600);
  const after = await getL(null);
  ok('清除紀錄：pin 紀錄、最近清單、總數都清掉', !Object.keys(after).some((k) => k.startsWith('pin:')) && !after.recent && !after.total, Object.keys(after).join(','));
  ok('清除紀錄：原出處清單保留', Object.keys(after).filter((k) => k.startsWith('src:')).length === Object.keys(logsNow).filter((k) => k.startsWith('src:')).length);
  ok('清除紀錄不刪檔案', files().includes(f111));
  await click('#c111 .save');
  ok('清除後同一張可以再存（檔名自動加編號，不蓋掉舊檔）', await waitFile(`pinterest_111_${H.p111} (1).png`), files().join(','));

  // 15b. 查新版（api.github.com 也指到本機假伺服器）
  const ghLog = () => log.filter((l) => l.host === 'api.github.com');
  const boot = await getL(['updateCheck']);
  ok('查新版：背景開機自己查一次，同一版不提示', boot.updateCheck && boot.updateCheck.lastCheck > 0 && boot.updateCheck.lastError === null && /^v/.test(boot.updateCheck.latestTag || ''), JSON.stringify(boot));
  ok('查新版：一天內只查那一次', ghLog().length === 1, String(ghLog().length));
  ok('查新版：只問這個倉庫的最新 Release、不帶 cookie', ghLog().every((l) => l.method === 'GET' && l.url === '/repos/xupejcj6046-cmd/pinterest-original-dl/releases/latest' && !l.cookie), JSON.stringify(ghLog()));
  const badge = () => evalSW(async () => ({ text: await chrome.action.getBadgeText({}), title: await chrome.action.getTitle({}) }));
  ok('查新版：同一版時圖示沒有標記', (await badge()).text === '');
  await pop.reload();
  await pop.waitForSelector('#updateNow');
  ok('查新版：小視窗預設開著、顯示已經是最新版', await pop.isChecked('#updateEnabled') && (await pop.textContent('#updateInfo')).includes('已經是最新版') && await pop.isHidden('#updateNote'), await pop.textContent('#updateInfo'));
  const checkWith = async (reply, ms) => {
    ghReply = reply;
    await pop.click('#updateNow');
    await pop.waitForFunction(() => !document.getElementById('updateNow').disabled, null, { timeout: ms || 8000 });
    return pop.textContent('#updateBox');
  };
  let box = await checkWith({ status: 403, body: { message: 'API rate limit exceeded' } });
  ok('查新版：GitHub 回 403 寫出原因', box.includes('HTTP 403'), box);
  box = await checkWith({ status: 200, body: { tag_name: 'nightly' } });
  ok('查新版：怪版本號不提示', box.includes('看不懂') && await pop.isHidden('#updateNote'), box);
  const tt = Date.now();
  box = await checkWith({ hang: true }, 9000);
  ok('查新版：GitHub 不回應，約 5 秒放棄', box.includes('逾時') && Date.now() - tt < 8000, `${Date.now() - tt} ms ${box}`);
  box = await checkWith({ status: 200, body: { tag_name: 'v9.9.9', html_url: 'https://evil.example/' } });
  const href = await pop.getAttribute('#updateNote a', 'href');
  ok('查新版：有新版時小視窗顯示版本號和下載頁', box.includes('有新版 9.9.9') && href === 'https://github.com/xupejcj6046-cmd/pinterest-original-dl/releases/tag/v9.9.9', `${href} ${box}`);
  await sleep(500);
  let b = await badge();
  ok('查新版：有新版時圖示加「新」', b.text === '新' && b.title.includes('9.9.9'), JSON.stringify(b));
  await pop.screenshot({ path: path.join(os.tmpdir(), 'pdl-shot-有新版-小視窗.png'), clip: await pop.evaluate(() => { const r = document.body.getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(r.width), height: Math.ceil(r.height) }; }) });
  await pop.uncheck('#updateEnabled');
  await sleep(500);
  b = await badge();
  ok('查新版：關掉後標記和提示都收起來、不能按現在檢查', b.text === '' && await pop.isHidden('#updateNote') && await pop.isDisabled('#updateNow'), JSON.stringify(b));
  await pop.check('#updateEnabled');
  await evalSW(() => chrome.storage.local.set({ updateCheck: { lastCheck: Date.now(), startedAt: Date.now(), pending: false, latestTag: 'v8.8.8', lastError: null } }));
  const live = await pop.waitForFunction(() => document.getElementById('updateNote').textContent.includes('8.8.8'), null, { timeout: 5000 }).then(() => true, () => false);
  ok('查新版：小視窗開著時，背景查到新版會自己更新', live);
  ok('查新版：沒動到下載開關', (await getL(['enabled'])).enabled !== false);
  ghReply = { status: 200, body: { tag_name: 'v' + require(path.join(__dirname, '..', 'manifest.json')).version } };

  // 16. 只連允許的網域、HEAD 不帶 cookie、頁面沒有錯誤
  const hosts = [...new Set(log.map((l) => l.host).filter((h) => !SEARCH_HOSTS.includes(h)))]; // 搜尋網站是使用者在匯出畫廊自己按的，不是擴充連的
  ok('只連到 pinterest.com、i.pinimg.com 和查新版的 api.github.com', hosts.every((h) => /(^|\.)pinterest\.com$/.test(h) || h === 'i.pinimg.com' || h === 'api.github.com'), hosts.join(','));
  ok('問原圖在不在的請求不帶 cookie', log.filter((l) => l.method === 'HEAD').every((l) => !l.cookie));
  ok('頁面沒有程式錯誤', errors.length === 0, errors.join(' | '));

  await ctx.close();
  srv.close();
  const pass = results.filter(Boolean).length;
  console.log(`\n實測：${pass}/${results.length} 過`);
  // 暫存資料夾（pdl-ext-、pdl-profile-、pdl-dl-、pdl-cert- 開頭）留在系統暫存區，不自動刪
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
