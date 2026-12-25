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
      subjects: [['국어', 0], ['수학', 1], ['영어', 2], ['통합사회', 3], ['통합과학', 4], ['한국사', 5]].map(([name, color]) => ({ id: uid(), name, color })),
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
    for (const k of ['routines', 'fixed', 'ddays', 'mocks']) if (!Array.isArray(s[k])) s[k] = [];
    if (!s.goals || typeof s.goals !== 'object') s.goals = {};
    s.mocks = s.mocks.filter(m => m && m.id && /^\d{4}-\d\d-\d\d$/.test(m.date) && m.scores && typeof m.scores === 'object');
    if (!s.days || typeof s.days !== 'object') s.days = {};
    s.sessions = s.sessions.filter(x => x && x.e > x.s);
    s.tasks = s.tasks.filter(x => x && x.id && x.title && /^\d{4}-\d\d-\d\d$/.test(x.date));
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
      if (!t.done || !t.est || real < 3 || real > t.est * 4) continue;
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
  const DEFAULT_EST = 30;
  // need: 마지막으로 분량을 적은 뒤로 더 걸릴 시간, gone: 그 뒤로 흐른 시간
  function outlook(task, speed, used) {
    const total = (task.est || DEFAULT_EST) * (speed ? speed.ratio : 1);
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
  function pace(state, now) { const st = state.settings; return (st.restAuto && st.rest && habit(state, now)) || { work: st.work, rest: st.rest }; }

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
  // 화면에서 과목별로 묶어 보여 주므로, 끝나는 시각도 같은 순서로 계산한다. 과목 순서는 맨 앞 할 일을 따른다.
  function groupsOn(state, key) {
    const m = new Map();
    for (const t of state.tasks.filter(t => t.date === key).sort(byOrder)) { const g = t.subjectId || ''; if (!m.has(g)) m.set(g, []); m.get(g).push(t); }
    return m;
  }
  const tasksOn = (state, key) => [].concat(...groupsOn(state, key).values());

  function forecast(state, key, now, opt) {
    opt = opt || {};
    const st = state.settings, h = st.startHour, today = dayKey(now, h);
    const skip = opt.skip || new Set();
    const act = key === today ? state.active : null;
    const sp = spentMap(state, now), spd = opt.speeds || speeds(state, now);
    let queue = tasksOn(state, key).filter(t => !t.done && !skip.has(t.id))
      .map(t => ({ id: t.id, subjectId: t.subjectId, at: t.at ? atMs(key, t.at, h) : 0, left: remaining(t, spd.get(t.subjectId), sp.get(t.id) || 0) * MIN }));
    if (act && act.taskId) {
      const i = queue.findIndex(q => q.id === act.taskId);
      if (i >= 0) { const [q] = queue.splice(i, 1); q.at = 0; q.first = true; queue.unshift(q); }
    }
    let t = key === today ? now : atMs(key, st.begin, h);
    const running = !!(act && act.runFrom), { work: W, rest: R } = opt.pace || pace(state, now);
    // 지금 측정 중이면 이미 시작된 고정 일정은 무시한다(실제로 공부하고 있으므로).
    const blocks = fixedOn(state, key).filter(b => b.e > t && !(running && b.s <= t));
    const segs = [], work = queue.reduce((x, q) => x + q.left, 0) / MIN;
    let streak = 0, begun = null;
    if (running && R) streak = Math.min(now - act.runFrom, W * MIN - 1);
    const jump = () => { for (const b of blocks) if (t >= b.s && t < b.e) { t = b.e; streak = 0; } };
    while (queue.length) {
      jump();
      let i = queue[0].first ? 0 : queue.findIndex(q => q.at && q.at <= t);
      if (i < 0) i = queue.findIndex(q => !q.at);
      if (i < 0) { queue.sort((a, b) => a.at - b.at); t = Math.max(t, queue[0].at); streak = 0; continue; }
      const q = queue[i];
      let len = q.left;
      if (R && W) len = Math.min(len, W * MIN - streak);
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
      if (R && W && streak >= W * MIN - 1 && queue.length) { t += R * MIN; streak = 0; }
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
    s = s.trim().replace(/^약\s*/, '').replace(/\s*(정도|소요|예정)$/, '');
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
  const LEN = '(?:\\d+(?:\\.\\d+)?\\s*(?:시간|분)?\\s*[~–—\\-]\\s*)?(?:\\d+(?:\\.\\d+)?\\s*시간(?:\\s*\\d+\\s*분|\\s*반)?|\\d+\\s*분)';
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
    const m = fullClock(s).match(new RegExp('^' + CLOCK + '\\s*(?:부터)?\\s*(?:[~\\-–—]\\s*' + CLOCK + ')?\\s*(?:까지)?$'));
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
    s = s.trim().replace(/\s*[\(（\[]?\s*[월화수목금토일](?:요일)?\s*[\)）\]]\s*$/, '').replace(/\s+[월화수목금토일]요일$/, '').trim();
    const rel = { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 };
    if (s in rel) return addDays(today, rel[s]);
    let m;
    if ((m = s.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?\.?$/))) return validDate(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})\s*월\s*(\d{1,2})\s*일$/)) || (m = s.match(/^(\d{1,2})[/.](\d{1,2})\.?$/)) || (m = s.match(/^(\d{2})-(\d{2})$/))) {
      const y = +today.slice(0, 4), k = validDate(y, +m[1], +m[2]);
      if (!k) return validDate(y + 1, +m[1], +m[2]);
      const gap = diffDays(today, k);
      if (gap < -180) return validDate(y + 1, +m[1], +m[2]);
      if (gap > 200) return validDate(y - 1, +m[1], +m[2]) || k;
      return k;
    }
    if ((m = s.match(/^(이번\s*주|다음\s*주)?\s*([월화수목금토일])요일$/))) {
      const w = DOW.indexOf(m[2]);
      if (m[1]) { // 한 주는 월요일부터
        const mon = addDays(today, -((dowOf(today) + 6) % 7)), k = addDays(mon, (w + 6) % 7);
        return /다음/.test(m[1]) ? addDays(k, 7) : k;
      }
      return addDays(today, (w - dowOf(today) + 7) % 7);
    }
    return null;
  }
  function readDays(s) {
    s = s.replace(/\s|매주|마다|요일|,|·|\//g, '');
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
    const m = title.match(new RegExp('(\\d{1,4})\\s*(' + UNIT + ')(?![가-힣]*차)'));
    if (!m || +m[1] < 2 || /\d+\s*[~\-]\s*$/.test(title.slice(0, m.index))) return {};
    return { amount: +m[1], unit: m[2] === '페이지' ? '쪽' : m[2] === '문제' ? '문항' : m[2] };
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

  // "수학 기출 20문항 50분 내일 필수" 한 줄 → 할 일
  function quick(text, ctx) {
    let s = ' ' + fullClock(text.replace(EMOJI, ' ').replace(/★/g, ' ').replace(/^\s*\d{1,2}\s*교시(?=[\s(:：])/, ' ')).trim() + ' ';
    const out = { date: null, est: null, at: null, must: STAR.test(text), subject: null }; if (out.must) out.star = true;
    const url = s.match(/https?:\/\/[^\s<>"']+/); if (url) { out.link = url[0].replace(/[),.]+$/, ''); s = s.replace(url[0], ' '); }
    const take = (re, fn) => { const m = s.match(re); if (!m) return; const r = fn(m); if (r === false) return; s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); };
    take(/\s\(?(꼭|필수|!!)\)?(?=\s)/u, () => { out.must = true; out.star = false; });
    take(/[\s(](이번\s*주\s*[월화수목금토일]요일|다음\s*주\s*[월화수목금토일]요일|오늘|내일|모레|글피|[월화수목금토일]요일|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}월\s*\d{1,2}일|\d{1,2}\/\d{1,2}(?!\s*(?:지점|정도|쯤|분량|만큼|등분|씩|이상|이하|완료|회독|진도|범위)))(?:까지|에)?[)]?(?=\s)/, m => { const d = readDate(m[1], ctx.today); if (!d) return false; out.date = d; });
    take(new RegExp('[\\s(]' + CLOCK + '\\s*[~\\-–—]\\s*' + CLOCK + '[)\\]]?(?=\\s|[:：,](?:\\s|$))'), m => { const r = readRange(m[0].replace(/[()\]]/g, '').trim()); if (!r) return false; out.at = r.start; out.est = r.est; });
    if (!out.at) take(new RegExp('[\\s(]' + CLOCK + '(?:에|부터)?[)]?(?=\\s|[:：,](?:\\s|$))'), m => { const r = readRange(m[0].replace(/[()]|에\s*$|부터\s*$/g, '').trim()); if (!r) return false; out.at = r.start; });
    if (!out.est) take(new RegExp('[\\s(\\[]약?\\s*(' + LEN + ')(?:\\s*(?:정도|동안))?[)\\]]?(?=\\s)'), m => { const d = readDuration(m[1]); if (!d) return false; out.est = d; });
    // '09:00~09:50 고전시가 분석 50분'처럼 시각과 걸리는 시간을 둘 다 적은 경우, 제목에 시간이 남지 않게 한다.
    else take(new RegExp('[\\s(\\[]약?\\s*(' + LEN + ')(?:\\s*(?:정도|동안|소요))?[)\\]]?\\s*$'), m => { const d = readDuration(m[1]); if (!d) return false; if (d < out.est) out.est = d; });
    s = s.replace(/\(\s*\)|\[\s*\]/g, ' ').replace(/\s+/g, ' ').trim().trim();
    const tidy = x => x.replace(/^[-–—:,→/·+\s]+|[-–—:,→/·+\s]+$/g, '').replace(/^\(([^()]*)\)$/, '$1').trim();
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
    text = String(text || '').replace(/\r/g, '').replace(/[\u200b\ufeff]/g, '').replace(/｜/g, '|');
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
      return l;
    });
    const piped = lines.some(l => (l.match(/\|/g) || []).length >= 2 && !/^[\s|:\-]+$/.test(l) && /\d/.test(l));
    const HEAD = /^(?:요일|시간|시간대|시각|교시|순서|번호|영역|내용|학습.{0,6}|공부.{0,6}|활동|일정|계획|분량|범위|교재|소요.{0,4}|걸리는.{0,4}|목표|비고|메모|필수|중요도?|체크|완료|우선순위|no\.?|#)$/i;
    const NOISE = /^(?:총|합계|전체|총합)(?:\s|[:：])|^총\s*공부|^(?:팁|tip|참고|주의|메모|note|한마디|응원|포인트|이유|목표|전략|핵심)\s*[:：]/i;
    // 제목 줄에서 날짜 찾기: "금요일 (12/25)", "12월 25일 — 수학의 날", "2일차"
    const headDate = h => {
      let d = readDate(h, ctx.today), m; if (d) return d;
      if ((m = h.match(/^(?:day\s*(\d{1,2})|(\d{1,2})\s*일\s*차)(?=\s|$|[:：()\-–—,])/i))) return addDays(base, +(m[1] || m[2]) - 1);
      if ((m = h.match(/\d{4}\s*[-.년]\s*\d{1,2}\s*[-.월]\s*\d{1,2}\s*일?|\d{1,2}\s*월\s*\d{1,2}\s*일|(?:^|[\s(（])\d{1,2}\/\d{1,2}(?!\d)/)) && (d = readDate(m[0].replace(/[(（]/, ''), ctx.today))) return d;
      if ((m = h.match(/^(오늘|내일|모레|(?:이번\s*주\s*|다음\s*주\s*)?[월화수목금토일]요일)(?=\s|$|[:：()\-–—,!])/))) return readDate(m[1], ctx.today);
      return null;
    };
    const dayCell = x => readDate(x, ctx.today) || (/^[월화수목금토일]$/.test(x) ? readDate(x + '요일', ctx.today) : null);
    let date = null, grid = null, blk = 0; const items = [];
    for (const rawLine of lines) {
      let l = rawLine.trim();
      if (!l) { grid = null; continue; }
      if (/^```/.test(l) || /^[\s|:\-=*_+]+$/.test(l)) continue;
      const bullet = /^(?:[-*•▪·◦‣]|\d{1,2}[.)]|[☐□◻⬜✅])\s+|^\[[ xX]\]/.test(l), indent = rawLine.replace(/\t/g, '    ').match(/^ */)[0].length;
      l = l.replace(/^(?:[-*•▪·◦‣]\s+|\d{1,2}[.)]\s+)/, '').replace(/^\[[ xX]\]\s*/, '').replace(/^[☐□◻⬜✅]\s*/, '').replace(/^>\s*/, '');
      const star = STAR.test(l); if (!l.includes('|')) l = l.replace(EMOJI, '').replace(/★/g, '').trim(); if (!l) continue;
      const plain = l.replace(/\*\*|__/g, '').trim();
      const head = plain.replace(/^#+\s*/, '').replace(/^[^\d가-힣A-Za-z(]+/, '').replace(/[:：]\s*$/, '').trim();
      if (!l.includes('|')) {
        grid = null;
        if (isAsk(plain) && !/^#/.test(plain)) { res.asks.push(plain); blk++; continue; }
        const titled = /^#/.test(plain) || /^\*\*.*\*\*[:：]?$/.test(l) || /[:：]\s*$/.test(plain) || !bullet, hasDur = /\d+\s*분|\d+\s*시간(?!표)/.test(head), strong = /^#|^\*\*/.test(l);
        const only = readDate(head, ctx.today), d = only || (titled && (!hasDur || strong) && !/^\d{1,2}:\d{2}/.test(head) ? headDate(head) : null);
        if (d) { date = d; items.push({ date: d, mark: true }); continue; }
        if (piped || /^#/.test(plain) || NOISE.test(head)) continue;
        if (!bullet && !/\d+\s*분|\d+\s*시간|\d{1,2}:\d{2}|\d{1,2}\s*시(?:\s|[~\-–:：])/.test(plain)) continue;
        items.push({ indent, plain, raw: rawLine.trim(), date, star, blk }); continue;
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
      if (/^(고정|일정|약속)$/.test(first)) {
        let days = null, date = null, r = null, name = '';
        for (const x of c.slice(1)) { const R = readRange(x), D = readDays(x); if (!r && R && R.end) r = R; else if (!date && !days && readDate(x, ctx.today)) date = readDate(x, ctx.today); else if (!date && !days && D) days = D; else name = name || x; }
        if (date && r) res.fixed.push({ days: [], date, start: r.start, end: r.end, name: name || '일정' }); else if (days && r) res.fixed.push({ days, start: r.start, end: r.end, name: name || '일정' }); else res.skipped.push(rawLine.trim());
        continue;
      }
      const t = { date: null }, rest = []; let days = null;
      for (const x of c) {
        if (!x || x === '-' || x === '–' || /^\d{1,2}\s*교시$/.test(x)) continue;
        let v;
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
      const known = rest.findIndex(x => ctx.subjects.some(s => squash(s.name) === squash(x)));
      // 과목 칸이 따로 없는 표에서는 첫 칸이 할 일이다. 과목 이름은 짧고 숫자가 없다.
      if (rest.length > 1 && (known >= 0 || matchSubject(rest[0], ctx.subjects) || /^[^\d\[\]:：]{1,8}$/.test(rest[0]))) {
        t.subject = rest.splice(known >= 0 ? known : 0, 1)[0];
      } else if (rest.length > 1) { const q = quick(rest[0], ctx); t.subject = q.subject; rest[0] = q.title || rest[0]; } else if (rest.length === 1) { const q = quick(rest[0], ctx); t.subject = q.subject; rest[0] = q.title || rest[0]; if (!t.est) t.est = q.est; }
      t.title = rest[0]; if (rest[1]) t.title += ' ' + rest.slice(1).join(' ');
      if (!t.date && !days) t.date = date;
      if (t.subject) { const hit = matchSubject(t.subject, ctx.subjects); if (hit) { if (squash(hit.name) !== squash(t.subject) && !squash(t.title || '').includes(squash(t.subject))) t.title = t.subject + ' ' + (t.title || ''); t.subject = hit.name; } }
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
  function context(state, now) {
    const st = state.settings, today = dayKey(now, st.startHour), pc = pace(state, now), L = [];
    L.push('[내 상황]', `- 오늘: ${short(today)}, 지금 ${hm(now)}`, `- 공부 가능 시간: ${st.begin}~${st.bed}${pc.rest ? `, ${pc.work}분 공부하고 ${pc.rest}분 쉼${st.restAuto && habit(state, now) ? '(실제 기록 평균)' : ''}` : ''}`, `- 과목: ${state.subjects.map(s => s.name).join(', ')}`);
    for (const f of state.fixed) if (!f.date || f.date >= today) L.push(`- 공부 못 하는 시간: ${f.date ? short(f.date) : daysText(f.days)} ${f.start}~${f.end} ${f.name}`);
    for (const d of state.ddays.filter(d => d.date >= today).sort((a, b) => a.date < b.date ? -1 : 1)) L.push(`- D-${diffDays(today, d.date)}: ${d.name} (${d.date})`);
    for (const r of state.routines) L.push(`- 이미 반복 등록됨(다시 넣지 말 것): ${daysText(r.days)} ${r.title}${r.est ? ' ' + r.est + '분' : ''}`);
    for (const m of mocksBy(state).slice(-2)) L.push(`- 모의고사 ${m.date} ${m.name}: ` + mockCells(state, m).join(' / '));
    for (const s of state.subjects) { const w = whys(state, s.id, 3); if (w.all >= 2) L.push(`- ${s.name} 틀린 이유(최근 3번): ${w.list.map(([k, n]) => `${k} ${n}개`).join(', ')}`); }
    return L;
  }
  const planFormat = from => ['[답 형식] 설명은 짧게, 계획은 반드시 아래처럼 코드 블록 하나에 한 줄에 하나씩. 앱이 이 줄을 읽어서 체크리스트로 만들어.', '```',
    '날짜 | 과목 | 할 일(분량 포함) | 예상 시간 | 필수',
    `${from} | 수학 | 수열 기출 20문항 | 60분 | 필수`,
    `${from} | 영어 | 독해 5지문 | 40분 |`, '```',
    '매일 반복할 일은 날짜 대신 매일, 평일, 월수금처럼 쓰고, 시작 시각을 정해야 하는 일은 줄 끝에 | 19:00 을 붙여.', `식사나 약속처럼 공부를 못 하는 시간은 할 일로 쓰지 말고 이렇게 써: 일정 | ${from} | 18:00~20:00 | 저녁 약속`, '쉬는 시간은 앱이 알아서 넣으니 쓰지 마.'];
  function planPrompt(state, now, o) {
    const L = ['너는 내 공부 계획을 짜 주는 코치야. 아래 정보를 보고 계획을 만들어 줘.', '', ...context(state, now)];
    const sp = speedLines(state, now), today = dayKey(now, state.settings.startHour), days = [];
    for (let i = 1; i <= 14; i++) { const m = sum(daySessions(state, addDays(today, -i), now)); if (m >= 10) days.push(m); }
    const avg = days.length >= 3 ? days.reduce((a, b) => a + b, 0) / days.length : 0;
    if (avg) L.splice(L.findIndex(x => x.startsWith('- 과목:')), 0, `- 실제로 공부한 시간: 최근 하루 평균 ${dur(avg)}, 가장 많이 한 날 ${dur(Math.max(...days))}`);
    if (sp.length) L.push('', '[실제로 재 본 내 속도]', ...sp);
    const left = state.tasks.filter(t => !t.done && t.date <= o.to).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : byOrder(a, b));
    if (left.length) {
      L.push('', '[아직 안 끝난 일]');
      for (const t of left.slice(0, 40)) { const s = state.subjects.find(x => x.id === t.subjectId); L.push(`- ${t.date < today ? '밀림, ' : ''}${t.date} ${s ? s.name + ' ' : ''}${t.title}${t.est ? ' ' + t.est + '분' : ''}${t.did && t.amount ? ` (${t.did}${t.unit || ''}까지 함)` : ''}`); }
    }
    L.push('', '[하고 싶은 것]', o.wish && o.wish.trim() ? o.wish.trim() : '- (특별히 없음. 위 정보만 보고 짜 줘)', '', '[만들 기간]', `${short(o.from)}${o.to !== o.from ? ' ~ ' + short(o.to) : ' 하루'}`, '',
      '[규칙]',
      '1. 할 일 하나는 20~90분. 더 길면 나눠 줘.',
      '2. 내가 말하지 않은 교재 이름이나 쪽수는 지어내지 마. 꼭 필요한 정보가 없으면 계획을 짜기 전에 먼저 물어봐(3개까지).',
      '3. 예상 시간에는 여유를 더하지 마. 앱이 위의 배율을 자동으로 곱해. 대신 하루 총량은 배율을 곱한 값과 쉬는 시간을 더해도 공부 가능 시간 안에 들어오게 해.',
      avg ? `   하루 총량은 실제 평균(${dur(avg)})에서 크게 벗어나지 않게, 많아도 ${dur(avg * 1.25)}까지만.` : '   하루에 몇 시간 공부할 수 있는지 적혀 있지 않으면 먼저 물어봐.',
      '4. 하루의 15%쯤은 비워 두고, 그날 못 하면 안 되는 일에만 마지막 칸에 필수 라고 써. 하루 2개까지.',
      '5. [아직 안 끝난 일]은 이미 앱에 있으니 답에 다시 쓰지 말고, 거기 드는 시간은 그날 총량에 포함해서 계산해.',
      `6. 오늘(${today}) 계획이면 이미 지난 시간은 빼고 지금 시각부터 남은 시간만 써.`,
      '', ...planFormat(o.from));
    return L.join('\n');
  }
  const mockCells = (state, m) => Object.entries(m.scores).map(([id, v]) => { const s = state.subjects.find(x => x.id === id) || (state.gone || []).find(x => x.id === id); return `${s ? s.name : '기타'} ${scoreText(v)}`; });
  const SHEET_PROMPT = ['이 성적표(또는 채점 결과) 사진에서 점수를 읽어서 아래 형식으로만 적어 줘. 앱이 이 줄을 읽어.', '사진에 없거나 흐려서 확실하지 않은 값은 - 로 두고 절대 추측하지 마. 이름, 학교, 수험번호는 적지 마.', '학력평가나 모의평가처럼 전국 단위 시험이면 학평, 학원이나 사설 시험이면 사설 이라고 써.', '', '```', '성적 | 날짜 | 시험 이름 | 학평 | 과목 | 원점수 | 표준점수 | 백분위 | 등급', '성적 | 2026-10-14 | 10월 학평 | 학평 | 수학 | 원점수 84 | 표준 131 | 백분위 92 | 등급 2', '성적 | 2026-10-14 | 10월 학평 | 학평 | 영어 | 원점수 87 | - | - | 등급 2', '```', '과목 하나에 한 줄씩. 시험 날짜가 사진에 없으면 먼저 나에게 물어봐.'].join('\n');
  function mockPrompt(state, now) {
    const h = state.settings.startHour, today = dayKey(now, h), L = ['내 모의고사 기록이야. 점수를 위로하거나 칭찬하지 말고 아래 순서로 분석해 줘.', '1. 과목별로 오르는지 내리는지. 한 번의 변화는 시험 난이도 때문일 수 있으니 원점수보다 백분위와 등급을 먼저 보고, 자료가 적으면 적다고 말해 줘.', '2. 가장 먼저 손봐야 할 것 2가지와 그 근거. 근거는 아래 기록에서만 찾고, 추측이면 추측이라고 써 줘.', '3. 그 2가지를 내일부터 7일 안에 할 일로 바꿔서 맨 아래 형식으로 적어 줘(7줄 이내). 내가 말하지 않은 교재 이름은 지어내지 마.', '', ...context(state, now).filter(x => !x.startsWith('- 모의고사 ') && !/틀린 이유/.test(x)), '', '[모의고사 기록]'];
    for (const m of mocksBy(state).slice(-10)) { L.push(`${m.date} ${m.name} (${m.kind === 'own' ? '학원·사설' : '전국 단위'})`); for (const [id, v] of Object.entries(m.scores)) { const s = state.subjects.find(x => x.id === id) || (state.gone || []).find(x => x.id === id), w = whyText(v); L.push(`  ${s ? s.name : '기타'}: ${scoreText(v)}${v.min ? `, ${v.min}분 걸림` : ''}${w ? `, 틀린 이유 ${w}` : ''}${v.weak ? `, 약했던 부분 ${v.weak}` : ''}`); } }
    const g = state.subjects.filter(s => state.goals[s.id]); if (g.length) L.push('', '[목표 등급] ' + g.map(s => `${s.name} ${state.goals[s.id]}`).join(', '));
    const st = []; for (const s of state.subjects) { const list = mocksBy(state).filter(m => m.scores[s.id]).map(m => ({ date: m.date })), b = studyBefore(state, s.id, list, now); b.forEach((v, i) => { if (v != null) st.push(`- ${s.name}: ${list[i - 1].date} 다음부터 ${list[i].date} 전까지 하루 평균 ${dur(v)}`); }); }
    if (st.length) L.push('', '[시험 사이에 실제로 공부한 시간]', ...st.slice(-18));
    const sp = speedLines(state, now); if (sp.length) L.push('', '[과목별 속도]', ...sp);
    L.push('', ...planFormat(addDays(today, 1)));
    return L.join('\n');
  }
  function reviewPrompt(state, now) {
    const h = state.settings.startHour, today = dayKey(now, h), L = ['지난 7일 공부 기록이야. 총 공부 시간 칭찬은 빼고, 계획과 실제가 어긋난 이유를 기록에서 찾아서 다음 주에 바꿀 것 딱 2개만 골라 줘. 기록에 없는 건 추측이라고 말해 줘. 마지막에는 그 2개를 내일부터 7일 안에 할 일로 바꿔서 맨 아래 형식으로 적어 줘(5줄 이내).', '', ...context(state, now), '', '[지난 7일]'];
    const sp = spentMap(state, now);
    const born = [...state.sessions.map(x => dayKey(x.s, h)), ...state.tasks.map(t => t.date)].sort()[0] || today; // 앱을 쓰기 전 날은 뺀다
    for (let i = 6; i >= 0; i--) {
      const k = addDays(today, -i); if (k < born) continue;
      const list = daySessions(state, k, now), tasks = tasksOn(state, k), done = tasks.filter(t => t.done);
      const subj = [...bySubject(list)].map(([id, v]) => { const s = state.subjects.find(x => x.id === id); return (s ? s.name : '기타') + ' ' + dur(v); }).join(', ');
      L.push(`${short(k)}: 공부 ${dur(sum(list))}${list.length ? ` (${hm(list[0].s)} 시작, ${hm(list[list.length - 1].e)} 끝)` : ''}, 할 일 ${done.length}/${tasks.length}개 완료`);
      if (subj) L.push('  ' + subj);
      for (const t of tasks.filter(t => !t.done)) L.push(`  못 끝냄: ${t.title}${t.est ? ` 예상 ${t.est}분` : ''}, 실제로 쓴 시간 ${dur(sp.get(t.id) || 0)}`);
      for (const t of done) { const r = sp.get(t.id); if (t.est && r > 3 && Math.abs(r / t.est - 1) > .4) L.push(`  예상과 다름: ${t.title} 예상 ${t.est}분, 실제 ${Math.round(r)}분${fair(t.est, r) ? '' : ' (타이머를 늦게 켰거나 늦게 끈 것으로 보임)'}`); }
    }
    const s = speedLines(state, now); if (s.length) L.push('', '[과목별 속도]', ...s);
    const foc = [0, 0, 0, 0], seen = new Set();
    for (const x of state.sessions) if (x.focus && x.e > now - 7 * 24 * HOUR && !seen.has(x.run)) { seen.add(x.run); foc[x.focus]++; }
    if (foc[1] + foc[2] + foc[3]) L.push('', `[내가 매긴 집중도] 잘 됨 ${foc[3]}번, 보통 ${foc[2]}번, 흐트러짐 ${foc[1]}번`);
    L.push('', ...planFormat(addDays(today, 1)));
    return L.join('\n');
  }

  return { MIN, HOUR, DOW, pad, keyOf, dayKey, dayStart, addDays, dowOf, diffDays, atMs, dur, clock, clockText, hm, dateText, uid, fresh, normalize, live, clip, sum, daySessions, bySubject, spent, cutOut, fair, isAsk, overrun, habit, pace, spentMap, speeds, remaining, DEFAULT_EST, fixedOn, tasksOn, byOrder, forecast, trim, usual, cells, quick, parsePlan, readDate, readDuration, readRange, readDays, matchSubject, daysText, planPrompt, reviewPrompt, groupsOn, betterUp, WHY, ABS, PCT, METRIC, fullOf, absCut, absGrade, mocksBy, series, studyBefore, trend, whys, scoreText, whyText, mockPrompt, SHEET_PROMPT };
});
