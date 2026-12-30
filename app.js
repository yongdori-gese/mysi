/* 몇시끝 — 화면과 동작 */
(() => {
'use strict';
const C = window.Core, MIN = C.MIN;
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => Date.now();
const VERSION = '1.9.4';

/* ================= 저장 ================= */
const KEY = 'mysi.state';
let S, storageOk = true, backupOk = true;
const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } } };
function idb() {
  return new Promise((ok, no) => {
    let r; try { r = indexedDB.open('mysi', 1); } catch (e) { return no(e); }
    r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function kv(mode, fn) {
  const db = await idb();
  return new Promise((ok, no) => { const tx = db.transaction('kv', mode), q = fn(tx.objectStore('kv')); tx.oncomplete = () => { db.close(); ok(q && q.result); }; tx.onerror = tx.onabort = () => { db.close(); no(tx.error); }; });
}
const kvGet = k => kv('readonly', s => s.get(k)).catch(() => undefined);
const kvSet = (k, v) => kv('readwrite', s => s.put(v, k)).catch(() => {});
const kvDel = k => kv('readwrite', s => s.delete(k)).catch(() => {});

let mirrorT;
/* 이 기기. 어느 기기에서 타이머를 만졌는지 적어 두어, 다른 기기가 그 측정을 자기 것으로 착각하지 않게 한다. */
const Y = window.Sync || null;
const ME = { id: ls.get('mysi.dev'), name: matchMedia('(pointer:coarse)').matches ? Math.min(screen.width, screen.height) >= 600 ? '패드' : '휴대폰' : '컴퓨터' };
if (!/^\w{6,}$/.test(ME.id || '')) { ME.id = C.uid(); ls.set('mysi.dev', ME.id); }
let runWas = '', byClock = false, actAt = 0; // 타이머의 지난 모습, 저절로 바뀌는 중인지, 알림창에서 누른 시각
function save() {
  const run = Y ? Y.core(S.active) : '', turn = run !== runWas; runWas = run; if (turn && !byClock) S.turn = { at: actAt || now(), dev: ME.id, name: ME.name };
  S.at = now(); persist(); linkTouch(turn);
}
function persist() {
  const json = JSON.stringify(S);
  storageOk = ls.set(KEY, json); // 여기가 막히면 두 번째 저장소에 바로 쓴다
  clearTimeout(mirrorT); mirrorT = setTimeout(() => backup(json), storageOk ? 1500 : 0);
}
// 매일 하나씩, 최근 7일치 사본을 다른 저장소에도 남긴다.
async function backup(json) {
  const k = 'snap-' + today(); const at = S.at;
  // 다른 창이 더 새로 쓴 사본은 덮지 않는다
  backupOk = await kv('readwrite', s => { const g = s.get(k); g.onsuccess = () => { const m = /"at":(\d+)[,}][^{}]*$/.exec(g.result || ''); if (!m || +m[1] <= at) s.put(json, k); }; }).then(() => true, () => false); if (!storageOk && !backupOk) render();
  const keys = await kv('readonly', s => s.getAllKeys()).catch(() => []);
  for (const x of (keys || []).filter(x => String(x).startsWith('snap-')).sort().slice(0, -7)) kvDel(x);
}
async function load() {
  const raw = ls.get(KEY); let s = null;
  if (raw) { try { s = C.normalize(JSON.parse(raw)); } catch (e) { ls.set(KEY + '.broken', raw); } }
  const keys = await kv('readonly', s => s.getAllKeys()).catch(() => []);
  for (const k of (keys || []).filter(x => String(x).startsWith('snap-')).sort().reverse()) {
    let b = null; try { b = C.normalize(JSON.parse(await kvGet(k))); } catch (e) {}
    if (!b) continue;
    if (!s) { s = b; delete s.link; setTimeout(() => toast('저장된 사본에서 기록을 되살렸어요.'), 600); }
    else if (s.at && b.at > s.at) s = b; // 저장 공간이 모자라 두 번째 저장소에만 쓴 경우
    break;
  }
  return s || C.fresh();
}

/* ================= 상태 도우미 ================= */
const today = () => C.dayKey(now(), S.settings.startHour);
const subj = id => S.subjects.find(s => s.id === id) || (S.gone || []).find(s => s.id === id) || { id: null, name: '기타', color: 'x' };
const col = id => `--c:var(--c${subj(id).color})`;
const task = id => S.tasks.find(t => t.id === id);
const day = k => S.days[k] || (S.days[k] = {});
const maxOrder = k => C.tasksOn(S, k).reduce((m, t) => Math.max(m, t.o || 0), 0);
const carry = () => { const k = today(); return S.tasks.filter(t => !t.done && !t.rid && !t.dropped && t.date < k).sort((a, b) => a.date < b.date ? -1 : 1); };

// 계획을 바꾼 만큼은 '밀린 시간'으로 치지 않도록 기준 시각도 같이 옮긴다.
function commit(fn, opt = {}) {
  if (!opt.undo) hideUndo();
  const k = today(), prev = opt.undo ? JSON.stringify(S) : null, d = day(k);
  const before = opt.plan && d.base ? C.forecast(S, k, now()) : null;
  const r = fn();
  if (before) { const after = C.forecast(S, k, now()); if (!before.empty && !after.empty) d.base += after.end - before.end; else if (before.empty && !after.empty) d.base = after.end; }
  save(); render();
  if (opt.undo) toast(opt.undo, '되돌리기', () => { S = C.normalize(JSON.parse(prev)); save(); afterTimer(); render(); });
  return r;
}
function ensureRoutines() {
  const k = today(), d = day(k), seen = d.routines || (d.routines = []), w = C.dowOf(k); let add = 0, T;
  for (const r of S.routines) if (r.days.includes(w) && !seen.includes(r.id)) { /* 어느 기기에서 만들어도 같은 이름표 */ const id = r.id + '-' + k.replace(/-/g, ''); if (!same(r, k) && !task(id)) S.tasks.push({ ...fromRoutine(r, k, maxOrder(k) + 1, T || (T = C.typicals(S, now()))), id }); seen.push(r.id); add++; }
  if (foldPlain() + relearn() + add) save();
}
// 학습 범위. 날짜별로 정한 것이 먼저고, 없으면 요일 계획에 늘 같은 것으로 적어 둔 것
const rangeOf = t => t.range || (t.rid && (S.routines.find(r => r.id === t.rid) || {}).range) || '';
const tn = t => t.title + (rangeOf(t) ? ' ' + rangeOf(t) : '');
const bk = t => C.bookKey(t.subjectId, t.title), rangeHtml = t => rangeOf(t) ? `<span class="rng">${esc(rangeOf(t))}</span>` : '';
const loose = t => !t.done && !(S.active && S.active.taskId === t.id); // 끝냈거나 재고 있는 일은 건드리지 않는다
// 같은 날 같은 교재에 날짜별 범위가 있으면, 요일 계획이 만든 빈 일은 그 일에 합친다. 재 둔 시간도 함께 옮긴다
function foldPlain() {
  const k = today(), by = new Map(); let n = 0;
  for (const t of S.tasks) if (t.range && !t.done && t.date >= k) { const x = t.date + bk(t), y = by.get(x); if (!y || (t.o || 0) < (y.o || 0)) by.set(x, t); }
  if (!by.size) return 0;
  const gone = new Map(); for (const t of S.tasks) if (t.rid && !t.range && !t.solo && !t.done && !t.did && t.date >= k) { const y = by.get(t.date + bk(t)); if (y) gone.set(t.id, y.id); }
  if (!gone.size) return 0;
  for (const x of S.sessions) if (gone.has(x.taskId)) { x.taskId = gone.get(x.taskId); n++; } if (S.active && gone.has(S.active.taskId)) S.active.taskId = gone.get(S.active.taskId);
  S.tasks = S.tasks.filter(t => !gone.has(t.id)); return gone.size;
}
// 앞날의 일도 새로 잰 시간을 따라간다. 직접 정한 시간은 그대로 둔다
let learnt = '';
function relearn() {
  if (!S.tasks.some(t => t.auto && !t.done)) return 0;
  let a = 0, d = 0; for (const x of S.sessions) a += x.e % 1e9 - x.s % 1e9; for (const t of S.tasks) if (t.done) d += t.done % 1e6;
  const sig = [S.sessions.length, a, d, S.tasks.length, today()].join(); if (sig === learnt) return 0; learnt = sig;
  const T = C.typicals(S, now()), l = []; for (const t of S.tasks) if (t.auto && loose(t)) { const v = T.get(t.subjectId, t.title); if (v && (t.est !== v || t.auto !== 1)) l.push([t, v]); }
  if (!l.length) return 0; const k = today(), D = day(k), f = D.base && l.some(([t]) => t.date === k) ? C.forecast(S, k, now()) : null;
  for (const [t, v] of l) { t.est = v; t.auto = 1; }
  if (f && !f.empty) { const g = C.forecast(S, k, now()); if (!g.empty) D.base += g.end - f.end; } return l.length;
}
const same = (r, k) => S.tasks.some(t => t.date === k && (t.subjectId || null) === (r.subjectId || null) && C.bookKey('', t.title) === C.bookKey('', r.title)); // 과목이 다르면 이름이 같아도 다른 일
// 시간을 정하지 않은 일은 지난 기록으로 어림하고, 처음 하는 일은 한 시간으로 잡는다
const guess = (est, sid, title, T, first) => { if (est) return { est }; const v = (T || C.typicals(S, now())).get(sid, title); return v ? { est: v, auto: 1 } : first ? { est: first === true ? C.FIRST_EST : first, auto: 2 } : { est: null }; };
const fromRoutine = (r, k, o, T) => ({ id: C.uid(), rid: r.id, date: k, subjectId: r.subjectId, title: r.title, ...guess(r.est, r.subjectId, r.title, T, true), at: r.at, must: r.must, amount: r.amount, unit: r.unit, link: r.link, o });
// 앞으로의 날짜는 요일 계획을 넣은 것처럼 미리 계산한다.
function preview(k) {
  if (k <= today()) return S;
  const w = C.dowOf(k), off = (S.days[k] || {}).routines || [], T = C.typicals(S, now()), v = S.routines.filter(r => r.days.includes(w) && !off.includes(r.id) && !same(r, k)).map((r, i) => ({ ...fromRoutine(r, k, 1e6 + i, T), virtual: true }));
  return { ...S, tasks: S.tasks.concat(v) };
}

/* ================= 타이머 ================= */
const runMs = a => S.sessions.reduce((t, x) => x.run === a.id ? t + x.e - x.s : t, 0) + (a.runFrom ? now() - a.runFrom : 0);
function closeSeg(at) {
  const a = S.active; if (!a || !a.runFrom) return;
  const p = S.sessions[S.sessions.length - 1]; // 재는 방식만 바꿨으면 앞 기록을 그대로 늘린다
  if (p && p.run === a.id && p.e === a.runFrom && p.taskId === a.taskId && p.subjectId === a.subjectId) p.e = Math.max(p.e, at);
  else if (at - a.runFrom >= 5000) S.sessions.push({ id: a.id + '-' + a.runFrom.toString(36), run: a.id, taskId: a.taskId, subjectId: a.subjectId, s: a.runFrom, e: at }); // 두 기기에서 함께 닫혀도 같은 이름표
  a.runFrom = null;
}
function start({ taskId, subjectId }) {
  hideUndo();
  const t = task(taskId), at = now(), was = S.active;
  if (was && (taskId ? was.taskId === taskId : was.subjectId === subjectId)) { if (!was.runFrom) resume(); return openFocus(); } // 재고 있던 걸 다시 누르면 이어서
  if (was && t && !t.done && t.date === today() && (was.subjectId || null) === (t.subjectId || null)) { pickTask(taskId); if (!S.active.runFrom) resume(); return openFocus(); } // 같은 과목이면 타이머는 그대로 두고 하는 일만 바꾼다
  const back = t && t.date !== today() && !t.done ? { date: t.date, o: t.o } : null, prev = was || back ? JSON.stringify(S) : null, ran = was ? runMs(was) / MIN : 0;
  if (was) { closeSeg(at); settleMove(was); }
  if (t && t.did && t.didMin == null) t.didMin = C.spent(S, t.id, at);
  const m = S.settings.mode || { type: 'free' };
  S.active = { id: C.uid(), taskId: t ? t.id : null, subjectId: t ? t.subjectId : subjectId, runFrom: at, roundMs: 0, round: 1, mode: { ...m }, back };
  const d = day(today());
  if (t && t.date !== today() && !t.done) { leave(t); t.date = today(); t.o = maxOrder(t.date) + 1; }
  if (!d.started) { d.started = at; const f = C.forecast(S, today(), at); d.base = f.empty ? null : f.end; }
  audio(); save(); afterTimer(); render(); openFocus();
  if (was || back) toast(was ? `${subj(S.active.subjectId).name} 측정으로 바꿨어요.${ran >= 1 ? ` 앞에서 잰 ${C.dur(ran)}은 저장했어요.` : ''}` : `${C.dateText(back.date)} 할 일을 오늘로 가져왔어요.`, '되돌리기', () => { S = C.normalize(JSON.parse(prev)); save(); afterTimer(); render(); if ($('#focus').open) drawFocus(); });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
// 다른 날 할 일을 잘못 눌렀다가 1분도 안 재고 그만두면 원래 날짜로 돌려놓는다
function settleMove(a) {
  const t = a.back && task(a.taskId); if (!t || t.done || t.date !== today()) return;
  if (S.sessions.reduce((m, x) => x.run === a.id ? m + x.e - x.s : m, 0) < MIN) { t.date = a.back.date; t.o = a.back.o; }
}
function pause(at = now()) {
  const a = S.active; if (!a || !a.runFrom) return; hideUndo();
  a.roundMs = (a.roundMs || 0) + (at - a.runFrom); closeSeg(at); a.pausedAt = at; save(); afterTimer(); render();
}
function resume(at = now()) {
  const a = S.active; if (!a || a.runFrom) return; hideUndo();
  if (a.restFrom) { a.restFrom = null; a.missed = null; a.roundMs = 0; a.round = (a.round || 1) + 1; a.restRang = false; }
  a.runFrom = at; a.pausedAt = null; audio(); save(); afterTimer(); render();
}
// 시각만으로 계산하므로 화면이 꺼져 있었어도 정확하다.
function reconcile() { if (byClock || !S.active || (!mine() && document.visibilityState !== 'visible')) return; byClock = true; try { onClock(); } finally { byClock = false; } }
function onClock() {
  const a = S.active;
  const t = now(), m = a.mode;
  if (m.type === 'pomo') {
    const [w, r] = S.settings.pomo;
    if (a.runFrom) {
      const end = a.runFrom + w * MIN - (a.roundMs || 0);
      if (t >= end) { closeSeg(Math.max(end, S.active.runFrom)); a.restFrom = end; a.restRang = false; hideUndo();
        a.missed = t - end >= 60000 ? 'late' : document.visibilityState !== 'visible' ? 'bg' : null; // 종을 못 들었을 수 있으면 돌아왔을 때 물어본다
        if (t - end < 60000) ring(`${w}분 집중 끝. ${r}분 쉬어요.`); save(); afterTimer(); render(); }
    } else if (a.restFrom && !a.restRang && t >= a.restFrom + r * MIN) { a.restRang = true; if (t - a.restFrom - r * MIN < 60000) ring('쉬는 시간이 끝났어요.'); save(); }
  } else if (m.type === 'exam' && a.runFrom && !a.rang) {
    const past = runMs(a) - (a.base || 0) - m.min * MIN;
    if (past >= 0) { a.rang = true; a.endAt = t - past; a.late = past >= 60000 || document.visibilityState !== 'visible'; save(); if (past < 60000) ring(`${m.min}분이 다 됐어요.`); }
  }
}
function endRun(at = now()) { // 측정을 닫고 결과를 돌려준다
  const a = S.active; if (!a) return null;
  closeSeg(at); const min = S.sessions.reduce((t, x) => x.run === a.id ? t + x.e - x.s : t, 0) / MIN;
  settleMove(a); S.active = null; save(); afterTimer();
  return { run: a.id, taskId: a.taskId, subjectId: a.subjectId, min, exam: a.mode.type === 'exam', examMin: a.mode.min, endAt: a.mode.type === 'exam' ? a.endAt : null, away: a.away || [] };
}
// 이 기기에서 재고 있는지. 다른 기기에서 시작했으면 '화면을 떠나 있었다'고 묻지 않는다.
const mine = () => !sync || !S.turn || S.turn.dev === ME.id;
function finish() {
  hideUndo(); // 끝낸 뒤에 되돌리기를 누르면 끝난 측정이 되살아난다
  if (S.active && S.active.missed && restGap() >= 2) return pomoSheet(true);
  if (S.active && S.active.late && examPast() >= 2) return examSheet();
  const r = endRun(); closeFocus(); render();
  if (!r) return;
  if (r.min < .1) return toast('너무 짧아서 기록하지 않았어요.');
  stopSheet(r);
}
// 타이머는 과목을 재고, 그 안에서 지금 무엇을 하는지만 고른다. 바꿔도 시간은 끊기지 않고 과목에 그대로 쌓인다
function pickTask(id) {
  const a = S.active, t = task(id); if (!a || !t || t.done) return; hideUndo(); const at = now();
  if (a.runFrom && at - a.runFrom >= 5000) { a.roundMs = (a.roundMs || 0) + at - a.runFrom; closeSeg(at); a.runFrom = at; }
  settleMove(a); a.back = null; a.taskId = a.taskId === id ? null : id;
  if (a.taskId && t.did && t.didMin == null) t.didMin = C.spent(S, t.id, at);
  save(); afterTimer(); render();
}
// 재는 화면에서 체크하면 줄만 긋고 타이머는 계속 간다
function checkIn(id) {
  const a = S.active, t = task(id); if (!a || !t) return; if (t.done) return uncheck(t);
  if (a.taskId === id) { a.back = null; pickTask(id); }
  t.back = { date: t.date, o: t.o, did: t.did || 0, didMin: t.didMin == null ? null : t.didMin }; t.done = now(); if (t.amount) t.did = t.amount;
  buzz(14); save(); render();
}
function complete(id) {
  const t = task(id); if (!t) return;
  if (t.done) return uncheck(t);
  const prev = JSON.stringify(S), a = S.active, back = { date: t.date, o: t.o, did: t.did || 0, didMin: t.didMin == null ? null : t.didMin };
  if (a && a.taskId === id) { const at = now(); if (a.runFrom) back.run = { ...a, roundMs: (a.roundMs || 0) + at - a.runFrom, runFrom: at }; endRun(at); closeFocus(); }
  t.done = now(); t.back = back; if (t.amount) t.did = t.amount;
  if (t.date !== today()) { const d = t.done; t.done = null; leave(t); t.done = d; t.date = today(); }
  marking = settling = id; clearTimeout(settleT); settleT = setTimeout(() => { settling = null; if (!dragging) render(); }, 1600); // 줄이 그어지는 걸 보여 준 뒤 아래로 내린다
  buzz(14); save(); render(); marking = null;
  const real = C.spent(S, id, now()), left = C.tasksOn(S, today()).filter(x => !x.done).length;
  if (real < 1) return toast('끝! 재지 않은 일이에요.', '걸린 시간 적기', () => sessSheet(null, today(), id));
  const quick = C.speeds(S, now()).get(t.subjectId);
  if (t.auto !== 2 && t.est >= 15 && real < t.est / 3 && !(quick && quick.n >= 3 && quick.raw < .5)) return toast(`${C.dur(real)}만 쟀어요. 타이머를 늦게 켰다면 적어 주세요.`, '더 적기', () => sessSheet(null, today(), id));
  toast(real >= 5 && t.auto === 2 ? `${C.dur(real)} 걸렸어요. 다음부터 이 시간으로 계산해요.` : real >= 3 && t.est ? `${t.auto ? '보통' : '예상'} ${C.dur(t.est)}, ${t.auto ? '오늘' : '실제'} ${C.dur(real)}` : left ? `끝! ${left}개 남았어요.` : '오늘 할 일을 다 끝냈어요.', '되돌리기', () => { S = C.normalize(JSON.parse(prev)); save(); afterTimer(); render(); });
}
// 체크를 풀면 체크하기 전으로: 하던 분량, 원래 날짜, 방금까지 재던 타이머
function uncheck(t) {
  const b = t.back, go = b && b.run && !S.active && now() - b.run.runFrom < 5 * MIN;
  commit(() => {
    t.done = null; t.back = null;
    if (b) { t.did = b.did; t.didMin = b.didMin; if (t.date !== b.date) { t.date = b.date; t.o = b.o; } if (go) S.active = b.run; }
    else if (t.amount) { t.did = 0; t.didMin = null; }
  }, { undo: go ? '다시 할 일로 돌리고, 재던 시간도 이어서 재요.' : b && b.date !== t.date ? `${C.dateText(b.date)} 할 일로 돌렸어요.` : '다시 할 일로 돌렸어요.' });
  if (go) afterTimer();
}
let marking = null, settling = null, settleT;

/* 화면 꺼짐 방지, 소리, 진동, 알림 */
let lock = null, ac = null, noise = null;
async function wake() {
  const need = $('#focus').open && S.active && document.visibilityState === 'visible';
  try {
    if (need && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); }
    else if (!need && lock) { await lock.release(); lock = null; }
  } catch (e) { lock = null; }
}
function audio() { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch (e) {} return ac; }
const buzz = p => { if (S.settings.vibrate && navigator.vibrate) try { navigator.vibrate(p); } catch (e) {} };
function ring(msg) {
  buzz([180, 90, 180]); toast(msg);
  if (S.settings.sound && audio()) [0, .28, .56].forEach((d, i) => {
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + d; o.frequency.value = [660, 660, 880][i];
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.25, t + .02); g.gain.exponentialRampToValueAtTime(.001, t + .5); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .55);
  });
  if (S.settings.notify && document.visibilityState !== 'visible') swReg.then(r => r && r.showNotification(msg, { tag: 'ring', icon: 'icons/icon-192.png', badge: 'icons/badge.png', vibrate: [200, 100, 200] })).catch(() => {});
}
function playNoise(kind) {
  if (noise) { noise.src.stop(); noise = null; }
  if (!kind || !audio()) return;
  const n = ac.sampleRate * 8, f = ac.sampleRate, buf = ac.createBuffer(1, n + f, f), d = buf.getChannelData(0); let b = 0, p = [0, 0, 0];
  for (let i = 0; i < n + f; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'white') d[i] = w * .12;
    else if (kind === 'brown') { b = (b + .02 * w) / 1.02; d[i] = b * 2.2; }
    else { p[0] = .99765 * p[0] + w * .099; p[1] = .963 * p[1] + w * .2965; p[2] = .57 * p[2] + w * 1.0527; d[i] = (p[0] + p[1] + p[2] + w * .1848) * .05; }
  }
  for (let i = 0; i < f; i++) d[i] = d[i] * (i / f) + d[n + i] * (1 - i / f); // 이음새 없애기
  const src = ac.createBufferSource(), g = ac.createGain(); src.buffer = buf; src.loop = true; src.loopEnd = n / f; g.gain.value = .6; src.connect(g).connect(ac.destination); src.start();
  noise = { kind, src };
}
let swReg = Promise.resolve(null);
async function notifyTimer() {
  const r = await swReg.catch(() => null); if (!r || !r.showNotification) return;
  try {
    const a = S.active;
    if (!a || !S.settings.notify || Notification.permission !== 'granted') { (await r.getNotifications({ tag: 'timer' })).forEach(n => n.close()); return; }
    const t = task(a.taskId), on = !!a.runFrom;
    await r.showNotification(t ? tn(t) : subj(a.subjectId).name, {
      body: on ? `${C.clockText(a.runFrom)}부터 측정하고 있어요` : a.restFrom ? '쉬는 시간이에요' : '잠깐 멈췄어요', tag: 'timer', silent: true, requireInteraction: true, icon: 'icons/icon-192.png', badge: 'icons/badge.png', timestamp: a.runFrom || now(),
      actions: [{ action: on ? 'pause' : 'resume', title: on ? '일시정지' : '이어서' }, { action: 'finish', title: '끝내기' }]
    });
  } catch (e) { /* 알림을 못 써도 측정에는 영향 없음 */ }
}
function afterTimer() { notifyTimer(); wake(); if (!S.active && noise) playNoise(null); }
async function readCmds() { // 알림창 버튼으로 누른 것 반영
  const q = await kvGet('cmds'); if (!q || !q.length) return;
  await kvDel('cmds');
  for (const c of q) { const a = S.active; if (!a) break; actAt = c.at; if (c.type === 'pause' && a.runFrom && c.at > a.runFrom) pause(c.at); if (c.type === 'resume' && !a.runFrom) resume(c.at); } actAt = 0;
}

