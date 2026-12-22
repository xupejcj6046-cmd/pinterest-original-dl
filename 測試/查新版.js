// update.js 測試：版本號、每天最多一次、假的 GitHub 回應（有新版、沒新版、網路錯誤、逾時、HTTP 錯誤、怪版本號）。不連網路。
// 用法：node 測試/查新版.js
const path = require('path');
const U = require(path.join(__dirname, '..', 'update.js'));

const results = [];
const ok = (name, pass, detail) => { results.push(pass); console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail && !pass ? ' | ' + detail : '')); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 假的 chrome.storage.local
function fakeStorage(init) {
  const data = JSON.parse(JSON.stringify(init || {}));
  return {
    data,
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) if (k in data) out[k] = JSON.parse(JSON.stringify(data[k]));
      return out;
    },
    async set(obj) { Object.assign(data, JSON.parse(JSON.stringify(obj))); },
  };
}
const calls = [];
const reply = (status, body) => async (url, opts) => {
  calls.push({ url, opts });
  return { ok: status >= 200 && status < 300, status, json: async () => (typeof body === 'string' ? JSON.parse(body) : body) };
};
const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re.test(String((e && e.message) || e) + ' ' + (e && e.name)); } };

(async () => {
  ok('版本號：v1.2.3、1.0、四段都認', same(U.parseVersion('v1.2.3'), [1, 2, 3, 0]) && same(U.parseVersion('1.0'), [1, 0, 0, 0]) && same(U.parseVersion(' 2.0.0.7 '), [2, 0, 0, 7]));
  ok('版本號：1.10.0 比 1.9.9 新、1.0 等於 v1.0.0', U.compareVersions(U.parseVersion('1.10.0'), U.parseVersion('1.9.9')) === 1 && U.compareVersions(U.parseVersion('1.0'), U.parseVersion('v1.0.0')) === 0);
  const weird = ['', 'v', 'latest', '1.3.1-beta', '1.0.0+1', 'v1..0', '1.2.3.4.5', '70000.0.0', '１.0.0', '-1.0.0', 'vv1.0.0', null, undefined, 3, {}];
  ok('版本號：格式怪的一律不認', weird.every((t) => U.parseVersion(t) === null), weird.filter((t) => U.parseVersion(t) !== null).join(','));

  ok('只有比目前新的才提示', U.newerRelease({ latestTag: 'v1.3.1' }, '1.3.1') === null && U.newerRelease({ latestTag: 'v1.2.0' }, '1.3.1') === null
    && U.newerRelease({ latestTag: '怪' }, '1.3.1') === null && U.newerRelease({}, '1.3.1') === null && U.newerRelease(undefined, '1.3.1') === null);
  ok('新版的網址用 tag 自己組', same(U.newerRelease({ latestTag: 'v1.4.0' }, '1.3.1'),
    { version: '1.4.0', tag: 'v1.4.0', url: 'https://github.com/xupejcj6046-cmd/pinterest-original-dl/releases/tag/v1.4.0' }));

  const D = U.DAY_MS;
  const now = 10 * D;
  ok('每天最多查一次', U.isDue(undefined, now, undefined) && !U.isDue(true, now, now - D + 1) && U.isDue(true, now, now - D)
    && U.isDue(true, now, now + 5000) && !U.isDue(false, now, 0));

  let s = fakeStorage();
  let st = await U.checkNow({ storage: s, fetchImpl: reply(200, { tag_name: 'v1.4.0', html_url: 'https://evil.example/' }), now: 123 });
  ok('假 GitHub：有新版，存下版本號', same(st, { lastCheck: 123, startedAt: 123, pending: false, latestTag: 'v1.4.0', lastError: null }) && U.newerRelease(s.data[U.STATE_KEY], '1.3.1').url.startsWith('https://github.com/xupejcj6046-cmd/'), JSON.stringify(st));
  const last = calls[calls.length - 1];
  ok('問的是這個倉庫的 latest、不帶 cookie', last.url === 'https://api.github.com/repos/xupejcj6046-cmd/pinterest-original-dl/releases/latest' && last.opts.credentials === 'omit');

  s = fakeStorage();
  await U.checkNow({ storage: s, fetchImpl: reply(200, { tag_name: 'v1.3.1' }), now: 1 });
  ok('假 GitHub：同一版不提示', U.newerRelease(s.data[U.STATE_KEY], '1.3.1') === null);

  s = fakeStorage({ [U.STATE_KEY]: { lastCheck: 1, latestTag: 'v1.4.0', lastError: null } });
  st = await U.checkNow({ storage: s, fetchImpl: async () => { throw new TypeError('Failed to fetch'); }, now: 2 });
  ok('網路錯誤：保留上次的版本號、記下原因', same(st, { lastCheck: 2, latestTag: 'v1.4.0', lastError: 'Failed to fetch', startedAt: 2, pending: false }), JSON.stringify(st));

  ok('HTTP 403／404 算失敗', await rejects(U.fetchLatestTag(reply(403, { message: 'API rate limit exceeded' })), /HTTP 403/) && await rejects(U.fetchLatestTag(reply(404, {})), /HTTP 404/));
  ok('看不懂的回應算失敗', await rejects(U.fetchLatestTag(reply(200, { tag_name: 'nightly' })), /版本號/) && await rejects(U.fetchLatestTag(reply(200, [])), /版本號/)
    && await rejects(U.fetchLatestTag(reply(200, '<html>')), /SyntaxError|JSON/));

  let aborted = false;
  const hang = (url, opts) => new Promise(() => { opts.signal.addEventListener('abort', () => { aborted = true; }); });
  let t0 = Date.now();
  ok('逾時：不回應的假伺服器會在時間到放棄並中止請求', await rejects(U.fetchLatestTag(hang, 100), /逾時/) && Date.now() - t0 < 1000 && aborted);
  const abortable = (url, opts) => new Promise((_, rej) => { opts.signal.addEventListener('abort', () => rej(new DOMException('signal is aborted without reason', 'AbortError'))); });
  ok('逾時：中止時 fetch 自己也丟錯，仍報成逾時', await rejects(U.fetchLatestTag(abortable, 100), /逾時/));
  t0 = Date.now();
  ok('逾時：標頭到了、內容一直不來也會放棄', await rejects(U.fetchLatestTag(async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }), 100), /逾時/) && Date.now() - t0 < 1000);

  let n = 0;
  const f = async () => { n++; return { ok: true, status: 200, json: async () => ({ tag_name: 'v2.0.0' }) }; };
  await U.maybeCheck({ storage: fakeStorage({ [U.ENABLED_KEY]: false }), fetchImpl: f, now: D * 5 });
  await U.maybeCheck({ storage: fakeStorage({ [U.STATE_KEY]: { lastCheck: D * 5 - 1000 } }), fetchImpl: f, now: D * 5 });
  ok('關掉或一天內查過就不連網', n === 0, String(n));
  s = fakeStorage({ [U.STATE_KEY]: { lastCheck: D }, enabled: false });
  await U.maybeCheck({ storage: s, fetchImpl: f, now: D * 5 });
  ok('下載開關（enabled）關著不影響查新版', n === 1 && s.data[U.STATE_KEY].latestTag === 'v2.0.0' && s.data.enabled === false);

  s = fakeStorage();
  let failSlow;
  const bg = U.checkNow({ storage: s, fetchImpl: () => new Promise((_, rej) => { failSlow = () => rej(new TypeError('Failed to fetch')); }), now: 1000 });
  await new Promise((r) => setTimeout(r, 10));
  await U.checkNow({ storage: s, fetchImpl: reply(200, { tag_name: 'v9.9.9' }), now: 2000 });
  failSlow();
  await bg;
  ok('自動和手動交錯：較早的查詢失敗不會蓋掉後來查到的新版', s.data[U.STATE_KEY].latestTag === 'v9.9.9' && s.data[U.STATE_KEY].lastCheck === 2000 && s.data[U.STATE_KEY].lastError === null, JSON.stringify(s.data));

  n = 0;
  s = fakeStorage({ [U.ENABLED_KEY]: false });
  await U.checkNow({ storage: s, fetchImpl: f, now: 5 });
  ok('關掉查新版時按現在檢查也不連網', n === 0 && !(U.STATE_KEY in s.data));

  s = fakeStorage();
  let finish;
  const pend = U.checkNow({ storage: s, fetchImpl: () => new Promise((r) => { finish = r; }), now: Date.now() });
  await new Promise((r) => setTimeout(r, 10));
  const during = U.isPending(s.data[U.STATE_KEY]);
  finish({ ok: true, status: 200, json: async () => ({ tag_name: 'v1.3.1' }) });
  await pend;
  ok('查詢中：還沒查完算查詢中，查完就不是；卡住超過時間也不算', during && !U.isPending(s.data[U.STATE_KEY]) && !U.isPending({ pending: true, startedAt: Date.now() - 60000 }));

  const pass = results.filter(Boolean).length;
  console.log(`\n查新版：${pass}/${results.length} 過`);
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
