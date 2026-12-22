// 查 GitHub 有沒有新版。只提示、不下載不安裝。
// 每天最多查一次，最多等 5 秒，查不到就算了，下次再說。
// 只連 api.github.com，不帶 cookie，也不送任何紀錄或設定。
// 背景程式（importScripts）、小視窗（<script>）和測試（require）都載入這一份。
(function (root) {
  'use strict';

  const REPO = 'xupejcj6046-cmd/pinterest-original-dl';
  const API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
  const RELEASE_PAGE = `https://github.com/${REPO}/releases/tag/`;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const TIMEOUT_MS = 5000;
  const STATE_KEY = 'updateCheck';
  const ENABLED_KEY = 'updateCheckEnabled';

  // 「1.2.3」「v1.2.3」都認，最多 4 段、每段 0～65535（Chrome 的版本規則）；其他格式當作不認得
  function parseVersion(text) {
    if (typeof text !== 'string') return null;
    const m = /^v?(\d{1,5}(?:\.\d{1,5}){0,3})$/.exec(text.trim());
    if (!m) return null;
    const parts = m[1].split('.').map(Number);
    if (parts.some((n) => n > 65535)) return null;
    while (parts.length < 4) parts.push(0);
    return parts;
  }

  function compareVersions(a, b) {
    for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return 0;
  }

  function releaseUrl(tag) { return RELEASE_PAGE + encodeURIComponent(tag); }

  // 存著的結果比目前版本新，就回 { version, tag, url }
  function newerRelease(state, currentVersion) {
    const tag = state && state.latestTag;
    const latest = parseVersion(tag);
    const current = parseVersion(currentVersion);
    if (!latest || !current || compareVersions(latest, current) <= 0) return null;
    const t = tag.trim();
    return { version: t.replace(/^v/, ''), tag: t, url: releaseUrl(t) };
  }

  // 有開、而且離上次超過一天（時鐘被調回去也重查）
  function isDue(enabled, now, lastCheck) {
    if (enabled === false) return false;
    const last = Number(lastCheck) || 0;
    return now - last >= DAY_MS || now < last;
  }

  // 問 GitHub 最新的 Release，回 tag。網路錯誤、逾時、HTTP 錯誤、看不懂的回應都丟錯誤
  async function fetchLatestTag(fetchImpl, timeoutMs) {
    const ac = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
      // 先記成逾時再中止，不然 fetch 的「中止」錯誤會先到
      timer = setTimeout(() => { reject(new Error('逾時')); ac.abort(); }, timeoutMs || TIMEOUT_MS);
    });
    try {
      const res = await Promise.race([
        (fetchImpl || fetch)(API_URL, {
          credentials: 'omit',
          cache: 'no-store',
          headers: { Accept: 'application/vnd.github+json' },
          signal: ac.signal,
        }),
        timeout,
      ]);
      if (!res.ok) throw new Error(`GitHub 回 HTTP ${res.status}`);
      const data = await Promise.race([res.json(), timeout]);
      const tag = data && data.tag_name;
      if (typeof tag !== 'string' || !parseVersion(tag)) throw new Error('看不懂 GitHub 的版本號');
      return tag.trim();
    } finally {
      clearTimeout(timer);
    }
  }

  // 還在查：開始了、沒寫結果，而且還沒超過逾時太久（背景被關掉時不會一直卡在「查詢中」）
  function isPending(state, now) {
    return !!(state && state.pending) && (now == null ? Date.now() : now) - (Number(state.startedAt) || 0) < TIMEOUT_MS * 3;
  }

  // 現在就查一次，結果存起來。查不到時保留上次查到的版本號。
  // 關掉查新版就不查；比這次晚開始的查詢已經在跑，就不拿這次的結果蓋掉它
  async function checkNow(opts) {
    const { storage, fetchImpl, now = Date.now(), timeoutMs } = opts;
    const got = await storage.get([STATE_KEY, ENABLED_KEY]);
    const old = got[STATE_KEY] || {};
    if (got[ENABLED_KEY] === false) return old;
    // 先記下時間，查詢途中重開也不會一直重查
    await storage.set({ [STATE_KEY]: Object.assign({}, old, { lastCheck: now, startedAt: now, pending: true }) });
    let tag = null;
    let error = null;
    try {
      tag = await fetchLatestTag(fetchImpl, timeoutMs);
    } catch (e) {
      error = String((e && e.message) || e);
    }
    const cur = (await storage.get(STATE_KEY))[STATE_KEY] || {};
    if ((Number(cur.startedAt) || 0) > now) return cur;
    const state = error
      ? Object.assign({}, cur, { lastCheck: now, startedAt: now, pending: false, lastError: error, latestTag: cur.latestTag == null ? null : cur.latestTag })
      : { lastCheck: now, startedAt: now, pending: false, latestTag: tag, lastError: null };
    await storage.set({ [STATE_KEY]: state });
    return state;
  }

  // 開背景時呼叫：該查才查
  async function maybeCheck(opts) {
    const { storage, fetchImpl, now = Date.now() } = opts;
    const got = await storage.get([STATE_KEY, ENABLED_KEY]);
    const enabled = got[ENABLED_KEY] !== false;
    if (!isDue(enabled, now, got[STATE_KEY] && got[STATE_KEY].lastCheck)) return null;
    return checkNow({ storage, fetchImpl, now });
  }

  const api = { REPO, API_URL, DAY_MS, TIMEOUT_MS, STATE_KEY, ENABLED_KEY, parseVersion, compareVersions, releaseUrl, newerRelease, isDue, isPending, fetchLatestTag, checkNow, maybeCheck };
  root.PDLUpdate = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