/* ================= 그림 조각 ================= */
const I = {
  play: '<svg viewBox="0 0 38 38" aria-hidden="true"><circle cx="19" cy="19" r="17.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15.5 12.5v13l10.5-6.5z" fill="currentColor"/></svg>',
  live: '<svg viewBox="0 0 38 38" aria-hidden="true"><circle cx="19" cy="19" r="17.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12.5 21v-4M17 25V13M21.5 23v-8M26 21v-4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  p: '<svg viewBox="0 0 26 26" fill="currentColor" aria-hidden="true"><path d="M8 5l13 8-13 8z"/></svg>',
  pause: '<svg viewBox="0 0 26 26" fill="currentColor" aria-hidden="true"><path d="M7 5h4v16H7zM15 5h4v16h-4z"/></svg>',
  x: '<svg viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 4l14 14M18 4L4 18"/></svg>',
  down: '<svg viewBox="0 0 26 26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9.5l8 8 8-8"/></svg>',
  l: '<svg viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3l-8 8 8 8"/></svg>',
  r: '<svg viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3l8 8-8 8"/></svg>',
  up: '<svg viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 13.5L11 7l6.5 6.5"/></svg>',
  dn: '<svg viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 8.5L11 15l6.5-6.5"/></svg>',
  grip: '<svg viewBox="0 0 22 22" width="22" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h14M4 11h14M4 15h14"/></svg>',
  wave: '<svg viewBox="0 0 26 26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 11v4M8.5 7v12M13 10v6M17.5 5v16M22 11v4"/></svg>'
};
const hmin = min => { min = Math.round(min); return Math.floor(min / 60) + ':' + C.pad(min % 60); };
const hms = ms => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600); return (h ? h + ':' + C.pad(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ':' + C.pad(s % 60); };
const spanText = (s, e) => { const a = C.clock(s), b = C.clock(e); return `${a.half} ${a.time}~${a.half === b.half ? '' : b.half + ' '}${b.time}`; };
const pct = x => Math.max(0, Math.min(100, x)).toFixed(3) + '%';

function ribbon(f, list) {
  const n = now(), k = today(), H = C.HOUR;
  let a = Math.min(n, list.length ? list[0].s : n), b = Math.max(f.bed, f.empty ? 0 : f.end, n);
  a = Math.floor(a / H) * H; b = Math.ceil(b / H) * H; if (b - a < 4 * H) a = b - 4 * H;
  const x = t => pct((t - a) / (b - a) * 100), bar = (s, e, cls, id) => `<b class="${cls}" style="left:${x(s)};width:${pct((e - s) / (b - a) * 100)};${id ? col(id) : ''}"></b>`;
  const px = Math.min(560, ($('#app').clientWidth || 412) - 40) * H / (b - a), step = [1, 2, 3, 6, 12, 24].find(s => px * s >= 17) || 24; // 숫자가 겹치지 않을 만큼만 적는다
  let marks = '', hrs = ''; for (let t = a; t <= b; t += H) { const h = new Date(t).getHours(), on = h % step === 0; marks += `<i class="${on ? '' : 's'}" style="left:${x(t)}"></i>`; if (on) hrs += `<span style="left:${x(t)}">${h % 12 || 12}</span>`; }
  const nx = (n - a) / (b - a) * 100, bx = (f.bed - a) / (b - a) * 100;
  const lab = (p, txt) => `<span class="lab ${p < 9 ? 'l' : p > 91 ? 'r' : ''}" style="left:${pct(p)}">${txt}</span>`;
  return `<div class="ribbon" role="img" aria-label="진한 칸은 공부한 시간, 빗금은 남은 할 일을 배치한 시간"><div class="hrs">${hrs}</div><div class="marks">${marks}</div><div class="bar">${f.blocks.map(z => bar(Math.max(z.s, a), Math.min(z.e, b), 'block')).join('')}${list.map(z => bar(z.s, z.e, '', z.subjectId || 'x')).join('')}${f.segs.map(z => bar(z.s, z.e, 'todo', z.subjectId || 'x')).join('')}</div><i class="now" style="left:${x(n)}"></i><i class="bed" style="left:${x(f.bed)}"></i>${Math.abs(nx - bx) > 24 ? lab(nx, '지금') : ''}${lab(bx, '취침 ' + C.clock(f.bed).time)}</div>`;
}

/* ================= 화면: 오늘 ================= */
let tab = 'today', ordering = false, backKey = null; const stay = new Map(); // backKey: 오늘 화면에서 보고 있는 지난 날
function heroHtml(f, list, tasks) {
  const n = now(), d = day(today()), left = tasks.filter(t => !t.done), all = C.sum(list);
  let ask, big, why = '', more = '';
  if (f.empty) {
    if (tasks.length) { ask = '오늘 할 일을 다 끝냈어요'; const last = Math.max(...tasks.map(t => t.done || 0)), c = C.clock(last); big = [c.half, c.time]; why = `마지막 할 일을 끝낸 시각이에요. 오늘 <b>${C.dur(all)}</b> 공부했어요.`; }
    else return `<div class="hero"><p class="ask">오늘 할 일은</p><p class="end" aria-hidden="true"><span class="half">몇 시</span><span class="num" style="opacity:.16">0:00</span><span class="tail">에 끝나요.</span></p>${list.length || f.blocks.length ? ribbon(f, list) : ''}</div>`;
  } else {
    const c = C.clock(f.end); big = [c.half, c.time];
    ask = S.active && S.active.runFrom ? '이 속도면' : '지금부터 하면';
    why = `${left.length}개, <b>${C.dur(f.work)}</b> 남았어요.`;
    const slip = d.started && d.base ? Math.round((f.end - d.base) / MIN) : 0, rested = !S.active && list.length ? (n - list[list.length - 1].e) / MIN : 0;
    if (!d.started) why += ' 미룬 만큼 이 시각도 밀려요.';
    else if (rested >= 10) why += ` <b>쉰 지 ${C.dur(rested)}</b> 됐어요.`;
    else if (slip >= 5 && slip < 120) why += ` 처음 시작할 때보다 <b>${C.dur(slip)} 밀렸어요.</b>`;
    else if (slip <= -5) why += ` 처음 시작할 때보다 <b>${C.dur(-slip)} 앞섰어요.</b>`;
    else if (f.over < 0) why += ` 취침까지 ${C.dur(-f.over)} 여유가 있어요.`;
    const t = S.active && task(S.active.taskId), past = t ? C.overrun(t, C.speeds(S, n).get(t.subjectId), C.spent(S, t.id, n)) : 0;
    if (past >= 1) { // 언제 끝날지 모르는 상태에서 아는 척하지 않는다
      ask = '빨라야';
      if (t.amount) more = `<button class="over" data-a="focus"><span>${t.amount}${esc(t.unit)} 중 몇 ${esc(t.unit)}까지 했나요?</span><span>적기</span></button>`;
      why = t.auto === 2 ? '처음 재는 일이라 얼마나 걸릴지 아직 몰라요. 끝내면 다음부터 그 시간으로 계산해요.' : `지금 하는 일이 ${t.auto ? '평소' : '예상'}보다 <b>${C.dur(past)}</b> 길어지고 있어요.`;
    }
  }
  return `<div class="hero${S.active ? ' mini' : ''}"><p class="ask">${ask}</p><p class="end"><span class="half">${big[0]}</span><span class="num">${big[1]}</span>${f.empty ? '' : '<span class="tail">에 끝나요.</span>'}</p><p class="why">${why}</p>${more}${!f.empty && f.over >= 1 ? `<button class="over" data-a="trim"><span>취침을 ${C.dur(f.over)} 넘겨요</span><span>계획 줄이기</span></button>` : ''}${ribbon(f, list)}</div>`;
}
function taskHtml(t, f, spd, used, opt = {}) {
  const seg = f && f.segs.filter(x => x.id === t.id), a = S.active, run = a && a.taskId === t.id && a.runFrom, u = used.get(t.id) || 0, sp = spd.get(t.subjectId);
  const m = [];
  if (t.done) m.push(u >= 1 ? `<span>${t.est && !t.auto ? `예상 ${C.dur(t.est)}, ` : ''}실제 <b>${C.dur(u)}</b></span>` : '<span>측정 없이 완료</span>');
  else {
    if (t.auto) { if (t.auto === 1) m.push(`<span>보통 ${C.dur(t.est)}</span>`); } else if (t.est) { const fix = sp && Math.abs(sp.ratio - 1) >= .08 ? t.est * sp.ratio : 0; m.push(`<span>${C.dur(t.est)}${fix ? `, 내 속도로 <b>${C.dur(fix)}</b>` : ''}</span>`); } else m.push(`<span>예상 시간 없음</span>`);
    if (seg && seg.length) {
      const s0 = seg[0].s, e0 = seg[seg.length - 1].e, mid = seg.length > 1 ? [...f.blocks.filter(b => b.s < e0 && b.e > s0).map(b => b.name), ...new Set(f.segs.filter(x => x.id !== t.id && x.s >= s0 && x.e <= e0).map(x => cutText((task(x.id) || { title: '다른 할 일' }).title, 12)))] : [];
      m.push(`<span>${spanText(s0, e0)}</span>`); if (mid.length) m.push(`<span>중간에 ${esc(mid.slice(0, 2).join(', '))}${mid.length > 2 ? ' 등' : ''}</span>`);
    }
    if (t.amount && t.did) m.push(`<span>${t.did}/${t.amount}${esc(t.unit)}</span>`);
    if (u >= 1) m.push(`<span>${C.dur(u)} 함</span>`);
    if (t.moved >= 2) m.push(`<span class="danger">${t.moved}번 미룸</span>`);
  }
  if (t.gone) { const r = task(t.id), at = r.done ? C.dayKey(r.done, S.settings.startHour) : r.date; return `<li class="task gone"><span class="box" aria-hidden="true">${I.r}</span><button class="body" data-a="edit" data-id="${t.id}"><span class="name"><span class="tx">${esc(t.title)}</span></span>${rangeHtml(t)}<span class="meta"><span>${at === today() ? '오늘' : C.dateText(at)}${r.done ? ' 끝냈어요' : '로 옮겼어요'}</span></span></button></li>`; }
  if (t.dropped) m.push('<span>안 하기로 함</span>');
  if (t.virtual) return `<li class="task"><button class="body" data-a="vday" data-id="${t.rid}" data-v="${t.date}" style="padding-left:38px"><span class="name">${t.must ? '<span class="must">필수</span>' : ''}${esc(t.title)}</span>${rangeHtml(t)}<span class="meta">${m.join('')}</span></button></li>`;
  return `<li class="task${t.done ? ' done' : ''}${run ? ' running' : ''}${marking === t.id ? ' marking' : ''}" data-id="${t.id}">
<button class="box" data-a="${opt.past ? 'bdone' : 'done'}" data-id="${t.id}" role="checkbox" aria-checked="${!!t.done}" aria-label="${esc(tn(t))} 완료"><i></i></button>
<button class="body" data-a="edit" data-id="${t.id}"><span class="name">${t.must && !t.done ? '<span class="must">필수</span>' : ''}<span class="tx">${esc(t.title)}</span></span>${rangeHtml(t)}<span class="meta">${m.join('')}</span></button>
${opt.past ? t.done ? '' : `<button class="chip tomv" data-a="bmove" data-id="${t.id}" aria-label="${esc(tn(t))} 오늘로 옮기기">오늘로</button>` : opt.order && !t.done ? `<span class="grip" data-grip aria-hidden="true">${I.grip}</span>` : t.done ? '' : `<button class="go" data-a="go" data-id="${t.id}" aria-label="${esc(tn(t))} ${run ? '측정 화면 열기' : '측정 시작'}">${run ? I.live : I.play}</button>`}</li>`;
}
// 과목별 묶음. 머리글을 누르면 접히고, 순서 바꾸기 중에는 과목째로 옮긴다.
function groupsHtml(st, k, f, spd, used, opt = {}) {
  const fold = S.settings.fold || {}, hide = opt.hide, sunk = t => !opt.past && t.done && t.id !== settling;
  let shown = [...C.groupsOn(st, k)]; const run = !opt.order && k === today() && S.active && S.active.taskId; // 재고 있는 일을 맨 위로
  if (run) shown = shown.map(([id, l]) => [id, [...l.filter(t => t.id === run), ...l.filter(t => t.id !== run)]]);
  if (opt.order) shown = shown.map(([id, l]) => [id, l.filter(t => !t.done)]).filter(([, l]) => l.length);
  else shown = shown.filter(([, l]) => !(hide && l.every(sunk))).map(([id, l]) => [id, [...l.filter(t => !sunk(t)), ...l.filter(sunk)]]);
  return shown.map(([id, l], i) => {
    const left = l.filter(t => !t.done && !t.gone && !(opt.past && t.dropped)), shut = fold[id || '-'] && !opt.order, need = left.reduce((m, t) => m + C.remaining(t, spd.get(t.subjectId), used.get(t.id) || 0), 0), name = subj(id).name;
    const head = `<i class="dot" style="${col(id)}"></i><span class="gn">${esc(name)}</span>${opt.order ? '' : `<span class="gc">${l.filter(t => t.done).length}/${l.length}</span>`}`;
    return `<div class="grp${left.length ? '' : ' all'}">${opt.order
      ? `<div class="gh">${head}</div>`
      : `<button class="gh" data-a="fold" data-id="${id || '-'}" aria-expanded="${!shut}">${head}<span class="gt">${left.length ? opt.past ? `${left.length}개 못 함` : C.dur(need) : opt.past && l.some(t => !t.done) ? '' : '끝'}</span><span class="ch">${shut ? I.dn : I.up}</span></button>`}
${shut ? '' : `<ul class="tasks">${l.filter(t => !(hide && sunk(t))).map(t => taskHtml(t, f, spd, used, opt)).join('')}</ul>`}</div>`;
  }).join('');
}
function paceHtml(all) {
  const u = C.usual(S, now()); if (!u || (u.sofar < 5 && all < 5)) return '';
  if (u.sofar < 5) return `<p class="pace">평소의 나는 <b>아직 시작하기 전</b>이에요.</p>`;
  const g = Math.round(all - u.sofar);
  return `<p class="pace">${Math.abs(g) < 5 ? '이 시각 평소의 나와 <b>비슷해요.</b>' : `이 시각 평소의 나보다 <b>${C.dur(Math.abs(g))} ${g > 0 ? '앞서요.' : '적어요.'}</b>`} <span class="sub">최근 ${u.days}일은 이때까지 평균 ${C.dur(u.sofar)}</span></p>`;
}
function tenHtml(k) {
  const c = C.cells(S, k, now()), h0 = S.settings.startHour, on = c.map((x, i) => x ? i : -1).filter(i => i >= 0);
  if (!on.length) return `<p class="empty">${k < today() ? '이 날은 잰 기록이 없어요.' : '아직 기록이 없어요. 측정을 시작하면 10분 단위로 칠해져요.'}</p>`;
  const r0 = Math.floor(on[0] / 6), r1 = Math.floor(on[on.length - 1] / 6); let s = '';
  for (let r = r0; r <= r1; r++) { s += `<div class="h">${(h0 + r) % 24}</div>`; for (let i = 0; i < 6; i++) { const x = c[r * 6 + i]; s += `<div class="c">${x ? `<i style="${col(x.id)}" title="${esc(subj(x.id).name)}"></i>` : ''}</div>`; } }
  return `<div class="ten" role="img" aria-label="10분 단위 공부 기록">${s}</div>`;
}
function tomorrowHtml(k) { // 오늘을 다 끝냈으면 내일로 이어 준다
  const t = C.addDays(k, 1), st = preview(t), n = C.tasksOn(st, t).filter(x => !x.done).length, f = C.forecast(st, t, now());
  return n ? `<button class="banner" data-a="next" data-v="${t}"><span>내일은 ${n}개, ${C.clockText(f.begun || C.atMs(t, S.settings.begin, S.settings.startHour))}에 시작하면 ${C.clockText(f.end)}에 끝나요</span><span>보기</span></button>` : `<button class="banner" data-a="next" data-v="${t}"><span>내일 할 일은 아직 비어 있어요</span><span>계획하기</span></button>`;
}
function nagHtml(k) {
  if (!storageOk && !backupOk) return '<button class="banner" data-a="nag"><span class="danger">저장 공간이 없어서 기록을 저장하지 못했어요</span><span>파일로 보관</span></button>';
  // 기록이 이 폰에만 있으니 한 달에 한 번쯤 보관을 권한다
  const s = S.settings, first = S.sessions.length ? C.dayKey(S.sessions[0].s, s.startHour) : k, from = [s.exported, s.nagged && C.addDays(s.nagged, -23)].filter(Boolean).sort().pop();
  if (sync) return linkStuck() ? '<button class="banner" data-a="tab" data-v="set"><span class="danger">다른 기기와 맞추지 못하고 있어요</span><span>확인</span></button>' : '';
  if (window.DEMO || C.diffDays(first, k) < 14 || (from && C.diffDays(from, k) < 30)) return '';
  return `<button class="banner" data-a="nag"><span>${s.exported ? '기록을 보관한 지 한 달이 지났어요' : '기록이 이 기기에만 있어요'}</span><span>파일로 보관</span></button>`;
}
const missedR = k => C.tasksOn(S, C.addDays(k, -1)).filter(t => t.rid && !t.done);
// 지난 날 체크리스트. 다른 날로 옮긴 일도 그 자리에 남긴다
const firstDay = () => [...S.tasks.map(t => t.date), ...(S.sessions.length ? [C.dayKey(S.sessions[0].s, S.settings.startHour)] : [])].reduce((a, b) => b < a ? b : a, today());
const undone = k => C.tasksOn(S, k).filter(t => !t.done && !t.dropped);
function goDay(k) { // 오늘 화면에서 k일을 본다. 오늘이면 돌아온다
  const was = backKey; backKey = k < today() ? k : null; ordering = false; render(); scrollTo(0, 0);
  try { if (backKey && !was) history.pushState({ tab: 'today', pushed: true }, ''); else if (!backKey && was && history.state && history.state.pushed && !window.DEMO) history.back(); } catch (e) {}
}
function moveBack(l) { for (const t of l) { stay.set(t.id + t.date, t.o); if (t.rid) t.rid = null; delete t.dropped; moveTask(t, today()); } }
function doneBack(id) { // 그날 해 놓고 체크를 안 했을 때. 날짜는 그대로 두고 그날 끝낸 일로 적는다
  const t = task(id); if (!t) return; if (t.done) return uncheck(t);
  const k = t.date, last = S.sessions.filter(x => x.taskId === id && C.dayKey(x.s, S.settings.startHour) === k).reduce((m, x) => Math.max(m, x.e), 0), end = C.dayStart(C.addDays(k, 1), S.settings.startHour) - MIN;
  buzz(14); marking = id; commit(() => { t.back = { date: k, o: t.o, did: t.did || 0, didMin: t.didMin == null ? null : t.didMin }; t.done = last ? Math.min(last, end) : end; delete t.dropped; if (t.amount) t.did = t.amount; }, { undo: `${C.dateText(k)}에 끝낸 일로 적었어요.` }); marking = null;
}
function viewBack(k) {
  const n = now(), k0 = today(), moved = S.tasks.filter(t => t.date !== k && (t.was || []).includes(k)).map(t => ({ ...t, date: k, done: null, gone: 1, o: stay.has(t.id + k) ? stay.get(t.id + k) : 1e6 })), st = { ...S, tasks: [...S.tasks.filter(t => t.date === k), ...moved] };
  const all = C.tasksOn(st, k), l = undone(k), ids = new Set(l.map(t => t.id)), f = l.length ? C.forecast({ ...S, tasks: S.tasks.map(t => ids.has(t.id) ? { ...t, date: k0, at: keepAt(t, k0), o: 1e6 } : t) }, k0, n) : null;
  return `<div class="top"><div class="dayt"><button data-a="goday" data-v="${C.addDays(k, -1)}" aria-label="전날 보기" ${k <= firstDay() ? 'disabled' : ''}>${I.l}</button><h1>${C.dateText(k)}</h1><button data-a="goday" data-v="${C.addDays(k, 1)}" aria-label="다음 날 보기">${I.r}</button></div><button class="link" data-a="goday" data-v="${k0}">오늘 보기</button></div>
<section style="margin-top:14px">${all.length ? `<div class="sechead"><h2>할 일 <span class="cnt">${all.filter(t => t.done).length}/${all.length}</span></h2>${l.length > 1 ? '<button class="link" data-a="bmoveall">모두 오늘로 옮기기</button>' : ''}</div>
${l.length ? `<p class="sub" style="margin-bottom:4px">못 한 ${l.length}개를 오늘로 옮기면 오늘은 <b style="color:var(--ink)">${C.clockText(f.end)}</b>에 끝나요.${f.over >= 1 ? ` 취침을 ${C.dur(f.over)} 넘겨요.` : ''}</p>` : ''}
${groupsHtml(st, k, null, C.speeds(S, n), C.spentMap(S, n), { past: 1 })}
${l.length ? '<p class="note">내일이나 다른 날로 옮기려면 할 일을 눌러 날짜를 바꾸세요.</p>' : ''}` : '<p class="empty">이 날은 할 일이 없었어요.</p>'}</section>`;
}
function viewToday() {
  if (backKey && backKey < today()) return viewBack(backKey); backKey = null;
  const k = today(), n = now(), f = C.forecast(S, k, n), list = C.daySessions(S, k, n), tasks = C.tasksOn(S, k), spd = C.speeds(S, n), used = C.spentMap(S, n), late = carry();
  const open = tasks.filter(t => !t.done), done = tasks.filter(t => t.done).sort((a, b) => a.done - b.done), by = C.bySubject(list), all = C.sum(list);
  const dd = S.ddays.filter(d => d.date >= k).sort((a, b) => !!b.pin - !!a.pin || (a.date < b.date ? -1 : 1))[0], g = C.diffDays(k, dd ? dd.date : k);
  return `<div class="top"><div class="dayt">${firstDay() < k ? `<button data-a="goday" data-v="${C.addDays(k, -1)}" aria-label="전날 보기">${I.l}</button>` : ''}<h1>${C.dateText(k)}${C.keyOf(new Date(n)) !== k ? ' 밤' : ''}</h1></div>${dd ? `<button class="link" data-a="todday"><span>${esc(dd.name)}</span>${g ? 'D-' + g : 'D-day'}</button>` : ''}</div>
<div class="cols"><div>${heroHtml(f, list, tasks)}
${newSw && !S.active ? '<button class="banner" data-a="update"><span>새 버전이 준비됐어요</span><span>바꾸기</span></button>' : ''}
${!open.length && tasks.length ? tomorrowHtml(k) : ''}
${late.length && !S.active ? `<button class="banner" data-a="carry"><span>전에 못 끝낸 일이 ${late.length}개 있어요</span><span>정리하기</span></button>` : ''}
${!day(k).started && missedR(k).length ? `<button class="banner" data-a="goday" data-v="${C.addDays(k, -1)}"><span>어제 요일 계획에서 ${missedR(k).length}개를 못 했어요</span><span>보기</span></button>` : ''}
<section style="margin-top:14px">${tasks.length ? `<div class="sechead"><h2>할 일 <span class="cnt">${done.length}/${tasks.length}</span></h2><span class="row">${done.length > 2 && open.length ? `<button class="link" data-a="hide">${S.settings.hideDone ? '끝낸 일 보기' : '끝낸 일 숨기기'}</button>` : ''}${open.length > 1 ? `<button class="link" data-a="order">${ordering ? '순서 정하기 끝' : '순서 바꾸기'}</button>` : ''}</span></div>` : ''}${open.some(t => t.auto === 2) ? '<p class="sub" style="margin-bottom:4px">처음 하는 일은 어림한 시간이에요. 한 번 재면 그 시간으로 바뀌어요.</p>' : ''}
<div id="open">${groupsHtml(S, k, f, spd, used, { order: ordering, hide: S.settings.hideDone && open.length })}</div>
</section>
${nagHtml(k) && `<section style="margin-top:14px">${nagHtml(k)}</section>`}
<section><div class="sechead"><h2>과목별 공부시간</h2><span class="sub">${C.dur(all)}</span></div>${paceHtml(all)}
<div class="subs">${S.subjects.map(s => { const v = by.get(s.id) || 0; return `<button data-a="gosub" data-id="${s.id}" class="${v ? '' : 'zero'}" aria-label="${esc(s.name)} 측정 시작"><i class="dot" style="${col(s.id)}"></i><span class="sn">${esc(s.name)}</span><span class="st">${C.dur(v)}</span></button>`; }).join('')}</div></section></div>
<aside class="side"><section style="margin-top:12px"><h2>오늘 10분 플래너</h2>${tenHtml(k)}</section></aside></div>`;
}

/* ================= 화면: 계획 ================= */
let planKey = null;
function viewPlan() {
  const k0 = today(); if (!planKey || planKey < k0) planKey = k0;
  const n = now(), base = C.addDays(k0, Math.floor(C.diffDays(k0, planKey) / 7) * 7); let w = '';
  for (let i = 0; i < 7; i++) {
    const k = C.addDays(base, i), st = preview(k), f = C.forecast(st, k, n), left = C.tasksOn(st, k).filter(t => !t.done).length;
    w += `<button data-a="pday" data-v="${k}" aria-pressed="${k === planKey}" class="${k === k0 ? 'today' : ''}" aria-label="${C.dateText(k)}"><span>${C.DOW[C.dowOf(k)]}</span><span class="num">${+k.slice(8)}</span><small>${left ? f.over >= 1 ? '넘침' : left + '개' : ''}</small></button>`;
  }
  const st = preview(planKey), f = C.forecast(st, planKey, n), tasks = C.tasksOn(st, planKey), spd = C.speeds(S, n), used = C.spentMap(S, n);
  const dd = [...S.ddays].sort((a, b) => a.date < b.date ? -1 : 1);
  return `<div class="top"><h1>계획</h1><span class="tl">${S.routines.length || S.fixed.length || S.tasks.some(t => !t.done) ? '<button class="link" data-a="clear">한꺼번에 지우기</button>' : ''}<button class="link" data-a="ai">계획 넣기</button></span></div>
<div class="dnav" style="margin-top:0"><button data-a="pday" data-v="${C.addDays(base, -7) < k0 ? k0 : C.addDays(base, -7)}" aria-label="이전 주" ${base <= k0 ? 'disabled' : ''}>${I.l}</button><b>${+base.slice(5, 7)}월 ${+base.slice(8)}일부터 7일</b><button data-a="pday" data-v="${C.addDays(base, 7)}" aria-label="다음 주">${I.r}</button></div>
<div class="week">${w}</div>
<section style="margin-top:20px"><div class="sechead"><h2>${planKey === k0 ? '오늘' : C.dateText(planKey)}</h2></div>
${f.blocks.length ? `<p class="sub">${f.blocks.map(b => `${C.hm(b.s)}~${C.hm(b.e)} ${esc(b.name)}`).join(', ')} 빼고 계산해요.</p>` : ''}${tasks.length ? `<p class="sub" style="margin-bottom:4px">${f.empty ? '다 끝냈어요.' : `${planKey === k0 ? '지금부터' : C.clockText(f.begun || C.atMs(planKey, S.settings.begin, S.settings.startHour)) + '에'} 시작하면 <b style="color:var(--ink)">${C.clockText(f.end)}</b>에 끝나요.${f.over >= 1 ? ` 취침을 ${C.dur(f.over)} 넘겨요.` : ''}`}</p>${groupsHtml(st, planKey, f, spd, used)}` : '<p class="empty">이 날은 아직 비어 있어요.</p>'}</section>
<section id="ddsec"><div class="sechead"><h2>D-day</h2><button class="link" data-a="dday">추가</button></div>${dd.length ? dd.map(d => { const g = C.diffDays(k0, d.date); return `<button class="dday" data-a="dday" data-id="${d.id}"><span class="num">${g > 0 ? 'D-' + g : g ? 'D+' + -g : 'D-0'}</span><span class="grow"><b>${esc(d.name)}</b> <span class="sub">${C.dateText(d.date)}${d.pin ? ', 오늘 화면에 고정' : ''}</span></span></button>`; }).join('') : '<p class="empty">시험 날짜를 넣어 두면 오늘 화면에 남은 날이 보여요.</p>'}</section>
<section><div class="sechead"><h2>공부 못 하는 시간</h2><button class="link" data-a="fixed">추가</button></div>${S.fixed.some(x => !x.date || x.date >= k0) ? S.fixed.filter(x => !x.date || x.date >= k0).map(x => `<button class="item" data-a="fixed" data-id="${x.id}"><span class="grow"><b>${esc(x.name)}</b><br><span class="sub">${x.date ? C.dateText(x.date) : C.daysText(x.days)} ${fxText(x)}</span></span></button>`).join('') : '<p class="empty">학원, 식사, 약속을 넣으면 그 시간은 빼고 끝나는 시각을 계산해요.</p>'}</section>`;
}

/* ================= 화면: 기록 ================= */
let rec = 'day', recKey = null, barSel = null;
const nav = (label, unit, end) => `<div class="dnav"><button data-a="rnav" data-v="-${unit}" aria-label="이전">${I.l}</button><b>${label}</b><button data-a="rnav" data-v="${unit}" aria-label="다음" ${end ? 'disabled' : ''}>${I.r}</button></div>`;
const totalHtml = (min, label) => { const h = Math.floor(Math.round(min) / 60), m = Math.round(min) % 60; return `<div class="total">${h ? `<span class="num">${h}</span><span>시간</span>` : ''}<span class="num">${m}</span><span>분</span><span class="sub" style="margin-left:auto;text-align:right;font-weight:500">${label}</span></div>`; };
// 총 몇 분(몇 시간)
const sumHtml = (min, label) => { const m = Math.round(min); return `<div class="total all"><span>총</span><span class="num">${m.toLocaleString('ko-KR')}</span><span>분</span>${m >= 60 ? `<span class="hm">(${C.dur(m)})</span>` : ''}</div>${label ? `<p class="sub">${label}</p>` : ''}`; };
const twoLine = min => { const m = Math.round(min), h = Math.floor(m / 60); return [h && `${h}시간`, (m % 60 || !h) && `${m % 60}분`].filter(Boolean).join('<br>'); };
const sord = id => { const l = [...S.subjects, ...(S.gone || [])], i = l.findIndex(s => s.id === id); return i < 0 ? 99 : i; }; // 어디서나 같은 과목 순서
function legend(by) {
  const all = [...by.values()].reduce((a, b) => a + b, 0), rows = [...by].sort((a, b) => sord(a[0]) - sord(b[0]));
  return rows.length ? `<table class="leg">${rows.map(([id, v]) => `<tr><td><span class="tag"><i class="dot" style="${col(id)}"></i>${esc(subj(id).name)}</span></td><td>${C.dur(v)}</td><td class="sub">${Math.round(v / all * 100)}%</td></tr>`).join('')}</table>` : '';
}
function recDay(k) {
  const n = now(), list = C.daySessions(S, k, n), all = C.sum(list), tasks = C.tasksOn(S, k), dn = tasks.filter(t => t.done).length;
  return `${nav(k === today() ? '오늘' : C.dateText(k), 1, k >= today())}${totalHtml(all, tasks.length ? `할 일 ${dn}/${tasks.length}개 완료` : '')}
${tenHtml(k)}${legend(C.bySubject(list))}
${tasks.length ? `<section><h2>할 일</h2><ul class="did">${[...tasks].sort((a, b) => !a.done - !b.done).map(t => { const u = C.spent(S, t.id, n); return `<li class="${t.done ? 'y' : 'n'}"><i class="dot" style="${col(t.subjectId)}"></i><span class="grow">${esc(t.title)}${rangeHtml(t)}</span><span class="sub">${[t.done ? (u >= 1 ? C.dur(u) : '안 잼') : k < today() ? '못 함' : u >= 1 ? C.dur(u) + ' 함' : '남음'].filter(Boolean).join(', ')}</span></li>`; }).join('')}</ul></section>` : ''}
<section><div class="sechead"><h2>측정 기록</h2><button class="link" data-a="sess" data-day="${k}">직접 넣기</button></div>${list.filter(x => !x.live).map(x => { const t = task(x.taskId); return `<button class="item" data-a="sess" data-id="${x.id}"><i class="dot" style="${col(x.subjectId)}"></i><span class="grow">${esc(subj(x.subjectId).name)}${t ? `<span class="rng">${esc(tn(t))}</span>` : '<br>'}<span class="sub">${C.clockText(x.s)}~${C.clockText(x.e)}</span></span><b>${x.e - x.s < MIN ? '1분 미만' : C.dur((x.e - x.s) / MIN)}</b></button>`; }).join('') || '<p class="empty">재는 걸 깜빡했다면 직접 넣을 수 있어요.</p>'}</section>
${all ? '<div class="adds"><button class="btn ghost" data-a="card">하루 기록 이미지 만들기</button></div>' : ''}`;
}
function recWeek(k) {
  const n = now(), mon = C.addDays(k, -((C.dowOf(k) + 6) % 7)), days = Array.from({ length: 7 }, (_, i) => C.addDays(mon, i)), data = days.map(d => C.bySubject(C.daySessions(S, d, n)));
  const tot = data.map(m => [...m.values()].reduce((a, b) => a + b, 0)), all = tot.reduce((a, b) => a + b, 0), max = Math.max(60, ...tot), week = new Map();
  data.forEach(m => m.forEach((v, id) => week.set(id, (week.get(id) || 0) + v)));
  // 지난주는 같은 요일·같은 시각까지만 비교한다
  const cur = mon === C.addDays(today(), -((C.dowOf(today()) + 6) % 7)), h = S.settings.startHour, a0 = C.dayStart(C.addDays(mon, -7), h), prev = C.sum(C.clip(C.live(S, n), a0, cur ? n - 7 * 864e5 : C.dayStart(mon, h)));
  const wt = S.tasks.filter(t => t.date >= mon && t.date <= days[6] && t.date <= today());
  const g = Math.round(all - prev), order = [...S.subjects, ...(S.gone || [])].map(s => s.id), sel = days.includes(barSel) ? barSel : null;
  const spd = [...C.speeds(S, n)].filter(([id]) => S.subjects.some(s => s.id === id)).sort((a, b) => sord(a[0]) - sord(b[0]));
  return `${nav(`${+mon.slice(5, 7)}월 ${+mon.slice(8)}일 ~ ${+days[6].slice(5, 7)}월 ${+days[6].slice(8)}일`, 7, days[6] >= today())}${sumHtml(all, [prev >= 10 ? `지난주 ${cur ? '이맘때' : ''}보다 ${C.dur(Math.abs(g))} ${g >= 0 ? '많아요' : '적어요'}` : '', wt.length ? `할 일 ${wt.length}개 중 ${wt.filter(t => t.done).length}개 끝냄` : ''].filter(Boolean).join(', '))}
${all < 1 ? '<p class="empty">이 주에는 아직 기록이 없어요. 할 일 옆 재생 버튼을 누르면 여기에 요일별로 쌓여요.</p>' : ''}<div class="bars" ${all < 1 ? 'hidden' : ''}>${data.map((m, i) => `<button data-a="bar" data-v="${days[i]}" aria-pressed="${days[i] === sel}" aria-label="${C.dateText(days[i])} ${C.dur(tot[i])}">${tot[i] >= 1 ? `<span>${twoLine(tot[i])}</span>` : ''}<span class="st">${[...m].sort((a, b) => order.indexOf(b[0]) - order.indexOf(a[0])).map(([id, v]) => `<i style="${col(id)};height:${(v / max * 150).toFixed(1)}px"></i>`).join('')}</span></button>`).join('')}</div>
<div class="bdays" ${all < 1 ? 'hidden' : ''}>${days.map(d => (z => d === today() ? `<b>${z}</b>` : `<span>${z}</span>`)(`${C.DOW[C.dowOf(d)]}<br>${+d.slice(8)}일`)).join('')}</div>
${sel ? `<div class="sechead" style="margin-top:14px"><h2>${C.dateText(sel)}</h2><button class="link" data-a="recday" data-v="${sel}">자세히</button></div>${legend(data[days.indexOf(sel)]) || '<p class="empty">기록이 없어요.</p>'}` : legend(week)}
${bookTimes(n, C.dayStart(mon, h), C.dayStart(C.addDays(mon, 7), h))}
<section><h2>예상한 시간과 실제</h2><p class="note" style="margin-top:4px">가운데 선이 예상대로 끝낸 것. 오른쪽으로 길수록 예상보다 오래 걸려요.</p>
${spd.length ? spd.map(([id, v]) => { const p = Math.min(100, v.raw * 40), l = Math.min(p, 40), w = Math.abs(p - 40); return `<div class="ratio"><span class="tag">${esc(subj(id).name)}</span><span class="tr" style="${col(id)}"><i style="left:${l}%;width:${Math.max(w, 1)}%"></i></span><b>${v.raw.toFixed(2)}배</b></div>`; }).join('') + `<p class="note">완료한 일이 3개를 넘은 과목부터 이 배율로 끝나는 시각을 고쳐 계산해요.</p>` : '<p class="empty">예상 시간을 넣고 재면서 끝낸 일이 쌓이면 과목별 배율이 나와요.</p>'}</section>
${all >= 10 ? '<div class="adds"><button class="btn ghost" data-a="review">AI에게 돌아보기 부탁하기</button></div>' : ''}`;
}
function bookTimes(n, a, b) {
  const l = C.byBook(S, n, a, b).sort((x, y) => sord(x.subjectId) - sord(y.subjectId) || y.min - x.min); if (!l.length) return ''; const all = new Map(C.byBook(S, n).map(x => [x.key, x])), tr = x => `<tr><td><span class="tag"><i class="dot" style="${col(x.subjectId)}"></i>${esc(x.title)}</span></td><td>${C.dur(x.min)}</td><td class="sub">모두 ${C.dur(all.get(x.key).min)}</td></tr>`;
  return `<section><h2>교재별 시간</h2><p class="note" style="margin-top:4px">범위가 달라도 같은 교재면 한데 모아요.</p><table class="leg">${l.slice(0, 8).map(tr).join('')}</table>${l.length > 8 ? `<details><summary>${l.length - 8}개 더 보기</summary><table class="leg">${l.slice(8).map(tr).join('')}</table></details>` : ''}</section>`;
}
function recMonth(k) {
  const n = now(), dark = getComputedStyle(document.documentElement).colorScheme === 'dark', step = dark ? [14, 30, 76, 100] : [16, 34, 56, 100], hot = dark ? 50 : 72, y = +k.slice(0, 4), m = +k.slice(5, 7), first = `${k.slice(0, 7)}-01`, last = new Date(y, m, 0).getDate(); let s = [...'월화수목금토일'].map(x => `<span>${x}</span>`).join(''), all = 0, cnt = 0; const by = new Map();
  const days = Array.from({ length: last }, (_, i) => { const d = C.addDays(first, i), l = C.daySessions(S, d, n), t = C.sum(l); C.bySubject(l).forEach((v, id) => by.set(id, (by.get(id) || 0) + v)); all += t; if (t >= 1) cnt++; return [d, t]; }), max = Math.max(240, ...days.map(x => x[1]));
  s += '<span></span>'.repeat((C.dowOf(first) + 6) % 7);
  s += days.map(([d, t]) => { const p = t >= 1 ? step[Math.min(3, Math.floor(t / max * 4))] : 0; return `<button data-a="recday" data-v="${d}" class="${p > hot ? 'hi' : ''} ${d === today() ? 'today' : ''} ${d > today() ? 'off' : ''}" style="--p:${p.toFixed(0)}%" ${d > today() ? 'disabled' : ''} aria-label="${C.dateText(d)} ${C.dur(t)}"><b>${+d.slice(8)}</b><span class="ct">${t >= 1 ? twoLine(t) : ''}</span></button>`; }).join('');
  return `${nav(`${y}년 ${m}월`, 'm', k.slice(0, 7) >= today().slice(0, 7))}${sumHtml(all, cnt ? `${cnt}일 공부, 하루 평균 ${C.dur(all / cnt)}` : '')}<div class="cal">${s}</div>${legend(by)}`;
}
/* ---------- 모의고사 ---------- */
let mockSub = null;
const md = k => `${+k.slice(5, 7)}/${+k.slice(8)}`;
const mval = (metric, name, v) => metric === 'raw' && C.fullOf(name) === 50 ? `${v}<small>/50</small>` : metric === 'grade' ? `${v}<small>등급</small>` : `${v}`;
// 가장 많이 적은 점수 종류를 먼저 보여 준다(같으면 백분위, 등급, 원점수 순)
function mockMetric() {
  if (S.settings.metric) return S.settings.metric;
  const n = { pct: 0, grade: 0, raw: 0, std: 0 };
  C.mocksBy(S).slice(-6).forEach(m => Object.values(m.scores).forEach(v => { for (const k in n) if (v[k] != null) n[k]++; }));
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0][0];
}
function spark(list, metric, id) {
  const kd = list.length && list[list.length - 1].kind, l = list.filter(x => x.kind === kd).slice(-8); if (l.length < 2) return '<span class="spark"></span>';
  const vs = l.map(x => metric === 'grade' ? -x.v : x.v), lo = Math.min(...vs), hi = Math.max(...vs), x = i => 4 + i * 64 / (l.length - 1), y = v => hi === lo ? 14 : 23 - (v - lo) / (hi - lo) * 18;
  return `<svg class="spark" viewBox="0 0 72 28" aria-hidden="true" style="${col(id)}"><polyline points="${vs.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/><circle cx="${x(l.length - 1)}" cy="${y(vs[vs.length - 1]).toFixed(1)}" r="3.5"/></svg>`;
}
const gainHtml = g => g == null ? '<span class="gain"></span>' : Math.abs(g) < .05 ? '<span class="gain">그대로</span>' : `<span class="gain ${g > 0 ? 'up' : 'down'}">${g > 0 ? '▲' : '▼'} ${+Math.abs(g).toFixed(1)}</span>`;
const goalCut = (metric, name, g) => !g ? null : metric === 'grade' ? g : metric === 'pct' && !C.ABS[name] ? C.PCT[g] : metric === 'raw' ? C.absCut(name, g) : null;
function scoreChart(list, metric, id, study) {
  const name = subj(id).name, l = list.slice(-12), st = study.slice(-12), W = Math.min(600, Math.max(260, ($('#app').clientWidth || 412) - 40)), L = 40, R = 12, T = 22, H = 172;
  const hasSt = st.some(v => v != null), full = metric === 'raw' ? C.fullOf(name) : 100, up = C.betterUp(metric), vs = l.map(x => x.v), cut = goalCut(metric, name, S.goals[id]);
  let lo, hi;
  if (metric === 'grade') { lo = 1; hi = Math.min(9, Math.max(4, Math.max(...vs) + 1, cut || 0)); }
  else {
    const all = cut != null ? [...vs, cut] : vs, span = full === 50 ? 12 : 24; lo = Math.min(...all); hi = Math.max(...all);
    const pad = Math.max(3, (span - (hi - lo)) / 2); lo -= pad; hi += pad;
    if (metric !== 'std') { if (hi > full) { lo -= hi - full; hi = full; } if (lo < 0) lo = 0; }
    lo = Math.floor(lo); hi = Math.ceil(hi);
  }
  const x = i => l.length === 1 ? (L + W - R) / 2 : L + 16 + i * (W - L - R - 32) / (l.length - 1), y = v => { const p = (v - lo) / (hi - lo); return up ? T + H - 28 - p * (H - 42) : T + 6 + p * (H - 42); };
  // 가로선: 등급 경계를 알 수 있으면 등급으로, 아니면 점수 눈금으로
  let lines = [];
  if (metric === 'grade') for (let g = lo; g <= hi; g++) lines.push([g, g + '등급']);
  else {
    if (metric === 'pct' && !C.ABS[name]) for (let g = 1; g <= 8; g++) lines.push([C.PCT[g], g + '등급']);
    if (metric === 'raw' && C.ABS[name]) for (let g = 1; g <= 8; g++) lines.push([C.absCut(name, g), g + '등급']);
    lines = lines.filter(z => z[0] >= lo && z[0] <= hi);
    if (!lines.length) { const s = hi - lo > 45 ? 20 : hi - lo > 14 ? 10 : 5; for (let v = Math.ceil(lo / s) * s; v <= hi; v += s) lines.push([v, v]); }
  }
  const few = l.length <= 7, best = vs.indexOf(up ? Math.max(...vs) : Math.min(...vs)), last = l.length - 1, BH = 46, B0 = T + H + 32, bm = Math.max(30, ...st.filter(v => v != null)), tot = T + H + (hasSt ? 32 + BH + 4 : 4), cw = (W - L - R) / l.length, bw = Math.min(24, cw * .5), ev = Math.ceil(l.length / 7);
  const f1 = v => v.toFixed(1), show = i => !((last - i) % ev);
  return `<svg class="chart" viewBox="0 0 ${W} ${tot}" style="${col(id)}" role="img" aria-label="${esc(name)} ${C.METRIC[metric]} 추이: ${l.map(p => md(p.date) + ' ' + p.v).join(', ')}">
${lines.map(([v, t]) => `<line class="gl" x1="${L}" x2="${W - R}" y1="${f1(y(v))}" y2="${f1(y(v))}"/><text class="ax" x="${L - 6}" y="${f1(y(v) + 4)}" text-anchor="end">${t}</text>`).join('')}
${cut != null ? `<line class="goal" x1="${L}" x2="${W - R}" y1="${f1(y(cut))}" y2="${f1(y(cut))}"/>` : ''}
${['nat', 'own'].map(kd => { const z = l.map((p, i) => [p, i]).filter(([p]) => (p.kind === 'own') === (kd === 'own')); return z.length > 1 ? `<polyline class="ln ${kd}" points="${z.map(([p, i]) => `${f1(x(i))},${f1(y(p.v))}`).join(' ')}"/>` : ''; }).join('')}
${l.map((p, i) => `<g data-a="mock" data-id="${p.id}"><rect x="${f1(x(i) - Math.max(18, cw / 2))}" y="${T - 14}" width="${f1(Math.max(36, cw))}" height="${H}" fill="transparent"/><circle cx="${f1(x(i))}" cy="${f1(y(p.v))}" r="5" class="${p.kind === 'own' ? 'own' : ''}"/>${few || i === last || i === best ? `<text class="vl${i === last ? ' last' : ''}" x="${f1(x(i))}" y="${f1(y(p.v) - 11)}" text-anchor="middle">${p.v}</text>` : ''}${show(i) ? `<text class="ax" x="${f1(x(i))}" y="${T + H}" text-anchor="middle">${md(p.date)}</text>` : ''}</g>`).join('')}
${hasSt ? `<text class="ax" x="${L}" y="${B0 - 8}">그 시험 전까지, 하루 평균 공부한 시간</text>${st.map((v, i) => v == null ? '' : `<rect class="br" x="${f1(x(i) - bw / 2)}" y="${f1(B0 + 16 + (BH - 16) * (1 - v / bm))}" width="${f1(bw)}" height="${f1(Math.max(1, (BH - 16) * v / bm))}" rx="2"/>${show(i) ? `<text class="ax" x="${f1(x(i))}" y="${f1(B0 + 12 + (BH - 16) * (1 - v / bm))}" text-anchor="middle">${hmin(v)}</text>` : ''}`).join('')}<line class="base" x1="${L}" x2="${W - R}" y1="${B0 + BH}" y2="${B0 + BH}"/>` : ''}</svg>`;
}
function recMock() {
  const all = C.mocksBy(S), btns = `<div class="adds"><button class="btn" data-a="mock">성적 넣기</button><button class="btn ghost" data-a="mockai">성적표 사진으로</button></div>`;
  if (!all.length) return `<p class="empty" style="padding-top:28px"><b>모의고사 점수가 어떻게 바뀌는지 보여 줘요</b>학평, 모평, 학원 실모까지 넣어 두면 과목별 추이와 자주 틀리는 이유, 시험 사이에 실제로 공부한 시간을 같이 볼 수 있어요.</p>${btns}`;
  const metric = mockMetric(), rows = [...S.subjects, ...(S.gone || [])].filter(s => all.some(m => m.scores[s.id])).map(s => ({ s, list: C.series(S, s.id, metric) }));
  if (!rows.some(r => r.s.id === mockSub)) mockSub = (rows.find(r => r.list.length) || rows[0]).s.id;
  const { s, list } = rows.find(r => r.s.id === mockSub), tr = C.trend(list, metric), w = C.whys(S, s.id, 3), goal = S.goals[s.id], v = list.length ? list[list.length - 1].v : null, u = metric === 'grade' ? '등급' : metric === 'pct' ? '' : '점';
  let say = '';
  if (tr) {
    const g = +Math.abs(tr.gain).toFixed(1), how = g ? `${g}${u} ${tr.gain > 0 ? '올랐어요' : '내렸어요'}` : '그대로예요';
    say = tr.n === 3 ? `최근 3번 평균은 ${+tr.cur.toFixed(1)}${u}, 그 앞보다 <b>${how}.</b>` : `지난번보다 <b>${how}.</b> 한 번의 변화는 시험 난이도 때문일 수 있어요.`;
  } else if (list.length === 1) say = '한 번 더 넣으면 변화가 보여요.';
  else if (list.length) say = '같은 종류의 시험이 두 번은 있어야 견줄 수 있어요.';
  let gap = ''; const c = goalCut(metric, s.name, goal);
  if (goal && v != null) {
    if (metric === 'grade') gap = v <= goal ? '목표 등급에 닿았어요.' : `목표까지 <b>${v - goal}등급</b> 남았어요.`;
    else if (c != null) gap = v >= c ? `목표 ${goal}등급 선을 넘었어요.` : `목표 ${goal}등급(${metric === 'pct' ? '백분위 ' + c + '쯤' : c + '점'})까지 <b>${+(c - v).toFixed(1)}</b> 남았어요.`;
    else gap = '목표까지 남은 거리는 백분위나 등급에서 볼 수 있어요.';
  }
  return `<div class="seg thin">${Object.entries(C.METRIC).map(([k, l]) => `<button data-a="metric" data-v="${k}" aria-pressed="${k === metric}">${l}</button>`).join('')}</div>
<div class="mrows">${rows.map(r => { const p = r.list[r.list.length - 1], same = p ? r.list.filter(x => x.kind === p.kind) : [], q = same[same.length - 2]; return `<button data-a="msub" data-id="${r.s.id}" aria-pressed="${r.s.id === mockSub}"><i class="dot" style="${col(r.s.id)}"></i><span class="gn">${esc(r.s.name)}</span>${spark(r.list, metric, r.s.id)}<span class="mv">${p ? `<b class="num">${mval(metric, r.s.name, p.v)}</b>${gainHtml(q ? (p.v - q.v) * (C.betterUp(metric) ? 1 : -1) : null)}` : `<span class="sub">${C.METRIC[metric]} 없음</span>`}</span></button>`; }).join('')}</div>
<section style="margin-top:20px"><div class="sechead"><h2>${esc(s.name)} ${C.METRIC[metric]}</h2><label class="goalsel">목표<select data-goal="${s.id}" aria-label="${esc(s.name)} 목표 등급"><option value="">없음</option>${[1, 2, 3, 4, 5, 6].map(g => `<option value="${g}" ${goal === g ? 'selected' : ''}>${g}등급</option>`).join('')}</select></label></div>
${list.length ? `<p>${say}${gap ? ' ' + gap : ''}</p>${scoreChart(list, metric, s.id, C.studyBefore(S, s.id, list, now()))}${new Set(list.map(x => x.kind)).size > 1 ? '<p class="note" style="margin-top:4px">찬 점은 학평·모평, 빈 점은 학원·사설 시험이에요. 난이도가 달라서 같은 종류끼리만 견줘요.</p>' : ''}` : `<p class="empty">${C.METRIC[metric]}를 적은 시험이 없어요. 위에서 다른 점수를 골라 보세요.</p>`}
${w.all ? `<h3 class="wh">최근 시험에서 틀린 이유</h3>${w.list.map(([k, n]) => `<div class="whyrow"><span>${k}</span><span class="tr"><i style="${col(s.id)};width:${n / w.list[0][1] * 100}%"></i></span><b>${n}개</b></div>`).join('')}${w.all >= 4 && w.list[0][1] / w.all >= .4 ? `<p class="note">틀린 ${w.all}개 중 ${w.list[0][1]}개가 '${w.list[0][0]}'이에요. 여기부터 줄여 보세요.</p>` : ''}` : `<p class="note">아래에서 시험을 눌러 틀린 이유를 적어 두면, 무엇 때문에 점수가 깎이는지 모아서 보여 줘요.</p>`}</section>
${btns}<div class="adds" style="margin-top:8px"><button class="btn ghost" data-a="mockask">AI에게 성적 분석 부탁하기</button></div>
<section><h2>본 시험 ${all.length}개</h2>${[...all].reverse().map(m => `<button class="item" data-a="mock" data-id="${m.id}"><span class="grow"><b>${esc(m.name)}</b> <span class="sub">${m.date.slice(0, 4) !== today().slice(0, 4) ? m.date.slice(0, 4) + '년 ' : ''}${C.dateText(m.date)}</span><br><span class="sub">${Object.entries(m.scores).map(([id, z]) => esc(subj(id).name) + ' ' + (z.raw != null ? z.raw + (z.grade != null ? `(${z.grade}등급)` : '점') : z.grade != null ? z.grade + '등급' : z.pct != null ? '백분위 ' + z.pct : '표준 ' + z.std)).join(', ')}</span></span></button>`).join('')}</section>`;
}
/* 성적 입력 */
const mockSubs = sc => [...S.subjects, ...(S.gone || []).filter(s => sc && sc[s.id])];
function mockSheet(m, pre) {
  draft = { kind: 'mock', id: m && m.id, date: m ? m.date : today(), name: m ? m.name : (pre && pre.name) || '', type: m ? m.kind : (pre && pre.type) || 'nat', open: null, only: null, sc: {} };
  for (const s of mockSubs(m && m.scores)) draft.sc[s.id] = m && m.scores[s.id] ? JSON.parse(JSON.stringify(m.scores[s.id])) : {};
  if (pre && pre.subjectId) { draft.sc[pre.subjectId].min = pre.min; draft.only = pre.subjectId; }
  if (m && Object.keys(m.scores).length === 1) draft.only = Object.keys(m.scores)[0];
  drawMock();
}
function drawMock() {
  const d = draft, top = $('#sheet').open ? $('#sheet').scrollTop : 0, subs = mockSubs(d.sc).filter(s => !d.only || s.id === d.only);
  const cell = (s, f, lab, max, off) => off ? '<span class="na">-</span>' : `<input type="number" inputmode="decimal" min="0" max="${max}" step="${f === 'raw' ? '.5' : '1'}" data-mk="${f}" data-id="${s.id}" value="${d.sc[s.id][f] ?? ''}" aria-label="${esc(s.name)} ${lab}">`;
  sheet(d.id ? '성적 고치기' : '모의고사 성적 넣기', `<div class="two" style="grid-template-columns:1.2fr 1fr"><label class="f" style="margin-top:0"><span>시험 이름</span><input type="text" id="mn" maxlength="30" value="${esc(d.name)}" placeholder="${+d.date.slice(5, 7)}월 학평" autocomplete="off"></label><label class="f" style="margin-top:0"><span>본 날</span><input type="date" id="mdate" max="${today()}" value="${d.date}"></label></div>
<div class="f" style="margin-top:12px">${chips('type', [['nat', '학평·모평'], ['own', '학원·사설']], d.type)}</div>
<div class="mgrid head" aria-hidden="true"><span></span><span>원점수</span><span>표준</span><span>백분위</span><span>등급</span></div>
${subs.map(s => { const a = !!C.ABS[s.name], v = d.sc[s.id], w = C.whyText(v), op = d.open === s.id; return `<div class="mgrid"><button class="ms" data-a="mwhy" data-id="${s.id}" aria-expanded="${op}" aria-label="${esc(s.name)} 틀린 이유 적기"><i class="dot" style="${col(s.id)}"></i><span>${esc(s.name)}</span></button>${cell(s, 'raw', '원점수', 100)}${cell(s, 'std', '표준점수', 200, a)}${cell(s, 'pct', '백분위', 100, a)}${cell(s, 'grade', '등급', 9)}</div>${op ? `<div class="mwhy"><p class="lbl">틀린 이유 (누를 때마다 1개씩)</p><div class="chips">${C.WHY.map(x => `<button class="chip" type="button" data-a="mcount" data-id="${s.id}" data-v="${x}" aria-pressed="${!!(v.why && v.why[x])}">${x}${v.why && v.why[x] ? ` <b>${v.why[x]}</b>` : ''}</button>`).join('')}${w ? `<button class="link" type="button" data-a="mclear" data-id="${s.id}">지우기</button>` : ''}</div><label class="f" style="margin-top:12px"><span>약했던 단원이나 유형</span><input type="text" maxlength="60" data-mk="weak" data-id="${s.id}" value="${esc(v.weak || '')}" placeholder="예) 독서 경제 지문"></label></div>` : `<button class="mw" data-a="mwhy" data-id="${s.id}" ${['raw', 'std', 'pct', 'grade'].some(k => v[k] != null) || w || v.weak ? '' : 'hidden'}>${esc([w, v.weak].filter(Boolean).join(', ')) || '틀린 이유 적기'}</button>`}`; }).join('')}
${d.only ? '<button class="link" data-a="mall" style="padding:0;margin-top:8px">다른 과목도 넣기</button>' : ''}
<p class="note">아는 칸만 채워도 돼요. 영어와 한국사는 원점수를 넣으면 등급이 저절로 정해져요.</p>`, `${d.id ? '<button class="btn ghost" data-a="mdel">삭제</button>' : ''}<button class="btn" data-a="msave">저장</button>`);
  $('#sheet').scrollTop = top;
}
// 방금 넣은 점수가 안 보이는 종류를 보고 있었다면, 보이는 종류로 바꾼다
const showMetric = list => { const m = mockMetric(); if (!list.some(v => v[m] != null)) { S.settings.metric = ['raw', 'pct', 'grade', 'std'].find(k => list.some(v => v[k] != null)); save(); } };
const mkeep = () => { draft.name = val('mn'); if (val('mdate')) draft.date = val('mdate'); };
function saveMock() {
  mkeep(); const d = draft, out = {};
  for (const id in d.sc) {
    const v = d.sc[id], name = subj(id).name, r = {};
    for (const [f, lab, lo, hi] of [['raw', '원점수', 0, C.fullOf(name)], ['std', '표준점수', 0, 200], ['pct', '백분위', 0, 100], ['grade', '등급', 1, 9]]) {
      if (v[f] == null || v[f] === '') continue; const x = +v[f];
      if (!(x >= lo && x <= hi) || (f !== 'raw' && x % 1)) return toast(`${name} ${lab} 칸은 ${lo}에서 ${hi} 사이로 적어 주세요.`); r[f] = x;
    }
    if (C.ABS[name] && r.raw != null) r.grade = C.absGrade(name, r.raw);
    if (!Object.keys(r).length) { if (C.whyText(v) || v.weak) return toast(`${name} 점수도 하나는 적어 주세요.`); continue; }
    if (C.whyText(v)) r.why = v.why; if (v.weak && v.weak.trim()) r.weak = v.weak.trim(); if (v.min) r.min = v.min; out[id] = r;
  }
  if (!Object.keys(out).length) return toast('점수를 한 과목이라도 적어 주세요.');
  if (d.date > today()) return toast('아직 오지 않은 날짜예요.');
  saved();
  const m = { date: d.date, name: d.name || `${+d.date.slice(5, 7)}월 ${d.type === 'own' ? '실모' : '학평'}`, kind: d.type, scores: out }, ids = Object.keys(out);
  commit(() => { const o = d.id && S.mocks.find(x => x.id === d.id); if (o) Object.assign(o, m); else S.mocks.push({ id: C.uid(), at: now(), ...m }); });
  if (!ids.includes(mockSub)) mockSub = ids[0]; showMetric(Object.values(out)); rec = 'mock'; closeSheet(); if (tab !== 'rec') goTab('rec'); else render(); toast('성적을 저장했어요.');
}
function mockAiSheet() {
  draft = { kind: 'mockai' };
  sheet('성적표 사진으로 넣기', `<ol class="how" style="margin-top:0"><li>아래 <b>부탁할 글 복사하기</b>를 눌러요.</li><li>ChatGPT나 Claude에 <b>성적표 사진과 함께</b> 붙여넣어요.</li><li>받은 답을 <b>답 붙여넣기</b>에 넣으면 과목별로 들어가요.</li></ol><p class="note">사진을 보내기 전에 이름, 학교, 수험번호는 가리세요. AI가 숫자를 잘못 읽을 수 있으니 넣기 전에 성적표와 한 번 맞춰 보세요.</p><details><summary>부탁할 글 미리 보기</summary><div class="prompt" style="margin-top:0">${esc(C.SHEET_PROMPT)}</div></details>`, '<button class="btn ghost" data-a="topaste">답 붙여넣기</button><button class="btn" data-a="mockcopy">부탁할 글 복사하기</button>');
}
function viewRec() {
  if (!recKey) recKey = today();
  return `<div class="top"><h1>기록</h1></div><div class="seg">${[['day', '하루'], ['week', '한 주'], ['month', '한 달'], ['mock', '모의고사']].map(([v, l]) => `<button data-a="rec" data-v="${v}" aria-pressed="${rec === v}">${l}</button>`).join('')}</div>${rec === 'day' ? recDay(recKey) : rec === 'week' ? recWeek(recKey) : rec === 'mock' ? recMock() : recMonth(recKey)}`;
}

