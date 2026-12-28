/* 몇시끝 — 계산 엔진. 화면과 무관한 순수 함수만 모아 둔 파일 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MIN = 60000, HOUR = 3600000;
  const DOW = '일월화수목금토';
  const pad = n => String(n).padStart(2, '0');

  /* ---------- 날짜·시각 ---------- */
  // 하루는 startHour(기본 새벽 4시)에 바뀐다. 새벽 1시 공부는 전날 기록이다.
  const keyOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parts = key => key.split('-').map(Number);
  function dayKey(ms, startHour) {
    const d = new Date(ms);
    if (d.getHours() < startHour) d.setDate(d.getDate() - 1);
    return keyOf(d);
  }
  function dayStart(key, startHour) { const [y, m, d] = parts(key); return new Date(y, m - 1, d, startHour).getTime(); }
  function addDays(key, n) { const [y, m, d] = parts(key); return keyOf(new Date(y, m - 1, d + n, 12)); }
  function dowOf(key) { const [y, m, d] = parts(key); return new Date(y, m - 1, d, 12).getDay(); }
  function diffDays(a, b) { const [y, m, d] = parts(a), [Y, M, D] = parts(b); return Math.round((Date.UTC(Y, M - 1, D) - Date.UTC(y, m - 1, d)) / 86400000); }
  // 'HH:MM'을 그 날의 실제 시각으로. startHour보다 이르면 다음 날 새벽으로 본다.
  function atMs(key, hhmm, startHour) {
    const [h, mi] = hhmm.split(':').map(Number), [y, m, d] = parts(key);
    return new Date(y, m - 1, d + (h < startHour ? 1 : 0), h, mi).getTime();
  }
  function dur(min) {
    min = Math.max(0, Math.round(min));
    const h = Math.floor(min / 60), m = min % 60;
    return h ? h + '시간' + (m ? ' ' + m + '분' : '') : m + '분';
  }
  function clock(ms) {
    const d = new Date(ms), h = d.getHours();
    return { half: h < 6 ? '새벽' : h < 12 ? '오전' : '오후', time: (h % 12 || 12) + ':' + pad(d.getMinutes()) };
  }
  const clockText = ms => { const c = clock(ms); return c.half + ' ' + c.time; };
  const hm = ms => { const d = new Date(ms); return d.getHours() + ':' + pad(d.getMinutes()); };
  const dateText = key => { const [, m, d] = parts(key); return m + '월 ' + d + '일 ' + DOW[dowOf(key)] + '요일'; };

  /* ---------- 초기 상태 ---------- */
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  function fresh() {
    return {
      v: 1, onboarded: false,
      settings: { startHour: 4, begin: '09:00', bed: '00:30', work: 50, rest: 10, restAuto: true, pomo: [25, 5], theme: 'auto', hue: 'pink', sound: true, vibrate: true, notify: false, link: '' },
      subjects: [['국어', 7], ['수학', 1], ['영어', 3], ['통합과학', 5], ['통합사회', 0], ['한국사', 6]].map(([name, color]) => ({ id: uid(), name, color, tone: 1 })),
      tasks: [], sessions: [], routines: [], fixed: [], ddays: [], mocks: [], goals: {}, days: {}, active: null
    };
  }
  // 가져온 파일이나 옛 데이터에 빠진 값이 있어도 앱이 죽지 않게 채운다.
  function normalize(raw) {
    const f = fresh();
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.subjects) || !Array.isArray(raw.tasks) || !Array.isArray(raw.sessions)) return null;
    const s = Object.assign(f, raw);
    s.settings = Object.assign(fresh().settings, raw.settings);
    // 쉬는 시간을 직접 고른 적이 있으면 그 값을 지킨다
    if (raw.settings && raw.settings.restAuto === undefined) s.settings.restAuto = s.settings.work === 50 && s.settings.rest === 10;
    return clean(s);
  }
  // 값의 모양을 하나씩 확인한다. 숫자 칸에 글자가 있으면 끝나는 시각 계산이 멈추고, 이름표(id)나 색 칸의 글은 화면에 그대로 들어가기 때문이다.
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const okId = x => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);
  const okHm = x => typeof x === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(x);
  const okDay = x => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) && keyOf(new Date(+x.slice(0, 4), +x.slice(5, 7) - 1, +x.slice(8), 12)) === x;
  const num = (x, lo, hi) => { if (typeof x === 'string' && /^-?\d+(?:\.\d+)?$/.test(x)) x = +x; return typeof x === 'number' && x >= lo && x <= hi ? x : null; };
  const text = (x, n) => typeof x === 'string' ? x.slice(0, n) : typeof x === 'number' ? String(x) : '';
  const MAX = 8e15, EST = [1, 900], CNT = [0, 9999];
  const list = (a, ok, fix) => (Array.isArray(a) ? a : []).filter(x => isObj(x) && ok(x)).map(x => fix({ ...x }));
  const nums = (x, rules) => { for (const k in rules) if (x[k] != null) x[k] = num(x[k], ...rules[k]); return x; };
  const refs = (x, ...keys) => { for (const k of keys) if (x[k] != null && !okId(x[k])) x[k] = null; return x; };
  const weekdays = a => [...new Set((Array.isArray(a) ? a : []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))];
  function cleanRun(a) {
    if (!isObj(a) || !okId(a.id)) return null;
    a = nums(refs({ ...a }, 'taskId', 'subjectId'), { runFrom: [1, MAX], pausedAt: [1, MAX], restFrom: [1, MAX], endAt: [1, MAX], asked: [0, MAX], out: [0, MAX], base: [0, MAX], round: [1, 9999], roundMs: [-MAX, MAX] });
    a.roundMs = a.roundMs || 0; a.round = a.round || 1;
    const m = isObj(a.mode) ? a.mode : {}, min = num(m.min, 1, 600); a.mode = m.type === 'pomo' ? { type: 'pomo' } : m.type === 'exam' && min ? { type: 'exam', min } : { type: 'free' };
    if (a.away) a.away = (Array.isArray(a.away) ? a.away : []).filter(x => Array.isArray(x) && num(x[0], 1, MAX) && num(x[1], 1, MAX));
    if (a.back) a.back = isObj(a.back) && okDay(a.back.date) ? { date: a.back.date, o: num(a.back.o, -MAX, MAX) || 0 } : null;
    return a;
  }
  // 과목은 어디서나 이 순서로 보인다. 직접 만든 과목은 그 뒤에 만든 순서대로
  const ORDER = ['국어', '수학', '영어', '통합과학', '통합사회', '한국사'], rank = x => { const i = ORDER.indexOf(String(x.name).replace(/\s/g, '')); return i < 0 ? ORDER.length : i; };
  // 정해 둔 과목 색. 빨강, 주황, 노랑, 초록, 파랑, 보라. 전에 쓰던 색은 한 번만 바꾸고(tone), 그 뒤에 직접 고른 색은 그대로 둔다
  const TONE = [7, 1, 3, 5, 0, 6], toneOf = name => TONE[rank({ name })];
  const bySubjectOrder = l => l.map((x, i) => [x, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(x => x[0]);
  function clean(s) {
    const d = fresh(), g = s.settings, dg = d.settings, subject = (x, i) => { x.name = text(x.name, 40); const t = toneOf(x.name); if (!x.tone && t != null) x.color = t; x.tone = 1; x.color = Number.isInteger(x.color) && x.color >= 0 && x.color <= 7 ? x.color : t != null ? t : i % 8; return x; };
    let i = 0; s.subjects = list(s.subjects, x => okId(x.id) && text(x.name, 40).trim(), x => subject(x, i++)); if (!s.subjects.length) s.subjects = d.subjects; s.subjects = bySubjectOrder(s.subjects);
    if (s.gone) s.gone = list(s.gone, x => okId(x.id) && text(x.name, 40).trim(), x => subject(x, i++));
    for (const k of ['begin', 'bed']) if (!okHm(g[k])) g[k] = dg[k];
    const pick = (k, lo, hi) => { const v = num(g[k], lo, hi); g[k] = v == null ? dg[k] : Math.round(v); }; pick('startHour', 0, 12); pick('work', 5, 600); pick('rest', 0, 240);
    g.pomo = Array.isArray(g.pomo) && g.pomo.length === 2 && num(g.pomo[0], 1, 600) && num(g.pomo[1], 1, 240) ? [+g.pomo[0], +g.pomo[1]] : dg.pomo;
    if (!['auto', 'light', 'dark'].includes(g.theme)) g.theme = 'auto'; if (!/^[a-z]{1,12}$/.test(g.hue)) g.hue = dg.hue;
    if (g.metric && !METRIC[g.metric]) delete g.metric; if (g.mode && !(isObj(g.mode) && ['free', 'pomo'].includes(g.mode.type))) delete g.mode; if (g.fold && !isObj(g.fold)) delete g.fold;
    for (const k of ['exported', 'nagged']) if (g[k] && !okDay(g[k])) delete g[k];
    s.tasks = list(s.tasks, x => okId(x.id) && text(x.title, 1) && okDay(x.date), t => {
      t.title = text(t.title, 300); t.range = text(t.range, 300).trim(); if (!t.range) delete t.range; if (t.at && !okHm(t.at)) t.at = null; if (t.unit != null) t.unit = text(t.unit, 8); if (t.link != null) t.link = text(t.link, 2000);
      nums(refs(t, 'subjectId', 'rid'), { est: EST, amount: CNT, did: CNT, step: CNT, didMin: [0, 1e6], done: [1, MAX], moved: CNT, o: [-MAX, MAX] }); if (t.amount && !t.unit) t.unit = '개'; if (t.auto != null && !(t.est && (t.auto === 1 || t.auto === 2))) delete t.auto; // 1: 지난 기록으로 어림, 2: 처음이라 한 시간
      if (t.back) { const b = t.back; t.back = isObj(b) && okDay(b.date) ? { date: b.date, ...nums({ o: b.o, did: b.did, didMin: b.didMin }, { o: [-MAX, MAX], did: CNT, didMin: [0, 1e6] }), ...(b.run ? { run: cleanRun(b.run) } : {}) } : null; if (t.back) t.back.did = t.back.did || 0; }
      if (t.was) { t.was = Array.isArray(t.was) ? t.was.filter(okDay).slice(-14) : []; if (!t.was.length) delete t.was; }
      return t;
    });
    const runs = [];
    for (const x of list(s.sessions, x => num(x.s, 1, MAX) && num(x.e, 1, MAX) && +x.e > +x.s, x => x)) {
      nums(refs(x, 'taskId', 'subjectId'), { s: [1, MAX], e: [1, MAX], focus: [1, 3] }); if (!okId(x.id)) x.id = uid(); if (!okId(x.run)) x.run = x.id;
      // 재는 방식만 바꿔서 둘로 나뉜 기록은 하나로 잇는다
      const p = runs[runs.length - 1]; if (p && p.run === x.run && p.e === x.s && (p.taskId || null) === (x.taskId || null) && p.subjectId === x.subjectId) p.e = x.e; else runs.push(x);
    }
    s.sessions = runs;
    s.routines = list(s.routines, x => okId(x.id) && text(x.title, 1) && weekdays(x.days).length, x => { x.days = weekdays(x.days); x.title = text(x.title, 300); x.range = text(x.range, 300).trim(); if (!x.range) delete x.range; if (x.at && !okHm(x.at)) x.at = null; if (x.unit != null) x.unit = text(x.unit, 8); return nums(refs(x, 'subjectId'), { est: EST, amount: CNT }); });
    s.fixed = list(s.fixed, x => okId(x.id) && okHm(x.start) && okHm(x.end) && (okDay(x.date) || weekdays(x.days).length), x => { x.name = text(x.name, 40) || '일정'; x.days = weekdays(x.days); if (!okDay(x.date)) x.date = null; return x; });
    s.ddays = list(s.ddays, x => okId(x.id) && okDay(x.date), x => { x.name = text(x.name, 40) || 'D-day'; return x; });
    // 고정한 D-day가 없던 버전에서 왔으면 수능을 맨 위에 둔다
    if (!s.ddays.some(x => 'pin' in x)) { const x = s.ddays.find(x => /수능/.test(x.name)); if (x) x.pin = true; }
    s.mocks = list(s.mocks, x => okId(x.id) && okDay(x.date) && isObj(x.scores), m => {
      m.name = text(m.name, 40) || '모의고사'; m.kind = m.kind === 'own' ? 'own' : 'nat'; nums(m, { at: [0, MAX] }); const sc = {};
      for (const id in m.scores) if (okId(id) && isObj(m.scores[id])) { const v = nums({ ...m.scores[id] }, { raw: [0, 100], std: [0, 200], pct: [0, 100], grade: [1, 9], min: [0, 900] }); if (v.weak != null) v.weak = text(v.weak, 200); if (v.why) v.why = nums(isObj(v.why) ? Object.fromEntries(Object.entries(v.why).filter(([k]) => WHY.includes(k))) : {}, Object.fromEntries(WHY.map(k => [k, [0, 99]]))); for (const k in v) if (v[k] == null) delete v[k]; sc[id] = v; }
      m.scores = sc; return m;
    });
    s.goals = isObj(s.goals) ? Object.fromEntries(Object.entries(s.goals).filter(([k, v]) => okId(k) && num(v, 1, 9))) : {};
    s.days = isObj(s.days) ? Object.fromEntries(Object.entries(s.days).filter(([k, v]) => okDay(k) && isObj(v)).map(([k, v]) => { v = nums({ ...v }, { started: [1, MAX], base: [1, MAX] }); for (const f of ['say', 'memo']) { v[f] = text(v[f], 300); if (!v[f]) delete v[f]; } if (v.routines) v.routines = Array.isArray(v.routines) ? v.routines.filter(okId) : []; return [k, v]; })) : {};
    s.active = cleanRun(s.active);
    if (isObj(s.turn) && num(s.turn.at, 1, MAX)) s.turn = { at: +s.turn.at, dev: okId(s.turn.dev) ? s.turn.dev : '', name: text(s.turn.name, 10) }; else delete s.turn;
    if (s.link != null && !okId(s.link)) delete s.link;
    delete s.coach;
    return s;
  }

  /* ---------- 공부 기록 ---------- */
  // 지금 재고 있는 구간까지 포함한 전체 기록
  function live(state, now) {
    const a = state.active;
    if (!a || !a.runFrom || now <= a.runFrom) return state.sessions;
    return state.sessions.concat({ id: 'live', live: true, run: a.id, taskId: a.taskId, subjectId: a.subjectId, s: a.runFrom, e: now });
  }
  function clip(sessions, from, to) {
    const out = [];
    for (const x of sessions) {
      const s = Math.max(x.s, from), e = Math.min(x.e, to);
      if (e > s) out.push({ ...x, s, e });
    }
    return out.sort((a, b) => a.s - b.s);
  }
  const sum = list => list.reduce((t, x) => t + (x.e - x.s), 0) / MIN;
  function daySessions(state, key, now) {
    const h = state.settings.startHour;
    return clip(live(state, now), dayStart(key, h), dayStart(addDays(key, 1), h));
  }
  function bySubject(list) {
    const m = new Map();
    for (const x of list) m.set(x.subjectId, (m.get(x.subjectId) || 0) + (x.e - x.s) / MIN);
    return m;
  }
  // 한 번의 측정에서 [from, to] 구간을 들어낸다. 앱을 떠나 있던 시간을 뺄 때 쓴다.
  function cutOut(sessions, run, from, to) {
    const out = [];
    for (const x of sessions) {
      if (x.run !== run || x.e <= from || x.s >= to) { out.push(x); continue; }
      if (from - x.s >= 5000) out.push({ ...x, e: from });
      if (x.e - to >= 5000) out.push({ ...x, id: from - x.s >= 5000 ? uid() : x.id, s: to });
    }
    return out;
  }
  function spent(state, taskId, now) {
    let t = 0;
    for (const x of live(state, now)) if (x.taskId === taskId) t += x.e - x.s;
    return t / MIN;
  }
  function spentMap(state, now) {
    const m = new Map();
    for (const x of live(state, now)) if (x.taskId) m.set(x.taskId, (m.get(x.taskId) || 0) + (x.e - x.s) / MIN);
    return m;
  }

  /* ---------- 내 속도 ---------- */
  // 예상의 1/5도 안 되거나 4배를 넘으면, 빨랐던 게 아니라 타이머를 늦게 켰거나 안 끈 것으로 보고 뺀다.
  const fair = (est, real) => real >= est / 5 && real <= est * 4;
  // 과목별로 "예상보다 몇 배 걸리나". 최근 완료 12개, 기록이 적을 땐 1배 쪽으로 당긴다.
  function speeds(state, now) {
    const sp = spentMap(state, now), group = new Map();
    for (const t of state.tasks) {
      const real = sp.get(t.id) || 0;
      if (!t.done || !t.est || t.auto || real < 3 || real > t.est * 4) continue;
      if (!group.has(t.subjectId)) group.set(t.subjectId, []);
      group.get(t.subjectId).push({ est: t.est, real, at: t.done, amount: t.amount, unit: t.unit, low: !fair(t.est, real) });
    }
    const out = new Map();
    for (const [id, all] of group) {
      const low = all.filter(x => x.low).length, list = low >= 5 && low * 2 > all.length ? all : all.filter(x => !x.low); // 늘 그렇게 빨랐으면 깜빡한 게 아니라 원래 빠른 것
      if (!list.length) continue;
      const last = list.sort((a, b) => b.at - a.at).slice(0, 12);
      const E = last.reduce((t, x) => t + x.est, 0), R = last.reduce((t, x) => t + x.real, 0);
      const ratio = last.length < 3 ? 1 : Math.min(2.5, Math.max(0.25, (R + 45) / (E + 45)));
      const units = {};
      for (const x of last) if (x.amount) { const u = units[x.unit] || (units[x.unit] = { n: 0, min: 0 }); u.n += x.amount; u.min += x.real; }
      out.set(id, { ratio, raw: R / E, n: last.length, est: E, real: R, units });
    }
    return out;
  }
  const DEFAULT_EST = 30, FIRST_EST = 60;
  // 시간을 적지 않은 일은 같은 이름의 일에 지난번까지 보통 얼마나 걸렸는지로 어림한다(최근 5번의 가운데 값, 5분 단위)
  const bookName = title => { const a = squash(title || ''), b = a.replace(/(?:인강|강의|강좌)$/, ''); return b || a; }; // '신택스'와 '신택스 인강'은 같은 교재
  const bookKey = (sid, title) => (sid || '') + '|' + bookName(title);
  function typicals(state, now) {
    const sp = spentMap(state, now), m = new Map(), from = now - 90 * 24 * HOUR;
    for (const t of state.tasks) { const u = t.done > from ? sp.get(t.id) || 0 : 0; if (u < 5) continue; const k = bookKey(t.subjectId, t.title); if (!m.has(k)) m.set(k, []); m.get(k).push([t.done, u]); }
    for (const [k, l] of m) { const v = l.sort((a, b) => b[0] - a[0]).slice(0, 5).map(x => x[1]).sort((a, b) => a - b), n = v.length; m.set(k, Math.min(900, Math.max(5, Math.round((n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2) / 5) * 5))); }
    return { get: (sid, title) => m.get(bookKey(sid, title)) || null };
  }
  // 교재별로 실제로 공부한 시간. 범위가 달라도 한 교재로 모은다. from, to를 주면 그 사이만
  function byBook(state, now, from, to) {
    const T = new Map(state.tasks.map(t => [t.id, t])), m = new Map();
    for (const x of from == null ? live(state, now) : clip(live(state, now), from, to)) {
      const t = T.get(x.taskId); if (!t) continue; const k = bookKey(t.subjectId, t.title), v = m.get(k) || { key: k, subjectId: t.subjectId || null, title: t.title, min: 0, ids: new Set() };
      v.min += (x.e - x.s) / MIN; v.ids.add(t.id); m.set(k, v);
    }
    return [...m.values()].map(({ ids, ...v }) => ({ ...v, n: ids.size })).filter(v => v.min >= 1).sort((a, b) => b.min - a.min);
  }
  // need: 마지막으로 분량을 적은 뒤로 더 걸릴 시간, gone: 그 뒤로 흐른 시간
  function outlook(task, speed, used) {
    const total = (task.est || DEFAULT_EST) * (speed && !task.auto ? speed.ratio : 1);
    if (!(task.amount && task.did > 0)) return { need: total, gone: used, floor: 5 };
    const left = task.amount - task.did; if (left <= 0) return { need: 2, gone: 0, floor: 2 };
    // 속도는 마지막으로 분량을 적은 순간까지로 잰다. 그 뒤로 흐른 시간은 다음 분량을 하는 중이므로 남은 시간에서 뺀다.
    const per = total / task.amount, mark = Math.min(used, task.didMin == null ? used : task.didMin), k = task.est ? Math.max(1, task.amount * .1) : 0;
    let rate = per;
    if (mark >= 3) { rate = (mark + per * k) / (task.did + k); if (task.est) rate = Math.max(rate, per * .3); } // 재지 않고 한 몫이 섞이면 터무니없이 빨라 보인다
    return { need: rate * left, gone: used - mark, floor: 1 };
  }
  function remaining(task, speed, used) {
    if (task.done) return 0;
    const o = outlook(task, speed, used); return Math.max(o.need - o.gone, Math.min(o.floor, o.need));
  }
  // 예상보다 얼마나 더 하고 있나(분). 0보다 크면 끝나는 시각을 알 수 없는 상태다.
  function overrun(task, speed, used) { if (task.done) return 0; const o = outlook(task, speed, used); return Math.max(0, o.gone - o.need); }

  // 얼마나 했나(0~1, 예상을 넘기면 1보다 크다). 분량을 적는 일은 적은 만큼에서 시작해, 다음에 적을 만큼(step)까지만 시간으로 짐작한다.
  // 그래서 예상을 넘겨도 막대가 뒤로 가지 않는다.
  function progress(task, speed, used) {
    const o = outlook(task, speed, used); if (!(task.amount && task.did > 0)) return o.need ? used / o.need : 0;
    const left = task.amount - task.did; if (left <= 0) return 1;
    return (task.did + Math.min(Math.min(task.step || 1, left) * .9, o.gone / (o.need / left))) / task.amount;
  }
  // 남은 일을 둘로 나눌 때의 예상 시간과 분량. 둘의 남은 시간을 더하면 나누기 전과 같다.
  function halves(task, speed, used) {
    const ratio = speed && !task.auto ? speed.ratio : 1, o = outlook(task, speed, used), left = remaining(task, speed, used), did = task.did || 0, rest = task.amount ? task.amount - did : 0, five = x => Math.max(5, Math.round(x / ratio / 5) * 5);
    if (rest < 2) { const second = five(left / 2); return { first: Math.max(5, Math.round((used + left) / ratio - second)), second, n: 0, rest: 0 }; }
    // 적은 뒤로 이미 흐른 시간은 앞 절반에서 한 것이므로, 그만큼 앞 절반에 분량을 더 준다
    const unit = o.need / rest, n = Math.min(rest - 1, Math.max(1, Math.round((o.gone + left / 2) / unit))), second = five(Math.max(1, left - Math.max(1, unit * n - o.gone)));
    // 분량이 줄면 속도를 어림하는 방식도 조금 달라지므로, 남은 시간이 같아지는 예상 시간을 골라 넣는다
    const amount = did + n, want = Math.max(1, unit * n - o.gone), k = Math.max(1, amount * .1), mark = used - o.gone;
    const fit = x => { const est = Math.min(900, Math.max(5, Math.round(x))); return [est, Math.abs(remaining({ ...task, amount, est }, speed, used) - want)]; };
    const first = [did ? (task.est || DEFAULT_EST) * amount / task.amount : unit * n / ratio, (unit * (did + k) - mark) / k * amount / ratio].map(fit).sort((a, b) => a[1] - b[1])[0][0];
    return { first, second, n, rest: rest - n };
  }

  /* ---------- 쉬는 습관 ---------- */
  // 최근 14일 기록에서 보통 몇 분 하고 몇 분 쉬는지 배운다. 1시간 넘게 비운 건 밥이나 다른 일로 보고 쉰 시간에 넣지 않는다.
  let memo = { key: '', v: null };
  function habit(state, now) {
    const h = state.settings.startHour, today = dayKey(now, h), all = state.sessions, key = [today, h, all.length, all.length ? all[0].id + all[all.length - 1].id + all[all.length - 1].e : '', state.fixed.length].join('|');
    if (memo.key === key) return memo.v;
    let days = 0, work = 0, breaks = 0, rest = 0;
    for (let i = 1; i <= 14; i++) {
      const k = addDays(today, -i), l = clip(all, dayStart(k, h), dayStart(addDays(k, 1), h)); if (l.length < 2) continue;
      const busy = fixedOn(state, k); let n = 0, till = l[0].e, run = l[0].e - l[0].s;
      for (const x of l.slice(1)) {
        const gap = (x.s - till) / MIN;
        if (gap >= 1) { n++; breaks++; work += run / MIN; run = 0; if (gap <= 60 && !busy.some(b => b.s < x.s && b.e > till)) rest += gap; }
        run += Math.max(0, x.e - Math.max(x.s, till)); till = Math.max(till, x.e);
      }
      if (n) days++;
    }
    const v = days >= 3 && breaks >= 5 ? { work: Math.min(120, Math.max(15, Math.round(work / breaks))), rest: Math.round(rest / breaks), days } : null;
    memo = { key, v }; return v;
  }
  // 끝나는 시각에 넣을 쉬는 시간. '계산 안 함'이면 0
  function pace(state, now) {
    const st = state.settings, m = state.active ? state.active.mode : st.mode;
    if (m && m.type === 'pomo') return { work: st.pomo[0], rest: st.pomo[1], pomo: true }; // 뽀모도로는 타이머가 정한 대로 쉰다
    return (st.restAuto && st.rest && habit(state, now)) || { work: st.work, rest: st.rest };
  }

  /* ---------- 끝나는 시각 예측 ---------- */
  function fixedOn(state, key) {
    const h = state.settings.startHour, d = dowOf(key);
    return state.fixed.filter(f => f.date ? f.date === key : f.days.includes(d)).map(f => {
      const s = atMs(key, f.start, h); let e = atMs(key, f.end, h);
      if (e <= s) e += 24 * HOUR;
      return { id: f.id, name: f.name, s, e };
    }).sort((a, b) => a.s - b.s);
  }
  const byOrder = (a, b) => (a.o || 0) - (b.o || 0);
  // 화면에서 과목별로 묶어 보여 주므로, 끝나는 시각도 같은 순서로 계산한다. 과목 순서는 늘 같다.
  function groupsOn(state, key) {
    const m = new Map();
    for (const t of state.tasks.filter(t => t.date === key).sort(byOrder)) { const g = t.subjectId || ''; if (!m.has(g)) m.set(g, []); m.get(g).push(t); }
    const at = new Map((state.subjects || []).map((s, i) => [s.id, i])), pos = g => !g ? 1e4 : at.has(g) ? at.get(g) : 1e3;
    return new Map([...m].map((x, i) => [x, i]).sort((a, b) => pos(a[0][0]) - pos(b[0][0]) || a[1] - b[1]).map(x => x[0]));
  }
  const tasksOn = (state, key) => [].concat(...groupsOn(state, key).values());

  function forecast(state, key, now, opt) {
    opt = opt || {};
    const st = state.settings, h = st.startHour, today = dayKey(now, h);
    const skip = opt.skip || new Set();
    const act = key === today ? state.active : null;
    const sp = spentMap(state, now), spd = opt.speeds || speeds(state, now);
    let queue = tasksOn(state, key).filter(t => !t.done && !skip.has(t.id))
      .map(t => ({ id: t.id, subjectId: t.subjectId, at: t.at ? atMs(key, t.at, h) : 0, pin: !!t.at, left: remaining(t, spd.get(t.subjectId), sp.get(t.id) || 0) * MIN || 0 }));
    if (act && act.taskId) {
      const i = queue.findIndex(q => q.id === act.taskId);
      if (i >= 0) { const [q] = queue.splice(i, 1); q.at = 0; q.first = true; if (act.mode && act.mode.type === 'exam') q.pin = true; queue = [q, ...queue.filter(x => x.subjectId === q.subjectId), ...queue.filter(x => x.subjectId !== q.subjectId)]; } // 화면에서도 재고 있는 과목이 맨 위로 온다
    }
    const from = key === today ? 0 : atMs(key, st.begin, h); let t = from ? queue.reduce((m, q) => q.at ? Math.min(m, q.at) : m, from) : now;
    const running = !!(act && act.runFrom), { work: W, rest: R, pomo } = opt.pace || pace(state, now);
    if (act && act.restFrom && !running && pomo) t = Math.max(t, act.restFrom + R * MIN); // 지금은 쉬는 시간
    // 지금 측정 중이면 이미 시작된 고정 일정은 무시한다(실제로 공부하고 있으므로).
    const blocks = fixedOn(state, key).filter(b => b.e > t && !(running && b.s <= t));
    const segs = [], work = queue.reduce((x, q) => x + q.left, 0) / MIN;
    let streak = 0, begun = null;
    if (act && R) streak = Math.min((pomo && !act.restFrom ? act.roundMs || 0 : 0) + (running ? now - act.runFrom : 0), W * MIN - 1);
    const jump = () => { for (const b of blocks) if (t >= b.s && t < b.e) { t = b.e; streak = 0; } };
    for (let guard = 0; queue.length && guard < 20000; guard++) {
      jump();
      let i = queue[0].first ? 0 : queue.findIndex(q => q.at && q.at <= t);
      if (i < 0 && t < from && queue.some(q => !q.at)) { t = queue.reduce((m, q) => q.at > t ? Math.min(m, q.at) : m, from); streak = 0; continue; }
      if (i < 0) i = queue.findIndex(q => !q.at);
      if (i < 0) { queue.sort((a, b) => a.at - b.at); t = Math.max(t, queue[0].at); streak = 0; continue; }
      const q = queue[i];
      let len = q.left;
      // 시각을 정해 둔 일(모의고사, 인강)은 쉬지 않고 이어서 한다.
      if (R && W && !q.pin) len = Math.min(len, Math.max(0, W * MIN - streak));
      const next = blocks.find(b => b.s > t);
      if (next) len = Math.min(len, next.s - t);
      // 시각이 정해진 일이 다가오면 거기서 끊는다.
      if (!q.at && !q.first) { const due = queue.filter(x => x.at > t).reduce((m, x) => Math.min(m, x.at), Infinity); len = Math.min(len, due - t); }
      if (len > 0) {
        if (begun === null) begun = t;
        const last = segs[segs.length - 1];
        if (last && last.id === q.id && last.e === t) last.e = t + len;
        else segs.push({ id: q.id, subjectId: q.subjectId, s: t, e: t + len });
        t += len; q.left -= len; streak += len;
      }
      if (q.left <= 1) queue.splice(i, 1);
      if (R && W && streak >= W * MIN - 1 && queue.length) {
        // 쉬는 시간도 다음에 시각이 정해진 일을 미루지 않는 만큼만
        const gap = Math.max(0, Math.min(R * MIN, queue.reduce((m, x) => x.at ? Math.min(m, x.at) : m, Infinity) - t));
        t += gap; if (gap || queue[0].first) streak = 0;
      }
    }
    const end = segs.length ? segs[segs.length - 1].e : t;
    let bed = atMs(key, st.bed, h);
    const start = dayStart(key, h);
    // 공부를 시작하는 시각보다 이른 취침은 그날 새벽이 아니라 다음 날 새벽이다(하루가 자정에 바뀌게 해 둔 경우).
    const [bh] = st.bed.split(':').map(Number), [gh] = st.begin.split(':').map(Number);
    if (bed <= start || (gh >= h && bh < 12 && bed <= atMs(key, st.begin, h))) bed += 24 * HOUR;
    return { end, segs, work, bed, over: (end - bed) / MIN, empty: !segs.length, blocks: fixedOn(state, key), begun };
  }
  // 취침 전에 끝나도록 뒤로 넘길 후보. '필수' 표시와 지금 하는 일은 건드리지 않는다.
  function trim(state, key, now) {
    const act = state.active && state.active.taskId, skip = new Set(), spd = speeds(state, now);
    let f = forecast(state, key, now, { speeds: spd });
    const pool = tasksOn(state, key).filter(t => !t.done && !t.must && t.id !== act).reverse();
    for (const t of pool) {
      if (f.over <= 0) break;
      skip.add(t.id); f = forecast(state, key, now, { skip, speeds: spd });
    }
    // 앞에서 뺀 것 중 다시 넣어도 되는 건 되살린다.
    for (const id of [...skip].reverse()) {
      if (skip.size < 2) break;
      skip.delete(id); const g = forecast(state, key, now, { skip, speeds: spd });
      if (g.over <= 0) f = g; else skip.add(id);
    }
    return { ids: [...skip], end: f.end, over: f.over, empty: f.empty };
  }

  /* ---------- 평소의 나 ---------- */
  function usual(state, now) {
    const h = state.settings.startHour, today = dayKey(now, h), into = now - dayStart(today, h);
    let n = 0, part = 0, full = 0;
    for (let i = 1; i <= 14; i++) {
      const k = addDays(today, -i), s = dayStart(k, h), list = daySessions(state, k, now), all = sum(list);
      if (all < 10) continue;
      n++; full += all; part += sum(clip(list, s, s + into));
    }
    return n < 3 ? null : { days: n, sofar: part / n, full: full / n };
  }
  // 10분 칸 144개. 각 칸을 가장 오래 차지한 과목으로 칠한다.
  function cells(state, key, now) {
    const start = dayStart(key, state.settings.startHour), out = [];
    const list = daySessions(state, key, now);
    for (let i = 0; i < 144; i++) {
      const got = clip(list, start + i * 10 * MIN, start + (i + 1) * 10 * MIN), m = bySubject(got);
      let best = null, max = 0;
      for (const [id, v] of m) if (v > max) { max = v; best = id; }
      out.push(best && sum(got) >= 2 ? { id: best, min: sum(got) } : null);
    }
    return out;
  }

  /* ---------- 모의고사 ---------- */
  const WHY = ['개념 부족', '조건 놓침', '계산 실수', '시간 부족', '선지 헷갈림'];
  // 절대평가 과목은 원점수로 등급이 정해진다(영어 90점부터 10점씩, 한국사 40점부터 5점씩).
  const ABS = { 영어: [90, 10], 한국사: [40, 5] };
  const fullOf = name => /한국사|사회|과학|물리|화학|생명|지구|윤리|지리|역사|정치|경제|문화|탐구|일본어|중국어|한문/.test(name) ? 50 : 100;
  const absCut = (name, g) => ABS[name] && g >= 1 && g <= 8 ? ABS[name][0] - ABS[name][1] * (g - 1) : null;
  function absGrade(name, raw) { if (!ABS[name] || raw == null) return null; for (let g = 1; g <= 8; g++) if (raw >= absCut(name, g)) return g; return 9; }
  // 상대평가 등급의 백분위 경계. 상위 4, 11, 23, 40, 60, 77, 89, 96%까지라서 동점자 때문에 1쯤 달라질 수 있다.
  const PCT = [null, 96, 89, 77, 60, 40, 23, 11, 4];
  const METRIC = { raw: '원점수', std: '표준점수', pct: '백분위', grade: '등급' };
  const mocksBy = state => [...state.mocks].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.at || 0) - (b.at || 0));
  function series(state, sid, metric) {
    return mocksBy(state).filter(m => m.scores[sid] && m.scores[sid][metric] != null).map(m => ({ id: m.id, date: m.date, name: m.name, kind: m.kind, v: m.scores[sid][metric], s: m.scores[sid] }));
  }
  // 앞 시험 다음 날부터 그 시험 전날까지, 그 과목을 하루 평균 몇 분 공부했나
  function studyBefore(state, sid, list, now) {
    const h = state.settings.startHour, all = live(state, now), first = all.length ? Math.min(...all.map(x => x.s)) : Infinity;
    return list.map((p, i) => {
      if (!i || list[i - 1].date >= p.date) return null;
      const from = dayStart(addDays(list[i - 1].date, 1), h), to = dayStart(p.date, h), days = Math.round((to - from) / (24 * HOUR));
      if (days < 1 || first >= to || first > from + 3 * 24 * HOUR) return null; // 앱을 쓰기 전 구간은 모른다
      return sum(clip(all.filter(x => x.subjectId === sid), from, to)) / days;
    });
  }
  const betterUp = metric => metric !== 'grade';
  // 최근 3번과 그 앞을 견준다. 같은 종류의 시험끼리만.
  function trend(list, metric) {
    if (list.length < 2) return null;
    const last = list[list.length - 1], same = list.filter(x => x.kind === last.kind), up = betterUp(metric) ? 1 : -1;
    if (same.length >= 5) { const a = same.slice(-3), b = same.slice(0, -3).slice(-3), m = x => x.reduce((t, y) => t + y.v, 0) / x.length; return { n: 3, prev: m(b), cur: m(a), gain: (m(a) - m(b)) * up }; }
    if (same.length < 2) return null;
    const p = same[same.length - 2]; return { n: 1, prev: p.v, cur: last.v, gain: (last.v - p.v) * up };
  }
  function whys(state, sid, n) {
    const out = {}; let all = 0;
    for (const m of mocksBy(state).filter(m => m.scores[sid] && m.scores[sid].why).slice(-(n || 3))) for (const k in m.scores[sid].why) { out[k] = (out[k] || 0) + m.scores[sid].why[k]; all += m.scores[sid].why[k]; }
    return { all, list: Object.entries(out).filter(x => x[1]).sort((a, b) => b[1] - a[1]) };
  }
  const scoreText = v => [v.raw != null && v.raw + '점', v.std != null && '표준 ' + v.std, v.pct != null && '백분위 ' + v.pct, v.grade != null && v.grade + '등급'].filter(Boolean).join(', ');
  const whyText = v => Object.entries(v.why || {}).filter(x => x[1]).map(([k, n]) => `${k} ${n}`).join(', ');

  /* ---------- AI 답변·빠른 입력 해석 ---------- */
  const UNIT = '문항|문제|편|쪽|페이지|지문|작품|단어|개|강|세트|회';
  function readDuration(s) {
    s = s.trim().replace(/^(\S.*?)\s*[(（][^)）]*[)）]$/, '$1').replace(/^약\s*/, '').replace(/\s*(정도|소요|예정)$/, '');
    let m;
    if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(?:시간|h|hr|hours?)\s*(?:(\d+)\s*(?:분|m|min)?|(반))?$/i))) return Math.round(+m[1] * 60) + (m[3] ? 30 : +(m[2] || 0));
    if ((m = s.match(/^(\d+)\s*(?:분|m|min|minutes?)$/i))) return +m[1];
    // '50~60분', '1~2시간'은 가운데 값으로
    if ((m = s.match(/^(\d[^~–—\-]*?)\s*[~–—\-]\s*(\d[^~–—\-]*)$/))) {
      const b = readDuration(m[2]), a = /^\d+(?:\.\d+)?$/.test(m[1]) && b ? +m[1] * (/분|m/i.test(m[2]) ? 1 : 60) : readDuration(m[1]);
      return a && b && a <= b ? Math.max(1, Math.round((a + b) / 10) * 5) : null;
    }
    return null;
  }
  const LEN = '(?:\\d+(?:\\.\\d+)?\\s*시간(?:\\s*\\d+\\s*분|\\s*반)?|\\d+\\s*분)';
  // '50~60분', '50-60분', '30분 - 1시간'. 단위 없는 숫자 뒤에 띄어 쓴 줄표는 구분선이다('Day 12 - 20분').
  const SPAN = '(?:\\d+(?:\\.\\d+)?(?:\\s*~\\s*|[–—\\-])|' + LEN + '\\s*[~–—\\-]\\s*)' + LEN;
  const NTH = /(?:day|unit|lesson|part|chapter|ch|week|level|lv|no|vol|유닛|챕터|단원)\.?\s*$/i;
  // 범위로 보기엔 앞 숫자가 너무 작거나('비문학 2 ~ 30분') 차례를 나타내는 숫자면('Day 12~20분') 뒤쪽만 걸리는 시간이다.
  function readSpan(s, before) {
    const m = s.match(/^(\d+(?:\.\d+)?)\s*[~–—\-]\s*(.+)$/), b = m && readDuration(m[2]);
    if (m && (NTH.test(before) || +m[1] * (/시간/.test(m[2]) ? 60 : 1) < b / 4)) return null;
    return readDuration(s);
  }
  // '8~16시' → '8시~16시'
  const fullClock = s => s.replace(/(^|[^\d:./\-~])(\d{1,2})\s*([~–—\-])\s*(\d{1,2}\s*시(?!간))/g, '$1$2시$3$4');
  const CLOCK = '(?:(오전|오후|새벽|아침|저녁|밤)\\s*)?(\\d{1,2})\\s*(?::\\s*(\\d{2})|시(?!간)\\s*(?:(\\d{1,2})\\s*분|(반))?)';
  function clockFrom(half, h, m) {
    h = +h; m = +(m || 0);
    if (h > 24 || m > 59) return null;
    if (/오후|저녁/.test(half || '') && h < 12) h += 12;
    if (half === '밤' && h >= 6 && h < 12) h += 12;
    if ((half === '오전' || half === '새벽' || half === '밤') && h === 12) h = 0;
    return pad(h % 24) + ':' + pad(m);
  }
  function readRange(s) {
    const m = fullClock(s).match(new RegExp('^' + CLOCK + '\\s*(?:(?:부터\\s*[~\\-–—]?|[~\\-–—])\\s*' + CLOCK + '|부터)?\\s*(?:까지)?$'));
    if (!m) return null;
    const start = clockFrom(m[1], m[2], m[3] || m[4] || (m[5] ? 30 : 0));
    if (!start) return null;
    let end = null, est = null;
    if (m[7]) {
      const em = m[8] || m[9] || (m[10] ? 30 : 0), a = start.split(':'), gap = x => { const b = x.split(':'), g = (b[0] * 60 + +b[1]) - (a[0] * 60 + +a[1]); return g <= 0 ? g + 1440 : g; };
      end = clockFrom(m[6], m[7], em);
      // '오전 11시~1시'처럼 끝에 오전·오후가 없으면 시작 뒤로 더 가까운 쪽이다.
      if (end && !m[6] && +m[7] <= 12) { const alt = pad((+end.slice(0, 2) + 12) % 24) + end.slice(2); if (gap(alt) < gap(end)) end = alt; }
      if (end) est = gap(end);
    }
    return { start, end, est };
  }
  function validDate(y, m, d) { const t = new Date(y, m - 1, d); return t.getMonth() === m - 1 && t.getDate() === d ? keyOf(t) : null; }
  function readDate(s, today) {
    s = s.trim();
    let m = s.match(/^(이번|다음|다다음)\s*주\s*([월화수목금토일])(?:요일)?$/);
    if (m) return addDays(addDays(today, -((dowOf(today) + 6) % 7)), (DOW.indexOf(m[2]) + 6) % 7 + 7 * ['이번', '다음', '다다음'].indexOf(m[1])); // 한 주는 월요일부터
    s = s.replace(/\s*[\(（\[]?\s*[월화수목금토일](?:요일)?\s*[\)）\]]\s*$/, '').replace(/\s+[월화수목금토일]요일$/, '').replace(/([\d일.])\s+[월화수목금토일]$/, '$1').replace(/^[월화수목금토일](?:요일)?\s+(?=\d)/, '').trim();
    if ((m = s.match(/^(\d{2})([-.\/])(\d{1,2})\2(\d{1,2})\.?$/)) && Math.abs(+m[1] - +today.slice(2, 4)) <= 1) return validDate(2000 + +m[1], +m[3], +m[4]);
    if ((m = s.match(/^(이번|다음|다다음)\s*주말$/))) { const w = dowOf(today), sat = m[1] === '이번' && w === 0 ? today : addDays(today, (6 - w) % 7 - (w === 0 ? 1 : 0) + 7 * ['이번', '다음', '다다음'].indexOf(m[1])); return sat; }
    if ((m = s.match(/^(?:(\d{1,2})(일|주)|일주일)\s*(?:뒤|후)$/))) return addDays(today, m[1] ? +m[1] * (m[2] === '주' ? 7 : 1) : 7);
    if (/^내일\s+모레$/.test(s)) s = '모레';
    const rel = { 오늘: 0, 내일: 1, 모레: 2, 내일모레: 2, 글피: 3 };
    if (s in rel) return addDays(today, rel[s]);
    if ((m = s.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?\.?$/))) return validDate(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})\s*월\s*(\d{1,2})\s*일$/)) || (m = s.match(/^(\d{1,2})[/.](\d{1,2})\.?$/)) || (m = s.match(/^(\d{2})-(\d{2})$/))) {
      const y = +today.slice(0, 4), k = validDate(y, +m[1], +m[2]);
      if (!k) return validDate(y + 1, +m[1], +m[2]);
      const gap = diffDays(today, k);
      if (gap < -180) return validDate(y + 1, +m[1], +m[2]);
      if (gap > 200) return validDate(y - 1, +m[1], +m[2]) || k;
      return k;
    }
    if ((m = s.match(/^([월화수목금토일])요일$/))) return addDays(today, (DOW.indexOf(m[1]) - dowOf(today) + 7) % 7);
    return null;
  }
  // '12/28~1/3', '2026-12-28 ~ 30'. 두 날짜 사이의 모든 날
  function readDates(s, today) {
    const m = s.trim().match(/^(.+?\d.*?|오늘|내일)\s*(?:[~–—〜]|부터)\s*(.+?)(?:\s*까지)?$/) || s.trim().match(/^(\d{1,2}\/\d{1,2})\s*-\s*(\d{1,2}\/\d{1,2})$/); if (!m || /\d:\d|시|분/.test(s)) return null;
    const a = readDate(m[1], today); if (!a) return null; let b = readDate(m[2], today); const d = m[2].match(/^(\d{1,2})일?$/);
    if (!b && d) b = validDate(+a.slice(0, 4), +a.slice(5, 7), +d[1]); if (!b) return null; const n = diffDays(a, b); return n >= 0 && n <= 92 ? Array.from({ length: n + 1 }, (_, i) => addDays(a, i)) : null;
  }
  function readDays(s) {
    s = s.replace(/[(（][^)）]*[)）]/g, '').replace(/\s|매주|마다|요일|,|·|\//g, '');
    const r = s.match(/^([월화수목금토일])[~–—\-]([월화수목금토일])$/); if (r) { const a = (DOW.indexOf(r[1]) + 6) % 7, b = (DOW.indexOf(r[2]) + 6) % 7; if (a < b) return Array.from({ length: b - a + 1 }, (_, i) => (a + i + 1) % 7).sort(); }
    if (s === '매일' || s === '날') return [0, 1, 2, 3, 4, 5, 6];
    if (s === '평일') return [1, 2, 3, 4, 5];
    if (s === '주말') return [0, 6];
    if (/^[월화수목금토일]{1,7}$/.test(s)) return [...new Set([...s].map(c => DOW.indexOf(c)))].sort();
    return null;
  }
  const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\ufe0f\u200d\u20e3]/gu;
  const OFF = /아침|점심|저녁|야식|간식|식사|휴식|쉬는|쉬기|이동|취침|수면|낮잠|기상|세면|씻기|샤워|자유/g, OFFX = /밥|먹기|먹고|시간|준비|짧은|긴|충분한|충분히|및|또는|겸|후|와|과|[\s·,/+&()\-–]/g;
  // '점심 식사 및 휴식'처럼 공부가 아닌 말로만 이루어져 있는지
  const isOff = s => { s = String(s || '').replace(EMOJI, ''); const a = s.replace(OFF, ''); return a !== s && !a.replace(OFFX, ''); };
  const isRest = s => isOff(s) && /휴식|쉬/.test(s) && !/식사|점심|저녁|아침|밥/.test(s);
  // AI가 계획 대신 되물은 말
  const isAsk = s => { s = s.replace(/[*_`"'”’)\s]+$/g, ''); return /[?？]$/.test(s) || (/는지|은지|인지|몇|어떤|어느|무엇|뭐|얼마/.test(s) && /(?:알려|말해|적어|골라|답해|정해)\s*(?:줘|주세요|줄래|주시면|달라|주라)[^가-힣]*$/.test(s)); };
  // 다른 일로 잡혀 있는 시간. 시각이 있을 때만 '공부 못 하는 시간'으로 본다.
  const BUSY = /학교|등교|하교|등하교|학원|수업|알바|아르바이트|약속|병원|치과|외출|모임|통학|봉사|동아리|행사|교회|성당|예배|미사|운동|헬스|산책|영화|생일|가족|친구|정규|방과후|보충/g;
  const isBusy = s => { s = String(s || '').replace(EMOJI, ''); const a = s.replace(BUSY, ''); return a !== s && !a.replace(OFF, '').replace(OFFX, ''); };
  // 확인만 구하는 말. 계획은 이미 다 적혀 있다.
  const isCheck = s => !/몇|어떤|무슨|어느|뭐|무엇|언제|어디|얼마|누구/.test(s);
  const STAR = /[⭐🌟★]/u;
  const isMust = s => { const w = s.replace(/[⭐🌟★]/gu, '').replace(/[✅☑✔✓]/gu, 'o').replace(EMOJI, '').replace(/[\s.]/g, ''); return (STAR.test(s) && /^(?:|꼭|필수|중요|최우선)$/.test(w)) || /^(?:꼭|필수|중요|최우선|상|높음|must|o+|○|◯|●|◎|y|yes|예|네|!+)$/i.test(w); };
  const isNo = s => /^(?:x|×|✕|✖|✗|❌|⬜|☐|□|☆|선택(?:\s*사항)?|아니[오요]|아님|no|n|false|보통|일반|여유|낮음|중|하|없음|해당\s*없음|n\/a)\ufe0f?$/iu.test(s.trim());
  function readAmount(title) {
    const kinds = title.split(/[,+，]|\s및\s/).map(x => (x.match(new RegExp('\\d\\s*(지문|세트|작품|문항|문제|편)')) || [])[1]).filter(Boolean); if (new Set(kinds).size > 1) return {}; // 서로 다른 걸 묶은 일
    for (const m of title.matchAll(new RegExp('(\\d{1,4})\\s*(' + UNIT + ')(?![가-힣]*차)(?!년|월|념|국)', 'g'))) {
      if (+m[1] < 2 || /\d+\s*(?:[가-힣]{1,2}\s*)?[~\-]\s*$/.test(title.slice(0, m.index))) continue;
      // '12강', '실모 3회'는 몇 개가 아니라 몇 번째인지를 뜻한다
      if (m[2] === '강' && !/^\s*(?:분량|치|씩)/.test(title.slice(m.index + m[0].length))) continue;
      if (m[2] === '회' && /모의고사|실모|봉투|학평|모평/.test(title)) continue;
      return { amount: +m[1], unit: m[2] === '페이지' ? '쪽' : m[2] === '문제' ? '문항' : m[2] };
    }
    return {};
  }
  const squash = s => s.replace(/\s/g, '').toLowerCase();
  // 과목 이름 맞추기. '수Ⅰ', '미적분' 처럼 자주 쓰는 다른 이름도 받아 준다.
  const ALIAS = { 수학: ['수1', '수2', '수ⅰ', '수ⅱ', '수i', '수ii', '미적분', '기하', '확통', '확률과통계', '대수'], 국어: ['문학', '독서', '비문학', '화작', '언매', '문법', '고전시가'], 영어: ['영단어', '영독'], 통합사회: ['통사', '사회', '사탐', '사회탐구'], 통합과학: ['통과', '과학', '과탐', '과학탐구'] };
  function matchSubject(name, subjects) {
    const q = squash(name); if (!q) return null;
    let hit = subjects.find(s => squash(s.name) === q);
    if (hit) return hit;
    for (const s of subjects) if ((ALIAS[s.name] || []).includes(q)) return s;
    return null;
  }

  // 과목 목록에 없어도 과목 이름인 것이 분명한 말
  const COURSE = /^(?:(?:물리|화학|생명|지구)(?:과학|학)?[12ⅰⅱ]?|한국사|세계사|동아시아사|일본어|중국어|한문|정보|경제|생활과윤리|생윤|윤리와사상|윤사|사회문화|사문|정치와법|정법|한국지리|세계지리|논술|제2외국어)$/;
  // 할 일이 아니라 AI가 덧붙인 말
  const TALK = /(?:세요|십시오|니다|해요|돼요|예요|에요|어요|아요|여요|네요|지요|죠|시다|하자|보자|거야|좋아|말자|해라|마라)[.!~…\s]*$/;
  const EVERY = /\d+\s*(?:분|시간)\s*마다|\d+\s*분\s*(?:공부|집중)\D{0,8}\d+\s*분\s*(?:쉬|휴식)/;

  // "수학 기출 20문항 50분 내일 필수" 한 줄 → 할 일
  function quick(text, ctx) {
    let s = ' ' + fullClock(text.replace(EMOJI, ' ').replace(/★/g, ' ').replace(/^\s*\d{1,2}\s*교시(?=[\s(:：])/, ' ')).trim() + ' ';
    s = s.replace(/(\s)(한|두|세|네)\s*시간/g, (m, a, b) => a + (' 한두세네'.indexOf(b)) + '시간').replace(/((?:day|unit|lesson|week)\s*\d+)\s*[-–—]\s*(?=\d+\s*(?:분|시간))/gi, '$1 ')
      .replace(new RegExp('([가-힣a-z)\\]])[-–—](?=' + LEN + '\\s)', 'gi'), (m, a, i, all) => /(?:분|시간|반)$/.test(all.slice(0, i + 1)) ? m : a + ' ')
      .replace(/(\d+)\s*분\s*(?:씩\s*(\d+)\s*(회|번|세트)|[x×*]\s*(\d+))(?=\s)/i, (m, a, b, u, c) => a * (b || c) <= 900 ? `${b || c}${u || '번'} ${a * (b || c)}분` : m);
    const out = { date: null, est: null, at: null, must: STAR.test(text), subject: null }; if (out.must) out.star = true;
    const url = s.match(/https?:\/\/[^\s<>"']+/); if (url) { out.link = url[0].replace(/[),.]+$/, ''); s = s.replace(url[0], ' '); }
    const take = (re, fn) => { const m = s.match(re); if (!m) return; const r = fn(m); if (r === false) return; s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); };
    // 오후 2시에 '7시 수학'이라고 적으면 저녁 7시다
    const late = (m, at) => { if (!ctx.now || m[1] || m[3] || +m[2] < 1 || +m[2] > 11 || (out.date && out.date !== ctx.today)) return at; const h = ctx.startHour || 0, pm = pad(+at.slice(0, 2) + 12) + at.slice(3 - 1); return atMs(ctx.today, at, h) < ctx.now && atMs(ctx.today, pm, h) > ctx.now ? pm : at; };
    take(/\s\(?(꼭|필수|!!)\)?(?=\s)/u, () => { out.must = true; out.star = false; });
    take(/[\s(]((?:이번|다다음|다음)\s*주\s*(?:[월화수목금토일]요일|[월화수목금토](?=\s|까지|에)|말)|\d{1,2}(?:일|주)\s*(?:뒤|후)|일주일\s*(?:뒤|후)|오늘|내일\s*모레|내일|모레|글피|[월화수목금토일]요일|(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}월\s*\d{1,2}일|\d{1,2}\/\d{1,2}(?!\s*(?:지점|정도|쯤|분량|만큼|등분|씩|이상|이하|완료|회독|진도|범위)))(?:\s*[(（]\s*[월화수목금토일](?:요일)?\s*[)）]|\s+[월화수목금토일]요일)?)(?:까지|에)?[)]?(?=\s)/, m => { const d = readDate(m[1], ctx.today); if (!d) return false; out.date = d; });
    take(new RegExp('[\\s(]' + CLOCK + '\\s*(?:부터\\s*[~\\-–—]?|[~\\-–—])\\s*' + CLOCK + '(?:\\s*까지)?[)\\]]?(?=\\s|[:：,](?:\\s|$))'), m => { const r = readRange(m[0].replace(/[()\]]/g, '').trim()); if (!r) return false; out.at = late(m, r.start); out.est = r.est; });
    if (!out.at) take(new RegExp('[\\s(]' + CLOCK + '(?!\\s*(?:이전|전|까지))(?:에|부터)?[)]?(?=\\s|[:：,](?:\\s|$))'), m => { const r = readRange(m[0].replace(/[()]|에\s*$|부터\s*$/g, '').trim()); if (!r) return false; out.at = late(m, r.start); });
    const span = m => { const d = readSpan(m[1], s.slice(0, m.index)); if (!d) return false; if (!out.est || d < out.est) out.est = d; };
    if (!out.est) { take(new RegExp('[\\s(\\[]약?\\s*(' + SPAN + ')(?:\\s*(?:정도|동안|이상|이내|안에|내외|가량|쯤|만))?[)\\]]?(?=\\s)'), span); if (!out.est) take(new RegExp('[\\s(\\[]약?\\s*(' + LEN + ')(?:\\s*(?:정도|동안|이상|이내|안에|내외|가량|쯤|만))?[)\\]]?(?=\\s)'), span); }
    // '09:00~09:50 고전시가 분석 50분'처럼 시각과 걸리는 시간을 둘 다 적은 경우, 제목에 시간이 남지 않게 한다.
    else take(new RegExp('[\\s(\\[]약?\\s*(' + LEN + ')(?:\\s*(?:정도|동안|소요))?[)\\]]?\\s*$'), span);
    s = s.replace(/\(\s*\)|\[\s*\]/g, ' ').replace(/\s+/g, ' ').trim().trim();
    const tidy = x => x.replace(/^[-–—~:,→/·+\s]+|[-–—~:,→/·+\s]+$/g, '').replace(/^\(([^()]*)\)$/, '$1').trim();
    s = tidy(s);
    const m = s.match(/^\[?([^\s:：\]]{1,10})\]?\s*[:：\]]?\s*(.*)$/);
    if (m) {
      const hit = matchSubject(m[1], ctx.subjects);
      if (hit) { out.subject = hit.name; if (m[2] && squash(hit.name) === squash(m[1])) s = m[2]; }
      else if (/^\[?[^\s:：\]]{1,10}\]?\s*[:：\]]/.test(s) && m[2] && !/^\d/.test(m[1])) { out.subject = m[1]; s = m[2]; }
      else for (const x of ctx.subjects) if (s.includes(x.name)) { out.subject = x.name; break; }
      if (!out.subject) for (const x of ctx.subjects) if ((ALIAS[x.name] || []).some(a => a.length > 1 && squash(s).includes(a))) { out.subject = x.name; break; }
    }
    s = tidy(s) || s; if (!s && out.link) s = out.link.replace(/^https?:\/\/(?:www\.)?/, '').split('/')[0]; out.title = s;
    return Object.assign(out, readAmount(s));
  }

  function parsePlan(text, ctx) {
    const res = { tasks: [], routines: [], ddays: [], fixed: [], mocks: [], skipped: [], asks: [] };
    text = String(text || '').replace(/\r/g, '').replace(/[\u200b\ufeff]/g, '').replace(/[｜│┃¦ǀ︱]/g, '|');
    const push = (t, days) => {
      t.title = (t.title || '').replace(/\*\*|__|`/g, '').replace(EMOJI, '').replace(/\s+/g, ' ').trim();
      if (!t.title) return false;
      // 식사·휴식은 할 일이 아니다. 시각이 있으면 '공부 못 하는 시간'으로 넣고, 없으면 버린다.
      if (isOff(t.title) || (t.subject && isOff(t.subject))) {
        if (!t.at || !t.est || (isRest(t.title) && t.est <= 30)) return false; // 쉬는 시간은 앱이 알아서 넣는다
        const [h, m] = t.at.split(':').map(Number), e = h * 60 + m + t.est, x = { start: t.at, end: pad(Math.floor(e / 60) % 24) + ':' + pad(e % 60), name: t.title };
        res.fixed.push(days ? { days, ...x } : { days: [], date: t.date || ctx.today, ...x }); return true;
      }
      if (isBusy(t.title) && t.at && t.est) {
        const [h, m] = t.at.split(':').map(Number), e = h * 60 + m + t.est, x = { start: t.at, end: pad(Math.floor(e / 60) % 24) + ':' + pad(e % 60), name: (t.subject && !t.title.includes(t.subject) && !isBusy(t.subject) ? t.subject + ' ' : '') + t.title };
        res.fixed.push(days ? { days, ...x } : { days: [], date: t.date || ctx.today, ...x }); return true;
      }
      if (t.title.length > 200) t.title = t.title.slice(0, 200);
      if (t.est && (t.est < 1 || t.est > 900)) t.est = null;
      if (!t.amount) Object.assign(t, readAmount(t.title));
      if (days) res.routines.push({ days, subject: t.subject || null, title: t.title, est: t.est || null, at: t.at || null, must: !!t.must, amount: t.amount, unit: t.unit });
      else res.tasks.push({ date: t.date || ctx.base || ctx.today, subject: t.subject || null, title: t.title, est: t.est || null, at: t.at || null, must: !!t.must, star: !!t.star, amount: t.amount, unit: t.unit, link: t.link || '', past: !!t.date && t.date < ctx.today });
      return true;
    };

    // 1) JSON으로 답한 경우
    const js = text.match(/[\[{][\s\S]*[\]}]/);
    if (js && /"(title|할일|내용|task)"/.test(js[0])) {
      try {
        const walk = (o, date) => {
          if (Array.isArray(o)) return o.forEach(x => walk(x, date));
          if (!o || typeof o !== 'object') return;
          const g = (...k) => { for (const x of k) if (o[x] != null) return String(o[x]); return ''; };
          const d = readDate(g('date', '날짜'), ctx.today) || date, title = g('title', '할일', '내용', 'task', 'name');
          const kids = Object.values(o).filter(v => v && typeof v === 'object');
          if (title && !kids.length) {
            const m = g('minutes', 'est', 'duration', '예상', '예상시간', '시간');
            const r = readRange(g('time', 'at', 'start', '시작'));
            push({ date: d, subject: g('subject', '과목'), title, est: /^\d+$/.test(m) ? +m : readDuration(m), at: r && r.start, must: /true|필수|꼭|1/.test(g('must', '중요')) });
          }
          kids.forEach(v => walk(v, d));
        };
        walk(JSON.parse(js[0]));
        if (res.tasks.length) return res;
      } catch (e) { /* 아래 줄 단위 해석으로 */ }
    }

    // 2) 줄 단위. 쉼표나 탭으로 나눈 줄은 | 로 바꿔서 같은 방식으로 읽는다.
    const base = ctx.base || ctx.today;
    const lines = text.replace(/<br\s*\/?>/gi, ' + ').split('\n').map(l => {
      if (l.includes('|')) return l;
      if ((l.match(/\t/g) || []).length >= 2) return l.replace(/\t/g, ' | ');
      if (/^\s*(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}|매일|평일|주말)\s*,/.test(l) && l.split(',').length >= 3) return l.replace(/,/g, ' | ');
      const m = l.match(/^(\s*)(?:[-*•▪·]\s+)?\**\s*((?:(?:이번|다다음|다음)\s*주\s*)?[월화수목금토일](?:요일)?|오늘|내일|모레|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}|\d{1,2}월\s*\d{1,2}일)(\s*[(（][월화수목금토일](?:요일)?[)）])?\s*\**\s*[:：]\s*\**\s*(.+)$/), len = /\d\s*(?:분|시간)/;
      if (m && len.test(m[4])) { const a = m[4].split(/\s*,\s*|\s+[+/]\s+/).filter(Boolean), d = m[2] + (/(?:^|\s)[월화수목금토일]$/.test(m[2]) ? '요일' : ''); return (a.length > 1 && a.every(x => len.test(x)) ? a : [m[4]]).map(x => `${m[1]}- ${d} ${x}`); }
      return l;
    }).flat();
    const piped = lines.some(l => (l.match(/\|/g) || []).length >= 2 && !/^[\s|:\-]+$/.test(l) && /\d/.test(l));
    const HEAD = /^(?:요일|시간|시간대|시각|교시|순서|번호|영역|내용|학습.{0,6}|공부.{0,6}|활동|일정|계획|분량|범위|교재|소요.{0,4}|걸리는.{0,4}|목표|비고|메모|필수|중요도?|체크|완료|우선순위|no\.?|#)$/i;
    // 제목 줄이 과목 이름인지. '수학', '**수학 (90분)**', '📕 수학:', '국어 - 독서'
    const headSubject = (h, whole) => {
      let x = h.replace(/^(?:\d{1,2}\s*[.)]|\d{1,2}\s*교시)\s*/, '').replace(/^\[(.*)\]$/, '$1').replace(/[(（\[][^)）\]]*[)）\]]/g, ' ').replace(new RegExp('약?\\s*' + LEN, 'g'), ' '); if (!whole) x = x.split(/\s*[—–:：/]\s*|\s+-\s+/)[0];
      x = x.replace(/[*_`]/g, '').replace(/\s*(?:과목|영역|공부|학습|계획|파트)\s*$/, '').replace(/^[\s:：\-–—,·]+|[\s:：\-–—,·]+$/g, ''); const hit = matchSubject(x, ctx.subjects); return hit ? hit.name : COURSE.test(squash(x)) ? x : null;
    };
    // 과목 제목 아래에 있는 일. '기출: 20문항'의 '기출'처럼 과목이 아닌 말은 제목으로 돌려놓는다.
    const under = (t, sect) => { if (!sect || (t.subject && (matchSubject(t.subject, ctx.subjects) || COURSE.test(squash(t.subject))))) return; if (t.subject) t.title = t.subject + ' ' + (t.title || ''); t.subject = sect.name; };
    const NOISE = /^(?:(?:하루|오늘|이날)\s*)?(?:총|합계|전체|총합)(?:\s|[:：])|^총\s*공부|^(?:팁|tip|참고|주의|메모|note|한마디|응원|포인트|이유|목표|전략|핵심)\s*[:：]/i;
    // 제목 줄에서 날짜 찾기: "금요일 (12/25)", "12월 25일 — 수학의 날", "2일차"
    const headDate = h => {
      let d = readDate(h, ctx.today), m; if (d) return d;
      if ((m = h.match(/^(?:day\s*(\d{1,2})|(\d{1,2})\s*일\s*차)(?=\s|$|[:：()\-–—,])/i))) return addDays(base, +(m[1] || m[2]) - 1);
      if ((m = h.match(/\d{4}\s*[-.년]\s*\d{1,2}\s*[-.월]\s*\d{1,2}\s*일?|\d{1,2}\s*월\s*\d{1,2}\s*일|(?:^|[\s(（])\d{1,2}\/\d{1,2}(?!\d)/)) && (d = readDate(m[0].replace(/[(（]/, ''), ctx.today))) return d;
      if ((m = h.match(/^(오늘|내일모레|내일|모레|(?:(?:이번|다다음|다음)\s*주\s*)?[월화수목금토일]요일)(?=\s|$|[:：()\-–—,!])/))) return readDate(m[1], ctx.today);
      return null;
    };
    const dayCell = x => readDate(x, ctx.today) || (/^[월화수목금토일]$/.test(x) ? readDate(x + '요일', ctx.today) : null);
    let date = null, grid = null, blk = 0, sect = null, rowDate = null; const items = [], BUL = /^(?:[-*•▪·◦‣]|\d{1,2}[.)]|[☐□◻⬜✅])\s+|^\[[ xX]\]/;
    for (let li = 0; li < lines.length; li++) {
      const rawLine = lines[li];
      let l = rawLine.trim();
      if (!l) { grid = rowDate = null; continue; }
      if (/^```/.test(l) || /^[\s|:\-=*_+]+$/.test(l)) continue;
      const bullet = BUL.test(l), numbered = /^\d/.test(l), indent = rawLine.replace(/\t/g, '    ').match(/^ */)[0].length;
      l = l.replace(/^(?:[-*•▪·◦‣]\s+|\d{1,2}[.)]\s+)/, '').replace(/^\[[ xX]\]\s*/, '').replace(/^[☐□◻⬜✅]\s*/, '').replace(/^>\s*/, '');
      const star = STAR.test(l); if (!l.includes('|')) l = l.replace(EMOJI, '').replace(/★/g, '').trim(); if (!l) continue;
      const plain = l.replace(/\*\*|__/g, '').trim();
      const head = plain.replace(/^#+\s*/, '').replace(/^[^\d가-힣A-Za-z(]+/, '').replace(/[:：]\s*$/, '').trim();
      if (!l.includes('|')) {
        grid = rowDate = null;
        if (isAsk(plain) && !/^#/.test(plain)) { res.asks.push(plain); blk++; continue; }
        const titled = /^#/.test(plain) || /^\*\*.*\*\*[:：]?$/.test(l) || /[:：]\s*$/.test(plain) || !bullet, hasDur = /\d+\s*분|\d+\s*시간(?!표)/.test(head), strong = /^#|^\*\*/.test(l);
        const only = readDate(head, ctx.today), d = only || (titled && (!hasDur || strong) && !/^\d{1,2}:\d{2}/.test(head) ? headDate(head) : null);
        // 제목의 깊이. '## 수학' 아래의 '**목표**'는 수학 안의 작은 제목이다.
        const sharp = plain.match(/^#+/), bold = /^\*\*[^*]+\*\*\s*[:：]?\s*(?:\([^)]*\))?\s*[:：]?$/.test(l), level = sharp ? sharp[0].length : bold ? 7 : 8;
        if (d) { if (sect && (level === 8 || level <= sect.level)) sect = null; date = d; items.push({ date: d, mark: true }); continue; }
        const name = headSubject(head, hasDur || bullet);
        if (name) {
          const nx = lines.slice(li + 1).find(x => x.trim()) || '', nt = nx.trim(), deep = nx.replace(/\t/g, '    ').match(/^ */)[0].length > indent + 1, nb = BUL.test(nt) && !headSubject(nt.replace(BUL, '').replace(/\*\*/g, ''), true);
          if (sharp || (bullet ? !deep && nb && (bold || /[:：]$/.test(plain) || (numbered && !/^\d/.test(nt))) : !hasDur || (nb && !deep))) { const m = head.match(new RegExp(LEN)); sect = { name, level, est: m ? readDuration(m[0]) : null }; continue; }
        } else if (sect && level <= sect.level && (sharp || (!bullet && !hasDur && (bold || /[:：]$/.test(plain) || head.length <= 8)))) sect = null;
        if (piped || /^#/.test(plain) || NOISE.test(head)) continue;
        if (EVERY.test(plain)) { res.skipped.push(rawLine.trim()); continue; }
        if (!bullet && !/\d+\s*분|\d+\s*시간|\d{1,2}:\d{2}|\d{1,2}\s*시(?:\s|[~\-–:：])/.test(plain)) continue;
        items.push({ indent, plain, raw: rawLine.trim(), date, star, blk, sect }); continue;
      }
      let c = plain.split('|').map(x => x.trim());
      if (c[0] === '') c.shift(); if (c[c.length - 1] === '') c.pop();
      // 요일이나 과목이 열 제목인 주간표
      const heads = c.map((x, i) => i ? dayCell(x) : null), subs = c.map((x, i) => i ? matchSubject(x, ctx.subjects) : null);
      if (heads.filter(Boolean).length >= 2 && !c.some(x => readDuration(x))) { grid = { kind: 'day', heads }; continue; }
      if (subs.filter(Boolean).length >= 2 && !/\d/.test(c.join(''))) { grid = { kind: 'subject', heads: c }; continue; }
      if (grid) {
        const first = c[0], range = readRange(first), d0 = dayCell(first) || headDate(first);
        for (let i = 1; i < c.length; i++) {
          if (!c[i] || /^[-–—xX]$/.test(c[i]) || !grid.heads[i] || (grid.kind === 'subject' && !d0)) continue;
          for (const bit of c[i].split(/\s\+\s(?=.*\d\s*(?:분|시간))/)) {
            const q = quick(bit, ctx);
            if (grid.kind === 'day') { q.date = grid.heads[i]; if (range) { q.at = range.start; q.est = q.est || range.est; } else if (first && !q.subject) q.subject = first; }
            else { q.date = d0; q.subject = grid.heads[i]; }
            if (!push(q)) res.skipped.push(bit);
          }
        }
        continue;
      }
      const joined = c.join(' ');
      if (c.length < 2 || (!/\d/.test(joined) && (/날짜|과목|할\s*일|예상/.test(joined) || c.filter(x => HEAD.test(x)).length >= 2))) continue;
      const first = squash(c[0]);
      if (/^(d-?day|디데이)$/.test(first)) {
        const at = c.findIndex((x, i) => i && readDate(x, ctx.today)), name = c.find((x, i) => i && i !== at && x);
        if (at > 0 && name) res.ddays.push({ date: readDate(c[at], ctx.today), name }); else res.skipped.push(rawLine.trim());
        continue;
      }
      if (first === '성적') {
        const at = c.findIndex((x, i) => i && readDate(x, ctx.today)); if (at < 0) { if (/\d/.test(joined)) res.skipped.push(rawLine.trim()); continue; }
        const v = {}, why = {}, words = [], bare = [];
        c.forEach((x, i) => {
          if (!i || i === at || !x || /^[-–—?]$/.test(x)) return;
          let m;
          for (const bit of x.split(/\s*,\s*/)) {
            const w = WHY.find(k => squash(bit).startsWith(squash(k)));
            if (w && (m = bit.match(/(\d{1,2})\s*개?$/))) { why[w] = +m[1]; continue; }
            if ((m = bit.match(/^(원점수|원|표준점수|표준|표점|백분위|등급)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:점|등급|%)?$/))) { v[/^원/.test(m[1]) ? 'raw' : /^표/.test(m[1]) ? 'std' : m[1] === '백분위' ? 'pct' : 'grade'] = +m[2]; continue; }
            if (/^(원점수|표준점수|표준|표점|백분위|등급)\s*[:：]?\s*[-–—?x]?$/i.test(bit)) continue;
            if ((m = bit.match(/^(\d)\s*등급$/))) { v.grade = +m[1]; continue; }
            if ((m = bit.match(/^(\d+(?:\.\d+)?)\s*점$/))) { v.raw = +m[1]; continue; }
            if (/^\d+(?:\.\d+)?$/.test(bit)) { bare.push(+bit); continue; }
            words.push(bit);
          }
        });
        if (bare.length && !Object.keys(v).length) ['raw', 'std', 'pct', 'grade'].forEach((k, i) => { if (bare[i] != null) v[k] = bare[i]; });
        const ks = words.findIndex(x => /^(학평|모평|학력평가|모의평가|전국|사설|학원|실모)$/.test(x)), kind = ks >= 0 ? words.splice(ks, 1)[0] : '';
        let si = words.findIndex(x => ctx.subjects.some(s => squash(s.name) === squash(x))); if (si < 0) si = words.findIndex(x => matchSubject(x, ctx.subjects)); if (si < 0) si = words.length > 1 ? 1 : -1;
        const subject = si >= 0 ? words.splice(si, 1)[0] : null, name = words.join(' ').trim() || '모의고사';
        const ok = v.raw == null || (v.raw >= 0 && v.raw <= 100), sane = ok && (v.pct == null || v.pct <= 100) && (v.grade == null || (v.grade >= 1 && v.grade <= 9)) && (v.std == null || v.std <= 200);
        if (!subject || !Object.keys(v).length || !sane) { res.skipped.push(rawLine.trim()); continue; }
        if (Object.keys(why).length) v.why = why;
        const date = readDate(c[at], ctx.today), pri = /사설|학원|실모/.test(kind + name) ? 'own' : 'nat';
        let e = res.mocks.find(m => m.date === date && m.name === name); if (!e) res.mocks.push(e = { date, name, kind: pri, scores: [] });
        const hit = matchSubject(subject, ctx.subjects); e.scores.push({ subject: hit ? hit.name : subject, ...v }); continue;
      }
      const plan = c.slice(0, 2).findIndex(x => /^(고정|일정|약속)$/.test(squash(x)));
      if (plan === 0 || (plan === 1 && c.some(x => { const r = readRange(x); return r && r.end; }))) {
        const under = date || rowDate; let days = null, r = null, name = ''; { let date = null;
        for (const x of c.filter((x, i) => i !== plan)) { if (!x || /^[-–—]$/.test(x)) continue; const R = readRange(x), D = readDays(x); if (!r && R && R.end) r = R; else if (!date && !days && readDate(x, ctx.today)) date = readDate(x, ctx.today); else if (!date && !days && D) days = D; else name = name || x; }
        if (date && r) res.fixed.push({ days: [], date, start: r.start, end: r.end, name: name || '일정' }); else if (days && r) res.fixed.push({ days, start: r.start, end: r.end, name: name || '일정' }); else if (r && (under || ctx.base)) res.fixed.push({ days: [], date: under || ctx.base, start: r.start, end: r.end, name: name || '일정' }); else res.skipped.push(rawLine.trim()); }
        continue;
      }
      const t = { date: null }, rest = []; let days = null, dates = null;
      for (let x of c) {
        if (/^(?:["〃″”]|상동|위와\s*같음)$/.test(x)) continue; x = x.replace(EMOJI, y => STAR.test(y) || /[✅☑✔✖❌⬜]/u.test(y) ? y : '').trim();
        if (!x || /^[-–—]$/.test(x) || /^\d{1,2}\s*교시$/.test(x)) continue;
        let v;
        if (!t.date && !days && !dates && !rest.length && (v = readDates(x, ctx.today))) { dates = v; continue; }
        // 뒤쪽 칸: '필수 08:00', '필수 과제', '14:00 시작'
        if (rest.length && (t.est || rest.length > 1) && x.length <= 16 && /필수|시작|부터/.test(x) && !matchSubject(rest[rest.length - 1], ctx.subjects)) {
          const y = x.replace(/필수(?:\s*과제)?|시작(?:\s*시각)?|부터|[()（）:：,]\s*$|^\s*[:：,]/g, ' ').replace(/\s+/g, ' ').trim(), at = y && readRange(y);
          if (!y || at) { if (/필수/.test(x)) t.must = true; if (at && !t.at) t.at = at.start; continue; }
        }
        if (!t.date && !days && (v = readDate(x, ctx.today))) { t.date = v; continue; }
        if (!t.date && !days && !rest.length && (v = readDays(x)) && (/매|평일|주말/.test(x) || !matchSubject(x, ctx.subjects))) { days = v; continue; }
        if ((v = readDuration(x.replace(EMOJI, '')))) { if (!t.est || (t.span && v < t.est)) t.est = v; t.span = false; continue; }
        if (!t.at && (v = readRange(x.replace(EMOJI, '').trim()))) { t.at = v.start; if (v.est && !t.est) { t.est = v.est; t.span = true; } continue; }
        if (rest.length && isMust(x)) { t.must = true; continue; }
        if (rest.length && isNo(x)) continue;
        if (STAR.test(x) && !t.must) t.must = t.star = true;
        rest.push(x.replace(/★/g, '').trim());
      }
      if (!t.est) { const i = rest.findIndex((x, i) => i > 0 && /^\d{1,3}$/.test(x)); if (i > 0) t.est = +rest.splice(i, 1)[0]; }
      // 날짜처럼 생겼는데 읽지 못했으면, 오늘 할 일로 잘못 넣지 말고 읽지 못했다고 알린다
      if (!t.date && !days && !dates && /^(?:\D{0,4})?(?:20\d\d\s*[-./년]|\d{1,2}\s*월\s*\d|\d{1,2}\/\d{1,2}(?:\D|$))/.test(c[0]) && rest[0] && c[0].includes(rest[0].slice(0, 4))) { res.skipped.push(rawLine.trim()); continue; }
      const known = rest.findIndex(x => ctx.subjects.some(s => squash(s.name) === squash(x)));
      // 과목 칸이 따로 없는 표에서는 첫 칸이 할 일이다. 과목 이름은 짧고 숫자가 없다.
      if (rest.length > 1 && (known >= 0 || matchSubject(rest[0], ctx.subjects) || /^[^\d\[\]:：]{1,8}$/.test(rest[0]))) {
        t.subject = rest.splice(known >= 0 ? known : 0, 1)[0];
      } else if (rest.length > 1) { const q = quick(rest[0], ctx); t.subject = q.subject; rest[0] = q.title || rest[0]; } else if (rest.length === 1) { const q = quick(rest[0], ctx); t.subject = q.subject; rest[0] = q.title || rest[0]; if (!t.est) t.est = q.est; }
      t.title = rest[0]; if (rest[1]) t.title += ' ' + rest.slice(1).join(' ');
      if (!t.date && !days && !dates) t.date = rowDate || date; else if (t.date) rowDate = t.date;
      if (t.subject && !matchSubject(t.subject, ctx.subjects)) { const m = t.subject.match(/^(.+?)\s*(?:[(（]([^)）]+)[)）]|\s*[\/·:]\s*(.+)|\s+-\s+(.+))$/), q = m && matchSubject(m[1], ctx.subjects), more = m && (m[2] || m[3] || m[4]); if (q) { t.subject = q.name; if (!squash(t.title || '').includes(squash(more))) t.title = more + ' ' + (t.title || ''); } }
      if (t.subject) { const hit = matchSubject(t.subject, ctx.subjects); if (hit) { if (squash(hit.name) !== squash(t.subject) && !/^(?:통사|사회|통과|과학|사탐|과탐)$/.test(squash(t.subject)) && !squash(t.title || '').includes(squash(t.subject))) t.title = t.subject + ' ' + (t.title || ''); t.subject = hit.name; } }
      if (dates) { rowDate = null; if (!isOff(t.title || '') && !isOff(t.subject || '')) for (const k of dates) push({ ...t, date: k }); continue; }
      if (!isOff(t.title || '') && !isOff(t.subject || '') && !isBusy(t.title || '')) under(t, sect);
      if (!push(t, days) && !isOff(t.title || '') && !isOff(t.subject || '')) res.skipped.push(rawLine.trim());
    }
    // 목록으로 온 답: 들여쓴 줄은 윗줄의 자세한 내용인지, 따로 할 일인지 가려낸다.
    const real = items.filter(x => !x.mark);
    for (const x of real) {
      const m = x.plain.match(/^(매일|평일|주말|매주\s*[월화수목금토일][월화수목금토일,·\s]*(?:요일)?)\s+(?=\S)/); if (m && readDays(m[1])) { x.days = readDays(m[1]); x.plain = x.plain.slice(m[0].length); }
      x.q = quick(x.plain, ctx); if (x.star && !x.q.must) x.q.must = x.q.star = true;
    }
    // 정보를 되묻는 답이면, 질문 뒤에 붙은 보기나 설명은 할 일이 아니다. '이대로 할까요?'처럼 확인만 구하면 다 살린다.
    if (res.asks.some(x => !isCheck(x))) {
      const sure = x => x.q.est || x.q.at || x.q.date || x.date || x.days || x.q.amount || (!x.blk && x.q.subject && !matchSubject(x.q.title, ctx.subjects)), ok = new Set(real.filter(sure).map(x => x.blk));
      for (const x of real) if (!ok.has(x.blk)) { x.used = true; res.skipped.push(x.raw); }
    }
    for (const x of real) { // '집중이 안 되면 5분만 걸어 보세요.' 같은 조언은 할 일이 아니다
      if (!x.used && TALK.test(x.plain) && !x.q.at && !x.q.amount && (!(x.q.est && x.q.subject) || /(?:분|시간)\s*(?:정도)?(?:만|안에|이내|이상|넘게)/.test(x.plain))) { x.used = true; res.skipped.push(x.raw); }
      if (!isOff(x.q.title) && !isBusy(x.q.title)) under(x.q, x.sect);
    }
    for (const sc of new Set(real.map(x => x.sect).filter(x => x && x.est))) { // '수학 (90분)' 아래에 시간 없는 일이 있으면 나눠 갖는다
      const l = real.filter(x => x.sect === sc && !x.used && !x.q.at), top = Math.min(...l.map(x => x.indent)), a = l.filter(x => x.indent <= top + 1), free = a.filter(x => !x.q.est), had = a.reduce((t, x) => t + (x.q.est || 0), 0);
      if (free.length && sc.est > had) for (const x of free) x.q.est = Math.max(5, Math.round((sc.est - had) / free.length / 5) * 5);
    }
    items.forEach((x, i) => {
      if (x.mark || x.used) return;
      const kids = []; for (let j = i + 1; j < items.length && !items[j].mark && items[j].indent > x.indent + 1; j++) kids.push(items[j]);
      const put = (it, sub, est) => { const q = it.q; q.date = q.date || it.date; if (!q.subject && sub) q.subject = sub; if (!q.est && est) q.est = est; if (!push(q, it.days) && !isOff(q.title) && !isOff(q.subject || '')) res.skipped.push(it.raw); };
      if (!kids.length) return put(x);
      const bare = x.q.subject && squash(x.q.title) === squash(x.q.subject) || !!matchSubject(x.q.title, ctx.subjects), top = kids.filter(k => k.indent <= kids[0].indent + 1);
      kids.forEach(k => { k.used = true; });
      if (bare || top.some(k => k.q.est)) { const free = top.filter(k => !k.q.est), used = top.reduce((t, k) => t + (k.q.est || 0), 0), share = x.q.est && free.length ? Math.max(5, Math.round((x.q.est - used) / free.length / 5) * 5) : null; top.forEach(k => put(k, x.q.subject || (matchSubject(x.q.title, ctx.subjects) || {}).name, share)); }
      else put(x);
    });
    if (res.tasks.length >= 3 && res.tasks.every(t => t.star)) res.tasks.forEach(t => { t.must = false; }); // 모든 줄에 별이 있으면 그냥 꾸민 것
    res.tasks.forEach(t => { delete t.star; });
    return res;
  }

  /* ---------- AI에게 보낼 말 ---------- */
  const daysText = d => d.length === 7 ? '매일' : d.join() === '1,2,3,4,5' ? '평일' : d.join() === '0,6' ? '주말' : [...d].sort((a, b) => (a + 6) % 7 - (b + 6) % 7).map(x => DOW[x]).join('');
  const short = key => key + '(' + DOW[dowOf(key)] + ')';
  function speedLines(state, now) {
    const out = [];
    for (const [id, v] of speeds(state, now)) {
      const s = state.subjects.find(x => x.id === id); if (!s || v.n < 3) continue;
      const u = Object.entries(v.units).filter(([, x]) => x.n >= 5).map(([k, x]) => `${k}당 ${(x.min / x.n).toFixed(1)}분`);
      out.push(`- ${s.name}: 예상의 ${v.ratio.toFixed(2)}배 걸림 (최근 ${v.n}개)${u.length ? ', ' + u.join(', ') : ''}`);
    }
    return out;
  }
  /* ---------- 요일 계획 ---------- */
  // 두 가지를 읽는다. '요일 | 과목 | 교재'는 되풀이하는 계획이라 이름만 남기고, '날짜 | 과목 | 교재 | 학습 범위'는 범위를 적힌 그대로 남긴다.
  const ACT = '수강|필기|시청|듣기|풀기|풀이|암기|수행', QTY = '강|회독|회차|회|번|문항|문제|쪽|페이지|p|지문|세트|작품|요일치|일치|일차|개|편|단원|교시|차시|주차|챕터|테마|과|장|단어';
  const RX = { len: new RegExp('(^|\\s)약?\\s*' + LEN + '(?:\\s*(?:정도|동안|이상|이내|내외))?(?=\\s|$|[,+·/])', 'g'),
    clock: /(^|\s)(?:오전|오후|저녁|밤|아침)?\s*\d{1,2}(?::\d{2}|시(?:\s*(?:\d{1,2}분|반))?)\s*(?:[~\-–]\s*(?:오전|오후)?\s*\d{1,2}(?::\d{2}|시(?:\s*(?:\d{1,2}분|반))?))?(?:\s*(?:부터|까지|에))?(?=\s|$)/g,
    qty: new RegExp('(^|\\s)(?:제|약|하루|총|각)?\\s*\\d+(?:\\s*[~\\-–∼,·]\\s*\\d+)*\\s*(?:' + QTY + ')(?:\\s*(?:분량|치|씩|까지|부터|이상|정도))?(?=\\s|$|[,+·/])', 'gi'),
    act: new RegExp('(^|\\s)(?:' + ACT + ')(?:\\s*(?:[+,·/&]|와|과|및)\\s*(?:' + ACT + ')|\\s+(?:' + ACT + '))*\\s*$') };
  function nameOnly(raw, kind) {
    let lec = /인강|강의/.test(kind || ''), s = ' ' + String(raw || '').replace(EMOJI, ' ').replace(/★|\*\*|__|`/g, ' ');
    s = s.replace(/https?:\/\/\S+/g, ' ').replace(/[(（\[【][^)）\]】]*[)）\]】]/g, x => { if (/^.\s*(?:인강|강의)\s*.$/.test(x)) lec = true; return ' '; }).replace(/[(（\[][^)）\]]*$/, ' ');
    const full = s; for (let i = 0; i < 3; i++) s = s.replace(RX.clock, '$1').replace(RX.len, '$1').replace(RX.qty, '$1');
    const cut = s !== full, a = s.trim().match(RX.act); if (a && (cut || /[+,·/&]|와|과|및|수강|시청|듣기/.test(a[0]))) { if (/수강|시청|듣기/.test(a[0])) lec = true; s = s.trim().slice(0, a.index); }
    const tidy = x => x.replace(/\s+/g, ' ').replace(/^[\s\-–—~:：,.·+/→|"'“”‘’]+|[\s\-–—~:：,·+/→|"'“”‘’]+$/g, '').trim();
    s = tidy(s) || tidy(full); if (lec && s && !/인강|강의|강좌/.test(s)) s += ' 인강'; return s.slice(0, 60);
  }
  // 이름과 범위를 한 칸에 이어 썼을 때 나누는 자리: '신택스 1강 CH0', '백건아 개념서 THEME 03', '엑셀러레이터 2요일치(비문학 2지문)'
  const CUT = new RegExp('(?:^|\\s)(?:(?:제|총|각|약)?\\s*\\d+(?:\\s*[~∼\\-–,·]\\s*\\d+)*\\s*(?:' + QTY + ')(?:\\s*(?:분량|치|씩|까지|부터|이상|정도))?(?=\\s|$|[(（\\[,+·/:：.])|(?:THEME|CHAPTER|CHAP|CH|UNIT|DAY|PART|LESSON|STEP|SECTION|테마|챕터|단원|파트|유닛|데이|스텝|주제|회차|pp?)\\s*\\.?\\s*\\d|\\d+\\s*[~∼\\-–]\\s*\\d+|[(（\\[])', 'i');
  // 범위에서는 아무것도 지우지 않는다. 이름에서 떼어 낸 것은 모두 범위로 간다
  function splitName(raw, only) {
    const full = String(raw || '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim(), tidy = x => x.replace(/^[\s\-–—:：,.→|]+|[\s\-–—:：,→|]+$/g, '').trim();
    let m = full.match(/^([^:：→]{1,60}?)\s*(?:[:：→]|\s[-–—]\s)\s*(\S.*)$/); if (m && /[가-힣A-Za-z]{2}/.test(m[1]) && !CUT.test(m[1])) return { name: tidy(m[1]), range: m[2].trim() };
    m = full.match(CUT); if (!m) return { name: full, range: '' };
    if (only && (!m.index || !new RegExp('^\\s*(?:제|총)?\\s*\\d+(?:\\s*[~∼\\-–,·]\\s*\\d+)*\\s*(?:' + QTY + ')$', 'i').test(full.slice(m.index)))) return { name: full, range: '' }; // 범위 칸이 따로 있으면 이름은 그대로. '신택스 1강'처럼 끝에 붙은 것만 옮긴다
    if (m.index > 0) return { name: tidy(full.slice(0, m.index)) || full, range: tidy(full.slice(m.index)) || full.slice(m.index).trim() };
    const n = nameOnly(full).replace(/ 인강$/, x => full.includes(x.trim()) ? x : ''), at = full.indexOf(n); // '1강 몰딩 53~55번'
    if (!n || n === full || at < 0) return { name: full, range: '' };
    return { name: n, range: (full.slice(0, at) + ' ' + full.slice(at + n.length)).replace(/\s+/g, ' ').trim() };
  }
  function parseWeek(text, ctx) {
    const res = { items: [], dated: [], fixed: [], ddays: [], mocks: [], skipped: [], asks: [] }, map = new Map(), spell = new Map(), seen = new Set();
    text = String(text || '').replace(/\r/g, '').replace(/[\u200b\ufeff]/g, '').replace(/[｜│┃¦ǀ︱]/g, '|');
    const plainOf = x => x.replace(EMOJI, ' ').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
    // '월', '월수금', '월~금', '매일', '12/28(월)'
    const dayOf = x => { x = plainOf(x).replace(/[:：]$/, '').trim(); if (!x || x.length > 40) return null; if (/^(?:주중|평일)$/.test(x)) return [1, 2, 3, 4, 5]; if (/^(?:날마다|하루도 빠짐없이)$/.test(x)) x = '매일'; const d = readDays(x.replace(/\s+(?:및|와|과)\s+|(요일)(?:과|와)\s*/g, '$1,')); if (d) return d; const k = readDate(x, ctx.today); if (k) return { k: [k] }; const l = readDates(x, ctx.today) || (/[,·&]|\s및\s/.test(x) && x.split(/\s*(?:[,·&]|\s및\s)\s*/).map(y => readDate(y, ctx.today))); return l && l.length && l.every(Boolean) ? { k: l } : null; };
    // '국어 엑셀러레이터', '국어: 엑셀러레이터', '국어(문법) 특강'
    const split = (x, sect) => {
      x = plainOf(x); const m = x.match(/^\[?([^\s:：\]\-–—|(（]{1,12})\]?\s*(?:[(（]([^)）]{1,12})[)）])?\s*[:：\-–—]?\s*(.*)$/), h = m && matchSubject(m[1], ctx.subjects);
      if (h) { const pre = [squash(h.name) === squash(m[1]) || /^(?:통사|사회|통과|과학|사탐|과탐)$/.test(squash(m[1])) ? '' : m[1], m[2] && !dayOf(m[2]) && !/\d/.test(m[2]) ? m[2] : ''].filter(p => p && !squash(m[3]).includes(squash(p))).join(' '); return { subject: h.name, name: (pre + ' ' + m[3]).trim(), hit: true }; }
      if (sect) return { subject: sect, name: x, hit: true };
      for (const s of ctx.subjects) if (squash(x).includes(squash(s.name))) return { subject: s.name, name: x, hit: false };
      for (const s of ctx.subjects) if ((ALIAS[s.name] || []).some(a => a.length > 1 && squash(x).includes(a))) return { subject: s.name, name: x, hit: false };
      return { subject: null, name: x, hit: false };
    };
    const official = subject => { const h = subject && matchSubject(subject, ctx.subjects); return h ? h.name : subject || null; };
    // 같은 교재는 처음 적힌 이름으로 통일한다
    const same = (subject, name) => { const k = bookKey(subject, name); if (!spell.has(k)) spell.set(k, name); return spell.get(k); };
    const known = name => { const b = (ctx.books || []).find(b => bookName(b.name) === bookName(name)); return b ? b.subject : null; };
    // 날짜별 계획 한 줄. 같은 날 같은 교재라도 범위가 다르면 따로 남긴다
    const put = (keys, subject, name, range, more = {}) => {
      name = String(name || '').replace(EMOJI, y => STAR.test(y) ? '' : ' ').replace(/\s+/g, ' ').trim(); range = String(range || '').replace(/\*\*|__|`/g, '').replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim(); if (/^[-–—]$/.test(range)) range = '';
      if (more.kind && /인강|강의/.test(more.kind) && !/인강|강의|강좌/.test(name) && name) name += ' 인강';
      subject = official(subject) || known(name); if (!name) name = subject || ''; if (!name || isOff(name) || /^(?:합계|총합|총|계|없음|휴무|x|-)$/i.test(name)) return false;
      name = same(subject, name.slice(0, 60));
      for (const date of keys.slice(0, 93)) { const k = [date, bookKey(subject, name), squash(range)].join('|'); if (seen.has(k)) continue; seen.add(k); res.dated.push({ date, subject, name, range: range.slice(0, 300), est: more.est || null, at: more.at || null, must: !!more.must }); }
      return true;
    };
    const add = (days, subject, name, kind, range) => {
      if (days && days.k) { const q = range ? splitName(name, true) : splitName(name); return put(days.k, subject, q.name, [q.range, range].filter(Boolean).join(' '), { kind }); }
      name = nameOnly(name, kind); if (name && matchSubject(name, ctx.subjects) && subject) name = squash(name) === squash(subject) ? '' : name;
      if (!name) name = subject || ''; if (!name || isOff(name) || /^(?:합계|총합|총|계|없음|휴무|x|-)$/i.test(name)) return false;
      subject = official(subject); same(subject, name);
      const key = bookKey(subject, name), old = map.get(key), note = it => { it.rs.push({ days: [...(days || [])], range: range || '' }); };
      if (old) { old.days = [...new Set([...old.days, ...(days || [])])]; if (name.length > old.name.length) { old.name = name; spell.set(key, name); } note(old); return true; }
      const it = { days: [...(days || [])], subject: subject || null, name, rs: [] }; note(it); map.set(key, it); res.items.push(it); return true;
    };
    const many = x => { let depth = 0, out = [''], s = x.replace(/<br\s*\/?>/gi, '\n'); for (const ch of s) { if (/[(（\[]/.test(ch)) depth++; if (/[)）\]]/.test(ch)) depth = Math.max(0, depth - 1); if (!depth && /[,，、\n+;]/.test(ch)) out.push(''); else out[out.length - 1] += ch; } return [].concat(...out.map(y => y.split(/\s+\/\s+/))).map(y => y.trim()).filter(y => y && !/^[-–—xX]$/.test(y)); };
    // 여러 개를 이어 쓴 칸. '엑셀러레이터, 손창빈 문법'은 둘, '수강+필기'는 하나
    const bits = x => { const l = many(x), out = []; for (const y of l) if (out.length && (new RegExp('^(?:' + ACT + ')$').test(y) || (!nameOnly(y).replace(/[\d\s]/g, '') || /^\d/.test(y) && !/[가-힣A-Za-z]{2,}/.test(nameOnly(y))))) out[out.length - 1] += ' ' + y; else out.push(y); return out; };
    const chunks = x => { const out = []; for (const y of many(x)) if (!out.length || (split(y, null).hit && split(y, null).name)) out.push(y); else out[out.length - 1] += ', ' + y; return out; };
    const each = (when, x) => when && when.k ? chunks(x) : bits(x);
    const HEADW = /^(?:요일|날짜|일자|과목|영역|이름|내용|교재|문제집|인강|강의|교재.{0,8}|문제집.{0,10}|할\s*일|계획|학습.{0,6}|공부.{0,6}|구분|종류|비고|메모|시간|예상.{0,4}|필수|시작.{0,4}|분량|(?:공부|학습|오늘)?\s*범위|진도|세부.{0,6}|상세.{0,6}|단원|챕터|강좌.{0,6})$/, KIND = /^(?:문제집|교재|인강|강의|개념서|기출|책)$/;
    const MARK = /^(?:o|○|◯|●|◎|v|✓|✔|✅|☑|■|1)\ufe0f?$/i, other = [];
    // 제목 줄이 있는 표는 제목을 보고 칸을 고른다
    const ROLE = [['when', /^(?:날짜|일자|요일)$/], ['subject', /^(?:과목|영역)$/], ['range', /범위|진도|분량|단원|챕터|세부|상세|내용|할\s*일/], ['name', /교재|문제집|인강|강의|강좌|이름|^책$/], ['est', /시간|예상/], ['must', /필수/], ['at', /^시작/], ['kind', /구분|종류/], ['memo', /비고|메모/]];
    const roles = c => { const o = {}; c.forEach((x, i) => { const r = ROLE.find(r => r[1].test(x)); if (r && o[r[0]] == null) o[r[0]] = i; }); if (o.name == null && o.range != null) { o.name = o.range; delete o.range; } return o.name != null && o.subject != null ? { ...o, n: c.length } : null; };
    let cur = null, sect = null, prev = null, grid = null, fence = false, cols = null;
    for (const raw of text.split('\n')) {
      let l = raw.trim(); if (/^```/.test(l)) { fence = !fence; continue; } if (!l) { grid = null; prev = null; continue; } if (/^[\s|:\-=*_+─—]+$/.test(l)) continue;
      const bullet = /^(?:[-*•▪·◦‣]|\d{1,2}[.)]|[☐□◻⬜✅])\s+/.test(l), sharp = /^#/.test(l), bold = /^\*\*[^*]+\*\*\s*[:：]?$/.test(l.replace(/^[-*•]\s+/, ''));
      l = l.replace(/^(?:>\s*)?(?:[-*•▪·◦‣]\s+|\d{1,2}[.)]\s+)/, '').replace(/^\[[ xX]\]\s*/, '').replace(/^#+\s*/, '').trim();
      if (!l.includes('|')) { if ((l.match(/\t/g) || []).length >= 1) l = l.replace(/\t+/g, ' | '); else if (l.split(',').length >= 3 && dayOf(l.split(',')[0]) && !/[:：]/.test(l.split(',')[0]) && matchSubject(plainOf(l.split(',')[1]), ctx.subjects)) l = l.replace(/,/g, ' | '); }
      if (l.includes('|')) {
        let c = l.split('|').map(x => x.trim()); if (/^\s*\|/.test(raw)) c.shift(); if (/\|\s*$/.test(raw)) c.pop(); const first = squash(plainOf(c[0] || ''));
        if (/^(?:고정|일정|약속|성적|d-?day|디데이)$/.test(first) || (c.length > 1 && /^(?:고정|일정|약속)$/.test(squash(plainOf(c[1]))) && c.some(x => { const r = readRange(plainOf(x)); return r && r.end; }))) { other.push(l); continue; }
        const dc = c.map(x => dayOf(x)), nd = dc.filter(Boolean).length, sc = c.map(x => matchSubject(plainOf(x), ctx.subjects)), ns = sc.filter(Boolean).length;
        if (nd >= 2 && c.every((x, i) => dc[i] || !x || HEADW.test(plainOf(x)) || (!i && plainOf(x).length <= 6))) { grid = { days: dc, head: c.map(plainOf) }; continue; }
        if (ns >= 2 && !nd && c.every((x, i) => sc[i] || !x || HEADW.test(plainOf(x)))) { grid = { subs: sc }; continue; }
        if (!nd && !ns && c.filter(x => HEADW.test(plainOf(x))).length >= Math.min(2, c.length)) { grid = null; cols = roles(c.map(plainOf)); continue; }
        if (grid && grid.days) {
          const side = c.filter((x, i) => !grid.days[i]).map(plainOf).filter(Boolean), si = side.findIndex(x => matchSubject(x, ctx.subjects)), rs = si >= 0 ? matchSubject(side[si], ctx.subjects).name : null, rn = side.filter((x, i) => i !== si && !KIND.test(x) && !/^\d{1,2}(?:\s*교시)?$/.test(x) && !readRange(x) && !HEADW.test(x) && !/^(?:오전|오후|저녁|아침|밤)$/.test(x)).join(' '), kind = side.find(x => KIND.test(x)); let any = false;
          c.forEach((x, i) => { if (!grid.days[i] || !x || /^[-–—xX×✕✖❌]$/.test(x)) return; if (MARK.test(plainOf(x) || x)) { any = add(grid.days[i], rs, rn || rs || '', kind) || any; return; } if (readDuration(plainOf(x)) && rn) { any = add(grid.days[i], rs, rn, kind) || any; return; } if (rn && !split(x, null).hit && (grid.days[i].k || CUT.test(' ' + plainOf(x)))) { any = add(grid.days[i], rs, rn, kind, plainOf(x)) || any; return; } for (const b of each(grid.days[i], x)) { const q = split(b, null); any = add(grid.days[i], q.subject || rs, q.subject && q.hit ? q.name : (rn ? rn + ' ' : '') + q.name, kind) || any; } });
          if (!any && side.length && c.some((x, i) => grid.days[i] && x && !/^[-–—xX]$/.test(x))) res.skipped.push(raw.trim()); continue;
        }
        if (grid && grid.subs) { const d = dayOf(c[0]) || cur; c.forEach((x, i) => { if (grid.subs[i] && x && !/^[-–—xX]$/.test(x)) for (const b of each(d, x)) add(d, grid.subs[i].name, b); }); continue; }
        // 날짜 | 과목 | 교재 | 학습 범위
        const dk = dc.findIndex(x => x && x.k), empty0 = !plainOf(c[0] || '') || /^(?:["〃″”]|상동|위와\s*같음)$/.test(plainOf(c[0] || '')), when = dk >= 0 && dk <= 2 ? dc[dk] : dc[0] ? null : empty0 && prev ? (prev.k ? prev : null) : cur && cur.k ? cur : null;
        if (!when && !dc[0] && c.length > 2 && /^(?:\d{2,4}\s*[-./년]\s*)?\d{1,2}\s*[-./월]\s*\d{1,2}\s*일?(?:\s|[(（]|$)/.test(plainOf(c[0] || ''))) { res.skipped.push(raw.trim()); continue; } // 달력에 없는 날짜
        if (when) {
          if (dk >= 0) prev = when; const R = cols && cols.n === c.length ? cols : null, l = [], more = {}; let subject = null, name = '', range = '';
          c.forEach((x, i) => {
            const p = plainOf(x), t = x.replace(/\*\*|__|`/g, '').replace(/<br\s*\/?>/gi, ' ').trim(); if (i === dk || (R && (R.memo === i || R.when === i)) || !p || /^(?:["〃″”]|상동|위와\s*같음|[-–—])$/.test(p)) return;
            if (dk >= 0 && !l.length && !subject && Array.isArray(dc[i]) && !sc[i]) return; // 날짜 옆에 따로 적은 요일
            if (R && R.subject === i) { subject = p; return; } if (R && R.name === i) { name = t; return; } if (R && R.range === i) { range = t; return; }
            if (l.length >= (R ? 0 : 1) && (l.length >= 2 || R || !sc[l[0].i])) { // 이름 뒤쪽 칸: 시간, 시각, 필수가 아니면 모두 범위
              const u = readDuration(p), k = /\d:\d\d/.test(p) && readRange(p.replace(/필수(?:\s*과제)?|시작(?:\s*시각)?|부터|[()（）]/g, ' ').trim());
              if (k) { more.at = k.start; if (/필수/.test(p)) more.must = true; return; } if (u && l.length >= 2 || u && R) { more.est = u; return; } if (/^(?:필수(?:\s*과제)?|꼭|⭐|★)$/.test(p) || STAR.test(x) && !p) { more.must = true; return; } if (KIND.test(p) && l.length >= 2) { more.kind = p; return; }
            }
            l.push({ p, t, i });
          });
          if (!R) {
            const q = l.length ? split(l[0].p, null) : null; let rest = l.map(x => x.t);
            if (q && q.hit && (!q.name || (l.length > 1 && l[0].p.length <= 24))) { // 과목 칸. '국어(문법)', '영어 신택스'처럼 이어 썼으면 나머지는 이름으로
              subject = q.subject; rest = rest.slice(1); if (q.name) { if (!rest.length || l[1].p.search(CUT) === 0) name = q.name; else rest[0] = squash(rest[0]).includes(squash(q.name)) ? rest[0] : q.name + ' ' + rest[0]; }
            } else if (!sect && (rest.length > 2 || (rest.length === 2 && l[1].p.search(CUT) !== 0 && !known(l[0].p))) && /^[^\d,+]{1,10}$/.test(l[0].p)) { subject = l[0].p; rest = rest.slice(1); } // 앱에 아직 없는 과목
            if (!name) name = rest.shift() || ''; range = rest.join(' ');
          } else range = [range, ...l.map(x => x.t)].filter(Boolean).join(' ');
          const s0 = subject || sect, q = s0 || !name ? { subject: s0, name } : split(name, null), z = splitName(q.name, !!range);
          if (!put(when.k, q.subject, z.name, [z.range, range].filter(Boolean).join(' '), more) && !isOff(name) && !isOff(subject || '')) res.skipped.push(raw.trim()); continue;
        }
        let days = null, subject = null, pre = '', kind = '', blank = false; const rest = [];
        c.forEach((x, i) => {
          const p = plainOf(x); if (!p || /^(?:["〃″”]|상동|위와\s*같음|[-–—])$/.test(p)) { if (!i) blank = true; return; }
          let v; if (!days && (v = dc[i]) && !(sc[i] && !/요일|매/.test(p) && subject == null && dc.filter(Boolean).length > 1)) { days = v; return; }
          if (!subject && !rest.length) { const q = split(p, null); if (q.hit && (!q.name || (sc[i] || c.length > 2) && p.length <= 16)) { subject = q.subject; pre = q.name; return; } }
          if (readDuration(p) || readRange(p) || (rest.length && (isMust(p) || isNo(p))) || /^\d{1,3}$/.test(p) || /^필수(?:\s|$)/.test(p)) return; if (rest.length && KIND.test(p)) { kind = p; return; } rest.push(x);
        });
        if (!subject && rest.length > 1 && /^[^\d,+]{1,8}$/.test(plainOf(rest[0]))) subject = plainOf(rest.shift());
        if (!days) days = blank && prev ? prev : cur; else prev = days; let ok = false; const s0 = subject || sect, tail = rest.slice(1).map(plainOf).filter(x => !KIND.test(x)).join(' '); // 요일 줄에 범위까지 적었으면
        for (const b of rest.length ? bits(rest[0]) : [pre || s0 || '']) { const q = s0 ? { subject: s0, name: b } : split(b, null), n = pre && rest.length && !squash(b).includes(squash(pre)) ? pre + ' ' + q.name : q.name; ok = add(days, q.subject, n, kind, tail) || ok; }
        if (!ok && !rest.some(x => isOff(plainOf(x))) && !isOff(subject || '')) res.skipped.push(raw.trim()); continue;
      }
      grid = null; const p = plainOf(l), bare = p.replace(/\s*[:：]\s*$/, '').trim(); if (!p) continue;
      if (isAsk(p)) { res.asks.push(p); continue; }
      let d, m;
      // 요일 제목: '월요일', '월요일 (12/28)', '12월 28일 월요일 계획'
      if ((d = dayOf(bare)) || ((m = bare.match(/^((?:\d{1,2}월\s*\d{1,2}일\s*)?[월화수목금토일]요일|\d{1,2}월\s*\d{1,2}일|\d{1,2}\/\d{1,2})\s*(?:[(（][^)）]*[)）])?\s*(?:계획|일정|학습|공부|[-–—:：].{0,20})?$/)) && !split(bare.slice(m[1].length).replace(/^[\s(（:：\-–—)）]+/, ''), null).subject && (d = dayOf(m[1])))) { cur = d; sect = null; continue; }
      // 과목 제목
      const hs = matchSubject(bare, ctx.subjects); if (hs && !(bullet && cur && !/[:：]$/.test(p))) { sect = hs.name; if (sharp && !cur) cur = null; continue; }
      // '월수금: 국어 엑셀러레이터, 영어 V단어28'
      if ((m = p.match(/^(.{1,24}?)\s*[:：→]\s*(.+)$/)) && (d = dayOf(m[1]))) { let s = sect; for (const b of each(d, m[2])) { const q = split(b, null); if (q.hit) s = q.subject; add(d, q.subject || s, q.name); } continue; }
      if (((m = p.match(/^((?:\d{2,4}\s*[-./년]\s*)?\d{1,2}\s*[-./월]\s*\d{1,2}\s*일?\s*(?:[(（][월화수목금토일][)）]|[월화수목금토일]요일)?)\s*[-–—,]?\s*(.+)$/)) && (d = dayOf(m[1]))) || ((m = p.match(/^(\S{1,12})\s*(?:[-–—]\s*|\s)(.+)$/)) && (d = dayOf(m[1])))) { const l2 = each(d, m[2]).map(b => split(b, sect)); if (l2.some(q => q.subject)) { let s = sect; for (const q of l2) { if (q.hit) s = q.subject; add(d, q.subject || s, q.name); } continue; } }
      // '국어 엑셀러레이터: 월~금', '국어 엑셀러레이터 (월수금)'
      m = null; if (!(cur && cur.k)) for (const x of p.matchAll(/\s*[:：→(（]\s*|\s+[-–—]\s+|\s+/g)) { const a = p.slice(0, x.index), z = p.slice(x.index + x[0].length).replace(/\s*[)）]$/, ''); if (a && z.length <= 24 && !dayOf(a) && (d = dayOf(z)) && (z.length > 1 || /[:：→(（\-–—]/.test(x[0]))) { m = a; break; } }
      if (m) { let s = sect; for (const b of each(d, m)) { const q = split(b, sect && !cur ? sect : null); if (q.hit) s = q.subject; add(d, q.subject || s, q.name); } continue; }
      if (/(?:[요다까죠]|세요|니다)[.!~]*$/.test(p) || p.length > 90 || /^(?:총|합계|팁|참고|주의|메모)(?:\s|[:：])/.test(p)) continue;
      const q = split(p, sect); if ((bullet || fence || cur || sect) && (q.subject || (cur && bullet))) { let s = q.subject; for (const b of each(cur, p)) { const z = split(b, null); if (z.hit) s = z.subject; else if (!s) s = z.subject || sect; add(cur, z.hit ? z.subject : sect || s, z.name); } }
    }
    if (other.length) { const r = parsePlan(other.join('\n'), ctx); res.fixed = r.fixed; res.ddays = r.ddays; res.mocks = r.mocks; res.skipped.push(...r.skipped); }
    // 요일도 과목도 찾지 못했으면 예전 방식으로 읽어서 이름만 남긴다
    if (!res.items.length && !res.dated.length && !other.length && !res.asks.length) {
      const r = parsePlan(text, ctx), on = /\d{1,2}\s*[/월.-]\s*\d{1,2}|오늘|내일/.test(text), dated = /요일|매일|평일|주말/.test(text);
      for (const t of r.tasks) add(on ? { k: [t.date] } : dated ? [dowOf(t.date)] : null, t.subject, t.title); for (const t of r.routines) add(t.days, t.subject, t.title);
      res.fixed = r.fixed; res.ddays = r.ddays; res.mocks = r.mocks; res.skipped.push(...r.skipped); res.asks = r.asks;
    }
    // 요일 줄에 범위까지 적은 것: 어느 줄이나 범위가 같으면 늘 하는 분량, 요일마다 다르면 돌아오는 그 요일의 진도
    for (const x of [...res.items]) {
      const l = x.rs.filter(r => r.range), kinds = new Set(l.map(r => squash(r.range))); delete x.rs; if (!l.length) continue;
      if (kinds.size === 1) { x.range = l[0].range; continue; }
      for (const r of l) for (const d of r.days) put([addDays(ctx.today, (d - dowOf(ctx.today) + 7) % 7)], x.subject, x.name, r.range);
      x.days = x.days.filter(d => !l.some(r => r.days.includes(d))); if (!x.days.length) res.items.splice(res.items.indexOf(x), 1);
    }
    res.dated.forEach((x, i) => { x.i = i; }); res.dated.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.i - b.i).forEach(x => { delete x.i; });
    for (const x of res.items) x.days.sort((a, b) => (a + 6) % 7 - (b + 6) % 7);
    return res;
  }
  const weekText = l => l.map(x => `${x.days.length === 7 ? '매일' : x.days.map(d => DOW[d]).join('')} | ${x.subject || '기타'} | ${x.name}${x.range ? ' | ' + x.range : ''}`);
  const datedText = l => l.map(x => `${x.date} | ${x.subject || '기타'} | ${x.name}${x.range ? ' | ' + x.range : ''}`);
  function context(state, now) {
    const st = state.settings, today = dayKey(now, st.startHour), pc = pace(state, now), L = [];
    L.push('[내 상황]', `- 오늘: ${short(today)}, 지금 ${hm(now)}`, `- 공부 가능 시간: ${st.begin}~${st.bed}${pc.rest ? `, ${pc.work}분 공부하고 ${pc.rest}분 쉼${pc.pomo ? '(뽀모도로)' : st.restAuto && habit(state, now) ? '(실제 기록 평균)' : ''}` : ''}`, `- 과목: ${state.subjects.map(s => s.name).join(', ')}`);
    for (const f of state.fixed) if (!f.date || f.date >= today) L.push(`- 공부 못 하는 시간: ${f.date ? short(f.date) : daysText(f.days)} ${f.start}~${f.end} ${f.name}`);
    for (const d of state.ddays.filter(d => d.date >= today).sort((a, b) => a.date < b.date ? -1 : 1)) L.push(`- D-${diffDays(today, d.date)}: ${d.name} (${d.date})`);
    if (state.routines.length) L.push('', '[지금 앱에 있는 요일 계획]', ...weekText(state.routines.map(r => ({ days: r.days, subject: (state.subjects.find(x => x.id === r.subjectId) || {}).name, name: r.title, range: r.range }))), '');
    for (const m of mocksBy(state).slice(-2)) L.push(`- 모의고사 ${m.date} ${m.name}: ` + mockCells(state, m).join(' / '));
    for (const s of state.subjects) { const w = whys(state, s.id, 3); if (w.all >= 2) L.push(`- ${s.name} 틀린 이유(최근 3번): ${w.list.map(([k, n]) => `${k} ${n}개`).join(', ')}`); }
    return L;
  }
  // 앱이 글자 그대로 읽는 양식. 날마다 범위가 달라지는 줄은 네 칸, 되풀이하는 줄은 세 칸
  const LAST = '보기는 모양만 보여 주는 거야. 보기에 있는 이름과 범위는 옮겨 적지 마.';
  const planFormat = (subjects, from) => { const S = subjects && subjects.length ? subjects.map(s => s.name) : ['국어', '수학', '영어'], a = S[0], b = S[1] || a, c = S[2] || a, d1 = from, d2 = addDays(from, 1); return ['[출력 양식] 앱이 한 글자씩 그대로 읽어. 아래를 정확히 지켜.',
    '코드 블록 하나에만, 한 줄에 하나씩. 줄은 두 가지고 섞어 써도 돼.', '',
    '① 날마다 할 범위가 달라지는 것 (칸 4개, 세로줄 3개)', '날짜 | 과목 | 교재·인강 이름 | 학습 범위', '',
    '② 범위 없이 요일마다 되풀이하는 것 (칸 3개, 세로줄 2개)', '요일 | 과목 | 교재·인강 이름', '',
    `- 날짜: ${d1} 모양으로 모든 줄에 다 써.`,
    '- 요일: 월, 화, 수, 목, 금, 토, 일. 여러 요일이면 월수금처럼 붙여 쓰고, 날마다 하면 매일.',
    `- 과목: ${S.join(', ')} 가운데 하나를 그대로.`,
    '- 교재·인강 이름: 이름만. 강 번호나 쪽수는 범위 칸에 써. 같은 교재는 모든 줄에서 글자까지 똑같이 써. 앱이 이 이름으로 공부 시간을 모아.',
    '- 학습 범위: 그날 할 강, 단원, 쪽, 문제 번호를 구체적으로. 이 칸 안에서는 | 를 쓰지 마.',
    '- 같은 날 같은 교재를 범위를 나눠서 하면 줄도 나눠.',
    '- 같은 교재를 ①과 ②에 둘 다 써도 돼. 앱이 하나로 합쳐.',
    '- ②를 쓸 때는 바뀐 것만이 아니라 계속할 것까지 모두 써. 앱이 요일 계획을 통째로 바꿔.',
    '- 쓰지 마: 예상 시간, 필수 표시, 공부 방법, 학원, 식사, 쉬는 시간, 합계, 제목 줄.', '',
    '보기', '```', `${d1} | ${b} | 개념 인강 | 1강 지수와 로그`, `${d1} | ${c} | 구문 교재 | 1~2과`, `${d2} | ${b} | 개념 인강 | 2강 로그함수`, `월수금 | ${a} | 기출문제집`, `매일 | ${c} | 단어장`, '```', LAST]; };
  const PLAN_END = '교재의 목차나 강의 수를 몰라서 범위를 정할 수 없으면 지어내지 말고, 계획 대신 질문만 3개까지 써. 다 알면 질문하지 말고 바로 써.';
  const span = (from, days) => { const to = addDays(from, days - 1), L = [`[기간] ${short(from)}부터 ${short(to)}까지`]; L.push(days <= 7 ? '날짜와 요일: ' + Array.from({ length: days }, (_, i) => short(addDays(from, i))).join(', ') : '월요일: ' + Array.from({ length: days }, (_, i) => addDays(from, i)).filter(k => dowOf(k) === 1).join(', ')); return L; };
  // 앱이 재서 알게 된 것: 한 번에 걸리는 시간, 어디까지 했는지, 못 끝낸 범위
  function progressLines(state, now) {
    const today = dayKey(now, state.settings.startHour), T = typicals(state, now), nm = id => (state.subjects.find(x => x.id === id) || (state.gone || []).find(x => x.id === id) || {}).name || '기타', L = [], books = new Map();
    for (const t of state.tasks) { const k = bookKey(t.subjectId, t.title), v = books.get(k) || { t, last: null, at: 0 }; if (t.done && t.range && t.done > v.at) { v.at = t.done; v.last = t; } if (t.date >= addDays(today, -21) || t.done > now - 21 * 24 * HOUR) v.live = true; books.set(k, v); }
    for (const v of [...books.values()].filter(v => v.live).slice(-25)) { const m = T.get(v.t.subjectId, v.t.title), bits = [m && `한 번에 보통 ${dur(m)}`, v.last && `마지막으로 끝낸 범위 ${v.last.range} (${v.last.date})`].filter(Boolean); if (bits.length) L.push(`- ${nm(v.t.subjectId)} ${v.t.title}: ${bits.join(', ')}`); }
    const left = state.tasks.filter(t => t.range && !t.done && !t.dropped && t.date <= today).sort((a, b) => a.date < b.date ? -1 : 1).slice(-30), next = state.tasks.filter(t => t.range && !t.done && t.date > today).length;
    const row = t => '- ' + datedText([{ date: t.date, subject: nm(t.subjectId), name: t.title, range: t.range }])[0];
    return [...(L.length ? ['', '[앱이 실제로 재서 안 것]', ...L] : []), ...(left.length ? ['', '[아직 못 끝낸 범위] 새 계획에 다시 넣어 줘.', ...left.map(row)] : []), ...(next ? ['', `앞으로의 범위 ${next}개가 앱에 이미 있어. 같은 기간을 새로 짜면 같은 교재의 범위는 새것으로 바뀌어.`] : [])];
  }
  const planPrompt = (state, now, o = {}) => { const from = o.from || addDays(dayKey(now, state.settings.startHour), 1), days = o.days || 7, w = (o.wish || '').trim(); return [
    '공부 계획을 앱에 넣을 거야. 네가 정할 것은 공부할 날짜, 과목, 교재, 그날의 학습 범위야. 걸리는 시간은 앱이 직접 재서 배우니까 적지 마. 이 대화에서 이미 정한 계획이 있으면 그대로 옮기고, 없으면 새로 짜 줘.', '', ...span(from, days), ...(w ? ['', '[쓰는 교재와 인강, 목표]', w] : []),
    '', ...context(state, now).filter(x => !/^- 모의고사 |틀린 이유/.test(x)), ...progressLines(state, now), ...(state.routines.length || state.tasks.some(t => t.range) ? ['', '위에 나온 교재를 쓸 때는 이름을 글자까지 그대로 써. 조금만 달라도 앱이 다른 교재로 봐.'] : []), '', ...planFormat(state.subjects, from), '', PLAN_END].join('\n').replace(/\n{3,}/g, '\n\n'); };
  const fixPrompt = (state, now) => ['방금 준 답을 앱이 읽지 못했어. 내용은 그대로 두고 아래 양식으로만 다시 써 줘. 학습 범위는 하나도 빼지 마. 코드 블록 밖에는 아무 말도 쓰지 마.', '', ...planFormat(state.subjects, addDays(dayKey(now, state.settings.startHour), 1))].join('\n');
  // 부탁한 글까지 통째로 붙여넣었을 때, 부탁한 글을 떼어 낸다. 남는 것이 없으면 null
  const stripAsk = text => { if (!text.includes('[출력 양식]')) return text; const cut = Math.max(...[PLAN_END, LAST].map(x => { const i = text.lastIndexOf(x); return i < 0 ? -1 : i + x.length; })); if (cut < 0) return text; const rest = text.slice(cut).trim(); return rest.length < 4 ? null : rest; };
  const mockCells = (state, m) => Object.entries(m.scores).map(([id, v]) => { const s = state.subjects.find(x => x.id === id) || (state.gone || []).find(x => x.id === id); return `${s ? s.name : '기타'} ${scoreText(v)}`; });
  const SHEET_PROMPT = ['이 성적표(또는 채점 결과) 사진에서 점수를 읽어서 아래 형식으로만 적어 줘. 앱이 이 줄을 읽어.', '사진에 없거나 흐려서 확실하지 않은 값은 - 로 두고 절대 추측하지 마. 이름, 학교, 수험번호는 적지 마.', '학력평가나 모의평가처럼 전국 단위 시험이면 학평, 학원이나 사설 시험이면 사설 이라고 써.', '', '```', '성적 | 날짜 | 시험 이름 | 학평 | 과목 | 원점수 | 표준점수 | 백분위 | 등급', '성적 | 2026-10-14 | 10월 학평 | 학평 | 수학 | 원점수 84 | 표준 131 | 백분위 92 | 등급 2', '성적 | 2026-10-14 | 10월 학평 | 학평 | 영어 | 원점수 87 | - | - | 등급 2', '```', '과목 하나에 한 줄씩. 시험 날짜가 사진에 없으면 먼저 나에게 물어봐.'].join('\n');
  function mockPrompt(state, now) {
    const h = state.settings.startHour, today = dayKey(now, h), L = ['내 모의고사 기록이야. 점수를 위로하거나 칭찬하지 말고 아래 순서로 분석해 줘.', '1. 과목별로 오르는지 내리는지. 한 번의 변화는 시험 난이도 때문일 수 있으니 원점수보다 백분위와 등급을 먼저 보고, 자료가 적으면 적다고 말해 줘.', '2. 가장 먼저 손봐야 할 것 2가지와 그 근거. 근거는 아래 기록에서만 찾고, 추측이면 추측이라고 써 줘.', '3. 그 2가지를 반영한 앞으로 7일 계획을 맨 아래 양식으로 적어 줘. 내가 말하지 않은 교재 이름이나 범위는 지어내지 마.', '', ...context(state, now).filter(x => !x.startsWith('- 모의고사 ') && !/틀린 이유/.test(x)), '', '[모의고사 기록]'];
    for (const m of mocksBy(state).slice(-10)) { L.push(`${m.date} ${m.name} (${m.kind === 'own' ? '학원·사설' : '전국 단위'})`); for (const [id, v] of Object.entries(m.scores)) { const s = state.subjects.find(x => x.id === id) || (state.gone || []).find(x => x.id === id), w = whyText(v); L.push(`  ${s ? s.name : '기타'}: ${scoreText(v)}${v.min ? `, ${v.min}분 걸림` : ''}${w ? `, 틀린 이유 ${w}` : ''}${v.weak ? `, 약했던 부분 ${v.weak}` : ''}`); } }
    const g = state.subjects.filter(s => state.goals[s.id]); if (g.length) L.push('', '[목표 등급] ' + g.map(s => `${s.name} ${state.goals[s.id]}`).join(', '));
    const st = []; for (const s of state.subjects) { const list = mocksBy(state).filter(m => m.scores[s.id]).map(m => ({ date: m.date })), b = studyBefore(state, s.id, list, now); b.forEach((v, i) => { if (v != null) st.push(`- ${s.name}: ${list[i - 1].date} 다음부터 ${list[i].date} 전까지 하루 평균 ${dur(v)}`); }); }
    if (st.length) L.push('', '[시험 사이에 실제로 공부한 시간]', ...st.slice(-18));
    const sp = speedLines(state, now); if (sp.length) L.push('', '[과목별 속도]', ...sp);
    L.push(...progressLines(state, now), '', ...span(addDays(today, 1), 7), '', ...planFormat(state.subjects, addDays(today, 1)));
    return L.join('\n');
  }
  function reviewPrompt(state, now) {
    const h = state.settings.startHour, today = dayKey(now, h), L = ['지난 7일 공부 기록이야. 총 공부 시간 칭찬은 빼고, 계획과 실제가 어긋난 이유를 기록에서 찾아서 다음 주에 바꿀 것 딱 2개만 골라 줘. 기록에 없는 건 추측이라고 말해 줘. 마지막에는 그 2개를 반영한 앞으로 7일 계획을 맨 아래 양식으로 적어 줘. 내가 말하지 않은 교재 이름이나 범위는 지어내지 마.', '', ...context(state, now), '', '[지난 7일]'];
    const sp = spentMap(state, now);
    const born = [...state.sessions.map(x => dayKey(x.s, h)), ...state.tasks.map(t => t.date)].sort()[0] || today; // 앱을 쓰기 전 날은 뺀다
    for (let i = 6; i >= 0; i--) {
      const k = addDays(today, -i); if (k < born) continue;
      const list = daySessions(state, k, now), tasks = tasksOn(state, k), done = tasks.filter(t => t.done);
      const subj = [...bySubject(list)].map(([id, v]) => { const s = state.subjects.find(x => x.id === id); return (s ? s.name : '기타') + ' ' + dur(v); }).join(', ');
      L.push(`${short(k)}: 공부 ${dur(sum(list))}${list.length ? ` (${hm(list[0].s)} 시작, ${hm(list[list.length - 1].e)} 끝)` : ''}, 할 일 ${done.length}/${tasks.length}개 완료`);
      if (subj) L.push('  ' + subj);
      for (const t of tasks.filter(t => !t.done)) L.push(`  못 끝냄: ${t.title}${t.range ? ' ' + t.range : ''}${t.est && !t.auto ? ` 예상 ${t.est}분` : ''}, 실제로 쓴 시간 ${dur(sp.get(t.id) || 0)}`);
      for (const t of done) { const r = sp.get(t.id); if (t.est && !t.auto && r > 3 && Math.abs(r / t.est - 1) > .4) L.push(`  예상과 다름: ${t.title}${t.range ? ' ' + t.range : ''} 예상 ${t.est}분, 실제 ${Math.round(r)}분${fair(t.est, r) ? '' : ' (타이머를 늦게 켰거나 늦게 끈 것으로 보임)'}`); }
    }
    const s = speedLines(state, now); if (s.length) L.push('', '[과목별 속도]', ...s);
    const foc = [0, 0, 0, 0], seen = new Set();
    for (const x of state.sessions) if (x.focus && x.e > now - 7 * 24 * HOUR && !seen.has(x.run)) { seen.add(x.run); foc[x.focus]++; }
    if (foc[1] + foc[2] + foc[3]) L.push('', `[내가 매긴 집중도] 잘 됨 ${foc[3]}번, 보통 ${foc[2]}번, 흐트러짐 ${foc[1]}번`);
    L.push(...progressLines(state, now), '', ...span(addDays(today, 1), 7), '', ...planFormat(state.subjects, addDays(today, 1)));
    return L.join('\n');
  }

  return { toneOf, MIN, HOUR, DOW, pad, keyOf, dayKey, dayStart, addDays, dowOf, diffDays, atMs, dur, clock, clockText, hm, dateText, uid, fresh, normalize, live, clip, sum, daySessions, bySubject, spent, cutOut, fair, isAsk, overrun, habit, pace, spentMap, speeds, remaining, DEFAULT_EST, fixedOn, tasksOn, byOrder, forecast, trim, usual, cells, quick, parsePlan, parseWeek, nameOnly, splitName, weekText, datedText, bookKey, byBook, planPrompt, planFormat, fixPrompt, stripAsk, typicals, FIRST_EST, progress, halves, readDate, readDuration, readRange, readDays, matchSubject, daysText, reviewPrompt, groupsOn, betterUp, WHY, ABS, PCT, METRIC, fullOf, absCut, absGrade, mocksBy, series, studyBefore, trend, whys, scoreText, whyText, mockPrompt, SHEET_PROMPT };
});
