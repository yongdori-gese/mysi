/* 몇시끝 — 기기 사이에 기록 맞추기.
   저장소(GitHub 비공개 저장소)에는 암호로 잠근 글만 올라간다. 열쇠는 기기에만 있고 QR로 건넨다.
   두 기기가 따로 바꾼 것은 '마지막으로 맞춘 모습'과 견주어 합친다. */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(require('./core.js')); else root.Sync = make(root.Core); })(typeof self !== 'undefined' ? self : this, C => {
  'use strict';
  const MIN = 60000, LOCAL = ['theme', 'notify', 'sound', 'vibrate', 'fold']; // 기기마다 따로 두는 설정
  const LISTS = ['routines', 'fixed', 'ddays', 'mocks'], ATOM = { back: 1, mode: 1 }; // 통째로만 의미가 있는 값
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  // 열쇠 순서와 빈 값에 흔들리지 않는 글
  const text = x => JSON.stringify(x === undefined ? null : x, (k, v) => isObj(v) ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] != null).map(k => [k, v[k]])) : v);
  const same = (a, b) => a === b || (a == null && b == null) || (a != null && b != null && (typeof a === 'object' || typeof b === 'object') && text(a) === text(b));
  const byId = l => new Map((l || []).map(x => [x.id, x]));

  /* ---------- 합치기 ---------- */
  // 올릴 것: 기기마다 다른 설정과 이 기기의 표시는 뺀다
  function doc(S) {
    const d = { ...S, settings: { ...S.settings } }; for (const k of LOCAL) delete d.settings[k]; for (const k of ['link', 'onboarded', 'at']) delete d[k]; return d;
  }
  // b: 마지막으로 맞춘 값, l: 이 기기, r: 저장소. 한쪽만 바꿨으면 바꾼 쪽, 둘 다 바꿨으면 속까지 들어가 보고, 그래도 겹치면 나중에 저장한 쪽.
  function m3(b, l, r, later, key) {
    if (same(l, r) || same(r, b)) return l; if (same(l, b)) return r;
    if (key === 'routines' && Array.isArray(l) && Array.isArray(r)) { const B = new Set(b || []), L = new Set(l), R = new Set(r); return [...new Set([...r, ...l])].filter(x => L.has(x) && R.has(x) || !B.has(x)); }
    if (key === 'started' && l && r) return Math.min(l, r);
    if (isObj(l) && isObj(r) && !ATOM[key]) { const o = {}; for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) { const v = m3(isObj(b) ? b[k] : undefined, l[k], r[k], later, k); if (v !== undefined) o[k] = v; } return o; }
    return later === 'l' ? l : r;
  }
  // 이름표(id)가 있는 것들. 지운 것과 고친 것이 부딪치면 고친 것을 남긴다.
  function lists(b, l, r, later, side) {
    const B = byId(b), L = byId(l), R = byId(r), ids = (a, M) => (a || []).map(x => x.id).filter(id => M.has(id)).join();
    const mine = ids(l, B) !== ids((b || []).filter(x => L.has(x.id)), B) && ids(r, B) === ids((b || []).filter(x => R.has(x.id)), B); // 순서는 바꾼 쪽을 따른다
    const out = [];
    for (const id of new Set([...(mine ? l : r) || [], ...(mine ? r : l) || []].map(x => x.id))) {
      const x = B.get(id), y = L.get(id), z = R.get(id);
      if (y && z) out.push(m3(x, y, z, side ? side(y, z) : later)); else if (!x) out.push(y || z); else if (!same(y || z, x)) out.push(y || z);
    }
    return out;
  }
  const core = a => a ? text([a.id, a.taskId, a.subjectId, a.runFrom, a.pausedAt, a.restFrom, a.mode, a.round || 1, a.roundMs || 0]) : '';
  const seg = (a, s, e) => ({ id: a.id + '-' + s.toString(36), run: a.id, taskId: a.taskId, subjectId: a.subjectId, s, e });
  // 재고 있는 시간. turn은 사람이 마지막으로 타이머를 만진 때라서, 종이 울려 저절로 바뀐 것보다 사람이 누른 것이 이긴다.
  function timer(b, l, r, later, now) {
    const L = l.active || null, R = r.active || null, B = (b && b.active) || null, lt = l.turn || { at: 0 }, rt = r.turn || { at: 0 }, lw = lt.at > rt.at, turn = (lw ? l.turn : r.turn) || l.turn || null, add = [];
    if (core(L) === core(R)) return { active: L && m3(B, L, R, later), turn, win: later, add };
    if (core(L) === core(B)) return { active: R, turn: r.turn || turn, win: 'r', add }; if (core(R) === core(B)) return { active: L, turn: l.turn || turn, win: 'l', add };
    const win = lw ? 'l' : 'r';
    // 같이 재던 것을 다른 기기가 더 나중에 끝냈으면 끝난 것이다. 서로 모르고 따로 쟀으면 나중에 만진 것을 이어 간다.
    const ended = (a, mine, other) => B && a.id === B.id && other.at >= mine.at, a = L && !ended(L, lt, rt) ? L : null, z = R && !ended(R, rt, lt) ? R : null;
    const active = (L && R && L.id === R.id) || (a && z) ? (lw ? L : R) : a || z;
    // 이어 가지 않는 쪽도 그때까지 잰 시간은 저장한다. 겹치는 부분은 untangle이 정리한다.
    for (const x of [L, R]) if (x && x.runFrom && !(active && active.id === x.id && active.runFrom === x.runFrom) && Math.min(now, turn.at) - x.runFrom >= 5000) add.push(seg(x, x.runFrom, Math.min(now, turn.at)));
    return { active, turn, win, add };
  }
  // 두 기기에서 동시에 잰 시간이 두 번 더해지지 않게, 겹친 만큼은 나중에 시작한 기록만 남긴다. 한 기기 안에서 이미 겹쳐 있던 것은 손대지 않는다.
  function untangle(list, active, L, R) {
    const own = (M, p, q) => { const a = M.get(p.id), z = M.get(q.id); return a && z && Math.min(a.e, z.e) - Math.max(a.s, z.s) > 1000; }, order = (a, z) => a.s - z.s || (a.id < z.id ? -1 : 1), piece = (x, s, e) => ({ ...x, id: x.run + '-' + s.toString(36), s, e }), out = list.map(x => ({ ...x })).sort(order);
    for (let i = 1; i < out.length; i++) {
      const p = out[i - 1], q = out[i], e = p.e; if (e - q.s <= 1000 || own(L, p, q) || own(R, p, q)) continue;
      p.e = q.s; if (e - q.e > 5000) { const x = piece(p, q.e, e), y = out.find(y => y.id === x.id); if (y) y.e = Math.max(y.e, e); else { out.push(x); out.sort(order); } }
      if (p.e - p.s < 5000) { out.splice(out.indexOf(p), 1); i = Math.max(0, i - 2); }
    }
    if (active && active.runFrom) for (const x of out.filter(x => x.e > active.runFrom + 1000)) {
      if (x.s < active.runFrom) { x.e = active.runFrom; continue; }
      if (x.s - active.runFrom >= 5000) out.push(seg(active, active.runFrom, x.s)); active.runFrom = x.e;
    }
    return [...byId(out.filter(x => x.e - x.s >= 1000)).values()].sort(order);
  }
  function merge(b, l, r, opt = {}) {
    const now = opt.now || Date.now(), later = (opt.lat || 0) > (opt.rat || 0) ? 'l' : 'r', out = m3(rest(b), rest(l), rest(r), later) || {}, t = timer(b, l, r, later, now);
    for (const k of LISTS) out[k] = lists(b && b[k], l[k], r[k], later);
    out.subjects = lists(b && b.subjects, l.subjects, r.subjects, later); const gone = lists(b && b.gone, l.gone, r.gone, later).filter(x => !out.subjects.some(y => y.id === x.id)); if (gone.length) out.gone = gone;
    const run = x => [l.active, r.active, b && b.active].some(a => a && a.id === x.run), L = byId(l.sessions), R = byId(r.sessions);
    let ss = lists(b && b.sessions, l.sessions, r.sessions, later, y => run(y) ? t.win : later).map(x => ({ ...x }));
    for (const x of t.add) { const i = ss.findIndex(y => y.id === x.id); if (i < 0) ss.push(x); }
    out.active = t.active ? { ...t.active } : null; if (t.turn) out.turn = t.turn; else delete out.turn;
    out.sessions = ss = untangle(ss, out.active, L, R);
    // 반복 할 일은 날마다 기기마다 저절로 생긴다. 다른 기기가 이미 넣었다가 지운 것이면 되살리지 않는다.
    const TB = byId(b && b.tasks), TL = byId(l.tasks), TR = byId(r.tasks), used = new Set(ss.map(x => x.taskId)), put = (o, x) => (((o.days || {})[x.date] || {}).routines || []).includes(x.rid);
    out.tasks = lists(b && b.tasks, l.tasks, r.tasks, later).filter(x => !(x.rid && !x.solo && !x.range && !x.done && !TB.has(x.id) && !used.has(x.id) && ((TL.has(x.id) && !TR.has(x.id) && put(r, x)) || (TR.has(x.id) && !TL.has(x.id) && put(l, x)))))
      .map(x => x.done && x.amount && x.did !== x.amount ? { ...x, did: x.amount } : x);
    // 고정한 D-day는 하나만
    const pins = out.ddays.filter(x => x.pin); if (pins.length > 1) { const P = byId((later === 'l' ? l : r).ddays), keep = pins.find(x => { const y = P.get(x.id); return y && y.pin && !((byId(b && b.ddays).get(x.id) || {}).pin); }) || pins[0]; out.ddays = out.ddays.map(x => x.pin && x !== keep ? { ...x, pin: false } : x); }
    return out;
  }
  const rest = s => { if (!s) return undefined; const o = { ...s }; for (const k of [...LISTS, 'subjects', 'gone', 'tasks', 'sessions', 'active', 'turn']) delete o[k]; return o; };

  /* ---------- 처음 연결하기 ---------- */
  const DATA = ['tasks', 'sessions', 'routines', 'fixed', 'ddays', 'mocks'], tight = x => String(x || '').replace(/\s/g, '').toLowerCase();
  const blank = s => DATA.every(k => !(s[k] || []).length) && !s.active;
  // 따로 쓰던 두 기기는 같은 과목도 이름표가 다르다. 이름이 같은 것끼리 맞춘 뒤에 합친다.
  function first(l, r, opt = {}) {
    if (blank(l)) return r; if (blank(r)) return l;
    const id = new Map(), subj = new Map(), look = [...r.subjects, ...(r.gone || [])];
    for (const x of [...l.subjects, ...(l.gone || [])]) { const y = look.find(y => tight(y.name) === tight(x.name)); if (y) subj.set(x.id, y.id); }
    const S = x => x == null ? x : subj.get(x) || x, keys = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [S(k), v]));
    const usedS = new Set([...l.tasks, ...l.sessions, ...l.routines].map(x => x.subjectId).concat(l.active ? l.active.subjectId : [], ...l.mocks.map(m => Object.keys(m.scores))));
    const pair = (k, sig) => { const M = new Map(r[k].map(x => [sig(x), x.id])); for (const x of l[k]) { const y = M.get(sig(x)); if (y) id.set(x.id, y); } };
    l = { ...l, subjects: l.subjects.filter(x => subj.has(x.id) || usedS.has(x.id)), tasks: l.tasks.map(x => ({ ...x, subjectId: S(x.subjectId) })), sessions: l.sessions.map(x => ({ ...x, subjectId: S(x.subjectId) })), routines: l.routines.map(x => ({ ...x, subjectId: S(x.subjectId) })), mocks: l.mocks.map(m => ({ ...m, scores: keys(m.scores) })), goals: keys(l.goals), active: l.active && { ...l.active, subjectId: S(l.active.subjectId) } };
    pair('ddays', x => tight(x.name) + x.date); pair('fixed', x => text([tight(x.name), x.start, x.end, x.date || null, (x.days || []).slice().sort()])); pair('routines', x => text([tight(x.title), x.days.slice().sort()])); pair('mocks', x => tight(x.name) + x.date);
    pair('tasks', x => text([x.date, tight(x.title), tight(x.range), S(x.subjectId)])); pair('sessions', x => x.s + '-' + x.e);
    const I = x => id.get(x) || x, daily = new Map(r.tasks.filter(x => x.rid && !x.range).map(x => [x.rid + x.date, x.id])); for (const x of l.tasks) if (x.rid && !x.range && daily.has(I(x.rid) + x.date)) id.set(x.id, daily.get(I(x.rid) + x.date));
    l.subjects = l.subjects.map(x => ({ ...x, id: S(x.id) })); if (l.gone) l.gone = l.gone.map(x => ({ ...x, id: S(x.id) }));
    for (const k of DATA) l[k] = l[k].map(x => { const y = { ...x, id: I(x.id) }; if (y.taskId) y.taskId = I(y.taskId); if (y.rid) y.rid = I(y.rid); return y; });
    l.active = l.active && { ...l.active, taskId: l.active.taskId ? I(l.active.taskId) : null }; l.days = Object.fromEntries(Object.entries(l.days || {}).map(([k, v]) => [k, v.routines ? { ...v, routines: v.routines.map(I) } : v]));
    const out = merge(null, l, r, { ...opt, lat: 0, rat: 1 }), done = byId(l.tasks); out.tasks = out.tasks.map(x => { const y = done.get(x.id); return y && y.done && !x.done ? { ...x, done: y.done, back: y.back } : x; });
    return out;
  }

  /* ---------- 파일로 나누기 ---------- */
  // 최근 사흘과 앞으로의 일은 live에, 나머지는 달마다 한 파일. 그래야 타이머를 한 번 눌러도 작은 파일 하나만 오간다.
  function split(d, now) {
    const cut = C.addDays(C.dayKey(now, d.settings.startHour), -2), P = {}, live = { ...d, tasks: [], sessions: [], days: {} };
    const at = k => k >= cut ? live : (P['m-' + k.slice(0, 7)] = P['m-' + k.slice(0, 7)] || { tasks: [], sessions: [], days: {} });
    for (const x of [...d.tasks].sort((a, b) => a.id < b.id ? -1 : 1)) at(x.date).tasks.push(x);
    for (const x of [...d.sessions].sort((a, b) => a.s - b.s || (a.id < b.id ? -1 : 1))) at(C.dayKey(x.s, d.settings.startHour)).sessions.push(x);
    for (const k of Object.keys(d.days || {})) if (Object.keys(d.days[k] || {}).length) at(k).days[k] = d.days[k];
    P.live = live; return Object.fromEntries(Object.entries(P).map(([k, v]) => [k, text(v)]));
  }
  function join(parts) {
    const d = JSON.parse(parts.live.text); d.days = d.days || {}; const T = byId(d.tasks), S = byId(d.sessions);
    for (const k in parts) if (k !== 'live') { const p = JSON.parse(parts[k].text); for (const x of p.tasks) if (!T.has(x.id)) { T.set(x.id, x); d.tasks.push(x); } for (const x of p.sessions) if (!S.has(x.id)) { S.set(x.id, x); d.sessions.push(x); } Object.assign(d.days, { ...p.days, ...d.days }); }
    return d;
  }

  /* ---------- 잠그기 ---------- */
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); }, un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const url64 = u => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), unurl = s => un64(s.replace(/-/g, '+').replace(/_/g, '/'));
  const pipe = async (u, s) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(s)).arrayBuffer()), utf = new TextEncoder();
  const newKey = () => url64(crypto.getRandomValues(new Uint8Array(32)));
  const imp = k => crypto.subtle.importKey('raw', unurl(k), 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function lock(key, name, str) {
    let u = utf.encode(str), z = 0; if (typeof CompressionStream !== 'undefined') { u = await pipe(u, new CompressionStream('gzip')); z = 1; }
    const iv = crypto.getRandomValues(new Uint8Array(12)), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf.encode(name) }, key, u)), o = new Uint8Array(13 + c.length); o[0] = z; o.set(iv, 1); o.set(c, 13); return b64(o);
  }
  async function open(key, name, s) {
    let u; try { u = un64(s.trim()); const p = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(1, 13), additionalData: utf.encode(name) }, key, u.subarray(13)); u = u[0] ? await pipe(new Uint8Array(p), new DecompressionStream('gzip')) : new Uint8Array(p); } catch (e) { throw fail('key'); }
    return new TextDecoder().decode(u);
  }

  /* ---------- 연결 코드 ---------- */
  const code = c => `mysi1.${c.owner}/${c.repo}.${c.token}.${c.key}`;
  function readCode(s) { const m = String(s || '').replace(/\s/g, '').match(/mysi1\.([\w-]{1,40})\/([\w-]{1,60})\.([A-Za-z0-9_]{20,255})\.([\w-]{43})/); return m ? config({ owner: m[1], repo: m[2], token: m[3], key: m[4] }) : null; }
  // 같은 저장소라도 열쇠가 바뀌면 다른 연결로 본다
  const config = c => ({ ...c, id: 'k' + [...(c.owner + '/' + c.repo + '/' + c.key)].reduce((h, x) => Math.imul(h ^ x.charCodeAt(0), 16777619) >>> 0, 2166136261).toString(36) });

  /* ---------- 저장소와 주고받기 ---------- */
  const fail = (code, more) => Object.assign(new Error(code), { code }, more);
  const FILE = /^(live|m-\d{4}-\d\d)\.txt$/, WHO = { name: '몇시끝', email: 'mysi@app.invalid' };
  function repo(cfg, get = fetch) {
    const base = `https://api.github.com/repos/${cfg.owner}/${cfg.repo}`; let key = null, branch = cfg.branch || 'main';
    async function call(path, { method = 'GET', body, etag, raw, ok = [] } = {}) {
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 20000); let r;
      try { r = await get(base + path, { method, signal: stop.signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + cfg.token, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(etag ? { 'If-None-Match': etag } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); if (r.ok && raw) r.data = await r.text(); else if (r.status !== 304 && r.status !== 204) r.data = await r.json().catch(() => ({})); }
      catch (e) { throw fail('offline'); } finally { clearTimeout(t); }
      if (r.ok || r.status === 304 || ok.includes(r.status)) return r;
      const left = r.headers.get('x-ratelimit-remaining'), wait = +r.headers.get('retry-after') || 0;
      if (r.status === 429 || (r.status === 403 && (wait || left === '0' || /rate limit/i.test((r.data || {}).message || '')))) throw fail('limit', { wait: wait || 60 });
      throw fail(r.status === 401 ? 'auth' : r.status === 403 ? 'denied' : r.status === 404 ? 'missing' : 'other', { status: r.status, message: (r.data || {}).message });
    }
    // 연결할 때 한 번: 저장소가 있고, 비공개이고, 쓸 수 있는지
    async function check() { const r = (await call('')).data; if (!r.private) throw fail('public'); if (r.permissions && r.permissions.push === false) throw fail('denied'); branch = cfg.branch = r.default_branch || 'main'; return branch; }
    // 달라진 것이 있으면 새 모습을, 그대로면 null
    async function pull(rep) {
      let r = await call(`/git/ref/heads/${branch}`, { etag: rep && rep.etag, ok: [404, 409] });
      if (r.status === 404 || r.status === 409) { await check(); return { head: null, n: 0, parts: {} }; }
      if (r.status === 304) return null; const etag = r.headers.get('etag'), head = r.data.object.sha; if (rep && rep.head === head) { rep.etag = etag; return null; }
      const c = (await call('/git/commits/' + head)).data, n = +((c.message || '').match(/^몇시끝 (\d+)/) || [])[1] || 0;
      if (rep && rep.head && n && n < rep.n) return null; // 방금 올린 것이 아직 안 보이는 옛 모습
      const tree = (await call('/git/trees/' + c.tree.sha)).data, parts = {}; key = key || await imp(cfg.key);
      if (cfg.fresh && !(rep && rep.parts.live)) return { head, tree: c.tree.sha, n, etag, parts, junk: tree.tree.filter(f => FILE.test(f.path)).map(f => f.path.replace('.txt', '')) }; // 열쇠를 잃은 옛 기록은 비우고 새로 시작한다
      await Promise.all(tree.tree.filter(f => FILE.test(f.path)).map(async f => { const k = f.path.replace('.txt', ''), old = rep && rep.parts[k]; parts[k] = old && old.sha === f.sha ? old : { sha: f.sha, ...unpack(await open(key, k, (await call('/git/blobs/' + f.sha, { raw: true })).data)) }; }));
      return { head, tree: c.tree.sha, n: n || (rep ? rep.n : 0), etag, parts };
    }
    const unpack = s => { const i = s.indexOf('\n'); return { at: +s.slice(0, i), text: s.slice(i + 1) }; };
    // 바뀐 파일만 한 번에 올린다. 그사이 다른 기기가 올렸으면 conflict
    async function push(rep, P, at) {
      key = key || await imp(cfg.key); if (!rep.head) { await call('/contents/README.md', { method: 'PUT', ok: [409, 422], body: { message: '몇시끝', content: b64(utf.encode('# 몇시끝 기록\n\n몇시끝 앱이 기기끼리 기록을 맞추는 데 쓰는 저장소예요. 내용은 잠겨 있어서 앱에서만 볼 수 있어요. 지우면 기기끼리 맞출 수 없어요.\n')), author: WHO, committer: WHO, branch } }); throw fail('conflict'); }
      const names = Object.keys(P).filter(k => !rep.parts[k] || rep.parts[k].text !== P[k]), off = [...Object.keys(rep.parts), ...(rep.junk || [])].filter(k => !P[k]); if (!names.length && !off.length) return rep;
      const files = await Promise.all(names.map(async k => ({ path: k + '.txt', mode: '100644', type: 'blob', content: await lock(key, k, at + '\n' + P[k]) })));
      const tree = (await call('/git/trees', { method: 'POST', body: { base_tree: rep.tree, tree: [...files, ...off.map(k => ({ path: k + '.txt', mode: '100644', type: 'blob', sha: null }))] } })).data;
      const n = rep.n + 1, c = (await call('/git/commits', { method: 'POST', body: { message: '몇시끝 ' + n, tree: tree.sha, parents: [rep.head], author: WHO, committer: WHO } })).data;
      const r = await call(`/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: c.sha, force: false }, ok: [409, 422] }); if (!r.ok) throw fail('conflict');
      const sha = Object.fromEntries(tree.tree.map(f => [f.path.replace('.txt', ''), f.sha]));
      return { head: c.sha, tree: tree.sha, n, etag: null, parts: Object.fromEntries(Object.keys(P).map(k => [k, names.includes(k) ? { sha: sha[k], at, text: P[k] } : rep.parts[k]])) };
    }
    return { check, pull, push };
  }

  /* ---------- 맞추기 ---------- */
  // io: { state(), apply(doc, id), get(), set(rep), now() }. apply는 받은 id를 state().link에 꼭 새겨야 한다. 이게 없으면 지운 것과 원래 없던 것을 가릴 수 없다.
  function link(cfg, io, get) {
    const R = repo(cfg, get), nap = io.nap || (ms => new Promise(ok => setTimeout(ok, ms))); let going = null, again = false, mem = null; const keep = r => { mem = { ...r, id: cfg.id }; return io.set(mem); }, put = m => { io.apply(m, cfg.id); if (io.state().link !== cfg.id) throw fail('other', { message: 'link' }); };
    async function round() {
      let rep = await io.get(); if (rep && rep.id !== cfg.id) rep = null; if (mem && (!rep || mem.n > rep.n)) rep = mem; // 저장이 안 됐어도 켜 있는 동안은 기억한다
      for (let i = 0; i < 6; i++) {
        const got = await R.pull(rep), S = io.state(), linked = S.link === cfg.id && rep && rep.parts.live, see = got || rep;
        if (got && !got.parts.live && linked) rep = got; // 저장소가 비워졌으면 지운 게 아니라 처음부터 다시 올린다
        else if (see && see.parts.live && (got || !linked)) {
          const L = doc(S), opt = { now: io.now(), lat: S.at, rat: Math.max(...Object.values(see.parts).map(p => p.at || 0)) }, O = join(see.parts), M = linked ? merge(join(rep.parts), L, O, opt) : S.link === cfg.id ? merge(null, L, O, opt) : first(L, O, opt); // 맞춘 적은 있는데 그 모습을 잃어버렸으면, 지우지 않고 모으기만 한다
          if (!linked || !same(M, L)) put(M);
        } else if (S.link !== cfg.id) put(null);
        if (got) { rep = got; } if (got || !linked) await keep(rep);
        const T = io.state(), P = split(doc(T), io.now()); if (Object.keys(P).every(k => rep.parts[k] && rep.parts[k].text === P[k]) && Object.keys(rep.parts).every(k => P[k])) return;
        try { rep = await R.push(rep, P, T.at || io.now()); await keep(rep); }
        catch (e) { if (e.code !== 'conflict') throw e; await nap(i ? 300 * 2 ** i * (.7 + Math.random() * .6) : 50); }
      }
      throw fail('busy');
    }
    // 겹쳐 부르면 끝난 뒤 한 번 더 돈다
    function sync() { if (going) { again = true; return going; } going = (async () => { try { do { again = false; await round(); } while (again); } finally { going = null; } })(); return going; }
    return { sync, check: R.check, cfg };
  }
  return { LOCAL, doc, merge, first, split, join, text, same, core, seg, newKey, code, readCode, config, repo, link, lock, open, imp, blank };
});