/* ================= 화면: 설정 ================= */
let installEvt = null, newSw = null;
const HUES = [['pink', '분홍'], ['peach', '살구'], ['yellow', '노랑'], ['lime', '연두'], ['green', '초록'], ['teal', '청록'], ['sky', '하늘'], ['navy', '남색'], ['purple', '보라'], ['gray', '먹색']];
const hueNow = () => HUES.some(x => x[0] === S.settings.hue) ? S.settings.hue : 'pink';
const standalone = () => matchMedia('(display-mode:standalone)').matches;
function viewSet() {
  const s = S.settings, hb = C.habit(S, now()), sw = (k, l, d) => `<label class="set"><span>${l}${d ? `<small>${d}</small>` : ''}</span><input type="checkbox" class="sw" data-set="${k}" ${s[k] ? 'checked' : ''}></label>`;
  return `<div class="top"><h1>설정</h1></div>
${newSw ? '<button class="banner" data-a="update"><span>새 버전이 준비됐어요</span><span>지금 바꾸기</span></button>' : ''}
${standalone() || window.DEMO ? '' : `<button class="banner" data-a="install"><span>휴대폰에 앱으로 설치하기</span><span>${installEvt ? '설치' : '방법 보기'}</span></button>`}
<section><h2>색</h2><div class="hues" role="radiogroup" aria-label="앱 색">${HUES.map(([v, l]) => `<button data-a="hue" data-v="${v}" role="radio" aria-checked="${v === hueNow()}"><span class="card" data-hue="${v}" aria-hidden="true"><i class="mk"></i><i class="ln"></i><i class="ln"></i><i class="ln"></i></span>${l}</button>`).join('')}</div>
<label class="set"><span>밝기</span><select data-set="theme">${[['auto', '휴대폰 설정대로'], ['light', '밝게'], ['dark', '어둡게']].map(([v, l]) => `<option value="${v}" ${v === s.theme ? 'selected' : ''}>${l}</option>`).join('')}</select></label></section>
<section><h2>하루</h2>
<label class="set"><span>취침 시각<small>이 시각을 넘기면 계획을 줄이라고 알려요</small></span><input type="time" data-set="bed" value="${s.bed}"></label>
<label class="set"><span>공부 시작 시각<small>내일 이후의 끝나는 시각을 계산할 때 써요</small></span><input type="time" data-set="begin" value="${s.begin}"></label>
<label class="set"><span>하루가 바뀌는 시각<small>이보다 이른 새벽 공부는 전날 기록이에요</small></span><select data-set="startHour">${[0, 1, 2, 3, 4, 5, 6].map(h => `<option value="${h}" ${h === s.startHour ? 'selected' : ''}>${h ? '새벽 ' + h + '시' : '자정'}</option>`).join('')}</select></label>
<label class="set"><span>쉬는 시간<small>${C.pace(S, now()).pomo ? `뽀모도로를 쓰는 동안은 ${s.pomo[0]}분마다 ${s.pomo[1]}분으로 계산해요` : !s.restAuto || !s.rest ? '끝나는 시각에 미리 넣어 둬요' : hb ? `최근 2주 동안 보통 ${C.dur(hb.work)} 하고 ${hb.rest ? C.dur(hb.rest) + ' 쉬었어요' : '거의 안 쉬었어요'}` : '기록이 3일쯤 쌓이면 내 습관을 배워요. 그 전에는 50분마다 10분이에요'}</small></span><select data-set="br">${[['auto', '내 습관대로'], ['0-0', '계산 안 함'], ['25-5', '25분마다 5분'], ['50-10', '50분마다 10분'], ['60-10', '60분마다 10분'], ['80-10', '80분마다 10분'], ['90-15', '90분마다 15분']].map(([v, l]) => `<option value="${v}" ${v === (!s.rest ? '0-0' : s.restAuto ? 'auto' : s.work + '-' + s.rest) ? 'selected' : ''}>${l}</option>`).join('')}</select></label></section>
<section><div class="sechead"><h2>과목</h2><button class="link" data-a="subject">추가</button></div>${S.subjects.map(x => `<button class="item" data-a="subject" data-id="${x.id}"><i class="dot" style="${col(x.id)}"></i><span class="grow">${esc(x.name)}</span></button>`).join('')}</section>
<section><h2>측정</h2>
<label class="set"><span>뽀모도로<small>집중과 휴식 길이</small></span><select data-set="pomo">${[['25-5', '25분, 5분'], ['40-10', '40분, 10분'], ['50-10', '50분, 10분'], ['80-10', '80분, 10분']].map(([v, l]) => `<option value="${v}" ${v === s.pomo.join('-') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
${sw('sound', '소리')}${sw('vibrate', '진동')}${sw('notify', '측정 중 알림', '알림창에서 바로 멈추고 이어서 할 수 있어요')}</section>
${viewLink()}
<section><h2>내 기록 보관</h2><p class="note" style="margin-top:4px">${sync ? '기록은 연결한 기기와 내 GitHub 저장소에 함께 있어요. 그래도 가끔 파일로 내보내 두면 더 안전해요.' : '기록은 이 기기에만 저장돼요. 브라우저 데이터를 지우거나 폰을 바꾸면 사라지니 가끔 파일로 내보내 두세요.'}${s.exported ? ` 마지막으로 내보낸 날은 ${C.dateText(s.exported)}이에요.` : ''}</p>
<div class="adds"><button class="btn ghost" data-a="export">파일로 내보내기</button><button class="btn ghost" data-a="import">파일 불러오기</button></div>
<button class="set" data-a="clear" style="margin-top:10px"><span>골라서 한꺼번에 지우기<small>요일 계획, 할 일, 공부 기록 가운데 고른 것만</small></span></button>
<button class="set" data-a="wipe"><span class="danger">${sync ? '이 기기의 기록 지우기' : '기록 모두 지우기'}</span></button></section>
<p class="note" style="margin-top:28px">몇시끝 ${VERSION}</p>`;
}

/* ================= 그리기 ================= */
const NAV = { // 고른 메뉴는 속을 채워 그린다
  today: '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5" class="f"/><path d="M8 12.2l2.9 2.9L16.2 9.4" class="k"/>',
  plan: '<rect x="3.5" y="5" width="17" height="15.5" rx="3.5" class="f"/><path d="M8 2.8v4M16 2.8v4"/><path d="M4 10.4h16" class="k"/><path d="M8 14.2h.01M12 14.2h.01M16 14.2h.01M8 17.2h.01M12 17.2h.01" class="k d"/>',
  rec: '<rect x="3.6" y="12.5" width="4.2" height="8" rx="1.4" class="f"/><rect x="9.9" y="3.5" width="4.2" height="17" rx="1.4" class="f"/><rect x="16.2" y="8.5" width="4.2" height="12" rx="1.4" class="f"/>',
  set: '<path class="f" d="M10.09 4.54L10.37 1.93L13.63 1.93L13.91 4.54L15.93 5.38L17.97 3.73L20.27 6.03L18.62 8.07L19.46 10.09L22.07 10.37L22.07 13.63L19.46 13.91L18.62 15.93L20.27 17.97L17.97 20.27L15.93 18.62L13.91 19.46L13.63 22.07L10.37 22.07L10.09 19.46L8.07 18.62L6.03 20.27L3.73 17.97L5.38 15.93L4.54 13.91L1.93 13.63L1.93 10.37L4.54 10.09L5.38 8.07L3.73 6.03L6.03 3.73L8.07 5.38z"/><circle cx="12" cy="12" r="3.1" class="k h"/>'
};
const TABS = [['today', '오늘'], ['plan', '계획'], ['rec', '기록'], ['set', '설정']];
let lastHtml = '';
function render(force) {
  ensureRoutines();
  const html = { today: viewToday, plan: viewPlan, rec: viewRec, set: viewSet }[tab]();
  if (html !== lastHtml || force) {
    const v = $('#view'), f = document.activeElement, key = f && v.contains(f) && f.dataset.a ? [f.dataset.a, f.dataset.id, f.dataset.v] : null;
    v.innerHTML = html; v.className = tab === 'today' && !backKey ? '' : 'narrow'; lastHtml = html;
    if (key) { const g = $$('[data-a]', v).find(x => x.dataset.a === key[0] && x.dataset.id === key[1] && x.dataset.v === key[2]); if (g) g.focus({ preventScroll: true }); }
  }
  $('#nav').innerHTML = TABS.map(([v, l]) => `<button data-a="tab" data-v="${v}" ${tab === v ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${NAV[v]}</svg>${l}</button>`).join('');
  dock(); if ($('#focus').open) drawFocus();
}
function dock() {
  const a = S.active, d = $('#dock'); d.hidden = !a; $('#app').classList.toggle('docked', !!a); if (!a) return;
  const t = task(a.taskId);
  d.innerHTML = `<button class="open" data-a="focus" aria-label="측정 화면 열기"><i class="dot" style="${col(a.subjectId)}"></i><span class="t">${esc(subj(a.subjectId).name)}${t ? ` <small>${esc(tn(t))}</small>` : ''}</span><span class="num" data-live></span></button><button class="ic" data-a="${a.runFrom ? 'pause' : 'resume'}" aria-label="${a.runFrom ? '일시정지' : '이어서'}">${a.runFrom ? I.pause : I.p}</button>`;
  tick();
}
function goTab(v) {
  if (v === 'today' && tab === v && backKey) return goDay(today());
  if (v === 'today' && tab !== v && history.state && history.state.pushed && !window.DEMO) { ordering = false; tab = 'today'; render(); scrollTo(0, 0); history.back(); return; }
  if (v !== tab) { ordering = false; const from = backKey ? 'back' : tab; backKey = null; tab = v; if (v === 'rec') recKey = today(); try { if (from === 'today') history.pushState({ tab: v, pushed: true }, ''); else if (!history.state || !history.state.pushed) history.pushState({ tab: v, pushed: true }, ''); else history.replaceState({ tab: v, pushed: true }, ''); } catch (e) {} }
  render(); scrollTo(0, 0);
}
addEventListener('popstate', () => { if (S && (tab !== 'today' || backKey)) { backKey = null; tab = 'today'; render(); scrollTo(0, 0); } });

/* ---------- 측정 화면 ---------- */
let calm = false;
function openFocus() { const d = $('#focus'); calm = false; if (!d.open) { if ($('#sheet').open) $('#sheet').close(); d.showModal(); if (toastEl.firstChild) toastHost(); } drawFocus(); wake(); }
function closeFocus() { const d = $('#focus'); if (d.open) d.close(); }
function focusList(a) {
  const l = C.tasksOn(S, today()).filter(t => (t.subjectId || null) === (a.subjectId || null)); if (!l.length) return '';
  const used = C.spentMap(S, now());
  return `<div class="fl"><p class="flh">${a.taskId || l.every(t => t.done) ? `${esc(subj(a.subjectId).name)} 할 일 ${l.filter(t => t.done).length}/${l.length}` : '지금 하는 일을 고르세요'}</p><ul id="flist">${l.map(t => { const on = t.id === a.taskId, u = used.get(t.id) || 0; return `<li class="${t.done ? 'done' : ''}${on ? ' on' : ''}"><button class="box" data-a="fdone" data-id="${t.id}" role="checkbox" aria-checked="${!!t.done}" aria-label="${esc(tn(t))} 완료"><i></i></button><button class="flb" data-a="fpick" data-id="${t.id}" aria-pressed="${on}" ${t.done ? 'disabled' : ''}><span class="grow"><b>${esc(t.title)}</b>${rangeHtml(t)}</span>${on ? '<span class="nowon">하는 중</span>' : u >= 1 ? `<span class="fu">${C.dur(u)}</span>` : ''}</button></li>`; }).join('')}</ul></div>`;
}
function drawFocus() {
  const a = S.active, top = $('#flist') ? $('#flist').scrollTop : 0; if (!a) return closeFocus();
  const t = task(a.taskId), m = a.mode, rest = !!a.restFrom;
  fill($('#focus'), `<div class="fz${calm ? ' calm" data-a="calm' : ''}"><div class="bar"><button class="ic" data-a="fclose" aria-label="접기">${I.down}</button>${t && /^https?:/i.test(t.link || '') ? `<a class="chip" style="margin-left:auto;margin-right:4px;text-decoration:none" href="${esc(t.link)}" data-a="goout" target="_blank" rel="noopener noreferrer">링크 열기</a>` : ''}<button class="ic" data-a="noise" aria-label="백색소음" style="${noise ? 'color:var(--print)' : ''}">${I.wave}</button></div>
<div class="mid" data-a="calm"><p class="what"><i class="dot" style="${col(a.subjectId)};margin-right:9px"></i>${esc(subj(a.subjectId).name)}</p>${t ? `<p class="frng">${esc(tn(t))}</p>` : ''}<p class="state" id="fstate"></p><button class="num big" data-a="calm" id="fbig" aria-label="시간만 크게 보기"></button><div class="prog" id="fbub" role="progressbar" aria-label="예상 시간 중 공부한 비율" hidden></div><p class="fend" id="fend"></p>
${t && t.amount ? `<div class="step"><button data-a="did" data-v="-1" aria-label="하나 줄이기">−1</button><span class="v" id="fdid">${t.did || 0}/${t.amount}${esc(t.unit)}</span><button data-a="did" data-v="1">+1</button><button data-a="did" data-v="5">+5</button></div>` : ''}${rest ? '<button class="link more" data-a="pomomore">쉬지 않고 계속 공부했어요</button>' : ''}</div>
${focusList(a)}<div class="modes">${[['free', '자유'], ['pomo', `뽀모도로 ${S.settings.pomo.join('/')}`], ['exam', m.type === 'exam' ? `시험 ${m.min}분` : '시험 시간']].map(([v, l]) => `<button class="chip" data-a="mode" data-v="${v}" aria-pressed="${m.type === v}">${l}</button>`).join('')}</div>
<div class="ctl"><button class="btn ghost" data-a="finish">끝내기</button><button class="btn" data-a="${a.runFrom ? 'pause' : 'resume'}">${a.runFrom ? '일시정지' : rest ? '다시 집중' : '이어서'}</button></div></div>`);
  if (top && $('#flist')) $('#flist').scrollTop = top; tick();
}
function tick() {
  const a = S.active; if (!a) { if (document.title !== title0) document.title = title0; return; }
  const n = now(), ms = runMs(a), m = a.mode; let show = ms, st = '';
  if (m.type === 'pomo') {
    const [w, r] = S.settings.pomo;
    if (a.restFrom) { const left = a.restFrom + r * MIN - n; show = Math.abs(left); st = left > 0 ? '쉬는 시간이 이만큼 남았어요' : '쉬는 시간이 끝난 지 이만큼 됐어요'; }
    else { show = Math.max(0, w * MIN - (a.roundMs || 0) - (a.runFrom ? n - a.runFrom : 0)); st = `${a.round || 1}번째 집중${a.runFrom ? '' : ', 멈춤'}`; }
  } else if (m.type === 'exam') { const left = m.min * MIN - ms + (a.base || 0); show = Math.abs(left); st = left >= 0 ? `${m.min}분 중 남은 시간` : '시험 시간을 넘긴 시간'; if (!a.runFrom) st += ', 멈춤'; }
  else if (!a.runFrom) st = `${C.clockText(a.pausedAt || n)}부터 멈춰 있어요`;
  if (!st && !mine() && S.turn.name) st = `${S.turn.name}에서 시작한 측정이에요`;
  const txt = hms(show + (show !== ms ? 999 : 0));
  document.title = `${a.runFrom ? '' : '멈춤 '}${hms(ms)} ${subj(a.subjectId).name}`;
  $$('[data-live]').forEach(x => { x.textContent = txt; });
  const big = $('#fbig'); if (!$('#focus').open || !big) return;
  big.textContent = txt; big.classList.toggle('long', txt.length > 5); $('#fstate').textContent = st;
  const t = task(a.taskId), k = today(), used = t ? C.spent(S, t.id, n) : ms / MIN, sp = C.speeds(S, n).get(a.subjectId);
  const plan = t ? (t.est || C.DEFAULT_EST) * (sp && !t.auto ? sp.ratio : 1) : 0;
  // 막대는 목표 시간이 있을 때만: 할 일의 예상 시간, 또는 시험 시간
  const lost = t ? C.overrun(t, sp, used) : 0, part0 = t && t.amount && t.did > 0 ? C.progress(t, sp, used) : null;
  const first = t && t.auto === 2, aim = first ? 0 : t ? plan : m.type === 'exam' ? m.min : 0, past = t ? used : Math.max(0, ms / MIN - (a.base || 0) / MIN), part = part0 != null ? part0 : aim ? past / aim : 0, pct = Math.floor(part * 100), bar = $('#fbub');
  bar.hidden = !aim;
  const key = aim + '|' + Math.floor(part * 1000); if (aim && (bub !== key || !bar.children.length)) {
    bub = key; const on = part > 1 ? 100 / part : part * 100; // 넘기면 넘긴 만큼을 분홍으로 이어 그린다
    bar.innerHTML = `<span class="track"><i style="width:${on.toFixed(1)}%"></i>${part > 1 ? '<i class="ot"></i>' : ''}</span><span class="num${part > 1 ? ' ot' : ''}">${pct}%</span>`;
    bar.setAttribute('aria-valuenow', Math.min(100, pct)); bar.setAttribute('aria-valuetext', pct + '%');
  }
  const f = C.forecast(S, k, n), seg = t && f.segs.filter(x => x.id === t.id);
  if (lost >= 1) $('#fend').innerHTML = t.amount ? `<b>몇 ${esc(t.unit)}까지 했나요?</b> 눌러 주면 끝나는 시각을 다시 계산해요` : first ? '처음 재는 일이에요. 끝내면 다음부터 <b>이 시간</b>으로 계산해요' : `${t.auto ? '평소' : '예상'}보다 <b>${C.dur(lost)}</b> 길어지고 있어요`;
  else $('#fend').innerHTML = (t ? seg && seg.length ? `이 일은 <b>${C.clockText(seg[seg.length - 1].e)}</b>` : '' : '') + (f.empty || (t && f.segs.every(x => x.id === t.id)) ? (t ? '에 끝나요' : '') : `${t ? ', ' : ''}오늘은 <b>${C.clockText(f.end)}</b>에 끝나요`);
  const mid = $('.fz .mid'), q = Math.floor(n / 60000) % 4; mid.style.transform = calm ? `translate(${[0, 6, 6, 0][q]}px,${[0, 0, 8, 8][q]}px)` : ''; // 화면 번인 방지
}
let bub = '', stepAt = 0, stepFrom = 0; const title0 = document.title;
$('#focus').addEventListener('close', () => { calm = false; if (toastEl.firstChild) toastHost(); wake(); render(); });

/* ================= 아래 창 ================= */
let onSheetClose = null, draft = null;
function sheet(title, body, foot, close) {
  const d = $('#sheet'); onSheetClose = close || null;
  fill(d, `<div class="sh"><div class="shhead"><h2 tabindex="-1" autofocus>${title}</h2><button class="x" data-a="close" aria-label="닫기">${I.x}</button></div>${body}${foot ? `<div class="shfoot">${foot}</div>` : ''}</div>`);
  d.setAttribute('aria-label', title.replace(/<[^>]*>/g, '')); if (!d.open) d.showModal(); d.scrollTop = 0; if (toastEl.firstChild) toastHost();
}
function closeSheet() { const d = $('#sheet'); if (d.open) d.close(); }
$('#sheet').addEventListener('close', () => {
  if ($('#sheet').open) return; const f = onSheetClose, d = draft; onSheetClose = null; if (toastEl.firstChild) toastHost();
  if (d && d.kind === 'stop' && !d.saved) applyStop();
  const again = d && (d.dirty || d.kind === 'imp') && !d.saved && !(d.kind === 'task' && !d.id && !d.title.trim() && !($('#tt') && $('#tt').value.trim())) && { mock: [mkeep, drawMock, '적던 점수를 남겨 뒀어요.'], task: [keepTitle, drawTask, d.id ? '고치던 내용을 아직 저장하지 않았어요.' : '적던 할 일을 남겨 뒀어요.'], imp: [() => {}, drawImp, '넣으려던 계획을 남겨 뒀어요.'] }[d.kind];
  if (again) again[0]();
  draft = null; if (f) f(); render();
  if (again) toast(again[2], d.id ? '이어서 고치기' : d.kind === 'imp' ? '다시 보기' : '이어서 적기', () => { if ($('#sheet').open) return; draft = d; again[1](); });
});
// 창 바깥을 눌러 닫혀도 손댄 내용이 있으면 되살릴 수 있게 표시해 둔다
for (const ev of ['input', 'change']) $('#sheet').addEventListener(ev, () => { if (draft) draft.dirty = true; }, true);
const saved = () => { if (draft) draft.saved = true; };
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
let toastT, undoOn = false;
function hideUndo() { if (undoOn) clearToast(); }
// 창이 떠 있으면 그 바깥은 눌리지 않으므로, 안내는 지금 맨 위에 있는 창 안에 넣는다.
const toastEl = $('#toast');
const toastPop = on => { try { toastEl.hidePopover(); } catch (e) {} if (on && toastEl.showPopover) { toastEl.setAttribute('popover', 'manual'); try { toastEl.showPopover(); } catch (e) {} } };
function toastHost() { const h = $('#sheet').open ? $('#sheet') : $('#focus').open ? $('#focus') : document.body; if (toastEl.parentNode !== h) h.append(toastEl); toastEl.classList.toggle('up', $('#focus').open); toastPop(!!toastEl.firstChild); }
function fill(d, html) { const inside = toastEl.parentNode === d; if (inside) toastEl.remove(); d.innerHTML = html; if (inside) toastHost(); }
function clearToast() { undoOn = false; clearTimeout(toastT); toastEl.innerHTML = ''; toastPop(false); }
function toast(msg, act, fn) {
  clearTimeout(toastT);
  toastEl.innerHTML = `<div><span class="p">${esc(msg)}</span>${act ? `<button>${act}</button>` : ''}</div>`;
  undoOn = !!act; if (act) $('button', toastEl).onclick = () => { clearToast(); fn(); };
  toastHost(); toastT = setTimeout(clearToast, act ? 8000 : 3500);
}
const chips = (name, list, val) => `<div class="chips" role="group">${list.map(([v, l, c]) => `<button class="chip" type="button" data-a="pick" data-k="${name}" data-v="${esc(v)}" aria-pressed="${String(val) === String(v)}">${c != null ? `<i class="dot" style="--c:var(--c${c})"></i>` : ''}${l}</button>`).join('')}</div>`;
const dayChips = days => `<div class="chips">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button class="chip" type="button" data-a="pickday" data-v="${d}" aria-pressed="${days.includes(d)}">${C.DOW[d]}</button>`).join('')}</div>`;

/* ---------- 할 일 추가·수정 ---------- */
const ctx = () => ({ today: today(), subjects: S.subjects });
const ctxNow = () => ({ ...ctx(), now: now(), startHour: S.settings.startHour }); // 손으로 적을 때만: 오후에 적은 '7시'는 저녁 7시
// 날짜 없이 온 AI 답은, 부탁할 때 고른 첫날로 넣는다(그날 부탁한 것만).
const ESTS = [15, 30, 45, 60, 90];
function taskSheet(t, opt = {}) {
  const isNew = !t.id && !opt.rid, k = today();
  draft = { rid: opt.rid || null, kind: 'task', id: t.id, title: t.title || '', range: t.range || '', subjectId: t.subjectId || null, est: t.auto === 2 ? null : t.est || null, was: t.est || null, auto: t.auto || null, date: t.date || k, at: t.at || '', must: !!t.must, amount: t.amount || '', unit: t.unit || '문항', link: t.link || '', did: t.did || 0, touched: isNew && !opt.book ? {} : { all: 1 }, count: opt.count || 0, book: opt.book, more: opt.more, home: t.date || k };
  drawTask();
  if (isNew) { const i = $(opt.book ? '#trg' : '#tt'); if (i) i.focus(); }
}
function drawTask() {
  const d = draft, k = today(), isNew = !d.id && !d.rid, dates = [[k, '오늘'], [C.addDays(k, 1), '내일']]; if (!dates.some(x => x[0] === d.date)) dates.push([d.date, C.dateText(d.date)]);
  const extra = d.est && !ESTS.includes(d.est);
  sheet(d.rid ? `${C.dateText(d.home)} 하루만 고치기` : isNew ? d.count ? `${d.count}개 추가했어요` : '할 일 추가' : '할 일 수정', `<form id="tf"><input type="text" id="tt" class="title" maxlength="200" autocomplete="off" enterkeyhint="done" aria-label="할 일" value="${esc(d.title)}" placeholder="수학 기출 20문항 50분"></form>
${isNew ? `<p class="tsum" id="tsum" aria-live="polite">${sumText()}</p>` : ''}
<label class="f rgf"><span>학습 범위 (안 적어도 돼요)</span><input type="text" id="trg" maxlength="300" autocomplete="off" enterkeyhint="done" value="${esc(d.range)}" placeholder="3강, 51~60번"></label>
<div class="f"><span>과목</span>${chips('subjectId', S.subjects.map(s => [s.id, esc(s.name), s.color]), d.subjectId)}</div>
<div class="f"><span>예상 시간</span><div class="chips">${ESTS.map(v => `<button class="chip" type="button" data-a="pick" data-k="est" data-v="${v}" aria-pressed="${d.est === v}">${C.dur(v)}</button>`).join('')}<label class="chip" ${extra ? 'aria-pressed="true"' : ''}><input type="number" inputmode="numeric" min="1" max="900" id="te" aria-label="예상 시간 직접 입력(분)" placeholder="직접" value="${extra ? d.est : ''}">분</label></div></div>
<div class="f"><span>날짜</span><div class="chips">${dates.map(([v, l]) => `<button class="chip" type="button" data-a="pick" data-k="date" data-v="${v}" aria-pressed="${d.date === v}">${l}</button>`).join('')}<button class="chip" type="button" data-a="pickdate">다른 날</button><input type="date" id="td" min="${k}" value="${d.date}" aria-label="날짜" hidden></div></div>
<div class="f chips"><button class="chip" type="button" data-a="flip" data-k="must" aria-pressed="${d.must}">필수</button></div>
<details ${d.more || d.at || d.link || (d.amount && !isNew) ? 'open' : ''}><summary>분량, 시작 시각, 링크 정하기</summary><div class="two"><label class="f" style="margin-top:0"><span>분량</span><input type="number" inputmode="numeric" id="ta" min="0" max="9999" value="${d.amount}" placeholder="20"></label><label class="f" style="margin-top:0"><span>단위</span><select id="tu">${['문항', '쪽', '지문', '작품', '편', '단어', '개', '강', '회', '세트'].map(u => `<option ${u === d.unit ? 'selected' : ''}>${u}</option>`).join('')}</select></label></div>
<label class="f"><span>시작 시각 (정해진 경우만)</span><input type="time" id="tm" value="${d.at}"></label><label class="f"><span>같이 열 링크 (고전서재, 인강 등)</span><input type="url" id="tl" value="${esc(d.link)}" placeholder="https://"></label></details>
${!isNew && d.link && /^https?:/i.test(d.link) ? `<a class="btn ghost wide" style="margin-top:14px" href="${esc(d.link)}" data-a="goout" target="_blank" rel="noopener noreferrer">링크 열기</a>` : ''}`,
    isNew ? '<button class="btn" data-a="tsave">추가</button>' : d.rid ? '<button class="btn" data-a="tsave">저장</button>' : '<button class="btn ghost" data-a="tdel">삭제</button><button class="btn" data-a="tsave">저장</button>', null);
}
function syncTask(e) { // 한 줄 입력을 읽어 아래 선택지를 맞춘다
  const d = draft; if (!d || d.kind !== 'task') return;
  const id = e.target.id, v = e.target.value;
  if (id === 'te') { d.est = Math.min(900, Math.max(0, +v || 0)) || null; d.touched.est = 1; marks(); }
  if (id === 'ta') { d.amount = v; d.touched.amount = 1; } if (id === 'tu') { d.unit = v; d.touched.amount = 1; } if (id === 'tm') { d.at = v; d.touched.at = 1; } if (id === 'tl') d.link = v.trim(); if (/^t[aum]$/.test(id)) marks();
  if (id === 'td' && v) { d.date = v < today() ? today() : v; d.touched.date = 1; keepTitle(); drawTask(); }
  if (id === 'tt') {
    d.title = v; if (d.touched.all) return;
    const q = C.quick(v, ctxNow()), s = q.subject && C.matchSubject(q.subject, S.subjects);
    if (!d.touched.subjectId) d.subjectId = s ? s.id : null; if (!d.touched.est) d.est = q.est; if (!d.touched.date) d.date = q.date && q.date >= today() ? q.date : d.home; if (!d.touched.must) d.must = q.must; if (!d.touched.at) d.at = q.at || ''; if (!d.touched.amount) { d.amount = q.amount || ''; d.unit = q.unit || '문항'; }
    if (q.link) { d.link = q.link; $('#tl').value = q.link; }
    marks(); $('#ta').value = d.amount; $('#tu').value = d.unit; $('#tm').value = d.at;
  }
}
// 자판이 올라오면 아래 선택지가 가려지므로, 읽어 낸 것을 입력칸 바로 밑에 한 줄로 보여 준다
function sumText() {
  const d = draft, s = S.subjects.find(x => x.id === d.subjectId), k = today();
  if (!d.title.trim()) return '과목, 시간, 날짜를 이어서 쓰면 저절로 골라져요. 예) 내일 영어 단어 40개 20분 필수';
  return `<b>${[s && esc(s.name), d.date === k ? '오늘' : d.date === C.addDays(k, 1) ? '내일' : C.dateText(d.date), d.at && C.clockText(C.atMs(d.date, d.at, S.settings.startHour)) + ' 시작', d.est ? C.dur(d.est) : (v => v ? `보통 ${C.dur(v)}` : '시간은 재서 배워요')(C.typicals(S, now()).get(d.subjectId, d.title)), +d.amount > 0 && d.amount + esc(d.unit), d.must && '필수'].filter(Boolean).join(', ')}</b>`;
}
const keepTitle = () => { const i = $('#tt'), g = $('#trg'); if (i) draft.title = i.value; if (g) draft.range = g.value; };
function marks() {
  const d = draft, sm = $('#tsum'); if (sm) { const x = sumText(); if (sm.innerHTML !== x) sm.innerHTML = x; }
  $$('#sheet [data-a=pick]').forEach(b => b.setAttribute('aria-pressed', String(d[b.dataset.k]) === b.dataset.v)); $$('#sheet [data-a=flip]').forEach(b => b.setAttribute('aria-pressed', !!d[b.dataset.k]));
  const te = $('#te'); if (te) { const ex = d.est && !ESTS.includes(d.est); if (document.activeElement !== te) te.value = ex ? d.est : ''; te.parentNode.setAttribute('aria-pressed', !!ex); }
  const row = $('#td') && $('#td').parentNode; // 입력칸은 건드리지 않고 날짜 단추만 바꾼다(한글 조합이 끊기지 않게)
  if (row && !$$('[data-k=date]', row).some(b => b.dataset.v === d.date)) {
    let x = $$('[data-k=date]', row)[2]; if (!x) { x = $('[data-k=date]', row).cloneNode(); row.insertBefore(x, $('[data-a=pickdate]', row)); }
    x.dataset.v = d.date; x.textContent = C.dateText(d.date); x.setAttribute('aria-pressed', 'true');
  }
}
function saveTask() {
  keepTitle(); const d = draft; let title = d.title.trim();
  if (!d.touched.all) { const q = C.quick(title, ctxNow()); if (q.title) title = q.title; }
  if (!title) { $('#tt').focus(); return toast('무엇을 할지 적어 주세요.'); }
  const link = /^https?:\/\//i.test(d.link) ? d.link : '', amount = +d.amount > 0 ? Math.round(+d.amount) : null;
  const v = { title, subjectId: d.subjectId, est: d.est || null, date: d.date, at: /^\d\d:\d\d$/.test(d.at) ? d.at : null, must: d.must, amount, unit: amount ? d.unit : null, link, range: d.range.replace(/\s+/g, ' ').trim() || undefined }, g = d.auto && (!d.est || d.est === d.was) ? { est: d.was, auto: d.auto } : guess(d.est, d.subjectId, title, null, !!v.range); v.est = g.est; v.auto = g.auto;
  if (d.id && !amount) { v.did = 0; v.didMin = null; }
  commit(() => {
    if (d.id) { const t = task(d.id); if (!t) return; if (t.date !== v.date) { if (t.date < today() && !t.done) stay.set(t.id + t.date, t.o); leave(t); v.o = maxOrder(v.date) + 1; v.did = t.did; } if (t.done && t.date !== v.date) { v.done = null; if (t.back) { v.did = t.back.did; v.didMin = t.back.didMin; } t.back = null; } if (t.subjectId !== v.subjectId) S.sessions.forEach(x => { if (x.taskId === t.id) x.subjectId = v.subjectId; }); Object.assign(t, v); if (v.range) t.rid = null; if (S.active && S.active.taskId === t.id) S.active.subjectId = v.subjectId; }
    else if (d.rid) { const x = day(d.home), l = x.routines || (x.routines = []); if (!l.includes(d.rid)) l.push(d.rid); S.tasks.push({ id: C.uid(), rid: v.date === d.home && !v.range ? d.rid : null, solo: true, o: maxOrder(v.date) + 1, ...v }); }
    else S.tasks.push({ id: C.uid(), o: maxOrder(v.date) + 1, ...v });
  }, { plan: true });
  saved(); if (d.id || d.rid) { closeSheet(); return; }
  const f = C.forecast(preview(v.date), v.date, now()); buzz(10);
  toast(`${v.date === today() ? '오늘은' : C.dateText(v.date) + '은'} ${C.clockText(f.end)}에 끝나요.`);
  if (d.book) taskSheet({ title: v.title, subjectId: v.subjectId, date: C.addDays(v.date, 1) }, { book: true, count: d.count + 1 }); // 같은 교재의 다음 날 범위를 이어서
  else taskSheet({ date: d.home }, { count: d.count + 1 });
}

/* ---------- 끝낸 뒤, 미룬 일, 줄이기 ---------- */
const openOf = id => C.tasksOn(S, today()).filter(t => !t.done && t.subjectId === id), cutText = (x, n = 22) => x.length > n ? x.slice(0, n - 1) + '…' : x;
function stopSheet(r) {
  const t = task(r.taskId), did = [...new Set(S.sessions.filter(x => x.run === r.run && x.taskId).map(x => x.taskId))].map(task).filter(Boolean), l = t || did.length || r.min < 1 ? [] : openOf(r.subjectId), gone = (r.away || []).reduce((m, x) => m + x[1] - x[0], 0) / MIN, extra = r.endAt ? C.sum(C.clip(S.sessions.filter(x => x.run === r.run), r.endAt, Infinity)) : 0; draft = { kind: 'stop', ...r, did: t && t.did || 0, focus: 0 };
  sheet(`${C.dur(Math.max(1, r.min))} 공부했어요`, `<p><b>${esc(subj(r.subjectId).name)}</b>${did.map(x => `<span class="rng">${esc(tn(x))}</span>`).join('')}</p>
${t && t.amount && !t.done ? `<div class="f"><span>어디까지 했나요?</span><div class="step" style="margin-top:0"><button data-a="sdid" data-v="-1" aria-label="하나 줄이기">−1</button><span class="v" id="sdid">${draft.did}/${t.amount}${esc(t.unit)}</span><button data-a="sdid" data-v="1">+1</button><button data-a="sdid" data-v="5">+5</button></div></div>` : ''}
${l.length ? `<div class="f"><span>이 중에 한 일이 있나요? (안 골라도 돼요)</span>${chips('forTask', l.map(x => [x.id, esc(cutText(tn(x), 28))]), '')}</div>` : ''}
${extra >= 2 ? `<div class="f"><span>시험 시간이 끝난 뒤로 ${C.dur(extra)} 더 쟀어요</span><div class="chips"><button class="chip" data-a="flip" data-k="cutx" aria-pressed="false">시험 ${r.examMin}분만 남기기</button></div></div>` : ''}
${gone >= 10 ? `<div class="f"><span>화면이 꺼졌거나 다른 앱을 쓴 시간이 ${C.dur(gone)} 있어요</span><div class="chips"><button class="chip" data-a="flip" data-k="cut" aria-pressed="false">공부가 아니었으면 빼기</button></div></div>` : ''}
<div class="f"><span>집중은 어땠나요? (안 골라도 돼요)</span>${chips('focus', [[3, '잘 됐어요'], [2, '보통'], [1, '흐트러졌어요']], 0)}</div>${r.exam && r.subjectId ? '<button class="btn ghost wide" data-a="smock" style="margin-top:16px">이 시험 점수 적어 두기</button>' : ''}<button class="link" data-a="sdrop" style="margin-top:14px;padding:0">이 측정 기록 지우기</button>`,
    t && !t.done ? '<button class="btn ghost" data-a="sleft">아직 남았어요</button><button class="btn" data-a="sdone">다 끝냈어요</button>' : '<button class="btn" data-a="sleft">확인</button>');
}
function applyStop() {
  const d = draft; if (!d || d.kind !== 'stop' || d.saved) return; d.saved = true;
  if (d.cutx) S.sessions = C.cutOut(S.sessions, d.run, d.endAt, Infinity);
  if (d.cut) for (const [f, e] of d.away) S.sessions = C.cutOut(S.sessions, d.run, f, e);
  if (d.forTask && task(d.forTask)) S.sessions.forEach(x => { if (x.run === d.run) x.taskId = d.forTask; });
  if (d.focus) S.sessions.forEach(x => { if (x.run === d.run) x.focus = d.focus; });
  const t = task(d.taskId); if (t && t.amount && (t.did || 0) !== d.did) { t.did = d.did; t.didMin = C.spent(S, t.id, now()); } save();
}
function carrySheet() {
  const l = carry(), gone = (draft && draft.kind === 'carry' ? draft.gone : []).filter(id => task(id) && task(id).dropped); if (!l.length && !gone.length) return closeSheet();
  const k = today(), spd = C.speeds(S, now()), used = C.spentMap(S, now()), f = C.forecast(S, k, now()), ids = new Set(l.map(t => t.id)), g = C.forecast({ ...S, tasks: S.tasks.map(t => ids.has(t.id) ? { ...t, date: k, at: keepAt(t, k), o: 1e6 } : t) }, k, now()); draft = { kind: 'carry', gone };
  sheet('못 끝낸 일 정리', `<p class="sub">${l.length ? `${!f.empty && C.clockText(f.end) === C.clockText(g.end) ? '모두 오늘로 옮겨도 그대로 ' : `모두 오늘로 옮기면 ${f.empty ? '' : `${C.clockText(f.end)}에서 `}`}<b style="color:var(--ink)">${C.clockText(g.end)}</b>에 끝나요.${g.over >= 1 ? ' 취침을 넘겨요.' : ''}` : '다 정리했어요.'}</p>
${l.map(t => `<div class="pv" style="display:block;padding:14px 0"><b>${esc(t.title)}</b>${rangeHtml(t)}<p class="sub">${esc(subj(t.subjectId).name)}, ${C.dateText(t.date)}${t.est ? ', ' + C.dur(t.est) : ''}${t.moved ? `, ${t.moved}번 미룸` : ''}</p><div class="chips" style="margin-top:8px"><button class="chip" data-a="cmove" data-id="${t.id}" data-v="0">오늘로</button><button class="chip" data-a="cmove" data-id="${t.id}" data-v="1">내일로</button>${C.remaining(t, spd.get(t.subjectId), used.get(t.id) || 0) >= 30 && t.est ? `<button class="chip" data-a="csplit"data-id="${t.id}">오늘 반, 내일 반</button>` : ''}<button class="chip" data-a="cdrop" data-id="${t.id}">안 할래요</button></div></div>`).join('')}${gone.map(id => `<div class="item"><span class="grow sub"><s>${esc(tn(task(id)))}</s></span><button class="link" data-a="cback" data-id="${id}">다시 넣기</button></div>`).join('')}`, l.length > 1 ? `<button class="btn ghost" data-a="cdropall">모두 안 할래요</button><button class="btn" data-a="cmoveall">모두 오늘로</button>` : '');
}
// 정해 둔 시작 시각은 그대로 둔다. 오늘로 가져오는데 이미 지난 시각이면 지운다
const keepAt = (t, k) => t.at && (k > today() || C.atMs(k, t.at, S.settings.startHour) > now()) ? t.at : null;
const leave = t => { if (t.date < today() && !t.done) t.was = [...new Set([...(t.was || []), t.date])].slice(-14); };
function moveTask(t, k) {
  leave(t);
  const next = t.range ? C.tasksOn(S, k).find(x => x !== t && loose(x) && x.range && bk(x) === bk(t) && !(x.moved && x.date === k && x.from <= t.date)) : null, from = t.date; // 어제 못 한 1강은 오늘의 2강보다 먼저
  t.at = keepAt(t, k); t.date = k; t.o = next ? (next.o || 0) - .5 : maxOrder(k) + 1; t.moved = (t.moved || 0) + 1; if (t.range) t.from = from;
}
function split(t, k1, k2) {
  const h = C.halves(t, C.speeds(S, now()).get(t.subjectId), C.spent(S, t.id, now())), base = t.title;
  const two = { ...t, id: C.uid(), o: maxOrder(k2) + 1, date: k2, est: h.second, ...(t.range ? { range: t.range + ' (뒤 절반)' } : { title: base + ' (뒤 절반)' }), did: 0, didMin: null, step: 0, amount: h.rest || null, at: keepAt(t, k2) };
  moveTask(t, k1); t.est = h.first; if (t.range) t.range += ' (앞 절반)'; else t.title = base + ' (앞 절반)'; if (h.n) t.amount = (t.did || 0) + h.n; else if (t.amount) { t.amount = null; t.did = 0; t.didMin = null; }
  two.moved = t.moved; S.tasks.push(two);
}
function trimSheet() {
  const r = C.trim(S, today(), now()), f = C.forecast(S, today(), now()); draft = { kind: 'trim', ids: r.ids };
  if (!r.ids.length) return sheet('계획 줄이기', `<p>남은 일이 모두 '필수'이거나 지금 하고 있는 일이에요. 하나의 '필수' 표시를 풀거나 취침 시각을 바꿔 보세요.</p>`, '<button class="btn" data-a="close">확인</button>');
  sheet('계획 줄이기', `<p>아래 ${r.ids.length}개를 내일로 옮기면 <b>${C.clockText(f.end)}</b>에서 <b>${r.empty ? '지금' : C.clockText(r.end)}</b>으로 당겨져요.${r.over >= 1 ? ` 그래도 ${C.dur(r.over)} 넘지만, 나머지는 필수로 표시한 일이에요.` : ''}</p>${r.ids.map(id => { const t = task(id); return `<div class="item"><i class="dot" style="${col(t.subjectId)}"></i><span class="grow"><b>${esc(t.title)}</b>${rangeHtml(t) || '<br>'}<span class="sub">${t.est ? C.dur(t.est) : '예상 시간 없음'}</span></span></div>`; }).join('')}<p class="note">'필수'로 표시한 일은 그대로 두고, 목록 아래쪽부터 골랐어요.</p>`, '<button class="btn ghost" data-a="close">그대로 둘게요</button><button class="btn" data-a="trimgo">내일로 옮기기</button>');
}
function awaySheet(from, still) {
  const a = S.active, t = task(a.taskId), n = now(), max = Math.max(1, Math.floor((n - a.runFrom) / MIN)), guess = still ? Math.max((from - a.runFrom) / MIN, t && t.est || 60) : (from - a.runFrom) / MIN; draft = { kind: 'away', max, still, at: from, val: Math.min(max, Math.round(guess)) || 1 };
  sheet('계속 공부하고 있었나요?', `<p><b>${esc(t ? tn(t) : subj(a.subjectId).name)}</b> 측정이 ${C.clockText(a.runFrom)}부터 ${C.dur(max)}째 돌고 있어요.${still ? ` 그동안 화면을 ${C.dur((n - from) / MIN)} 만지지 않았어요.` : ''} 끄는 걸 잊었다면 실제로 한 시간만 남길게요.</p>
<label class="f"><span>실제로 한 시간</span><input type="range" id="aw" min="1" max="${max}" value="${draft.val}" style="width:100%;height:44px;accent-color:var(--ink)"></label><p id="awt" style="font-weight:700"></p>`, '<button class="btn ghost" data-a="awcut">이만큼만 남기기</button><button class="btn" data-a="close">계속 하고 있었어요</button>'); drawAway();
}
const drawAway = () => { $('#awt').textContent = `${C.dur(draft.val)} (${C.clockText((draft.from || S.active.runFrom) + draft.val * MIN)}까지)`; };
// 뽀모도로 종이 울려야 할 때 화면이 꺼져 있었으면, 그 뒤로 한 공부를 버리지 않고 물어본다.
const restGap = () => { const a = S.active; return a && a.restFrom ? (now() - a.restFrom) / MIN : 0; };
function pomoSheet(end) {
  const a = S.active, [w] = S.settings.pomo, max = Math.max(1, Math.floor(restGap())); draft = { kind: 'pomo', from: a.restFrom, max, val: max <= 120 ? max : 60, end };
  sheet(`${w}분 뒤에도 계속 공부했나요?`, `<p>${C.clockText(a.restFrom)}에 집중 시간이 끝났고, 그 뒤로 ${C.dur(max)} 지났어요.${a.missed === 'late' ? ' 화면이 꺼져 있으면 휴대폰이 앱을 재워서 종을 울리지 못해요.' : ''}</p>
<label class="f"><span>더 공부한 시간</span><input type="range" id="aw" min="1" max="${max}" value="${draft.val}" style="width:100%;height:44px;accent-color:var(--ink)"></label><p id="awt" style="font-weight:700"></p>`, '<button class="btn ghost" data-a="pomono">쉬고 있었어요</button><button class="btn" data-a="pomoyes">이만큼 더하기</button>'); drawAway();
}
// 시험 시간이 끝난 줄 모르고 지나간 시간
const examPast = () => { const a = S.active; return a && a.mode.type === 'exam' && a.runFrom && a.endAt ? (now() - a.endAt) / MIN : 0; };
function examSheet() {
  const a = S.active, m = a.mode.min; draft = { kind: 'over' };
  sheet(`시험 시간 ${m}분이 끝났어요`, `<p>${C.clockText(a.endAt)}에 시간이 다 됐고, 그 뒤로 <b>${C.dur(examPast())}</b> 더 재고 있었어요.${a.late ? ' 화면이 꺼져 있으면 휴대폰이 앱을 재워서 종을 울리지 못해요.' : ''}</p>`, `<button class="btn ghost" data-a="excont">계속 풀었어요</button><button class="btn" data-a="excut">${m}분만 남기기</button>`);
}
function pomoMore(from, to) {
  if (!S.active || !S.active.restFrom) return;
  commit(() => { const a = S.active; S.sessions.push({ id: C.uid(), run: a.id, taskId: a.taskId, subjectId: a.subjectId, s: from, e: to }); a.restFrom = to; a.restRang = false; a.missed = null; }, { undo: `${C.dur((to - from) / MIN)}을 더했어요.` });
}
// 재는 동안 화면을 떠나 있던 시간을 뺀다
function cutAway(run, from, to) {
  commit(() => {
    const a = S.active; if (a && a.id === run) { a.away = (a.away || []).filter(x => x[0] !== from); if (a.runFrom && a.runFrom < to) { if (from - a.runFrom >= 5000) S.sessions.push({ id: C.uid(), run, taskId: a.taskId, subjectId: a.subjectId, s: a.runFrom, e: from }); a.roundMs = (a.roundMs || 0) + Math.max(0, from - a.runFrom); a.runFrom = to; } }
    S.sessions = C.cutOut(S.sessions, run, from, to);
  }, { undo: `${C.dur((to - from) / MIN)}을 뺐어요.` });
}

/* ---------- 계획 넣기 ---------- */
let wish = ls.get('mysi.wish') || '', term = null;
const TERMS = [['0-7', '오늘부터 7일'], ['1-7', '내일부터 7일'], ['1-30', '내일부터 30일']];
function aiSheet(step = 1) { draft = { kind: 'ai', step }; drawAi(); }
function drawAi() {
  const d = draft, seg = `<div class="seg"><button data-a="aistep" data-v="1" aria-pressed="${d.step === 1}">AI에게 보낼 글</button><button data-a="aistep" data-v="2" aria-pressed="${d.step === 2}">답 붙여넣기</button></div>`, eg = C.addDays(today(), 1);
  if (!term) term = new Date(now()).getHours() < 15 ? '0-7' : '1-7';
  if (d.step === 1) sheet('계획 넣기', `${seg}<p style="margin-top:16px">AI가 <b>날짜, 과목, 교재, 학습 범위</b>를 정하고, 걸리는 시간은 앱이 재서 배워요. 아래 글을 AI에게 보내세요.</p>
<div class="f"><span>언제 계획인가요?</span><div class="chips">${TERMS.map(([v, l]) => `<button class="chip" data-a="aiterm" data-v="${v}" aria-pressed="${v === term}">${l}</button>`).join('')}</div></div>
<label class="f"><span>쓰는 교재와 인강, 목표 (AI가 이미 알면 비워 두세요)</span><textarea id="aw1" rows="3" placeholder="영어 구문 인강 20강, 1월 말까지 완강. 수학 개념서 3단원부터.">${esc(wish)}</textarea></label>
<details><summary>보낼 글 미리 보기</summary><div class="prompt" id="apv" style="max-height:40dvh" tabindex="0" role="region" aria-label="AI에게 보낼 글"></div></details>`, `${navigator.share ? '<button class="btn ghost" data-a="aishare">AI 앱으로 보내기</button>' : ''}<button class="btn" data-a="aicopy">글 복사하기</button>`);
  else sheet('계획 넣기', `${seg}${d.asks && d.asks.length ? `<div class="asks"><b>AI가 계획 대신 질문을 보냈어요</b><ul>${d.asks.map(x => `<li>${esc(x)}</li>`).join('')}</ul><p>AI와 나누던 대화에서 답해 준 다음, 새로 받은 답을 아래에 붙여넣으세요.</p><button class="link" data-a="ainclear" style="padding:0">아래 글 지우기</button></div>` : d.failed ? `<div class="asks"><b>날짜나 요일, 과목을 찾지 못했어요</b><p>아래 단추로 복사한 글을 AI와 나누던 대화에 붙여넣으면, 같은 계획을 앱 양식으로 다시 써 줘요. 그 답을 여기에 넣으세요.</p><button class="btn ghost" data-a="aifix">다시 써 달라는 글 복사</button></div>` : ''}<label class="f"><span>AI가 준 답을 통째로 붙여넣으세요</span><textarea id="ain" rows="8" placeholder="${eg} | 영어 | 구문 인강 | 1강 문장의 구조&#10;월수금 | 국어 | 기출문제집">${esc(d.text || '')}</textarea></label>
<p class="note">날마다 달라지는 것은 <b>날짜 | 과목 | 교재 | 학습 범위</b>, 되풀이하는 것은 <b>요일 | 과목 | 교재</b>로 읽어요. 섞어 써도 되고 직접 적어도 돼요.</p><button class="link" data-a="add" data-v="${tab === 'plan' && planKey || today()}" style="margin-top:10px;padding:0">할 일 하나만 적어 넣기</button>`, '<button class="btn ghost" data-a="aipaste">붙여넣기</button><button class="btn" data-a="airead">계획으로 바꾸기</button>');
  if (d.step === 1) promptPv();
}
const aiText = () => { const [a, n] = (term || '1-7').split('-').map(Number); return C.planPrompt(S, now(), { from: C.addDays(today(), a), days: n, wish }); };
const promptPv = () => { const e = $('#apv'); if (e) e.textContent = aiText(); };
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) {
    const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; ($('#sheet').open ? $('#sheet') : document.body).append(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} t.remove(); return ok;
  }
}
const nameOrd = n => { const s = n && C.matchSubject(n, S.subjects), i = s ? S.subjects.indexOf(s) : -1; return i >= 0 ? i : n ? 98 : 99; }, bySub = l => [...l].sort((a, b) => nameOrd(a.subject) - nameOrd(b.subject)); // 과목 순서로, 같은 과목은 받은 순서로
function readPlan(text) {
  clearToast();
  const own = C.stripAsk(text); if (own == null) return toast('이건 AI에게 보낼 글이에요. AI에게 보낸 다음, 받은 답을 넣어 주세요.');
  const books = [...new Map([...S.routines, ...S.tasks.slice(-600)].filter(x => x.subjectId).map(x => [C.bookKey('', x.title), { name: x.title, subject: subj(x.subjectId).name }])).values()], r = C.parseWeek(own, { ...ctxNow(), books });
  if (!(r.items.length + r.dated.length + r.ddays.length + r.fixed.length + r.mocks.length)) { draft = { kind: 'ai', step: 2, text, asks: r.asks, failed: !r.asks.length && own.trim().length > 20 }; drawAi(); return r.asks.length || draft.failed ? undefined : toast(/^\s*https?:\/\/\S+\s*$/.test(own) ? '링크만 왔어요. AI 답 글을 복사해서 붙여넣어 주세요.' : own.trim() ? '날짜나 요일, 과목을 찾지 못했어요. 예) 월수금 국어 기출문제집' : '먼저 AI 답을 붙여넣어 주세요.'); }
  draft = { kind: 'imp', open: -1, items: bySub(r.items).map(x => ({ ...x, on: true })), dated: bySub(r.dated).map(x => { const has = S.tasks.some(t => t.date === x.date && bookIs(t, x) && flat(t.range) === flat(x.range) && (t.range || !t.rid)); return { ...x, has, on: x.date >= today() && !has }; }), swap: true, ddays: r.ddays.map(x => ({ ...x, on: !S.ddays.some(y => y.name === x.name && y.date === x.date) })), fixed: r.fixed.map(x => ({ ...x, on: !(x.date && x.date < today()) && !S.fixed.some(y => y.name === x.name && y.start === x.start && (y.date || '') === (x.date || '')) })), mocks: r.mocks.map(x => ({ ...x, on: x.date <= today() && !S.mocks.some(y => y.date === x.date && y.name === x.name && x.scores.every(z => { const s = C.matchSubject(z.subject, S.subjects); return s && y.scores[s.id]; })) })), skipped: r.skipped.concat(r.asks), replace: !r.dated.length && r.items.length * 2 >= S.routines.length }; // 한 주를 통째로 다시 짠 답일 때만 바꾸기가 기본
  draft.links = linksOf(draft, books); draft.links.forEach(applyLink);
  drawImp();
}
// 앱에 있는 교재와 이름이 일부만 같으면 같은 교재인지 고르게 한다. 하나뿐이면 같은 것으로 놓고 보여 준다
function linksOf(d, books) {
  const nm = x => C.bookKey('', x).slice(1), m = new Map(), all = [...d.items.map(x => ({ name: x.name, subject: x.subject })), ...S.routines.map(r => ({ name: r.title, subject: subj(r.subjectId).name })), ...books];
  for (const x of d.dated) { const k = (x.subject || '') + '|' + nm(x.name); if (!m.has(k)) m.set(k, { subject: x.subject, name: x.name, rows: [], cands: [], to: null }); m.get(k).rows.push(x); }
  for (const l of m.values()) {
    const a = nm(l.name), near = all.filter(b => b.subject === l.subject); if (a.length < 2 || near.some(b => nm(b.name) === a)) continue;
    const seen = new Set(); for (const b of near) { const n = nm(b.name); if (n.length >= 2 && (n.includes(a) || a.includes(n)) && !seen.has(n) && ![...m.values()].some(o => o !== l && o.subject === l.subject && nm(o.name) === n)) { seen.add(n); l.cands.push(b.name); } }
    l.cands = l.cands.slice(0, 5); if (l.cands.length === 1) l.to = l.cands[0];
  }
  return [...m.values()].filter(l => l.cands.length);
}
function applyLink(l) { for (const x of l.rows) { x.name = l.to || l.name; const was = x.has; x.has = S.tasks.some(t => t.date === x.date && bookIs(t, x) && flat(t.range) === flat(x.range) && t.range); if (x.has !== was) x.on = !x.has && x.date >= today(); } }
const flat = x => String(x || '').replace(/\s/g, '').toLowerCase(); // 띄어쓰기만 다른 것은 같은 것으로 본다
// 이미 있는 요일 계획에서 같은 과목의 같은 이름
const sidOf = n => { const s = n && C.matchSubject(n, S.subjects); return s ? s.id : null; }, bookIs = (t, x) => (!x.subject || sidOf(x.subject)) && C.bookKey(t.subjectId, t.title) === C.bookKey(sidOf(x.subject), x.name);
const twin = x => S.routines.find(r => bookIs(r, x));
const ready = x => x.on && x.days.length > 0 && !!x.name.trim(), dready = x => x.on && !!x.name.trim() && /^\d{4}-\d\d-\d\d$/.test(x.date);
const impCount = d => d.items.filter(ready).length + d.dated.filter(dready).length + [...d.ddays, ...d.fixed, ...d.mocks].filter(x => x.on).length;
// 새로 넣는 날짜 사이에 이미 있는, 같은 교재의 아직 안 한 다른 범위
function clashOf(d) {
  const k = today(), m = new Map(); for (const x of d.dated.filter(x => dready(x) || (x.has && x.date >= k))) { const key = C.bookKey(sidOf(x.subject), x.name), v = m.get(key) || { a: x.date, b: x.date, l: [] }; v.a = x.date < v.a ? x.date : v.a; v.b = x.date > v.b ? x.date : v.b; v.l.push(x); m.set(key, v); }
  return S.tasks.filter(t => { const v = t.range && loose(t) && t.date >= k && m.get(bk(t)); return v && t.date >= v.a && t.date <= v.b && !v.l.some(x => x.date === t.date && flat(x.range) === flat(t.range)); });
}
function drawImp() {
  const d = draft, top = $('#sheet').scrollTop, folds = $('#sheet').open ? new Map($$('#sheet details[data-k]').map(x => [x.dataset.k, x.open])) : new Map(), names = [...new Set([...S.subjects.map(s => s.name), ...d.items.map(t => t.subject), ...d.dated.map(t => t.subject), ...[].concat(...d.mocks.map(m => m.scores.map(x => x.subject)))].filter(Boolean))];
  const fresh = names.filter(n => !C.matchSubject(n, S.subjects)), cnt = impCount(d), none = d.items.filter(x => x.on && !x.days.length).length, live = d.dated.filter(dready);
  const keep = new Set([...d.items.filter(ready), ...live].map(twin).filter(Boolean).map(r => r.id)), plan = d.items.some(ready) || live.length > 0, gone = plan ? S.routines.filter(r => !keep.has(r.id)) : [], olds = plan ? oldTasks(d) : [], cut = (d.replace ? gone.length : 0) + (d.clear ? olds.length : 0), some = (l, f, all) => { const m = all ? 40 : 3; return l.slice(0, m).map(f).map(esc).join(', ') + (l.length > m ? ' 등' : ''); }, clash = live.length ? clashOf(d) : [], past = d.dated.filter(x => x.date < today()).length, has = d.dated.filter(x => x.has).length;
  const mk = (on, g, i) => `<button class="box" data-a="iflip" data-g="${g}" data-i="${i}" role="checkbox" aria-checked="${on}" aria-label="넣기"><i></i></button>`, sel = (t, g, i) => `<select data-imp="subject" data-g="${g}" data-i="${i}" aria-label="과목"><option value="">과목 없음</option>${names.map(n => `<option ${n === t.subject ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  const simple = (g, l, f) => d[g].length ? `<p class="dayh">${l}</p>${d[g].map((x, i) => `<div class="pv${x.on ? ' done' : ' off'}">${mk(x.on, g, i)}<div class="ed" style="align-self:center">${f(x)}</div></div>`).join('')}` : '';
  const week = d.items.map((t, i) => `<div class="pv${t.on ? ' done' : ' off'}">${mk(t.on, 'items', i)}<div class="ed"><div>${sel(t, 'items', i)}<input type="text" data-imp="name" data-g="items" data-i="${i}" maxlength="60" value="${esc(t.name)}" aria-label="교재나 인강 이름"></div>${t.range ? `<input type="text" data-imp="range" data-g="items" data-i="${i}" maxlength="300" value="${esc(t.range)}" aria-label="할 때마다 같은 범위">` : ''}<div class="wdays" role="group" aria-label="${esc(t.name)} 요일">${[1, 2, 3, 4, 5, 6, 0].map(w => `<button data-a="iday" data-i="${i}" data-v="${w}" aria-pressed="${t.days.includes(w)}">${C.DOW[w]}</button>`).join('')}</div>${t.on && !t.days.length ? '<span class="sub danger">요일을 골라 주세요</span>' : ''}</div></div>`).join('');
  const byDay = new Map(); d.dated.forEach((x, i) => { if (!byDay.has(x.date)) byDay.set(x.date, []); byDay.get(x.date).push(i); }); let shown = 0;
  const dated = [...byDay].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([k, l]) => { const on = l.filter(i => d.dated[i].on).length, open = folds.has(k) ? folds.get(k) : l.includes(d.open) || (on > 0 && (shown += l.length) <= 14);
    return `<details class="dgrp" data-k="${k}" ${open ? 'open' : ''}><summary>${C.dateText(k)}<span class="sub">${on === l.length ? `${on}개` : `${l.length}개 중 ${on}개`}${k < today() ? ', 지난 날' : ''}</span><i class="fold">${I.dn}</i></summary>${l.map(i => { const x = d.dated[i], ed = d.open === i, c = sidOf(x.subject); return `<div class="pv${x.on ? ' done' : ' off'}">${mk(x.on, 'dated', i)}${ed ? `<div class="ed"><div>${sel(x, 'dated', i)}<input type="text" data-imp="name" data-g="dated" data-i="${i}" maxlength="60" value="${esc(x.name)}" aria-label="교재나 인강 이름"></div><input type="text" data-imp="range" data-g="dated" data-i="${i}" maxlength="300" value="${esc(x.range)}" placeholder="학습 범위" aria-label="학습 범위"><div><input type="date" data-imp="date" data-g="dated" data-i="${i}" min="${today()}" value="${x.date}" aria-label="날짜"><button class="chip" data-a="iopen" data-v="-1">확인</button></div></div>` : `<button class="ed dl" data-a="iopen" data-v="${i}" aria-label="${esc(x.name)} ${esc(x.range)} 고치기"><span><i class="dot" style="${c ? col(c) : '--c:var(--ink2)'}"></i><b>${esc(x.name)}</b><span class="sub">${esc(x.subject || '과목 없음')}</span></span>${x.range ? `<span class="rng">${esc(x.range)}</span>` : ''}${x.has ? '<span class="sub">이미 있어요</span>' : ''}</button>`}</div>`; }).join('')}</details>`; }).join('');
  sheet(d.items.length || d.dated.length ? '이 계획이 맞나요?' : '이대로 넣을까요?', `${gone.length || olds.length ? `<div class="old"><b>원래 있던 계획도 지울까요?</b>${[['replace', gone, '요일 계획', r => r.title], ['clear', olds, '할 일과 날짜별 범위', tn]].filter(x => x[1].length).map(([k, l, t, f]) => `<div class="pv pk${d[k] ? ' done' : ''}"><button class="box" data-a="iold" data-v="${k}" role="checkbox" aria-checked="${!!d[k]}" aria-label="원래 있던 ${t} ${l.length}개 지우기"><i></i></button><button class="ed dl" data-a="iold" data-v="${k}" tabindex="-1" aria-hidden="true"><span><b>${t} ${l.length}개 지우기</b></span><span class="sub">${some(l, f, d[k])}</span></button></div>`).join('')}</div>` : ''}${d.dated.length ? `${d.items.length ? '' : ''}<p class="dayh">날짜별 범위 ${d.dated.length}개</p><p class="sub">누르면 고칠 수 있어요.${past ? ` 지난 날짜 ${past}개는 꺼 뒀어요.` : ''}${has ? ` 이미 있는 ${has}개는 꺼 뒀어요.` : ''}</p>${d.links.map((l, i) => `<div class="f lk"><span>${esc(l.name)}: 앱에 있는 어느 교재인가요?</span><div class="chips">${l.cands.map((c, j) => `<button class="chip" data-a="ilink" data-i="${i}" data-v="${j}" aria-pressed="${l.to === c}">${esc(c)}</button>`).join('')}<button class="chip" data-a="ilink" data-i="${i}" data-v="" aria-pressed="${!l.to}">새 교재</button></div></div>`).join('')}${dated}` : ''}
${clash.length && live.length && !d.clear ? `<div class="f"><span>이 사이에 이미 있는 같은 교재의 다른 범위 ${clash.length}개</span><p class="sub" style="margin:0 0 10px">${clash.slice(0, 4).map(t => `${+t.date.slice(5, 7)}/${+t.date.slice(8)} ${esc(tn(t))}`).join(', ')}${clash.length > 4 ? ' 등' : ''}</p><div class="chips"><button class="chip" data-a="iswap" data-v="1" aria-pressed="${d.swap}">새 범위로 바꾸기</button><button class="chip" data-a="iswap" data-v="" aria-pressed="${!d.swap}">그대로 두고 더하기</button></div></div>` : ''}
${d.items.length ? `${d.dated.length ? `<p class="dayh">요일마다 되풀이 ${d.items.length}개</p>` : ''}${none > 1 ? `<div class="chips" style="margin-top:4px"><span class="sub" style="align-self:center">요일이 없는 ${none}개를</span><button class="chip" data-a="iall" data-v="0123456">매일로</button><button class="chip" data-a="iall" data-v="12345">평일로</button></div>` : ''}${week}` : ''}
${simple('fixed', '공부 못 하는 시간', x => `<b>${esc(x.name)}</b><span class="sub">${x.date ? C.dateText(x.date) : C.daysText(x.days)} ${fxText(x)}</span>`)}${simple('ddays', 'D-day', x => `<b>${esc(x.name)}</b><span class="sub">${C.dateText(x.date)}</span>`)}
${simple('mocks', '모의고사 성적', x => `<b>${esc(x.name)}</b><span class="sub">${C.dateText(x.date)}, ${x.kind === 'own' ? '학원·사설' : '학평·모평'}</span>${x.scores.map(z => `<span>${esc(z.subject)} ${C.scoreText(z)}${C.whyText(z) ? `<span class="sub">, ${C.whyText(z)}</span>` : ''}</span>`).join('')}`)}
${fresh.length ? `<p class="note">${fresh.map(esc).join(', ')} 과목은 새로 만들어요.</p>` : ''}${d.skipped.length ? `<details><summary>읽지 못한 줄 ${d.skipped.length}개</summary><div class="prompt" style="margin-top:0">${d.skipped.map(esc).join('\n')}</div><button class="link" data-a="aifix" style="padding:12px 0 0">AI에게 다시 써 달라는 글 복사</button></details>` : ''}`, `<button class="btn ghost" data-a="aistep" data-v="2" style="flex:.6">뒤로</button><button class="btn" data-a="igo" ${cnt || none ? '' : 'disabled'}>${cnt}개 ${cut ? `넣고 ${cut}개 지우기` : '넣기'}</button>`);
  $('#sheet').scrollTop = top;
}
// 날짜별 범위를 할 일로. 이미 있는 일은 새로 만들지 않고 범위만 바꿔 붙여서, 재 둔 시간이 그대로 남는다
function putDated(list, swap) {
  const k = today(), clash = swap ? new Set(clashOf({ dated: list }).map(t => t.id)) : new Set(), T = C.typicals(S, now()), used = C.spentMap(S, now()), taken = new Set(), rest = [];
  const rows = list.map(x => ({ ...x, sid: subId(x.subject) })), of = x => C.bookKey(x.sid, x.name), pick = f => { const t = S.tasks.filter(t => !taken.has(t.id) && f(t)).sort((a, b) => (used.get(b.id) || 0) - (used.get(a.id) || 0) || (a.o || 0) - (b.o || 0))[0]; if (t) taken.add(t.id); return t; };
  const lay = (t, x) => { const r = S.routines.find(r => bk(r) === of(x)); t.range = x.range || undefined; t.rid = null; delete t.solo; delete t.dropped; if (x.must) t.must = true; if (x.at) t.at = x.at; if (r && r.link && !t.link) t.link = r.link; };
  // ① 똑같은 것이 있으면 그대로 ② 다른 날에 있던 같은 범위는 날짜만 옮기고 ③ 그날의 같은 교재에는 범위를 붙인다
  for (const x of rows) if (!pick(t => t.date === x.date && bk(t) === of(x) && flat(t.range) === flat(x.range) && (t.range || !t.rid || x.date === k))) rest.push(x);
  const left = rest.filter(x => { const t = x.range && pick(t => loose(t) && t.range && bk(t) === of(x) && flat(t.range) === flat(x.range) && (t.date < k || clash.has(t.id) || (swap && /\d/.test(x.range)))); if (!t) return true; if (t.date !== x.date) { t.date = x.date; t.o = maxOrder(x.date) + 1; } lay(t, x); return false; });
  for (const x of left) {
    const t = pick(t => loose(t) && t.date === x.date && bk(t) === of(x) && (!t.range || clash.has(t.id))); if (t) { lay(t, x); continue; }
    const r = S.routines.find(r => bk(r) === of(x)) || {}, n = { id: C.uid(), date: x.date, subjectId: x.sid, title: r.title || x.name.trim(), ...guess(r.est, x.sid, x.name, T, x.est || true), at: x.at || r.at || null, must: !!(x.must || r.must), link: r.link || '', o: maxOrder(x.date) + 1 }; if (x.range) n.range = x.range; taken.add(n.id); S.tasks.push(n);
  }
  if (swap) S.tasks = S.tasks.filter(t => !clash.has(t.id) || taken.has(t.id) || (used.get(t.id) || 0) > 0);
}
// 아직 안 한 일 가운데 지워도 되는 것. 잰 시간이 있는 일은 교재별 시간이 사라지지 않게 남긴다
// 요일 계획이 만든 것은 요일 계획 쪽에서 센다
function openTasks(timed) { const k = today(), used = C.spentMap(S, now()), late = new Set(carry().map(t => t.id)), rid = new Set(S.routines.map(r => r.id)); return S.tasks.filter(t => loose(t) && !(t.rid && rid.has(t.rid)) && (t.date >= k || late.has(t.id)) && ((used.get(t.id) || 0) >= 1) === !!timed); }
// 붙여넣은 계획에 없는, 원래 있던 할 일
function oldTasks(d) {
  const rows = d.dated.filter(x => dready(x) || x.has).map(x => ({ d: x.date, r: flat(x.range), k: C.bookKey(sidOf(x.subject), x.name) }));
  return openTasks().filter(t => !rows.some(x => x.k === bk(t) && (x.d === t.date || (x.r && x.r === flat(t.range)))));
}
const CLEAR = {
  week: () => [S.routines.length, '요일 계획', `${S.routines.length}개`, '오늘 할 일에 들어온 것도 같이 지워요'],
  todo: () => (n => [n, '할 일과 날짜별 범위', `${n}개`, '오늘부터 앞으로 할 것과 못 끝낸 일'])(openTasks().length),
  fixed: () => [S.fixed.length, '공부 못 하는 시간', `${S.fixed.length}개`, ''],
  dday: () => [S.ddays.length, 'D-day', `${S.ddays.length}개`, ''],
  rec: () => { const n = S.tasks.filter(t => t.done).length, m = C.sum(S.sessions); return [S.sessions.length + n, '공부 기록', '', `잰 시간 ${C.dur(m)}, 끝낸 일 ${n}개`]; },
  mock: () => [S.mocks.length, '모의고사 성적', `${S.mocks.length}개`, '']
};
const clearRows = () => Object.keys(CLEAR).map(k => [k, ...CLEAR[k]()]).filter(x => x[1]);
function clearSheet(on) {
  const l = clearRows(); draft = { kind: 'clear', on: on || new Set() };
  const n = l.filter(x => draft.on.has(x[0])).length, all = n === l.length, held = openTasks(true).length;
  sheet('한꺼번에 지우기', l.length ? `<p class="sub">지울 것을 체크하세요. 지운 직후에는 되돌릴 수 있어요.</p>${l.map(([k, , a, c, b]) => `<div class="pv pk${draft.on.has(k) ? ' done' : ''}"><button class="box" data-a="cltog" data-v="${k}" role="checkbox" aria-checked="${draft.on.has(k)}" aria-label="${a} ${c}"><i></i></button><button class="ed dl" data-a="cltog" data-v="${k}" tabindex="-1" aria-hidden="true"><span><b>${a}</b><span class="sub">${c}</span></span>${b ? `<span class="sub">${b}</span>` : ''}</button></div>`).join('')}<button class="link" data-a="clall" style="padding:14px 0 0">${all ? '모두 풀기' : '모두 고르기'}</button>${held > 0 && !draft.on.has('rec') ? `<p class="note">이미 시간을 잰 일 ${held}개는 남겨요. 공부 기록까지 지우면 같이 지워져요.</p>` : ''}` : '<p>지울 것이 없어요.</p>', l.length ? `<button class="btn ghost" data-a="close" style="flex:.6">취소</button><button class="btn" data-a="clgo" ${n ? '' : 'disabled'}>체크한 것 지우기</button>` : '<button class="btn" data-a="close">닫기</button>');
}
function clearGo() {
  const on = draft.on; if (on.has('rec') && S.active) return toast('지금 재는 중이에요. 먼저 측정을 끝내 주세요.');
  saved(); closeSheet();
  commit(() => {
    if (on.has('rec')) { S.sessions = []; S.tasks = S.tasks.filter(t => !t.done); }
    if (on.has('todo')) { const ids = new Set(openTasks().map(t => t.id)), k = today(); S.tasks = S.tasks.filter(t => !ids.has(t.id) && !(loose(t) && t.date < k && C.spent(S, t.id, now()) < 1)); }
    if (on.has('week')) { S.routines.forEach(r => dropToday(r.id)); S.routines = []; }
    if (on.has('fixed')) S.fixed = [];
    if (on.has('dday')) S.ddays = [];
    if (on.has('mock')) S.mocks = [];
  }, { plan: true, undo: '체크한 것을 모두 지웠어요.' });
}
// 요일 계획에서 빠진 일은 오늘 목록에서도 뺀다. 끝냈거나 이미 재기 시작한 일은 남긴다
function dropToday(id) { const k = today(), n = now(), d = day(k); S.tasks = S.tasks.filter(t => t.rid !== id || t.done || t.solo || t.date < k || (S.active && S.active.taskId === t.id) || C.spent(S, t.id, n) > 0); if (d.routines) d.routines = d.routines.filter(x => x !== id); }
function addSubject(name) { const used = S.subjects.map(s => s.color), c = [0, 1, 2, 3, 4, 5, 6, 7].find(x => !used.includes(x)), s = { id: C.uid(), name: name.slice(0, 20), color: C.toneOf(name) ?? (c == null ? S.subjects.length % 8 : c), tone: 1 }; S.subjects.push(s); return s; }
const subId = n => { if (!n) return null; const s = C.matchSubject(n, S.subjects); return (s || addSubject(n)).id; };
function importGo() {
  const miss = draft.items.findIndex(x => x.on && x.name.trim() && !x.days.length); // 요일을 안 고른 것이 조용히 빠지지 않게
  if (miss >= 0) { const g = $$('#sheet .wdays')[miss]; g.scrollIntoView({ block: 'center' }); $('button', g).focus({ preventScroll: true }); return toast(`요일을 안 고른 것이 ${draft.items.filter(x => x.on && !x.days.length).length}개 있어요. 요일을 고르거나 체크를 풀어 주세요.`); }
  saved(); const d = draft, items = d.items.filter(ready), dated = d.dated.filter(dready).map(x => ({ ...x, range: (x.range || '').replace(/\s+/g, ' ').trim() })), n = impCount(d), w = C.dowOf(today()), plan = items.length || dated.length, rep = plan && d.replace, old = new Set(plan && d.clear ? oldTasks(d).map(t => t.id) : []); let cut = 0;
  commit(() => {
    if (items.length || rep) {
      const mine = [];
      for (const x of items) {
        const days = [...x.days].sort(), old = twin(x);
        if (old && !mine.includes(old)) { if (old.days.includes(w) && !days.includes(w)) dropToday(old.id); old.days = days; if (x.range) old.range = x.range; mine.push(old); }
        else if (old) old.days = [...new Set([...old.days, ...days])].sort(); // 과목을 고쳐서 같은 것이 둘이 된 경우
        else { const r = { id: C.uid(), days, subjectId: subId(x.subject), title: x.name.trim(), est: null }; if (x.range) r.range = x.range; S.routines.push(r); mine.push(r); }
      }
      for (const x of dated) { const r = twin(x); if (r && !mine.includes(r)) mine.push(r); } // 날짜별 범위가 붙은 요일 계획은 지우지 않는다
      const rest = S.routines.filter(r => !mine.includes(r)); if (rep) { rest.forEach(r => dropToday(r.id)); cut += rest.length; }
      S.routines = rep ? mine : [...rest, ...mine];
    }
    if (old.size) { S.tasks = S.tasks.filter(t => !old.has(t.id)); cut += old.size; }
    if (dated.length) putDated(dated, d.clear || d.swap);
    ensureRoutines();
    for (const x of d.ddays) if (x.on) S.ddays.push({ id: C.uid(), name: x.name, date: x.date });
    for (const x of d.fixed) if (x.on) S.fixed.push({ id: C.uid(), name: x.name, days: x.days, date: x.date || null, start: x.start, end: x.end });
    for (const x of d.mocks) if (x.on) { let m = S.mocks.find(y => y.date === x.date && y.name === x.name); if (!m) S.mocks.push(m = { id: C.uid(), at: now(), date: x.date, name: x.name.slice(0, 30), kind: x.kind, scores: {} }); for (const { subject, ...z } of x.scores) { const id = subId(subject), nm = subj(id).name; if (C.ABS[nm] && z.raw != null) z.grade = C.absGrade(nm, z.raw); m.scores[id] = { ...m.scores[id], ...z }; } }
  }, { plan: true, undo: items.length || dated.length ? `${[items.length && `요일 계획 ${items.length}개`, dated.length && `날짜별 범위 ${dated.length}개`].filter(Boolean).join(', ')}를 ${plan && (rep || old.size) ? '넣고 원래 있던 것은 지웠어요' : '넣었어요'}.` : `${n}개를 넣었어요.` });
  if (d.mocks.some(x => x.on) && !items.length && !dated.length) { rec = 'mock'; mockSub = null; showMetric([].concat(...d.mocks.filter(x => x.on).map(x => x.scores))); closeSheet(); if (tab !== 'rec') goTab('rec'); else render(); return; }
  const first = [...dated.map(x => x.date), ...[0, 1, 2, 3, 4, 5, 6].filter(i => items.some(x => x.days.includes((w + i) % 7))).map(i => C.addDays(today(), i))].sort()[0]; tab = first && first !== today() ? 'plan' : 'today'; if (tab === 'plan') planKey = first; closeSheet(); render(); scrollTo(0, 0);
}
function promptSheet(title, text, lead) { draft = { kind: 'prompt', text }; sheet(title, `<p>${lead}</p><div class="prompt" style="max-height:46dvh">${esc(text)}</div>`, `${navigator.share ? '<button class="btn ghost" data-a="pshare">AI 앱으로 보내기</button>' : ''}<button class="btn" data-a="pcopy">글 복사하기</button>`); }

/* ---------- 작은 창들 ---------- */
// 아직 오지 않은 날의 요일 계획: 그날 것만 손댈 수 있다
function dayRoutine(id, k) {
  const r = S.routines.find(x => x.id === id); if (!r) return; draft = { kind: 'vday', id, k };
  sheet(esc(r.title), `<p class="sub">${C.daysText(r.days)} 에 하는 요일 계획이에요. ${C.dateText(k)} 것만 바꿀 수도 있어요.</p><div class="choose"><button class="btn ghost" data-a="vedit">이날만 고치기</button><button class="btn ghost" data-a="vskip">이날만 빼기</button><button class="btn ghost" data-a="routine" data-id="${id}">요일 계획 고치기</button></div>`);
}
// 자정을 넘기는 일정
const fxLen = x => { const [a, b] = [x.start, x.end].map(t => +t.slice(0, 2) * 60 + +t.slice(3)); return b > a ? b - a : b + 1440 - a; };
const fxOdd = x => x.end <= x.start && fxLen(x) > 720, fxText = x => `${x.start}~${x.end <= x.start ? '다음 날 ' : ''}${x.end}${fxOdd(x) ? ` <span class="danger">${C.dur(fxLen(x))}, 시각을 확인해 주세요</span>` : ''}`;
// 뺀 날. 그날의 할 일을 따로 만들어 둔 경우는 뺀 게 아니다
const skipped = id => Object.keys(S.days).filter(k => k > today() && (S.days[k].routines || []).includes(id) && !S.tasks.some(t => t.date === k && (t.rid === id || same(S.routines.find(r => r.id === id) || t, k)))).sort();
function ddaySheet(x) { draft = { kind: 'dday', id: x && x.id, pin: x ? !!x.pin : !S.ddays.some(d => d.pin && d.date >= today()) }; const suneung = !x && today() < '2027-11-18' && !S.ddays.some(d => d.date === '2027-11-18'); sheet(x ? 'D-day 수정' : 'D-day 추가', `${suneung ? '<div class="chips"><button class="chip" data-a="suneung">2028학년도 수능 (2027년 11월 18일)</button></div>' : ''}<label class="f"><span>이름</span><input type="text" id="n1" maxlength="20" value="${x ? esc(x.name) : ''}" placeholder="기말고사"></label><label class="f"><span>날짜</span><input type="date" id="n2" value="${x ? x.date : ''}"></label><div class="f chips"><button class="chip" type="button" data-a="flip" data-k="pin" aria-pressed="${draft.pin}">오늘 화면에 고정</button></div>`, `${x ? '<button class="btn ghost" data-a="rm" data-g="ddays">삭제</button>' : ''}<button class="btn" data-a="ddsave">저장</button>`); }
function fixedSheet(x) { draft = { kind: 'fixed', id: x && x.id, days: x ? [...x.days] : [], once: x && x.date ? 'once' : 'week' }; sheet(x ? '공부 못 하는 시간 수정' : '공부 못 하는 시간 추가', `<label class="f" style="margin-top:0"><span>이름</span><input type="text" id="n1" maxlength="20" value="${x ? esc(x.name) : ''}" placeholder="수학 학원, 저녁 식사, 약속"></label><div class="f"><span>언제</span>${chips('once', [['week', '매주'], ['once', '하루만']], draft.once)}</div><div class="f" id="wk" ${draft.once === 'once' ? 'hidden' : ''}><span>요일</span>${dayChips(draft.days)}</div><label class="f" id="od" ${draft.once === 'week' ? 'hidden' : ''}><span>날짜</span><input type="date" id="n4" min="${today()}" value="${x && x.date || planKey || today()}"></label><div class="two"><label class="f"><span>시작</span><input type="time" id="n2" value="${x ? x.start : '19:00'}"></label><label class="f"><span>끝</span><input type="time" id="n3" value="${x ? x.end : '22:00'}"></label></div>`, `${x ? '<button class="btn ghost" data-a="rm" data-g="fixed">삭제</button>' : ''}<button class="btn" data-a="fsave">저장</button>`); }
function routineSheet(x) { draft = { kind: 'routine', id: x && x.id, days: x ? [...x.days] : [], subjectId: x ? x.subjectId : null }; sheet(x ? '요일 계획 고치기' : '요일 계획 추가', `<div class="f" style="margin-top:0"><span>과목</span>${chips('subjectId', S.subjects.map(s => [s.id, esc(s.name), s.color]), draft.subjectId)}</div><label class="f"><span>문제집이나 인강 이름</span><input type="text" id="n1" maxlength="200" value="${x ? esc(x.title) : ''}" placeholder="기출문제집, 구문 인강"></label><div class="f"><span>요일</span>${dayChips(draft.days)}</div><details ${x && (x.est || x.range) ? 'open' : ''}><summary>늘 같은 범위나 시간 정해 두기</summary><label class="f" style="margin-top:0"><span>할 때마다 같은 범위</span><input type="text" id="n3" maxlength="300" value="${x ? esc(x.range || '') : ''}" placeholder="하루 40개"></label><label class="f"><span>분 (비워 두면 재 본 시간으로 계산해요)</span><input type="number" inputmode="numeric" id="n2" min="1" max="900" value="${x && x.est || ''}"></label></details>${x && skipped(x.id).length ? `<div class="f"><span>빼 둔 날 (누르면 다시 넣어요)</span><div class="chips">${skipped(x.id).map(k => `<button class="chip" data-a="vback" data-v="${k}">${C.dateText(k)}</button>`).join('')}</div></div>` : ''}`, `${x ? '<button class="btn ghost" data-a="rm" data-g="routines">삭제</button>' : ''}<button class="btn" data-a="rsave">저장</button>`); }
function subjectSheet(x) { const used = S.subjects.map(s => s.color); draft = { kind: 'subject', id: x && x.id, color: x ? x.color : [0, 1, 2, 3, 4, 5, 6, 7].find(c => !used.includes(c)) ?? 0 }; sheet(x ? '과목 수정' : '과목 추가', `<label class="f" style="margin-top:0"><span>이름</span><input type="text" id="n1" maxlength="20" value="${x ? esc(x.name) : ''}" placeholder="한국사"></label><div class="f"><span>색</span><div class="colors">${['파랑', '주황', '청록', '노랑', '분홍', '초록', '보라', '빨강'].map((n, c) => `<button data-a="color" data-v="${c}" style="--c:var(--c${c})" aria-label="${n}" aria-pressed="${c === draft.color}"></button>`).join('')}</div></div>${x ? '<p class="note">과목을 지워도 그동안의 기록은 남아요.</p>' : ''}`, `${x && S.subjects.length > 1 ? '<button class="btn ghost" data-a="subdel">삭제</button>' : ''}<button class="btn" data-a="subsave">저장</button>`); }
function sessSheet(x, k, tid) {
  const t0 = task(tid), h = m => C.pad(new Date(m).getHours()) + ':' + C.pad(new Date(m).getMinutes());
  draft = { kind: 'sess', id: x && x.id, day: x ? C.dayKey(x.s, S.settings.startHour) : k, subjectId: x ? x.subjectId : S.subjects[0].id, s0: x && x.s, e0: x && x.e, hs: x && h(x.s), he: x && h(x.e) };
  if (!x && k === today()) { // 방금 한 일로 보고 시각을 미리 채운다
    const n = Math.floor(now() / MIN) * MIN, last = C.daySessions(S, k, n).pop(), len = ((t0 && t0.est) || 30) * MIN;
    let s = n - len, e = n; if (last && last.e > s && n - last.e >= 5 * MIN) s = Math.ceil(last.e / MIN) * MIN;
    else if (last && last.e > s) { // 방금 잰 기록이 있으면 그 앞을 채운다
      e = Math.floor(last.s / MIN) * MIN; s = e - Math.max(5 * MIN, len - (t0 ? C.spent(S, tid, n) : 0) * MIN); s = Math.floor(s / MIN) * MIN;
      const before = C.daySessions(S, k, n).filter(x => x.e <= last.s).pop(); if (before && before.e > s) s = Math.ceil(before.e / MIN) * MIN;
    }
    if (e - s >= 2 * MIN) { draft.hs = h(s); draft.he = h(e); draft.s0 = s; draft.e0 = e; }
  }
  if (t0) { draft.taskId = tid; if (t0.subjectId) draft.subjectId = t0.subjectId; }
  const ts = C.tasksOn(S, draft.day);
  sheet(x ? '기록 고치기' : '기록 직접 넣기', `<p class="sub">${C.dateText(draft.day)}</p><div class="f"><span>과목</span>${chips('subjectId', S.subjects.map(s => [s.id, esc(s.name), s.color]), draft.subjectId)}</div>${ts.length ? `<label class="f"><span>어떤 할 일이었나요?</span><select id="n1"><option value="">정하지 않음</option>${ts.map(t => `<option value="${t.id}" ${(x ? x.taskId : tid) === t.id ? 'selected' : ''}>${esc(tn(t))}</option>`).join('')}</select></label>` : ''}<div class="two"><label class="f"><span>시작</span><input type="time" id="n2" value="${draft.hs || ''}"></label><label class="f"><span>끝</span><input type="time" id="n3" value="${draft.he || ''}"></label></div>`, `${x ? '<button class="btn ghost" data-a="sessdel">삭제</button>' : ''}<button class="btn" data-a="sesssave">저장</button>`);
}
function installSheet() {
  if (installEvt) { installEvt.prompt(); installEvt.userChoice.finally(() => { installEvt = null; render(); }); return; }
  sheet('앱으로 설치하기', location.protocol === 'https:' ? `<p>갤럭시에서 이 주소를 크롬이나 삼성 인터넷으로 열고 따라 하세요.</p><ol class="how"><li><b>크롬:</b> 오른쪽 위 점 세 개, 홈 화면에 추가, 설치</li><li><b>삼성 인터넷:</b> 주소창 옆 설치 아이콘을 누르거나, 아래 메뉴에서 현재 페이지 추가, 홈 화면</li></ol><p class="note">설치하면 인터넷이 없어도 열리고, 다른 앱의 공유 메뉴에도 몇시끝이 나타나요.</p>` : `<p>설치하려면 이 폴더를 먼저 웹사이트로 올려야 해요. 같이 있는 설치 방법 파일에 순서를 적어 뒀어요.</p>`, '<button class="btn" data-a="close">확인</button>');
}
function welcome() {
  draft = { kind: 'welcome' };
  sheet('두 가지만 정하고 시작해요', `<p class="sub">나중에 설정에서 바꿀 수 있어요.</p><label class="f"><span>보통 몇 시에 자나요?</span><input type="time" id="n1" value="${S.settings.bed}"></label><label class="f"><span>공부는 보통 몇 시에 시작하나요?</span><input type="time" id="n2" value="${S.settings.begin}"></label><div class="f"><span>D-day</span><div class="chips"><button class="chip" data-a="flip" data-k="sn" aria-pressed="false">2028학년도 수능</button></div></div>${Y && !window.DEMO ? '<button class="link" style="margin-top:18px" data-a="linkscan">다른 기기에서 쓰고 있었다면 연결하기</button>' : ''}`, '<button class="btn" data-a="wsave">시작하기</button>', () => { if (!S.onboarded) { S.onboarded = true; save(); } });
}
// 코멘트를 안 적은 날에 들어가는 철학자의 말. 책과 장까지 출처를 확인할 수 있는 것만 골라 우리말로 옮겼다
const QUOTES = `시간이 짧은 것이 아니라, 우리가 많은 시간을 버리는 것이다.|세네카
쓸 줄 알면 인생은 길다.|세네카
다른 것은 모두 남의 것이고, 시간만이 우리 것이다.|세네카
어려워서 못 하는 게 아니다. 하려 들지 않아서 어려운 것이다.|세네카
어느 항구로 갈지 모르는 사람에게 순풍은 없다.|세네카
어디에나 있는 사람은 아무 데도 없는 사람이다.|세네카
사람은 가르치면서 배운다.|세네카
우리는 현실보다 상상 속에서 더 자주 괴로워한다.|세네카
미루는 사이에 인생은 지나간다.|세네카
불은 금을 시험하고, 고난은 강한 사람을 시험한다.|세네카
사는 동안에는 사는 법을 계속 배워야 한다.|세네카
길을 막는 것이 길이 된다.|마르쿠스 아우렐리우스
만 년을 살 것처럼 굴지 마라.|마르쿠스 아우렐리우스
좋은 사람이 무엇인지 그만 따지고, 그런 사람이 되어라.|마르쿠스 아우렐리우스
영혼은 생각의 빛깔로 물든다.|마르쿠스 아우렐리우스
일어나기 싫은 새벽에는 생각하라. 나는 사람의 일을 하러 일어난다.|마르쿠스 아우렐리우스
너에게 어렵다고 해서 누구도 못 할 일이라고 여기지 마라.|마르쿠스 아우렐리우스
우리의 삶은 우리의 생각이 만드는 것이다.|마르쿠스 아우렐리우스
우리를 흔드는 것은 일 자체가 아니라, 일에 대한 우리의 생각이다.|에픽테토스
우리에게 달린 일이 있고, 달리지 않은 일이 있다.|에픽테토스
큰일은 갑자기 이루어지지 않는다. 포도 한 송이도 그렇다.|에픽테토스
나아지고 싶다면 남에게 어리석어 보이는 것을 견뎌라.|에픽테토스
어떤 사람이 되고 싶은지 먼저 말하고, 그다음에 할 일을 하라.|에픽테토스
해 봐야 아는 것은 해 보면서 배운다.|아리스토텔레스
사람은 누구나 본래 알고 싶어 한다.|아리스토텔레스
제비 한 마리가 왔다고 봄이 온 것은 아니다.|아리스토텔레스
시작은 전체의 절반 이상이다.|아리스토텔레스
처음의 작은 어긋남이 나중에는 천 배가 된다.|아리스토텔레스
배움의 뿌리는 쓰지만 열매는 달다.|아리스토텔레스
모든 일에서 시작이 가장 중요하다.|플라톤
억지로 배운 것은 머릿속에 남지 않는다.|플라톤
자기를 이기는 것이 모든 승리 가운데 으뜸이다.|플라톤
좋은 것은 어렵다.|플라톤
나는 모르는 것을 안다고 생각하지 않는다.|소크라테스
같은 강물에 두 번 들어갈 수는 없다.|헤라클레이토스
성격이 곧 운명이다.|헤라클레이토스
기대하지 않는 사람은 뜻밖의 것을 찾아내지 못한다.|헤라클레이토스
타고나서 잘하는 사람보다 연습해서 잘하는 사람이 더 많다.|데모크리토스
젊다고 철학을 미루지 말고, 늙었다고 철학에 지치지 마라.|에피쿠로스
가장 어려운 일은 자기 자신을 아는 것이다.|탈레스
귀가 둘이고 입이 하나인 것은 더 많이 듣기 위해서다.|제논
나는 늘 많은 것을 배우며 늙어 간다.|솔론
연습이 전부다.|페리안드로스
모든 일의 시작은 작다.|키케로
습관은 또 하나의 천성을 만든다.|키케로
마음은 채워야 할 그릇이 아니라 불을 붙여야 할 장작이다.|플루타르코스
시작한 사람은 절반을 해낸 것이다.|호라티우스
오늘을 붙잡아라. Carpe diem.|호라티우스
할 수 있다고 믿기에 할 수 있다.|베르길리우스
끈질긴 노력은 모든 것을 이긴다.|베르길리우스
떨어지는 물방울이 돌을 뚫는다.|오비디우스
아는 것이 힘이다.|프랜시스 베이컨
독서는 속이 찬 사람을, 글쓰기는 정확한 사람을 만든다.|프랜시스 베이컨
확신으로 시작하면 의심으로 끝나고, 의심으로 시작하면 확신으로 끝난다.|프랜시스 베이컨
지혜로운 사람은 찾아낸 기회보다 더 많은 기회를 만든다.|프랜시스 베이컨
나는 생각한다, 그러므로 나는 존재한다.|데카르트
어려운 문제는 되도록 잘게 나누어 풀어라.|데카르트
좋은 책을 읽는 것은 지난 시대의 뛰어난 사람들과 나누는 대화다.|데카르트
좋은 머리만으로는 부족하다. 중요한 것은 잘 쓰는 것이다.|데카르트
천천히 걸어도 곧은길로 가는 사람이, 뛰면서 벗어나는 사람보다 멀리 간다.|데카르트
사람은 생각하는 갈대다.|파스칼
사람의 불행은 방 안에 가만히 앉아 있지 못하는 데서 온다.|파스칼
훌륭한 것은 모두 드문 만큼 어렵다.|스피노자
비웃지도 한탄하지도 말고, 이해하라.|스피노자
나는 무엇을 아는가?|몽테뉴
꽉 찬 머리보다 잘 다듬어진 머리가 낫다.|몽테뉴
외워서 아는 것은 아는 것이 아니다.|몽테뉴
독서는 재료를 줄 뿐이다. 그것을 내 것으로 만드는 것은 생각이다.|존 로크
습관은 인생의 위대한 안내자다.|데이비드 흄
스스로 생각할 용기를 가져라.|칸트
내용 없는 생각은 공허하고, 개념 없는 직관은 눈멀었다.|칸트
산다는 것은 숨 쉬는 것이 아니라 행동하는 것이다.|루소
우리는 우리의 정원을 가꾸어야 한다.|볼테르
세상의 어떤 위대한 일도 열정 없이 이루어지지 않았다.|헤겔
익숙하다고 해서 아는 것은 아니다.|헤겔
평범한 사람은 시간을 때울 생각을 하고, 재능 있는 사람은 시간을 쓸 생각을 한다.|쇼펜하우어
재능은 남이 못 맞히는 과녁을, 천재는 남이 못 보는 과녁을 맞힌다.|쇼펜하우어
스스로 생각해서 얻은 진리만이 정말로 내 것이다.|쇼펜하우어
살아갈 이유를 아는 사람은 거의 어떤 어려움도 견뎌 낸다.|니체
날고 싶다면 먼저 서고, 걷고, 달리는 법을 배워야 한다.|니체
높이 오르고 싶다면 자기 다리로 올라라.|니체
춤추는 별을 낳으려면 마음속에 혼돈이 있어야 한다.|니체
너는 너 자신이 되어야 한다.|니체
운명을 사랑하라. Amor fati.|니체
확신은 거짓말보다 위험한 진리의 적이다.|니체
위대한 사람은 모두 위대한 일꾼이었다.|니체
삶은 뒤돌아볼 때 이해되지만, 앞을 보며 살아야 한다.|키르케고르
불안은 자유의 현기증이다.|키르케고르
자기 쪽 주장만 아는 사람은 그것조차 제대로 모른다.|존 스튜어트 밀
정신의 힘도 근육처럼 써야만 자란다.|존 스튜어트 밀
자신을 믿어라.|에머슨
잘 해낸 일의 보상은 그 일을 해냈다는 것이다.|에머슨
얇은 얼음 위를 달릴 때는 속도가 곧 안전이다.|에머슨
공중에 성을 지었다면, 이제 그 아래에 기초를 놓아라.|소로
단순하게, 더 단순하게 하라.|소로
부지런한 것만으로는 부족하다. 무엇에 부지런한지가 중요하다.|소로
우리가 깨어 있는 날에만 날이 밝는다.|소로
끝내지 못한 일을 붙들고 있는 것만큼 지치는 일은 없다.|윌리엄 제임스
지혜란 무엇을 그냥 넘길지 아는 기술이다.|윌리엄 제임스
내 언어의 한계가 내 세계의 한계다.|비트겐슈타인
아는 것만으로는 부족하다. 써야 한다. 바라는 것만으로는 부족하다. 해야 한다.|괴테
오늘 하지 않은 일은 내일도 되어 있지 않다.|괴테
서두르지 말고, 쉬지도 말고.|괴테
사람은 노력하는 한 헤매기 마련이다.|괴테
시간을 잘못 쓰는 사람이 시간이 짧다고 먼저 불평한다.|라브뤼예르
똑똑해 보이려는 마음이 똑똑해지는 것을 막는다.|라로슈푸코
위대한 일은 힘이 아니라 끈기로 이루어진다.|새뮤얼 존슨
아는 사람은 좋아하는 사람만 못하고, 좋아하는 사람은 즐기는 사람만 못하다.|공자
산을 쌓다가 흙 한 삼태기를 남기고 멈춰도, 멈춘 것은 나다.|공자
천 리 길도 발밑에서 시작된다.|노자
남을 이기는 사람은 힘이 있고, 자신을 이기는 사람은 강하다.|노자
흐르는 물은 웅덩이를 채우지 않고는 나아가지 않는다.|맹자
반걸음이 쌓이지 않으면 천 리에 이를 수 없다.|순자`.split('\n').map(x => x.split('|'));
// 날마다 하나씩, 전체를 섞은 순서로. 다 돌기 전에는 같은 것이 다시 안 나오고, 어느 기기에서 봐도 그날은 같다
function quoteOf(k) {
  const n = QUOTES.length, day = Math.round(Date.parse(k + 'T00:00:00Z') / 864e5), turn = Math.floor(day / n), ix = QUOTES.map((_, i) => i); let r = (turn * 7919 + 104729) % 2147483647;
  for (let i = n - 1; i > 0; i--) { r = r * 48271 % 2147483647; const j = r % (i + 1); [ix[i], ix[j]] = [ix[j], ix[i]]; }
  return QUOTES[ix[day % n]];
}
// 하루 기록 이미지: 텐미닛 플래너 한 장
// 그날의 할 일과 결과. 못 끝내고 다른 날로 옮긴 일도 그날 줄에 남긴다
function dayRows(k, list) {
  const used = new Map(); for (const x of list) if (x.taskId) used.set(x.taskId, (used.get(x.taskId) || 0) + (x.e - x.s) / MIN);
  const on = S.tasks.filter(t => t.date === k), moved = S.tasks.filter(t => t.date !== k && ((t.was || []).includes(k) || (used.get(t.id) || 0) >= 1)).map(t => ({ ...t, date: k, o: 1e6, gone: 1, done: t.done && C.dayKey(t.done, S.settings.startHour) === k ? t.done : null }));
  return C.tasksOn({ ...S, tasks: [...on, ...moved] }, k).map(t => ({ ...t, mark: t.done ? 'o' : k > today() ? '' : (used.get(t.id) || 0) >= 1 || (!t.gone && t.amount && t.did > 0) ? 'v' : 'x' }));
}
function drawPlanner(k) {
  const W = 1080, H = 1720, c = document.createElement('canvas'), x = c.getContext('2d'), n = now(), list = C.daySessions(S, k, n), cl = C.cells(S, k, n), h0 = S.settings.startHour, d = S.days[k] || {}, INK = '#1d1b1e', SUB = '#625d66', LINE = '#a9a4ab', THIN = '#d9d5da';
  const cs = getComputedStyle(document.documentElement), color = id => cs.getPropertyValue('--c' + subj(id).color).trim() || '#8f868b';
  c.width = W; c.height = H; x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.textBaseline = 'alphabetic';
  const text = (s, px, py, size, w = 600, col = INK, al = 'left', fam = 'Gowun, Suit') => { x.font = `${w} ${size}px ${fam}`; x.fillStyle = col; x.textAlign = al; x.fillText(s, px, py); }, wide = (s, size, w = 600) => { x.font = `${w} ${size}px Gowun, Suit`; return x.measureText(s).width; };
  const fit = (s, max, size, w) => { if (wide(s, size, w) <= max) return s; while (s.length > 1 && wide(s + '…', size, w) > max) s = s.slice(0, -1); return s.trimEnd() + '…'; };
  const rule = (x0, x1, y, col = LINE, lw = 2) => { x.fillStyle = col; x.fillRect(x0, y - lw / 2, x1 - x0, lw); }, head = (s, x0, x1, y) => { text(s, x0, y + 7, 20, 700); rule(x0 + wide(s, 20, 700) + 12, x1, y, INK, 2.5); };
  const wrap = (s, max, size, w, rows) => { const out = []; for (const p of String(s).split('\n')) { let r = ''; for (const ch of p) { if (wide(r + ch, size, w) > max) { const i = r.lastIndexOf(' '); if (ch !== ' ' && i > r.length * .4) { out.push(r.slice(0, i)); r = r.slice(i + 1) + ch; } else { out.push(r); r = ch.trim(); } } else r += ch; } out.push(r); } if (out.length > rows) { out.length = rows; out[rows - 1] = fit(out[rows - 1] + '…', max, size, w); } return out; };
  const L0 = 48, L1 = 640, LC = 168, R0 = 680, R1 = 1032;
  // 위쪽 네 칸
  head('YEAR / MONTH / DAY', L0, L1, 90); text(`${k.slice(0, 4)}.${k.slice(5, 7)}.${k.slice(8)}`, L0, 192, 54, 750);
  head('D-DAY', R0, R1, 90); const dd = S.ddays.filter(z => z.date >= k).sort((a, b) => !!b.pin - !!a.pin || (a.date < b.date ? -1 : 1))[0]; if (dd) { const g = C.diffDays(k, dd.date); text(fit(dd.name, R1 - R0, 25, 600), R0, 130, 25, 600, SUB); text(g ? 'D-' + g : 'D-day', R0, 192, 54, 750); }
  head('COMMENT', L0, L1, 236); if (d.say) wrap(d.say, L1 - L0, 32, 600, 2).forEach((s, i) => text(s, L0, 300 + i * 46, 32, 600));
  else { const [q, who] = quoteOf(k), one = wide(q, 32, 600) <= L1 - L0, ql = one ? [q] : wrap(q, L1 - L0, 29, 600, 2), l1 = ql.length < 2; ql.forEach((s, i) => text(s, L0, (l1 ? 306 : 290) + i * 39, one ? 32 : 29, 600)); if (who) text(who, L1, l1 ? 354 : 364, 22, 600, SUB, 'right'); } rule(L0, L1, 378);
  head('TOTAL TIME', R0, R1, 236); text(C.dur(C.sum(list)), R0, 318, 48, 750); rule(R0, R1, 378);
  // 할 일: 과목, 할 일, 체크 칸
  const TY = 446, TB = 1376, all = dayRows(k, list), max = 24, ts = all.length > max ? all.slice(0, max - 1) : all, rows = Math.max(15, Math.min(max, all.length)), T0 = TY + 14, rh = (TB - T0) / rows, fs = Math.min(27, rh * .5);
  head('TASKS', L0, L1, TY);
  for (let i = 0; i < rows; i++) {
    const y = T0 + i * rh, m = y + rh / 2, t = ts[i], b = Math.min(34, rh * .66); rule(L0, L1, y + rh, i === rows - 1 ? INK : LINE, i === rows - 1 ? 2.5 : 1.5);
    if (all.length > max && i === rows - 1) { text(`외 ${all.length - ts.length}개`, LC + 14, m + fs * .36, fs, 600, SUB); continue; }
    x.strokeStyle = LINE; x.lineWidth = 2; x.strokeRect(L1 - b - 2, m - b / 2, b, b); if (!t) continue;
    if (i === 0 || (ts[i - 1].subjectId || '') !== (t.subjectId || '')) { x.fillStyle = color(t.subjectId); x.fillRect(L0, m - 9, 8, 18); text(fit(subj(t.subjectId).name, LC - L0 - 24, Math.min(23, fs), 700), L0 + 15, m + Math.min(23, fs) * .36, Math.min(23, fs), 700); }
    const nm = fit(t.title, t.range ? (L1 - LC - b - 36) * .62 : L1 - LC - b - 36, fs, 600); text(nm, LC + 14, m + fs * .36, fs, 600); const nw = wide(nm, fs, 600), r = rangeOf(t); if (r) text(fit(r, L1 - LC - b - 48 - nw, fs * .86, 500), LC + 26 + nw, m + fs * .36, fs * .86, 500, SUB);
    if (t.mark) { // 한 것 동그라미, 하다가 만 것 세모, 못 한 것 엑스
      const cx = L1 - b / 2 - 2, q = b * .36; x.strokeStyle = INK; x.lineWidth = Math.max(2.5, b * .13); x.lineCap = x.lineJoin = 'round'; x.beginPath();
      if (t.mark === 'o') x.arc(cx, m, q, 0, 7); else if (t.mark === 'v') { x.moveTo(cx, m - q); x.lineTo(cx + q * 1.02, m + q * .8); x.lineTo(cx - q * 1.02, m + q * .8); x.closePath(); } else { x.moveTo(cx - q * .85, m - q * .85); x.lineTo(cx + q * .85, m + q * .85); x.moveTo(cx + q * .85, m - q * .85); x.lineTo(cx - q * .85, m + q * .85); }
      x.stroke(); x.lineCap = 'butt'; x.lineJoin = 'miter';
    }
  }
  x.fillStyle = LINE; x.fillRect(LC, T0, 1.5, TB - T0);
  // 메모
  const MY = 1436; head('MEMO', L0, L1, MY); const ml = wrap(d.memo || '', L1 - L0 - 4, 27, 600, 3); for (let i = 0; i < 3; i++) { rule(L0, L1, MY + (i + 1) * 60, i === 2 ? INK : LINE, i === 2 ? 2.5 : 1.5); if (ml[i]) text(ml[i], L0 + 2, MY + i * 60 + 41, 27, 600); }
  // 10분 칸: 아침 6시부터. 그 전에 공부한 날이나 하루가 6시 뒤에 바뀌는 사람은 하루의 첫 시각부터
  const at = h => (h - h0 + 24) % 24, early = h0 > 6 || Array.from({ length: Math.max(0, 6 - h0) }, (_, i) => i).some(i => cl.slice(i * 6, i * 6 + 6).some(Boolean)), s0 = early ? h0 : 6, GX = R0 + 58, gw = (R1 - GX) / 6, gh = (MY + 180 - T0) / 24;
  head('TIMETABLE', R0, R1, TY);
  for (let r = 0; r < 24; r++) {
    const h = (s0 + r) % 24, y = T0 + r * gh; for (let i = 0; i < 6; i++) { const q = cl[at(h) * 6 + i]; if (q) { x.fillStyle = color(q.id); x.fillRect(GX + i * gw, y + 3, gw + .5, gh - 6); } }
    text(String(h % 12 || 12), R0 + 26, y + gh / 2 + 8, 22, 600, INK, 'center'); rule(R0, R1, y + gh, r === 23 ? INK : LINE, r === 23 ? 2.5 : 1.5);
  }
  x.fillStyle = THIN; for (let i = 1; i < 6; i++) x.fillRect(GX + i * gw - .75, T0, 1.5, gh * 24); x.fillStyle = LINE; x.fillRect(GX - .75, T0, 1.5, gh * 24);
  // 아래: 과목별 시간과 앱 이름
  let px = L0; for (const [id, m] of [...C.bySubject(list)].sort((a, b) => sord(a[0]) - sord(b[0]))) { const s = `${subj(id).name} ${hmin(m)}`, w = 20 + wide(s, 23, 600) + 24; if (px + w > R1 - 90) break; x.fillStyle = color(id); x.fillRect(px, 1651, 13, 18); text(s, px + 20, 1669, 23, 600, INK); px += w; }
  text('몇시끝', R1, 1669, 23, 700, SUB, 'right');
  return c;
}
function shareCard(k) {
  const d = S.days[k] || {}, c = drawPlanner(k);
  sheet('하루 기록 이미지', `<img id="pimg" src="${c.toDataURL('image/png')}" alt="${C.dateText(k)} 텐미닛 플래너, ${C.dur(C.sum(C.daySessions(S, k, now())))} 공부" style="width:100%;border-radius:6px;border:1px solid var(--line2)"><div class="pnote"><label class="f" style="margin:0"><span>코멘트 (안 적으면 명언이 들어가요)</span><input type="text" id="psay" maxlength="60" autocomplete="off" value="${esc(d.say || '')}"></label><label class="f" style="margin:0"><span>메모 (안 적어도 돼요)</span><textarea id="pmemo" rows="2" maxlength="120">${esc(d.memo || '')}</textarea></label></div>`, '<button class="btn" data-a="cardsave">저장하거나 공유하기</button>'); draft = { kind: 'card', c, k };
  if (document.fonts && !document.fonts.check('600 30px Gowun', '가')) document.fonts.load('600 30px Gowun', '가A1').then(() => { if (draft && draft.kind === 'card') cardPaint(); }).catch(() => {}); // 글씨체가 늦게 오면 다시 그린다
}
let cardT;
function cardNote(e) { // 적는 대로 그림에 옮긴다
  if (!draft || draft.kind !== 'card' || !['psay', 'pmemo'].includes(e.target.id)) return; const D = day(draft.k), f = e.target.id === 'psay' ? 'say' : 'memo', v = e.target.value.trim(); if (v) D[f] = v; else delete D[f];
  clearTimeout(cardT); cardT = setTimeout(cardDraw, 250);
}
const cardPaint = () => { draft.c = drawPlanner(draft.k); const i = $('#pimg'); if (i) i.src = draft.c.toDataURL('image/png'); };
function cardDraw() { clearTimeout(cardT); cardT = 0; save(); if (draft && draft.kind === 'card') cardPaint(); }
$('#sheet').addEventListener('input', cardNote);
async function deliver(blob, name) {
  if (!blob) { toast('파일을 만들지 못했어요. 다시 눌러 주세요.'); return false; }
  if (window.saveFile) return window.saveFile(blob, name, toast); // 클로드 창은 파일을 내보내는 방법이 다르다
  const f = new File([blob], name, { type: blob.type });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast('저장했어요. 다운로드 폴더에서 볼 수 있어요.'); return true;
}
function ask(title, msg, yes, fn) { draft = { kind: 'ask', fn }; sheet(title, `<p>${msg}</p>`, `<button class="btn ghost" data-a="close">취소</button><button class="btn" data-a="askyes">${yes}</button>`); }

/* ================= 기기 연결 ================= */
const LINK = 'mysi.link';
let sync = null, waking = false, linkT, linkDirty = 0, linkAt = 0, linkErr = '', linkBusy = 0, linkHold = 0, lastPoll = 0;
const linkCfg = () => { try { const c = JSON.parse(ls.get(LINK)); return c && c.key && c.token ? c : null; } catch (e) { return null; } };
const linkIo = { state: () => S, now, apply: fromOthers, get: () => kvGet('sync'), set: r => kvSet('sync', r) };
function linkLoad() { const c = Y && !window.DEMO && linkCfg(); sync = c ? Y.link(Y.config(c), linkIo) : null; }
// 저장할 때마다: 잠깐 모았다가 올린다. 타이머를 만진 건 바로.
function linkTouch(fast) {
  if (!sync) return; linkDirty = linkDirty || now(); clearTimeout(linkT);
  linkT = setTimeout(linkNow, Math.max(200, Math.min(fast ? 400 : 2500, linkDirty + 8000 - now())));
}
// 맞추기. 같은 기기에서 창을 둘 열어도 한 번에 하나씩만.
async function linkNow() {
  if (!sync || now() < linkHold) return false; clearTimeout(linkT); lastPoll = now(); const y = sync, was = linkErr; linkBusy++; linkDirty = 0;
  try { await (navigator.locks ? navigator.locks.request('mysi-sync', () => y.sync()) : y.sync()); linkErr = ''; linkAt = now(); return true; }
  catch (e) { linkErr = e.code || 'other'; linkDirty = linkDirty || now(); linkHold = linkErr === 'limit' ? now() + (e.wait || 60) * 1000 : ['offline', 'busy'].includes(linkErr) ? 0 : now() + 60000; return false; }
  finally { linkBusy--; lastPoll = now(); if (was !== linkErr || tab === 'set') linkShow(); }
}
function linkPoll() {
  if (!sync || linkBusy) return; const t = now(), gone = t - lastPoll, hid = document.visibilityState !== 'visible';
  if (hid && !S.active) return; if (gone >= (hid ? 60000 : linkErr ? 20000 : S.active || t - touched < 5 * MIN ? 8000 : 20000)) linkNow();
}
// 화면을 켜면 다른 기기에서 한 일을 먼저 받아 온 뒤에 시간을 계산한다. 인터넷이 느리면 2.5초만 기다린다.
async function linkWake() { if (!sync || waking) return; waking = true; render(); await Promise.race([linkNow(), new Promise(ok => setTimeout(ok, 2500))]); waking = false; }
// 합친 결과를 받는다. id는 '이 저장소와 맞춘 기록'이라는 표시로, 꼭 새겨 둔다.
function fromOthers(M, id) {
  if (!M) { S.link = id; persist(); return; }
  const was = S, keep = {}; for (const k of Y.LOCAL) keep[k] = S.settings[k];
  S = C.normalize({ ...M, settings: { ...M.settings, ...keep }, onboarded: true, link: id, at: now() }); runWas = Y.core(S.active); hideUndo(); persist();
  const d = draft, lost = d && d.id && ['tasks', 'sessions', 'routines', 'fixed', 'ddays', 'mocks', 'subjects'].some(k => was[k].some(x => x.id === d.id) && !S[k].some(x => x.id === d.id));
  // 재던 시간을 묻는 창은, 그 측정을 다른 기기에서 끝내거나 멈췄으면 물을 것이 없어진다
  const over = d && ['pomo', 'away', 'over', 'exam'].includes(d.kind) && Y.core(was.active) !== runWas;
  if ($('#sheet').open && (lost || over || (d && d.kind === 'welcome'))) { d.saved = true; closeSheet(); if (lost) toast('다른 기기에서 지운 항목이에요.'); }
  if ($('#focus').open && !S.active) { closeFocus(); if (S.turn && S.turn.dev !== ME.id) toast(`${S.turn.name || '다른 기기'}에서 측정을 끝냈어요.`); }
  theme(); afterTimer(); const f = document.activeElement; if (!dragging && !(f && $('#view').contains(f) && /INPUT|SELECT/.test(f.tagName))) render();
}
const LINKERR = {
  offline: ['인터넷이 안 돼서 기다리고 있어요. 이 기기에는 그대로 저장돼요.'], busy: ['다른 기기와 겹쳐서 잠시 뒤에 다시 맞출게요.'], limit: ['GitHub가 잠깐 쉬어 달라고 해요. 곧 다시 맞출게요.'],
  auth: ['GitHub 키가 만료됐거나 지워졌어요. 키를 새로 만들어 넣어 주세요.', 1], missing: ['저장소를 찾을 수 없어요. 키를 만들 때 이 저장소를 골랐는지 확인해 주세요.', 1], denied: ['이 키로는 저장할 수 없어요. 키의 Contents 권한이 Read and write인지 확인해 주세요.', 1],
  public: ['저장소가 공개로 되어 있어요. GitHub에서 비공개로 바꿔 주세요.', 1], key: ['다른 열쇠로 잠긴 기록이에요. 이미 연결한 기기에서 QR을 띄워 다시 연결해 주세요.', 1], other: ['맞추다가 문제가 생겼어요. 잠시 뒤에 다시 해 볼게요.']
};
const linkText = () => linkErr ? (LINKERR[linkErr] || LINKERR.other)[0] : linkAt ? now() - linkAt < 60000 ? '방금 맞췄어요.' : `${C.clockText(linkAt)}에 맞췄어요.` : '맞추고 있어요.';
const linkStuck = () => !!(sync && linkErr && (LINKERR[linkErr] || [])[1]);
function linkShow() { const e = $('#linkst'); if (e) { e.textContent = linkText(); e.classList.toggle('danger', linkStuck()); } if (tab === 'today' && !$('#sheet').open && !dragging) render(); }
function viewLink() {
  if (!Y || window.DEMO) return '';
  if (!sync) return `<section><h2>기기 연결</h2><p class="note" style="margin-top:4px">휴대폰과 패드에서 같은 기록을 이어서 쓸 수 있어요. 한쪽에서 시작한 측정을 다른 쪽에서 멈출 수도 있어요.</p><div class="adds"><button class="btn ghost" data-a="link1">처음 연결하기</button><button class="btn ghost" data-a="linkscan">QR 찍기</button></div><p class="note">이미 연결한 기기가 있으면 그 기기에서 QR을 띄우고, 여기서 QR 찍기를 누르세요.</p></section>`;
  return `<section><h2>기기 연결</h2><p class="note${linkStuck() ? ' danger' : ''}" style="margin-top:4px" id="linkst" role="status">${linkText()}</p><div class="adds"><button class="btn ghost" data-a="linkqr">다른 기기 추가</button><button class="btn ghost" data-a="linknow">지금 맞추기</button></div>${linkStuck() ? '<button class="set" data-a="link1"><span>GitHub 키 다시 넣기</span></button>' : ''}<button class="set" data-a="linkoff"><span>이 기기 연결 끊기</span></button></section>`;
}
const HOME = /^([\w-]+)\.github\.io$/.exec(location.hostname), KEYNEW = o => `https://github.com/settings/personal-access-tokens/new?name=${encodeURIComponent('몇시끝')}&description=${encodeURIComponent('몇시끝 앱이 기기끼리 기록을 맞출 때 써요')}&target_name=${encodeURIComponent(o)}&expires_in=none&contents=write`;
// 처음 연결: 키를 한 번만 넣는다. 다음 기기부터는 QR로.
function linkSheet() {
  const c = linkCfg(), own = c ? c.owner : HOME ? HOME[1] : '', name = c ? c.owner + '/' + c.repo : own ? own + '/mysi-data' : '';
  draft = { kind: 'link' };
  sheet(c ? 'GitHub 키 다시 넣기' : '처음 연결하기', `<p class="sub">기록은 잠긴 채로 내 GitHub 비공개 저장소에 올라가요. 열쇠는 연결한 기기에만 있어요.</p>
<ol class="steps"><li>아래 단추로 GitHub을 열고, <b>Repository access</b>에서 <b>Only select repositories</b>를 눌러 <b>${esc(name.split('/')[1] || 'mysi-data')}</b>를 골라요.</li><li>맨 아래 <b>Generate token</b>을 누르고 나온 키를 복사해요.</li><li>여기에 붙여넣어요.</li></ol>
<a class="btn ghost" href="${esc(KEYNEW(own))}" target="_blank" rel="noopener noreferrer">GitHub에서 키 만들기</a>
<label class="f"><span>저장소</span><input type="text" id="n1" value="${esc(name)}" autocapitalize="off" autocomplete="off" spellcheck="false"></label><label class="f"><span>키</span><input type="text" class="secret" id="n2" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_"></label><p class="note danger" id="linkmsg" role="alert"></p>`, '<button class="btn" data-a="linkgo">연결하기</button>');
}
const linkSay = (m, on) => { const e = $('#linkmsg'); if (e) e.textContent = m; $$('#sheet .shfoot .btn').forEach(b => { b.disabled = !!on; }); };
// 실제로 한 번 맞춰 보고, 되면 그때 저장한다
async function linkTry(c) {
  const had = sync, blank = Y.blank(Y.doc(S)), n0 = S.sessions.length; linkSay('기록을 맞추고 있어요.', true); await kvSet('before-link', JSON.stringify(S));
  const y = Y.link(Y.config(c), linkIo); let code = '';
  try { await y.check(); sync = y; linkHold = 0; await (navigator.locks ? navigator.locks.request('mysi-sync', () => y.sync()) : y.sync()); } catch (e) { code = e.code || 'other'; }
  if (code) { sync = had; if (!had) delete S.link; persist(); linkSay((LINKERR[code] || LINKERR.other)[0].replace('이 기기에는 그대로 저장돼요.', '연결된 뒤에 다시 해 주세요.')); return code; }
  const { fresh, ...keep } = c; ls.set(LINK, JSON.stringify(keep)); linkLoad(); linkErr = ''; linkAt = now(); render(true); return { blank, n0 };
}
async function linkGo() {
  const m = val('n1').replace(/^https:\/\/github\.com\//, '').match(/^([\w-]{1,40})\/([\w-]{1,60})\/?$/), token = val('n2').replace(/\s/g, ''), old = linkCfg();
  if (!m) return linkSay('저장소는 이름/mysi-data 모양으로 적어 주세요.'); if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) return linkSay('키가 아닌 것 같아요. github_pat_로 시작하는 글자를 모두 붙여넣어 주세요.');
  const same = old && old.owner === m[1] && old.repo === m[2], c = { owner: m[1], repo: m[2], token, key: same ? old.key : Y.newKey() };
  const r = await linkTry(c); if (r === 'key' && !same) { draft.c = c; return ask2('이 저장소에는 이미 기록이 있어요', '전에 연결한 기기가 있으면 그 기기에서 QR을 띄워 연결해 주세요. 그 기기가 이제 없으면 저장소를 비우고 새로 시작할 수 있어요. 이 기기의 기록은 그대로 있어요.', '저장소를 비우고 시작', c); }
  if (typeof r === 'string') return; closeSheet(); if (old) toast('다시 연결했어요. 다른 기기도 QR로 다시 연결해 주세요.', 'QR 보기', qrSheet); else qrSheet(true);
}
function ask2(title, msg, yes, c) { draft = { kind: 'link', c }; sheet(title, `<p>${msg}</p><p class="note danger" id="linkmsg" role="alert"></p>`, `<button class="btn ghost" data-a="linkscan">QR 찍기</button><button class="btn" data-a="linkwipe">${yes}</button>`); }
const got = {}, script = src => got[src] = got[src] || new Promise((ok, no) => { const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = () => { e.remove(); delete got[src]; no(new Error(src)); }; document.head.append(e); });
async function qrSheet(first) {
  const c = linkCfg(); if (!c) return; try { await script('qr.js'); } catch (e) { return toast('QR을 그리지 못했어요. 인터넷을 확인해 주세요.'); }
  const q = window.qrcode(0, 'L'); q.addData(Y.code(c)); q.make(); const n = q.getModuleCount(); let d = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  draft = { kind: 'qr' };
  sheet(first === true ? '연결됐어요. 다른 기기도 연결해요' : '다른 기기 추가', `<ol class="steps"><li>다른 기기에서 몇시끝을 열어요.</li><li>설정의 기기 연결에서 <b>QR 찍기</b>를 눌러요.</li><li>이 QR을 비춰요.</li></ol><svg class="qr" viewBox="0 0 ${n + 8} ${n + 8}" role="img" aria-label="기기 연결 QR" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n + 8}v${n + 8}H0z"/><path fill="#000" d="${d}"/></svg><p class="note">이 QR에는 내 기록을 여는 열쇠가 들어 있어요. 다른 사람에게 보여 주거나 올리지 마세요.</p>`, '<button class="btn ghost" data-a="linkcopy">코드 복사</button><button class="btn" data-a="close">닫기</button>');
}
let cam = null; const camOff = () => { if (cam) { cam.getTracks().forEach(t => t.stop()); cam = null; } };
async function scanSheet() {
  camOff(); draft = { kind: 'scan' };
  sheet('QR 찍기', '<p class="sub">연결한 기기의 설정에서 다른 기기 추가를 누르면 QR이 나와요.</p><div class="cam"><video id="cam" playsinline muted></video><p id="camst">카메라를 켜고 있어요.</p></div><label class="f"><span>카메라가 안 되면 코드 붙여넣기</span><input type="text" id="n1" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="mysi1."></label><p class="note danger" id="linkmsg" role="alert"></p>', '<button class="btn" data-a="linkcode">코드로 연결하기</button>', camOff);
  const here = draft, say = m => { const e = $('#camst'); if (e) { e.textContent = m; e.hidden = !m; } };
  try { const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } }); if (draft !== here) { s.getTracks().forEach(t => t.stop()); return; } cam = s; const v = $('#cam'); v.srcObject = s; await v.play(); say(''); }
  catch (e) { return say(e && e.name === 'NotAllowedError' ? '카메라가 막혀 있어요. 주소창 왼쪽의 설정에서 카메라를 허용하거나, 아래에 코드를 붙여넣어 주세요.' : '카메라를 켤 수 없어요. 아래에 코드를 붙여넣어 주세요.'); }
  let det = null; try { if (window.BarcodeDetector && (await BarcodeDetector.getSupportedFormats()).includes('qr_code')) det = new BarcodeDetector({ formats: ['qr_code'] }); } catch (e) {}
  if (!det) try { await script('scan.js'); } catch (e) { return say('QR을 읽는 도구를 받지 못했어요. 인터넷을 확인해 주세요.'); }
  const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
  while (cam && draft === here) {
    const v = $('#cam'); let t = '';
    try { if (v.videoWidth) { if (det) t = ((await det.detect(v))[0] || {}).rawValue || ''; else { const k = Math.min(1, 800 / v.videoWidth); cv.width = v.videoWidth * k; cv.height = v.videoHeight * k; cx.drawImage(v, 0, 0, cv.width, cv.height); const im = cx.getImageData(0, 0, cv.width, cv.height), r = window.jsQR(im.data, im.width, im.height); t = r ? r.data : ''; } } } catch (e) {}
    if (t) { const c = Y.readCode(t); if (c) { camOff(); say('찾았어요.'); buzz(30); if (await linkJoin(c)) return; if (draft === here) scanSheet(); return; } say('몇시끝의 QR이 아니에요.'); }
    await new Promise(ok => setTimeout(ok, 180));
  }
}
async function linkJoin(c) {
  const r = await linkTry(c); if (typeof r === 'string') { toast((LINKERR[r] || LINKERR.other)[0]); return false; }
  const got = `할 일 ${S.tasks.length}개, 측정 기록 ${S.sessions.length}개`; if (draft) draft.saved = true; closeSheet(); goTab('today'); toast(r.blank ? `연결됐어요. ${got}를 가져왔어요.` : `연결됐어요. 두 기기의 기록을 합쳤어요. ${got}`); return true;
}
function linkOff() { sync = null; clearTimeout(linkT); linkErr = ''; linkAt = linkDirty = 0; try { localStorage.removeItem(LINK); } catch (e) {} kvDel('sync'); delete S.link; persist(); }

