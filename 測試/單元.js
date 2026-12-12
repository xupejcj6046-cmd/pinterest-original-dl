// lib.js 純函式測試：網址轉換、退回順序、挑可用網址、檔名。不連網路。
// 用法：node 測試/單元.js
const path = require('path');
const L = require(path.join(__dirname, '..', 'lib.js'));

const results = [];
const ok = (name, pass, detail) => { results.push(pass); console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail && !pass ? ' | ' + detail : '')); };
const H = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const P = `ab/cd/ef/${H}`;

(async () => {
  // 尺寸段辨識
  ok('認得 236x、736x、75x75_RS、originals', ['236x', '736x', '75x75_RS', 'originals'].every((s) => {
    const p = L.parsePinimg(`https://i.pinimg.com/${s}/${P}.jpg`);
    return p && p.size === s && p.path === `${P}.jpg` && p.ext === 'jpg';
  }));
  ok('不是 i.pinimg.com、http、少一層資料夾都不認', [
    `https://evil.com/236x/${P}.jpg`, `http://i.pinimg.com/236x/${P}.jpg`, `https://i.pinimg.com/236x/ab/cd/${H}.jpg`,
    `https://i.pinimg.com.evil.com/236x/${P}.jpg`,
  ].every((u) => L.parsePinimg(u) === null));

  // 候選順序
  const c1 = L.candidates(`https://i.pinimg.com/236x/${P}.jpg`, '');
  ok('縮圖 jpg：先試 originals 原副檔名，再 png、gif、webp，最後 736x、564x', JSON.stringify(c1.map((c) => c.url.replace('https://i.pinimg.com/', '') + '|' + c.size)) === JSON.stringify([
    `originals/${P}.jpg|originals`, `originals/${P}.png|originals`, `originals/${P}.gif|originals`, `originals/${P}.webp|originals`,
    `736x/${P}.jpg|736x`, `564x/${P}.jpg|564x`,
  ]), JSON.stringify(c1));
  ok('一次最多 7 個網址', c1.length <= 7 && L.candidates(`https://i.pinimg.com/236x/${P}.jpg`, `https://i.pinimg.com/originals/${P}.png 4x`).length <= 7);
  const c2 = L.candidates(`https://i.pinimg.com/236x/${P}.jpg`, `https://i.pinimg.com/236x/${P}.jpg 1x, https://i.pinimg.com/originals/${P}.png 4x`);
  ok('srcset 已有 originals 就排第一個', c2[0].url === `https://i.pinimg.com/originals/${P}.png` && c2[0].size === 'originals', c2[0].url);
  const c3 = L.candidates(`https://i.pinimg.com/236x/${P}.jpg`, '', { gif: true });
  ok('GIF pin：originals .gif 排第一個', c3[0].url === `https://i.pinimg.com/originals/${P}.gif`, c3[0].url);
  const vt = `https://i.pinimg.com/videos/thumbnails/originals/11/22/33/${H}.0000000.jpg`;
  const c4 = L.candidates(vt, '');
  ok('影片封面網址本身就是原尺寸，只試它一個', c4.length === 1 && c4[0].url === vt && c4[0].size === 'originals');
  ok('認不出的網址沒有候選', L.candidates('https://example.com/x.jpg', '').length === 0 && L.candidates('', '').length === 0);
  const c5 = L.candidates(`https://i.pinimg.com/474x/${P}.jpeg`, '');
  ok('jpeg 縮圖：原副檔名先試 jpg', c5[0].url === `https://i.pinimg.com/originals/${P}.jpg`, c5[0].url);

  // 退回邏輯
  const fakeHead = (exist) => { const asked = []; const f = async (u) => { asked.push(u); return exist[u] || { ok: false, status: 403, type: 'application/xml' }; }; f.asked = asked; return f; };
  {
    const h = fakeHead({ [`https://i.pinimg.com/originals/${P}.png`]: { ok: true, type: 'image/png' } });
    const r = await L.pickUrl(c1, h);
    ok('原圖是 png：試到第 2 個就停', r && r.url.endsWith(`originals/${P}.png`) && h.asked.length === 2, h.asked.join(' '));
  }
  {
    const h = fakeHead({ [`https://i.pinimg.com/736x/${P}.jpg`]: { ok: true, type: 'image/jpeg' }, [`https://i.pinimg.com/564x/${P}.jpg`]: { ok: true, type: 'image/jpeg' } });
    const r = await L.pickUrl(c1, h);
    ok('沒有原圖：退回 736x', r && r.size === '736x' && h.asked.length === 5);
  }
  {
    const h = fakeHead({ [`https://i.pinimg.com/564x/${P}.jpg`]: { ok: true, type: 'image/jpeg' } });
    const r = await L.pickUrl(c1, h);
    ok('736x 也沒有：退回 564x', r && r.size === '564x' && h.asked.length === 6);
  }
  {
    const h = fakeHead({});
    ok('全部都沒有：回 null，每個只問一次', (await L.pickUrl(c1, h)) === null && h.asked.length === c1.length && new Set(h.asked).size === h.asked.length);
  }
  {
    const h = fakeHead({ [`https://i.pinimg.com/originals/${P}.jpg`]: { ok: true, type: 'text/html' }, [`https://i.pinimg.com/originals/${P}.png`]: { ok: true, type: 'image/png' } });
    ok('回 200 但不是圖片（例如錯誤頁）不算', (await L.pickUrl(c1, h)).url.endsWith('.png'));
  }
  {
    let n = 0;
    const h = async () => { n++; if (n === 1) throw new Error('timeout'); return { ok: true, type: 'image/png' }; };
    ok('連線錯誤算失敗、換下一個，不重試', (await L.pickUrl(c1, h)).url === c1[1].url && n === 2);
  }

  // 檔名、pin 編號
  ok('檔名：pinterest_<pin編號>_<原檔名>', L.fileName('123456789', `https://i.pinimg.com/originals/${P}.png`, { size: 'originals' }) === `pinterest_123456789_${H}.png`);
  ok('退回 736x 的檔名加 _736x', L.fileName('1', `https://i.pinimg.com/736x/${P}.jpg`, { size: '736x' }) === `pinterest_1_${H}_736x.jpg`);
  ok('影片封面加 _封面', L.fileName('9', vt, { size: 'originals', cover: true }) === `pinterest_9_${H}.0000000_封面.jpg`);
  ok('怪字元換掉、不會跑出資料夾', !/[\\/:*?"<>|]/.test(L.fileName('1', 'https://i.pinimg.com/originals/ab/cd/ef/..%2F..%2Fx:y.jpg', {})));
  ok('pin 編號只收數字', L.isPinId('1234567890123456789') && !L.isPinId('12a') && !L.isPinId('') && !L.isPinId('../1'));
  ok('從連結拿 pin 編號', L.pinIdFromHref('/pin/12345/') === '12345' && L.pinIdFromHref('https://jp.pinterest.com/pin/9/?x=1') === '9' && L.pinIdFromHref('/pin/abc/') === null && L.pinIdFromHref('/pinx/1/') === null);

  // ---------- 1.1.0 多張圖 ----------
  const P2 = `12/34/56/${'b'.repeat(32)}`;
  const P3 = `ab/ab/ab/${'c'.repeat(32)}`;
  ok('同一張圖不同尺寸、副檔名算同一個 key', L.imageKey(`https://i.pinimg.com/236x/${P}.jpg`) === L.imageKey(`https://i.pinimg.com/originals/${P}.png`) && L.imageKey(`https://i.pinimg.com/236x/${P}.jpg`) !== L.imageKey(`https://i.pinimg.com/236x/${P2}.jpg`) && L.imageKey('https://x.com/a.jpg') === null);
  ok('多張檔名：pinterest_<pin編號>_<第幾張>_<原檔名>', L.fileName('42', `https://i.pinimg.com/originals/${P}.png`, { size: 'originals', index: 2 }) === `pinterest_42_2_${H}.png` &&
    L.fileName('42', `https://i.pinimg.com/736x/${P}.jpg`, { size: '736x', index: 3 }) === `pinterest_42_3_${H}_736x.jpg`);
  const imgs = [P, P2, P3].map((x) => ({ imgUrl: `https://i.pinimg.com/236x/${x}.jpg` }));
  {
    const p = L.plan(imgs, true, null);
    ok('3 張：全部要存，編號 1、2、3', p.multi && p.todo.map((t) => t.index).join() === '1,2,3' && p.found === 3 && p.already === 0);
  }
  {
    const p = L.plan(imgs.concat([{ imgUrl: `https://i.pinimg.com/736x/${P}.jpg` }]), true, null);
    ok('同一張出現兩次只算一次', p.found === 3);
  }
  {
    const rec = { files: { [L.imageKey(imgs[0].imgUrl)]: { file: 'a' }, [L.imageKey(imgs[2].imgUrl)]: { file: 'c' } } };
    const p = L.plan(imgs, true, rec);
    ok('上次存了第 1、3 張：只補第 2 張，編號照原本順序', p.todo.length === 1 && p.todo[0].index === 2 && p.already === 2);
  }
  {
    const p = L.plan([imgs[0]], true, null);
    ok('單張 pin：不加編號（檔名跟 1.0.0 一樣）', !p.multi && p.todo[0].index === 0);
    const q = L.plan([imgs[0]], false, null);
    ok('只找到 1 張但知道是輪播：加編號 _1', q.multi && q.todo[0].index === 1);
  }
  ok('提示：已存 3 張原圖', L.summary({ multi: true, complete: true, found: 3, saved: ['originals', 'originals', 'originals'] }) === '已存 3 張原圖');
  ok('提示：有退回的寫其中幾張是 736x', L.summary({ multi: true, complete: true, found: 3, saved: ['originals', '736x', '564x'] }) === '已存 3 張原圖（其中 1 張是 736x、1 張是 564x）');
  ok('提示：只找到 N 張', L.summary({ multi: true, complete: false, found: 1, saved: ['originals'] }) === '已存 1 張原圖，只找到 1 張');
  ok('提示：補存、有沒存到的', L.summary({ multi: true, complete: true, found: 3, already: 2, saved: ['originals'], failed: 0 }) === '已存 1 張原圖，補上次沒存到的' &&
    L.summary({ multi: true, complete: true, found: 3, saved: ['originals', 'originals'], failed: 1 }) === '已存 2 張原圖，1 張沒存到');
  ok('提示：單張照舊', L.summary({ multi: false, saved: ['originals'] }) === '已存原圖' && L.summary({ multi: false, saved: ['736x'] }) === '已存 736x（沒有原圖）' && L.summary({ multi: false, saved: [] }) === '已經存過');

  // 讀頁面內嵌資料
  const u = (s, x, e) => `https://i.pinimg.com/${s}/${x}.${e || 'jpg'}`;
  const pws = { props: { initialReduxState: { pins: {
    '999': { id: '999', images: { orig: { url: u('originals', P3) } } },
    '42': { id: '42', images: { '236x': { url: u('236x', P) } }, carousel_data: { carousel_slots: [
      { images: { '236x': { url: u('236x', P) }, '736x': { url: u('736x', P) }, orig: { url: u('originals', P, 'png') } } },
      { images: { '736x': { url: u('736x', P2) } } },
      { images: { '236x': { url: u('236x', P3) } } },
    ] } },
  } } } };
  {
    const r = L.findPinMedia([pws], '42');
    ok('頁內資料：輪播 3 張全拿到，每張挑最大的網址', r && r.complete && r.total === 3 && r.urls[0] === u('originals', P, 'png') && r.urls[1] === u('736x', P2) && r.urls[2] === u('236x', P3), JSON.stringify(r));
  }
  {
    const relay = { data: { v3GetPinQuery: { data: { entityId: '77', storyPinData: { pages: [
      { blocks: [{ image: { images: { originals: { url: u('originals', P) } } } }] },
      { blocks: [{ image: { images: { '736x': { url: u('736x', P2) } } } }] },
    ] } } } } };
    const r = L.findPinMedia([relay], '77');
    ok('頁內資料：故事型 pin 每頁的圖', r && r.urls.length === 2 && r.urls[0] === u('originals', P), JSON.stringify(r));
  }
  {
    const r = L.findPinMedia([pws], '999');
    ok('頁內資料：單張 pin 回 1 張', r && r.urls.length === 1 && r.total === 1);
    ok('頁內資料：找不到這個 pin 回 null', L.findPinMedia([pws], '123') === null);
    const bad = { id: '5', carousel_data: { carousel_slots: [{ images: {} }, { images: { a: { url: u('236x', P) } } }] } };
    const r2 = L.findPinMedia([bad], '5');
    const av = { id: '6', pinner: { image_medium_url: u('75x75_RS', P2) }, carousel_data: { carousel_slots: [{ user: { img: u('75x75_RS', P2) }, images: { a: { url: u('236x', P) } } }, { images: { a: { url: u('236x', P3) } } }] } };
    const r3 = L.findPinMedia([av], '6');
    ok('頁內資料：頭像（75x75_RS）不算 pin 的圖', r3 && r3.urls.join() === [u('236x', P), u('236x', P3)].join() && L.isAvatarSize(u('75x75_RS', P2)) && !L.isAvatarSize(u('236x', P)), JSON.stringify(r3));
    ok('頁內資料：有一格拿不到網址就標「不完整」', r2 && !r2.complete && r2.urls.length === 1 && r2.total === 2);
  }

  // ---------- 原出處、匯出清單 ----------
  ok('原出處：一般外部網址照留', L.cleanSource('https://www.pixiv.net/artworks/123') === 'https://www.pixiv.net/artworks/123');
  ok('原出處：Pinterest 轉址（/offsite/?url=）解開', L.cleanSource('https://www.pinterest.com/offsite/?token=1&url=https%3A%2F%2Fx.com%2Fa%2Fstatus%2F9') === 'https://x.com/a/status/9');
  ok('原出處：Pinterest 自己、pinimg、javascript:、空白都不算', ['https://www.pinterest.com/pin/1/', 'https://jp.pinterest.com/x/', 'https://i.pinimg.com/originals/a.jpg', 'javascript:alert(1)', '', '/pin/2/', 'https://pin.it/abc'].every((x) => L.cleanSource(x) === ''));
  {
    const roots = [{ a: { pins: { '42': { id: '42', link: 'https://www.pixiv.net/artworks/42' }, '43': { id: '43', link: null } } } }];
    ok('頁內資料：讀 pin 的 link 欄位', L.findPinLink(roots, '42') === 'https://www.pixiv.net/artworks/42');
    ok('頁內資料：沒有 link 回空白', L.findPinLink(roots, '43') === '' && L.findPinLink(roots, '99') === '');
  }
  const U1 = `https://i.pinimg.com/originals/${P}.jpg`;
  const U2 = `https://i.pinimg.com/736x/${P2}.jpg`;
  const logs = [
    { pinId: '1', pinUrl: 'https://www.pinterest.com/pin/1/', source: '', files: [{ file: `pinterest_1_${H}.jpg`, size: 'originals', url: U1, path: `D:\\pp\\Pinterest備份\\pinterest_1_${H}.jpg` }], at: Date.UTC(2026, 11, 6, 1, 0) },
    { pinId: '2', pinUrl: 'https://www.pinterest.com/pin/2/', source: 'https://www.pixiv.net/artworks/2', files: [{ file: 'pinterest_2_1_b.jpg', size: 'originals', index: 1, url: U1 }, { file: 'pinterest_2_2_c (1).jpg', size: '736x', index: 2, url: U2 }], at: Date.UTC(2026, 11, 6, 2, 0) },
    { pinId: '3', pinUrl: 'https://www.pinterest.com/pin/3/', source: 'https://e.com/?q="x"&y=<script>', files: [{ file: '=cmd.jpg', size: 'originals' }], at: Date.UTC(2026, 11, 6, 0, 0) },
  ];
  {
    const csv = L.toCsv(logs);
    const lines = csv.slice(1).trim().split('\r\n');
    ok('CSV：開頭有 BOM、標題列多了「第幾張」「圖片網址」', csv.charCodeAt(0) === 0xfeff && lines[0] === '"時間","pin 編號","pin 網址","原出處","第幾張","檔名","尺寸","圖片網址"', lines[0]);
    ok('CSV：一張圖一列，新的在前；多張的每張都有圖片網址', lines.length === 5 && lines[1].includes('"2"') && lines[1].includes('"1"') && lines[2].includes(`"${U2}"`) && lines[2].includes('"736x"') && lines[1].includes('"https://www.pixiv.net/artworks/2"'), lines.slice(1, 3).join(' / '));
    ok('CSV：知道完整路徑的檔名做成 HYPERLINK（點了開本機檔）', lines[3].includes(`"=HYPERLINK(""D:\\pp\\Pinterest備份\\pinterest_1_${H}.jpg"",""pinterest_1_${H}.jpg"")"`), lines[3]);
    ok('CSV：不知道路徑就只寫檔名；沒有原出處留空白', lines[1].includes('"pinterest_2_1_b.jpg"') && lines[3].includes('"1","https://www.pinterest.com/pin/1/",""'));
    ok('CSV：網頁來的 = 開頭不會被當公式、雙引號跳脫', lines[4].includes(`"'=cmd.jpg"`) && lines[4].includes('"https://e.com/?q=""x""&y=<script>"'), lines[4]);
  }
  ok('找原圖：SauceNAO、ascii2d、Google Lens 三個連結，圖片網址有編碼', JSON.stringify(L.searchLinks(U1).map((x) => x.href)) === JSON.stringify([
    'https://saucenao.com/search.php?url=' + encodeURIComponent(U1), 'https://ascii2d.net/search/url/' + encodeURIComponent(U1), 'https://lens.google.com/uploadbyurl?url=' + encodeURIComponent(U1)]) && L.searchLinks('https://evil.com/x.jpg').length === 0);
  ok('小縮圖：換成 236x、副檔名 jpg', L.thumbUrl(`https://i.pinimg.com/originals/${P}.png`) === `https://i.pinimg.com/236x/${P}.jpg`);
  {
    const html = L.toHtml(logs, Date.UTC(2026, 11, 6, 3, 0), []);
    ok('HTML：縮圖用同資料夾的相對路徑，點了開原檔', html.includes(`<a class="main" href="pinterest_2_1_b.jpg"`) && html.includes(`<img src="pinterest_2_1_b.jpg"`));
    ok('HTML：本機檔不見時改用 pinimg 網址顯示', html.includes(`data-remote="${U1}"`) && html.includes('fall(img)'));
    ok('HTML：多張放同一張卡，下面一排小圖可以切換', (html.match(/<div class="card">/g) || []).length === 3 && (html.match(/<div class="strip">/g) || []).length === 1 && html.includes('data-pos="2/2"') && html.includes('data-file="pinterest_2_2_c%20(1).jpg"'));
    ok('HTML：「Pinterest 原 pin」都有、「原出處」有才顯示', (html.match(/>Pinterest 原 pin</g) || []).length === 3 && (html.match(/>原出處</g) || []).length === 2);
    ok('HTML：每張卡有「找原圖」三個連結', html.includes('找原圖：') && html.includes('https://ascii2d.net/search/url/' + encodeURIComponent(U1)));
    ok('HTML：怪字元有跳脫，不會插進程式', !html.includes('y=<script>') && html.includes('&lt;script&gt;'));
    ok('HTML：沒有 emoji', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(html));
    ok('HTML：沒有舊下載就不出現那一區', !html.includes('舊下載'));
    const h2 = L.toHtml(logs, Date.now(), null);
    ok('HTML：讀不到資料夾時，舊下載區寫原因', h2.includes('舊下載（沒有紀錄）') && h2.includes('讀不到資料夾裡的舊檔'));
  }
  {
    const hh = '0123456789abcdef0123456789abcdef';
    const p1 = L.parseSavedName(`pinterest_1234567890123456789_${hh}.jpg`);
    ok('舊檔名拆出 pin 編號和原圖網址', p1 && p1.pinId === '1234567890123456789' && p1.pinUrl === 'https://www.pinterest.com/pin/1234567890123456789/' && p1.url === `https://i.pinimg.com/originals/01/23/45/${hh}.jpg`, JSON.stringify(p1));
    const p2 = L.parseSavedName(`pinterest_9_2_${hh}_736x (1).png`);
    ok('舊檔名：多張、736x、(1) 也拆得開', p2 && p2.pinId === '9' && p2.index === 2 && p2.url === `https://i.pinimg.com/736x/01/23/45/${hh}.png`);
    ok('舊檔名：不是這個擴充存的不算', L.parseSavedName('原出處清單.html') === null && L.parseSavedName('abc.jpg') === null);
    const old = L.oldItems([`pinterest_1_${H}.jpg`, `pinterest_77_${hh}.jpg`, `pinterest_77_${hh}.jpg`, '原出處清單.csv'], logs);
    ok('舊下載：只列清單裡沒有的、不重複', old.length === 1 && old[0].pinId === '77');
    const h3 = L.toHtml(logs, Date.now(), old);
    ok('HTML：舊下載區有縮圖、點了開 pin 頁', h3.includes('舊下載（沒有紀錄）') && h3.includes(`<a class="main" href="https://www.pinterest.com/pin/77/"`) && h3.includes(`<img src="pinterest_77_${hh}.jpg"`) && h3.includes('共 1 張'));
  }
  {
    const hh = '0123456789abcdef0123456789abcdef';
    const rt = L.recentThumb || (() => '');
    ok('小視窗縮圖：新版有 thumb 就用 thumb', rt({ thumb: `https://i.pinimg.com/236x/01/23/45/${hh}.jpg`, file: 'x' }) === `https://i.pinimg.com/236x/01/23/45/${hh}.jpg`);
    ok('小視窗縮圖：1.1.0 舊筆數沒 thumb，從檔名組回 236x', rt({ pinId: '9', file: `pinterest_9_2_${hh}_736x (1).png` }) === `https://i.pinimg.com/236x/01/23/45/${hh}.jpg`);
    ok('小視窗縮圖：影片封面檔名也組得回來', rt({ pinId: '9', file: `pinterest_9_${hh}_封面.jpg` }) === `https://i.pinimg.com/236x/01/23/45/${hh}.jpg`);
    ok('小視窗縮圖：thumb 不是 pinimg、檔名也拆不出來就空白', rt({ thumb: 'https://evil.example/a.jpg', file: 'pinterest_9_abc.jpg' }) === '' && rt({}) === '' && rt(null) === '');
  }
  ok('匯出檔名固定（每次覆蓋）', L.exportName('html') === '原出處清單.html' && L.exportName('csv') === '原出處清單.csv');

  const pass = results.filter(Boolean).length;
  console.log(`\n單元測試：${pass}/${results.length} 過`);
  process.exit(pass === results.length ? 0 : 1);
})();