/* ================= 누르기 ================= */
const val = id => { const e = $('#' + id); return e ? e.value.trim() : ''; };
const renumber = ids => ids.forEach((id, i) => { const t = task(id); if (t) t.o = i + 1; });
const T5 = /^\d\d:\d\d$/;
const A = {
  tab: e => goTab(e.v), close: closeSheet, done: e => complete(e.id), go: e => start({ taskId: e.id }), gosub: e => start({ subjectId: e.id }), fpick: e => pickTask(e.id), fdone: e => checkIn(e.id),
  vday: e => dayRoutine(e.id, e.v), vskip: () => { const { id, k } = draft; closeSheet(); commit(() => { const d = day(k); (d.routines = d.routines || []).push(id); }, { undo: `${C.dateText(k)}에서 뺐어요.` }); },
  vedit: () => { const { id, k } = draft, r = S.routines.find(x => x.id === id); if (r) taskSheet({ ...fromRoutine(r, k, 0), id: null }, { rid: id }); },
  vback: e => { const id = draft.id; commit(() => { const d = day(e.v); d.routines = (d.routines || []).filter(x => x !== id); }); routineSheet(S.routines.find(x => x.id === id)); toast(`${C.dateText(e.v)}에 다시 넣었어요.`); },
  link1: linkSheet, linkgo: linkGo, linkqr: qrSheet, linkscan: scanSheet,
  linkcode: async () => { const c = Y.readCode(val('n1')); if (!c) return linkSay('코드가 맞지 않아요. mysi1.로 시작하는 글자를 모두 붙여넣어 주세요.'); camOff(); await linkJoin(c); },
  linkcopy: async () => { try { await navigator.clipboard.writeText(Y.code(linkCfg())); toast('복사했어요. 다른 기기에 붙여넣은 뒤에는 지워 주세요.'); } catch (e) { toast('복사하지 못했어요.'); } },
  linknow: async () => { linkHold = 0; if (await linkNow()) toast('맞췄어요.'); else toast((LINKERR[linkErr] || LINKERR.other)[0]); },
  linkwipe: async () => { const c = draft.c, r = await linkTry({ ...c, fresh: true }); if (typeof r !== 'string') { closeSheet(); qrSheet(true); } },
  linkoff: () => ask('이 기기 연결 끊기', '지금까지의 기록은 이 기기에 그대로 남아요. 다른 기기와 저장소에 있는 기록도 그대로예요. 앞으로 서로 맞추지 않을 뿐이에요.', '연결 끊기', () => { linkOff(); render(true); toast('연결을 끊었어요.'); }),
  edit: e => { const t = task(e.id); if (t) taskSheet(t); }, add: e => taskSheet({ date: e.v }), fold: e => { const f = S.settings.fold || (S.settings.fold = {}); if (f[e.id]) delete f[e.id]; else f[e.id] = 1; save(); render(); },
  hide: () => { S.settings.hideDone = !S.settings.hideDone; save(); render(); }, order: () => { ordering = !ordering; render(); }, ai: () => { draft = null; aiSheet(1); }, carry: carrySheet, trim: trimSheet,
  goout: () => { if (S.active && S.active.runFrom) { S.active.out = now(); save(); } }, // 인강처럼 링크로 나가는 건 딴짓이 아니다
  focus: openFocus, fclose: closeFocus, pause: () => pause(), resume: () => resume(), finish,
  calm: () => { calm = !calm; const z = $('.fz'); z.classList.toggle('calm', calm); if (calm) z.dataset.a = 'calm'; else delete z.dataset.a; if (calm && !ls.get('mysi.calm')) { ls.set('mysi.calm', '1'); toast('화면 아무 데나 누르면 버튼이 다시 나와요.'); } tick(); },
  mode: e => {
    const a = S.active; if (!a) return; hideUndo();
    if (e.v === 'exam') { draft = { kind: 'exam' }; return sheet('시험 시간', `<div class="chips">${[[80, '국어 80분'], [100, '수학 100분'], [70, '영어 70분'], [40, '통합사회·과학 40분'], [30, '한국사 30분']].map(([v, l]) => `<button class="chip" data-a="exam" data-v="${v}">${l}</button>`).join('')}</div><label class="f"><span>직접 정하기(분)</span><input type="number" inputmode="numeric" id="n1" min="1" max="600" placeholder="50"></label>`, '<button class="btn" data-a="exam">이 시간으로 재기</button>'); }
    if (a.restFrom && e.v !== 'pomo') { a.restFrom = null; a.missed = null; a.pausedAt = now(); }
    a.mode = { type: e.v }; a.endAt = a.late = null; a.roundMs = 0; a.round = 1; if (e.v === 'pomo' && a.runFrom) { const t = now(); closeSeg(t); a.runFrom = t; } S.settings.mode = { type: e.v }; save(); drawFocus();
  },
  exam: e => { const m = Math.round(+(e.v || val('n1'))); if (!(m >= 1 && m <= 600)) return toast('1분에서 600분 사이로 적어 주세요.'); const a = S.active; if (a) { if (a.restFrom) { a.restFrom = null; a.pausedAt = now(); } a.mode = { type: 'exam', min: m }; a.base = runMs(a); a.rang = false; a.endAt = a.late = null; S.settings.mode = { type: 'free' }; save(); } closeSheet(); drawFocus(); },
  did: e => { const t = task(S.active && S.active.taskId); if (!t) return; hideUndo(); const n0 = now(), was = t.did || 0; t.did = Math.max(0, Math.min(t.amount, was + +e.v));
    // 한 번에 얼마씩 적는 편인지. 연달아 누른 건 한 번으로 친다. 다음에 적을 때까지 막대가 어디까지 갈지 정한다
    if (t.did > was) { if (n0 - stepAt > 10000) stepFrom = was; stepAt = n0; t.step = t.did - stepFrom; } t.didMin = C.spent(S, t.id, now()); $('#fdid').textContent = `${t.did}/${t.amount}${t.unit}`; buzz(8); save(); tick(); if (t.did === t.amount && +e.v > 0) toast('분량을 다 채웠어요. 끝내기를 눌러 마무리하세요.'); },
  noise: () => { const o = [null, 'pink', 'brown', 'white'], i = o.indexOf(noise ? noise.kind : null), k = o[(i + 1) % 4]; playNoise(k); toast(k ? { pink: '빗소리 같은 소음', brown: '낮고 묵직한 소음', white: '백색소음' }[k] : '소음을 껐어요.'); $('[data-a=noise]').style.color = k ? 'var(--print)' : ''; },
  pick: (e, b) => { const d = draft; if (!d) return; d.dirty = true; let v = b.dataset.v; const k = b.dataset.k; if (k === 'est' || k === 'focus') v = +v; d[k] = d[k] === v && k !== 'date' && k !== 'range' && k !== 'once' && k !== 'type' ? (k === 'focus' ? 0 : null) : v; if (d.touched) d.touched[k] = 1; if (k === 'range') { aiRange(); drawAi(); } else marks(); if (k === 'once') { $('#wk').hidden = v === 'once'; $('#od').hidden = v !== 'once'; } },
  flip: (e, b) => { const k = b.dataset.k; draft.dirty = true; draft[k] = !draft[k]; if (draft.touched) draft.touched[k] = 1; b.setAttribute('aria-pressed', draft[k]); if (draft.kind === 'task') marks(); },
  pickday: (e, b) => { const v = +e.v, i = draft.days.indexOf(v); if (i < 0) draft.days.push(v); else draft.days.splice(i, 1); b.setAttribute('aria-pressed', i < 0); },
  pickdate: () => { const i = $('#td'); i.hidden = false; try { i.showPicker(); } catch (e) { i.focus(); } },
  tsave: saveTask,
  tdel: () => { const id = draft.id; if (S.active && S.active.taskId === id) return toast('측정 중인 일이에요. 먼저 측정을 끝내 주세요.'); saved(); closeSheet(); commit(() => { S.tasks = S.tasks.filter(t => t.id !== id); }, { plan: true, undo: '할 일을 지웠어요.' }); },
  sdid: e => { const t = task(draft.taskId); draft.did = Math.max(0, Math.min(t.amount, draft.did + +e.v)); $('#sdid').textContent = `${draft.did}/${t.amount}${t.unit}`; },
  sleft: () => { applyStop(); closeSheet(); }, sdone: () => { applyStop(); const id = draft.taskId; closeSheet(); complete(id); },
  smock: () => { applyStop(); const d = draft; mockSheet(null, { subjectId: d.subjectId, min: d.cutx ? d.examMin : Math.round(d.min), type: 'own', name: `${subj(d.subjectId).name} 실모` }); },
  mock: e => mockSheet(S.mocks.find(x => x.id === e.id)), msub: e => { mockSub = e.id; render(); }, metric: e => { S.settings.metric = e.v; save(); render(); }, msave: saveMock, mockai: mockAiSheet,
  mall: () => { mkeep(); draft.only = null; drawMock(); }, mwhy: e => { mkeep(); draft.open = draft.open === e.id ? null : e.id; drawMock(); },
  mcount: e => { mkeep(); draft.dirty = true; const v = draft.sc[e.id]; v.why = v.why || {}; v.why[e.v] = Math.min(45, (v.why[e.v] || 0) + 1); buzz(8); drawMock(); }, mclear: e => { mkeep(); delete draft.sc[e.id].why; drawMock(); },
  mdel: () => { const id = draft.id; saved(); closeSheet(); commit(() => { S.mocks = S.mocks.filter(x => x.id !== id); }, { undo: '성적을 지웠어요.' }); },
  mockcopy: async () => { const ok = await copy(C.SHEET_PROMPT); if (ok) $('#sheet .shfoot').innerHTML = '<button class="btn ghost" data-a="mockcopy">다시 복사</button><button class="btn" data-a="topaste">답 붙여넣기</button>'; toast(ok ? '복사했어요. 성적표 사진과 함께 AI에게 보내세요.' : '복사가 막혀 있어요. 미리 보기에서 직접 선택해 복사해 주세요.'); },
  mockask: () => promptSheet('AI에게 성적 분석 부탁하기', C.mockPrompt(S, now()), '성적, 틀린 이유, 시험 사이 공부 시간을 글로 만들었어요. AI가 먼저 손볼 2가지를 고르고 그걸 반영한 다음 7일 계획을 써 줘요. 그 답을 다시 붙여넣으면 계획이 바뀌어요.'),
  aiterm: e => { term = e.v; $$('#sheet [data-a=aiterm]').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === term)); promptPv(); },
  clear: () => clearSheet(), cltog: e => { const o = new Set(draft.on); o.has(e.v) ? o.delete(e.v) : o.add(e.v); clearSheet(o); }, clall: () => { const l = clearRows().map(x => x[0]); clearSheet(new Set(l.every(k => draft.on.has(k)) ? [] : l)); }, clgo: clearGo,
  iold: e => { draft[e.v] = !draft[e.v]; drawImp(); },
  ilink: (e, b) => { const l = draft.links[+b.dataset.i]; l.to = e.v === '' || e.v == null ? null : l.cands[+e.v]; applyLink(l); drawImp(); },
  iopen: e => { draft.open = +e.v; drawImp(); const i = draft.open >= 0 && $('#sheet [data-g=dated][data-imp=range]'); if (i) i.focus({ preventScroll: true }); }, iswap: e => { draft.swap = !!e.v; drawImp(); },
  topaste: () => { draft = { kind: 'ai', step: 2, text: '' }; drawAi(); },
  sdrop: () => { const run = draft.run; saved(); closeSheet(); commit(() => { S.sessions = S.sessions.filter(x => x.run !== run); }, { undo: '측정 기록을 지웠어요.' }); },
  goday: e => goDay(e.v), bdone: e => doneBack(e.id), bmove: e => { const t = task(e.id); if (t) commit(() => moveBack([t]), { plan: true, undo: '오늘로 옮겼어요.' }); },
  bmoveall: () => { const l = undone(backKey); if (l.length) commit(() => moveBack(l), { plan: true, undo: `${l.length}개를 오늘로 옮겼어요.` }); },
  cmove: e => { commit(() => moveTask(task(e.id), C.addDays(today(), +e.v)), { plan: true }); carrySheet(); },
  csplit: e => { commit(() => split(task(e.id), today(), C.addDays(today(), 1)), { plan: true }); carrySheet(); },
  cdrop: e => { commit(() => { task(e.id).dropped = true; }); if (draft && draft.kind === 'carry') draft.gone.push(e.id); carrySheet(); }, cback: e => { commit(() => { task(e.id).dropped = false; }); carrySheet(); },
  cmoveall: () => { closeSheet(); commit(() => carry().forEach(t => moveTask(t, today())), { plan: true, undo: '모두 오늘로 옮겼어요.' }); }, cdropall: () => { closeSheet(); commit(() => carry().forEach(t => { t.dropped = true; }), { undo: '못 끝낸 일을 비웠어요.' }); },
  trimgo: () => { const ids = draft.ids; closeSheet(); commit(() => ids.forEach(id => { const t = task(id); if (t.rid) t.rid = null; moveTask(t, C.addDays(today(), 1)); }), { plan: true, undo: `${ids.length}개를 내일로 옮겼어요.` }); },
  pomoyes: () => { const d = draft, to = d.val >= d.max ? now() : d.from + d.val * MIN; closeSheet(); pomoMore(d.from, to); if (d.end) finish(); }, pomono: () => { const e = draft.end; if (S.active) S.active.missed = null; save(); closeSheet(); if (e) finish(); },
  pomomore: () => { const a = S.active; if (!a || !a.restFrom) return; if (restGap() >= 2) return pomoSheet(); const from = a.restFrom, r = a.round; pomoMore(from, now()); resume(); S.active.round = r + 1; },
  excont: () => { if (S.active) { S.active.late = null; S.active.asked = now(); save(); } closeSheet(); },
  excut: () => { const a = S.active; if (a && a.endAt) { if (a.runFrom && a.runFrom < a.endAt) closeSeg(a.endAt); a.runFrom = null; a.late = null; S.sessions = C.cutOut(S.sessions, a.id, a.endAt, Infinity); save(); } closeSheet(); finish(); },
  awcut: () => { const a = S.active, at = a.runFrom + draft.val * MIN; pause(at); closeSheet(); toast(`${C.clockText(at)}까지만 남겼어요.`); },
  aistep: e => { const t = $('#ain'); if (t && draft.kind === 'ai') draft.text = t.value; if (draft.kind !== 'ai') draft = { kind: 'ai', text: lastAi }; draft.step = +e.v; drawAi(); },
  aicopy: async () => { const ok = await copy(aiText()); toast(ok ? '복사했어요. AI에게 붙여넣고 답을 받아 오세요.' : '복사가 막혀 있어요. 미리 보기에서 직접 선택해 복사해 주세요.'); if (ok) step2(); },
  aifix: async () => { const ok = await copy(C.fixPrompt(S, now())); toast(ok ? '복사했어요. AI와 나누던 대화에 붙여넣어 주세요.' : '복사가 막혀 있어요.'); },
  aishare: async () => { try { await navigator.share({ text: aiText() }); step2(); } catch (e) { if (e.name !== 'AbortError') A.aicopy(); } },
  aipaste: async () => { try { const t = await navigator.clipboard.readText(); if (!t.trim()) return toast('복사해 둔 글이 없어요.'); if ($('#ain')) $('#ain').value = t; } catch (e) { if ($('#ain')) $('#ain').focus(); toast('칸을 길게 눌러 붙여넣어 주세요.'); } },
  ainclear: () => { const i = $('#ain'); if (i) { i.value = ''; i.focus(); } },
  airead: () => { lastAi = $('#ain').value; readPlan(lastAi); },
  iday: (e, b) => { const x = draft.items[+b.dataset.i], w = +e.v; x.days = x.days.includes(w) ? x.days.filter(y => y !== w) : [...x.days, w]; drawImp(); },
  iall: e => { draft.items.forEach(x => { if (x.on && !x.days.length) x.days = [...e.v].map(Number); }); drawImp(); },
  iflip: (e, b) => { const x = draft[b.dataset.g][+b.dataset.i]; x.on = !x.on; drawImp(); }, igo: importGo,
  review: () => promptSheet('AI에게 돌아보기 부탁하기', C.reviewPrompt(S, now()), '지난 7일 기록을 글로 만들었어요. AI가 계획과 실제가 어긋난 이유를 짚고, 바꿀 것 2가지를 반영한 다음 7일 계획을 써 줘요. 그 답을 다시 붙여넣으면 계획이 바뀌어요.'), pcopy: async () => { const ok = await copy(draft.text); if (ok) toPaste(); toast(ok ? '복사했어요. AI에게 붙여넣고 답을 받아 오세요.' : '복사가 막혀 있어요. 글을 직접 선택해 복사해 주세요.'); }, pshare: () => navigator.share({ text: draft.text }).then(toPaste, () => {}),
  next: e => { planKey = e.v; goTab('plan'); }, nag: () => { S.settings.nagged = today(); A.export(); save(); },
  pday: e => { planKey = e.v; render(); }, rec: e => { rec = e.v; render(); }, recday: e => { rec = 'day'; if (tab !== 'rec') goTab('rec'); recKey = e.v; render(); scrollTo(0, 0); }, bar: e => { barSel = barSel === e.v ? null : e.v; render(); },
  rnav: e => { if (e.v.endsWith('m')) { const s = e.v[0] === '-' ? -1 : 1, [y, m] = recKey.split('-').map(Number); recKey = C.keyOf(new Date(y, m - 1 + s, 1, 12)); if (recKey.slice(0, 7) === today().slice(0, 7)) recKey = today(); } else { recKey = C.addDays(recKey, +e.v); if (recKey > today()) recKey = today(); } render(); },
  dday: e => ddaySheet(S.ddays.find(x => x.id === e.id)), fixed: e => fixedSheet(S.fixed.find(x => x.id === e.id)), routine: e => routineSheet(S.routines.find(x => x.id === e.id)), subject: e => subjectSheet(S.subjects.find(x => x.id === e.id)), sess: (e, b) => sessSheet(S.sessions.find(x => x.id === e.id), b.dataset.day),
  suneung: () => { $('#n1').value = '수능'; $('#n2').value = '2027-11-18'; if (!draft.pin) $('#sheet [data-k=pin]').click(); },
  todday: () => { goTab('plan'); const e = $('#ddsec'); if (e) scrollTo(0, e.getBoundingClientRect().top + scrollY - 12); },
  ddsave: () => { const name = val('n1'), date = val('n2'); if (!name || !date) return toast('이름과 날짜를 모두 적어 주세요.'); const id = draft.id, pin = !!draft.pin; commit(() => { if (pin) S.ddays.forEach(x => { x.pin = false; }); if (id) Object.assign(S.ddays.find(x => x.id === id), { name, date, pin }); else S.ddays.push({ id: C.uid(), name, date, pin }); }); closeSheet(); },
  fsave: () => { const name = val('n1') || '일정', start = val('n2'), end = val('n3'), d = draft; const date = d.once === 'once' ? val('n4') : null; if (d.once === 'once' ? !date : !d.days.length) return toast(d.once === 'once' ? '날짜를 골라 주세요.' : '요일을 하나 이상 골라 주세요.'); if (!T5.test(start) || !T5.test(end) || start === end) return toast('시작과 끝 시각을 확인해 주세요.'); if (fxOdd({ start, end }) && d.sure !== start + end) { d.sure = start + end; return toast(`${start}부터 다음 날 ${end}까지 ${C.dur(fxLen({ start, end }))}이에요. 맞으면 저장을 한 번 더 눌러 주세요.`); } commit(() => { const v = { name, start, end, date, days: date ? [] : d.days.sort() }; if (d.id) Object.assign(S.fixed.find(x => x.id === d.id), v); else S.fixed.push({ id: C.uid(), ...v }); }, { plan: true }); closeSheet(); },
  rsave: () => { const title = val('n1'), d = draft, est = Math.min(900, Math.round(+val('n2'))) || null; if (!title) return toast('문제집이나 인강 이름을 적어 주세요.'); if (!d.days.length) return toast('요일을 하나 이상 골라 주세요.'); commit(() => { const q = C.quick(title, ctx()), v = { title, days: d.days.sort(), subjectId: d.subjectId || (q.subject && (C.matchSubject(q.subject, S.subjects) || {}).id) || null, est, range: val('n3') || undefined, amount: q.amount || null, unit: q.unit || null }; if (d.id) { const w = C.dowOf(today()), r = S.routines.find(x => x.id === d.id); if (r.days.includes(w) && !v.days.includes(w)) dropToday(r.id); const was = bk(r), to = bk(v); if (was !== to || r.title !== v.title) S.tasks.forEach(t => { if (t.range && !t.done && t.date >= today() && bk(t) === was) { t.title = v.title; t.subjectId = v.subjectId; } }); /* 이름을 고치면 앞으로의 날짜별 범위도 따라간다 */ Object.assign(r, v); S.tasks.forEach(t => { if (t.rid === d.id && !t.done && t.date >= today() && !t.solo) { delete t.auto; Object.assign(t, { title: v.title, subjectId: v.subjectId, amount: v.amount, unit: v.unit }, guess(v.est, v.subjectId, v.title, null, true)); } }); } else S.routines.push({ id: C.uid(), ...v }); ensureRoutines(); }, { plan: true }); closeSheet(); },
  rm: (e, b) => { const g = b.dataset.g, id = draft.id; closeSheet(); commit(() => { S[g] = S[g].filter(x => x.id !== id); if (g === 'routines') S.tasks = S.tasks.filter(t => t.rid !== id || t.done || t.date < today() || (S.active && S.active.taskId === t.id)); }, { plan: true, undo: '지웠어요.' }); },
  color: (e) => { draft.color = +e.v; $$('#sheet [data-a=color]').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === e.v)); },
  subsave: () => { const name = val('n1'), d = draft; if (!name) return toast('과목 이름을 적어 주세요.'); if (S.subjects.some(s => s.name === name && s.id !== d.id)) return toast('같은 이름의 과목이 있어요.'); commit(() => { if (d.id) Object.assign(S.subjects.find(x => x.id === d.id), { name, color: d.color }); else S.subjects.push({ id: C.uid(), name, color: d.color, tone: 1 }); }); closeSheet(); },
  subdel: () => { const id = draft.id; if (S.active && S.active.subjectId === id) return toast('측정 중인 과목이에요. 먼저 측정을 끝내 주세요.'); closeSheet(); commit(() => { S.gone = (S.gone || []).concat(S.subjects.filter(x => x.id === id)); S.subjects = S.subjects.filter(x => x.id !== id); }, { undo: '과목을 지웠어요.' }); },
  sesssave: () => {
    const d = draft, a = val('n2'), b = val('n3'), h = S.settings.startHour; if (!T5.test(a) || !T5.test(b)) return toast('시작과 끝 시각을 적어 주세요.');
    let s = a === d.hs ? d.s0 : C.atMs(d.day, a, h), e = b === d.he ? d.e0 : C.atMs(d.day, b, h); if (e <= s) return toast('끝 시각이 시작보다 늦어야 해요.'); if (e > now()) return toast('아직 오지 않은 시각이에요.');
    if (C.clip(C.live(S, now()).filter(x => x.id !== d.id), s + 60000, e - 60000).length) return toast('다른 기록과 시간이 겹쳐요.');
    if (!d.subjectId) return toast('과목을 골라 주세요.'); const t = $('#n1') ? $('#n1').value || null : d.id ? S.sessions.find(x => x.id === d.id).taskId : null; commit(() => { if (d.id) Object.assign(S.sessions.find(x => x.id === d.id), { s, e, subjectId: d.subjectId, taskId: t }); else S.sessions.push({ id: C.uid(), run: C.uid(), s, e, subjectId: d.subjectId, taskId: t, manual: true }); }); closeSheet(); },
  sessdel: () => { const id = draft.id; closeSheet(); commit(() => { S.sessions = S.sessions.filter(x => x.id !== id); }, { undo: '기록을 지웠어요.' }); },
  wsave: () => { const b = val('n1'), g = val('n2'); if (T5.test(b)) S.settings.bed = b; if (T5.test(g)) S.settings.begin = g; if (draft.sn) S.ddays.push({ id: C.uid(), name: '수능', date: '2027-11-18', pin: true }); S.onboarded = true; save(); closeSheet(); },
  hue: e => { S.settings.hue = e.v; save(); theme(); buzz(8); render(); }, install: installSheet, update: () => { if (newSw) newSw.postMessage('update'); },
  export: async () => { const k = today(); if (await deliver(new Blob([JSON.stringify(S)], { type: 'application/json' }), `몇시끝_${k}.json`)) { S.settings.exported = k; save(); render(); } }, import: () => $('#file').click(),
  wipe: () => ask(sync ? '이 기기의 기록 지우기' : '기록 모두 지우기', sync ? '이 기기에 있는 기록만 지우고 연결을 끊어요. 되돌릴 수 없어요. 다른 기기와 저장소에 있는 기록은 그대로예요.' : '할 일, 측정 기록, 설정이 모두 사라지고 되돌릴 수 없어요. 먼저 파일로 내보내 두는 걸 권해요.', sync ? '이 기기에서 지우기' : '모두 지우기', async () => { linkOff(); S = C.fresh(); S.onboarded = true; clearTimeout(mirrorT); const ks = await kv('readonly', s => s.getAllKeys()).catch(() => []); for (const k of ks || []) await kvDel(k); save(); afterTimer(); toast('모두 지웠어요.'); render(); }),
  askyes: () => { const f = draft.fn; closeSheet(); f(); }, card: () => shareCard(recKey), cardsave: () => { if (cardT) cardDraw(); const k = draft.k; draft.c.toBlob(b => deliver(b, `몇시끝_${k}.png`)); }
};
let lastAi = '';
const toPaste = () => { const f = $('#sheet[open] .shfoot'); if (f && draft && draft.kind === 'prompt') f.innerHTML = '<button class="btn ghost" data-a="pcopy">다시 복사</button><button class="btn" data-a="topaste">AI 답 붙여넣기</button>'; };
const step2 = () => { if (draft && draft.kind === 'ai') { draft.step = 2; drawAi(); } };
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b || b.disabled || (dragged && Date.now() - dragged < 300)) return; const f = A[b.dataset.a]; if (f) { if (b.tagName !== 'A') e.preventDefault(); f({ id: b.dataset.id, v: b.dataset.v }, b); } });
$('#sheet').addEventListener('input', e => {
  syncTask(e); const d = draft, t = e.target; if (!d) return;
  if (t.id === 'aw1') { wish = t.value; ls.set('mysi.wish', wish.slice(0, 4000)); promptPv(); }
  if (t.id === 'trg' && draft && draft.kind === 'task') draft.range = t.value;
  if (t.id === 'aw') { d.val = +t.value; drawAway(); }
  if (t.dataset.mk && d.kind === 'mock') {
    const v = d.sc[t.dataset.id], k = t.dataset.mk, nm = subj(t.dataset.id).name; if (k === 'weak') v.weak = t.value; else if (t.value === '') delete v[k]; else v[k] = +t.value;
    if (k === 'raw' && C.ABS[nm]) { const g = $(`#sheet [data-mk=grade][data-id="${t.dataset.id}"]`); if (v.raw == null) delete v.grade; else v.grade = C.absGrade(nm, v.raw); if (g) g.value = v.grade ?? ''; }
    const b = $(`#sheet .mw[data-id="${t.dataset.id}"]`); if (b && k !== 'weak') b.hidden = !['raw', 'std', 'pct', 'grade'].some(x => v[x] != null) && !C.whyText(v) && !v.weak;
  }
  if (t.dataset.imp && d && d.kind === 'imp' && /^(?:name|range)$/.test(t.dataset.imp)) { const x = d[t.dataset.g][+t.dataset.i], was = impCount(d); x[t.dataset.imp] = t.value; const n = impCount(d); if (n !== was) { const b = $('#sheet [data-a=igo]'); b.textContent = n + '개 넣기'; b.disabled = !n; } }
});
$('#sheet').addEventListener('change', e => { const d = draft; if (d && d.kind === 'imp' && e.target.dataset.imp) { const g = e.target.dataset, x = d[g.g][+g.i]; if (g.imp === 'subject') x.subject = e.target.value || null; if (g.imp === 'date') { if (!e.target.value) return; x.date = e.target.value < today() ? today() : e.target.value; x.has = false; } setTimeout(() => { if (draft === d) drawImp(); }, 0); return; } if (d && d.kind === 'sess' && e.target.id === 'n1') { const t = task(e.target.value); if (t && t.subjectId) { d.subjectId = t.subjectId; marks(); } } });
document.addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'tf') saveTask(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.isComposing && e.target.id === 'tt') { e.preventDefault(); saveTask(); }
  if (e.key === 'Enter' && !e.isComposing && e.target.matches && e.target.matches('#sheet input') && e.target.id !== 'tt' && !e.target.dataset.imp) { const b = $$('#sheet .shfoot .btn').pop(); if (b) { e.preventDefault(); b.click(); } }
  if (e.key === ' ' && $('#focus').open && !$('#sheet').open) { e.preventDefault(); S.active.runFrom ? pause() : resume(); }
});
$('#view').addEventListener('change', async e => {
  if (e.target.dataset.goal) { const id = e.target.dataset.goal, v = +e.target.value; return commit(() => { if (v) S.goals[id] = v; else delete S.goals[id]; }); }
  const k = e.target.dataset.set; if (!k) return; let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value; const s = S.settings;
  if ((k === 'bed' || k === 'begin') && !T5.test(v)) return render(true);
  if (k === 'notify' && v) { let p = 'denied'; try { p = await Notification.requestPermission(); } catch (e) {} if (p !== 'granted') { v = false; toast('알림이 막혀 있어요. 휴대폰 설정에서 이 앱의 알림을 켜 주세요.'); } }
  commit(() => { if (k === 'br') { s.restAuto = v === 'auto'; [s.work, s.rest] = v === 'auto' ? [50, 10] : v === '0-0' ? [50, 0] : v.split('-').map(Number); } else if (k === 'pomo') s.pomo = v.split('-').map(Number); else if (k === 'startHour') s.startHour = +v; else s[k] = v; }, { plan: true });
  if (k === 'theme') theme(); if (k === 'notify') notifyTimer(); render(true);
});
$('#file').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return; let s = null; try { s = C.normalize(JSON.parse(await f.text())); } catch (x) {}
  if (!s) return toast('몇시끝에서 내보낸 파일이 아니에요.');
  ask('파일 불러오기', `할 일 ${s.tasks.length}개와 측정 기록 ${s.sessions.length}개가 들어 있어요. 지금 이 기기에 있는 내용은 이 파일로 바뀌어요.${sync ? ' 연결한 다른 기기에서도 바뀌어요.' : ''}`, '불러오기', () => { const prev = JSON.stringify(S), mark = S.link; S = s; if (mark) S.link = mark; else delete S.link; S.active = null; S.onboarded = true; save(); theme(); afterTimer(); render(true); toast('불러왔어요.', '되돌리기', () => { S = C.normalize(JSON.parse(prev)); save(); theme(); render(true); }); });
});

/* 순서 끌어서 바꾸기 */
let dragged = 0;
$('#view').addEventListener('pointerdown', e => {
  const g = e.target.closest('[data-grip]'); if (!g) return; e.preventDefault();
  const li = g.closest('.task'), ul = li.parentNode; let y0 = e.clientY; li.classList.add('drag'); dragging = true; try { g.setPointerCapture(e.pointerId); } catch (x) {}
  const mv = ev => { let dy = ev.clientY - y0; const p = li.previousElementSibling, n = li.nextElementSibling; if (p && dy < -p.offsetHeight / 2) { const h = p.offsetHeight; ul.insertBefore(li, p); y0 -= h; buzz(6); } else if (n && dy > n.offsetHeight / 2) { const h = n.offsetHeight; ul.insertBefore(n, li); y0 += h; buzz(6); } dy = ev.clientY - y0; li.style.transform = `translateY(${dy}px)`; const at = scrollY; if (ev.clientY > innerHeight - 100) scrollBy(0, 8); else if (ev.clientY < 70) scrollBy(0, -8); y0 -= scrollY - at; };
  const up = () => { g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); dragging = false; dragged = Date.now(); const ids = $$('.task', ul).map(x => x.dataset.id); lastHtml = ''; commit(() => { const all = C.tasksOn(S, today()).map(t => t.id); let n = 0; renumber(all.map(id => ids.includes(id) ? ids[n++] : id)); }, { plan: true }); };
  g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
});
let dragging = false;

/* ================= 시작 ================= */
function theme() { const t = S.settings.theme, r = document.documentElement; r.dataset.hue = hueNow(); if (t === 'auto') delete r.dataset.theme; else r.dataset.theme = t; const m = $('meta[name=theme-color]'); if (m) m.content = getComputedStyle(r).getPropertyValue('--paper').trim(); }
const seen = () => ls.set('mysi.seen', String(now()));
function backAgain() { // 앱으로 돌아왔을 때
  const last = +ls.get('mysi.seen') || now(), a = S.active; touched = now();
  reconcile();
  const b = S.active, idle = !$('#sheet').open;
  if (b && b.runFrom && mine()) {
    const from = Math.max(last, b.runFrom), to = now(), gone = (to - from) / MIN;
    // 앱의 링크를 눌러 나갔다 왔으면 그 시간은 공부로 본다. 그 뒤로 드나드는 것도 이어 보는 중일 수 있어 따로 묻지 않는다.
    const viaLink = b.out && last >= b.out - 1000 && last - b.out < 60000;
    if (gone >= 10 && viaLink) { if (gone > 180 && b.mode.type === 'free' && idle) awaySheet(Math.max(last, b.runFrom + MIN)); }
    else if (gone >= 10 && b.mode.type !== 'exam') {
      (b.away = b.away || []).push([from, to]); save();
      if (gone > 100 && b.mode.type !== 'pomo') { if (idle) awaySheet(Math.max(last, b.runFrom + MIN)); }
      else if (idle && !b.out) toast(`${C.dur(gone)} 동안 화면을 떠나 있었어요.`, '공부 아니었어요', () => cutAway(b.id, from, to));
    } else if (b.mode.type === 'exam' && b.endAt) { if (b.late && idle && examPast() >= 2) examSheet(); }
    else if (gone > 100 && idle) awaySheet(Math.max(last, b.runFrom + MIN));
  } else if (b && b.missed && idle) { // 종을 못 들었을 때: 못 울렸으면 바로, 숨은 채 울렸으면 쉬는 시간이 한참 지났을 때만 묻는다
    if (restGap() >= (b.missed === 'late' ? 2 : S.settings.pomo[1] + 2)) pomoSheet();
  }
  seen(); render(); wake();
}
let lastBeat = Date.now(), beat = 0, dayNow = '', touched = Date.now(), used1 = false;
for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { touched = now(); used1 = true; }, true);
function loop() {
  linkPoll(); if (waking) { tick(); return; }
  if (document.visibilityState !== 'visible') { reconcile(); return; }
  reconcile(); tick(); const k = today();
  { // 2시간 동안 화면을 한 번도 만지지 않았으면 한 번 묻는다
    const a = S.active, d = draft, open = $('#sheet').open;
    if (a && a.runFrom && !open && mine()) {
      const quiet = (now() - Math.max(touched, a.runFrom, a.asked || 0)) / MIN;
      if (a.mode.type === 'exam' ? examPast() >= 30 && quiet >= 30 : quiet >= 120) { a.asked = now(); save(); if (a.mode.type === 'exam') examSheet(); else awaySheet(Math.max(touched, a.runFrom), true); }
    } else if (a && a.runFrom && open && d && d.kind === 'away' && d.still && !d.dirty && Math.floor((now() - a.runFrom) / MIN) !== d.max) awaySheet(d.at, true);
  }
  if (dayNow !== k) { dayNow = k; const a = S.active, t = a && task(a.taskId); if (t && !t.done && t.date < k) { t.date = k; t.o = 0; } if (a && !day(k).started) { day(k).started = now(); const f = C.forecast(S, k, now()); day(k).base = f.empty ? null : f.end; } save(); if (tab === 'today') lastHtml = ''; }
  const gap = now() - lastBeat > 5000; lastBeat = now(); if (gap && !dragging && !$('#sheet').open) render();
  if (++beat % 10 === 0) { seen(); if (!dragging && !$('#sheet').open && !$('#focus').open && (tab === 'today' || tab === 'plan') && !(document.activeElement && /INPUT|SELECT/.test(document.activeElement.tagName))) render(); }
}
async function go(where) {
  if (where === 'add') taskSheet({}); else if (where === 'ai') aiSheet(1);
  else if (where === 'focus') { if (S.active) openFocus(); } else if (where === 'finish') { if (S.active) finish(); }
  else if (where === 'start') { if (S.active) { resume(); openFocus(); } else { const f = C.forecast(S, today(), now()); if (f.segs[0]) start({ taskId: f.segs[0].id }); else taskSheet({}); } }
  else if (where === 'shared') { const t = await kvGet('share'); await kvDel('share'); draft = { kind: 'ai' }; lastAi = t || ''; readPlan(lastAi); }
}
const entry = new URLSearchParams(location.search).get('go');
function serviceWorker() {
  if (window.DEMO || !('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  swReg = navigator.serviceWorker.register('sw.js').then(r => {
    const wait = w => {
      if (!w || !navigator.serviceWorker.controller) return; newSw = w;
      // 막 켰고 아직 아무것도 하지 않았으면 바로 바꾼다
      if (performance.now() < 8000 && !used1 && !entry && !S.active && !$('dialog[open]')) return A.update();
      toast('새 버전이 준비됐어요.', '바꾸기', A.update); render();
    };
    if (r.waiting) wait(r.waiting);
    r.addEventListener('updatefound', () => { const w = r.installing; w && w.addEventListener('statechange', () => { if (w.state === 'installed') wait(w); }); });
    return navigator.serviceWorker.ready;
  }).catch(() => null);
  let had = !!navigator.serviceWorker.controller; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && newSw) location.reload(); had = true; });
  navigator.serviceWorker.addEventListener('message', e => { if (!S) return; if (e.data === 'cmds') readCmds(); else if (e.data === 'finish') { if (S.active) finish(); } else if (e.data === 'focus' && S.active) openFocus(); });
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (S && tab === 'set') render(); });
addEventListener('storage', e => { if (S && e.key === KEY && e.newValue) { try { const s = C.normalize(JSON.parse(e.newValue)); if (s) { S = s; runWas = Y ? Y.core(S.active) : ''; theme(); render(); } } catch (x) {} } if (S && e.key === LINK) { linkLoad(); render(); } });
document.addEventListener('visibilitychange', async () => { if (!S) return; if (document.visibilityState === 'hidden') { seen(); if (linkDirty) linkNow(); return; } await readCmds(); await linkWake(); backAgain(); });
addEventListener('online', () => { if (S && sync) linkNow(); });

(async () => {
  S = await load(); runWas = Y ? Y.core(S.active) : ''; linkLoad(); theme(); serviceWorker(); await readCmds(); dayNow = today(); if (sync) { lastHtml = ''; render(); setInterval(loop, 1000); await linkWake(); backAgain(); } else { render(); backAgain(); setInterval(loop, 1000); }
  const w = entry; if (w) { try { history.replaceState(null, '', location.pathname); } catch (e) {} }
  if (!S.onboarded && !w) welcome(); else if (w) { S.onboarded = true; go(w); }
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', theme);
})();
})();
