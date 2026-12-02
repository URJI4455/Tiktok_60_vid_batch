'use strict';
/* TikTok Execution OS — vanilla JS. All records live in IndexedDB (store "kv"); the in-memory Map is a
   read cache hydrated from IndexedDB at start and written through on every change. */

// ================= Ethiopian calendar library (pure, testable) =================
const MONTHS = ['Meskerem','Tikimt','Hidar','Tahsas','Tir','Yekatit','Megabit','Miazia','Ginbot','Sene','Hamle','Nehase','Pagume'];
const WEEKDAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const ethToJdn = (y, m, d) => 1723856 + 365 * y + Math.floor(y / 4) + 30 * m + d - 31;
function jdnToEth(j) {
  const r = (j - 1723856) % 1461, n = (r % 365) + 365 * Math.floor(r / 1460);
  return { y: 4 * Math.floor((j - 1723856) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460), m: Math.floor(n / 30) + 1, d: (n % 30) + 1 };
}
const gregToJdn = (y, m, d) => Math.floor(Date.UTC(y, m, d) / 86400000) + 2440588; // m is 0-based
const weekday = (j) => (j + 1) % 7; // 0 = Sunday
const p2 = (n) => String(n).padStart(2, '0');
const fmtShort = (e) => p2(e.d) + '/' + p2(e.m);
const fmtFull = (e) => fmtShort(e) + '/' + e.y + ' E.C.';
const fmtLong = (e) => e.d + ' ' + MONTHS[e.m - 1] + ' ' + e.y + ' E.C.';

// ================= Plan definition =================
const START = ethToJdn(2019, 3, 24);
const DAYS = [];
for (let i = 0; i < 31; i++) {
  const jdn = START + i, e = jdnToEth(jdn);
  const type = i <= 9 ? 'p1' : i === 10 ? 'buf' : i <= 26 ? 'p2' : i <= 29 ? 'p3' : 'launch';
  DAYS.push({ i, jdn, e, k: fmtShort(e), type, wd: weekday(jdn) });
}
const WEEKS = [
  { n: 1, a: 0, b: 6, goal: 'Complete the first production week: 42 scripts and voiceovers.' },
  { n: 2, a: 7, b: 13, goal: 'Finish Phase 1 (60 packages), use buffer day 04/04, start Phase 2.' },
  { n: 3, a: 14, b: 20, goal: 'Phase 2 video production: 28 videos.' },
  { n: 4, a: 21, b: 27, goal: 'Finish Phase 2 (60 videos by 20/04) and begin Phase 3 on 21/04.' },
  { n: 5, a: 28, b: 30, goal: 'Complete Phase 3 preparation and publish the first video on 24/04.' }
];
const MILESTONES = [
  { i: 10, t: 'Script and voiceover production', r: '60 completed' },
  { i: 26, t: 'Video production and editing', r: '60 completed' },
  { i: 29, t: 'Scheduling and preparation', r: '60 ready' },
  { i: 30, t: 'Official launch', r: 'First video published' }
];
const PHASES = [
  { id: 1, name: 'Scriptwriting and voiceover production', a: 0, b: 10 },
  { id: 2, name: 'Visual production and video editing', a: 11, b: 26 },
  { id: 3, name: 'Scheduling and final preparation', a: 27, b: 29 },
  { id: 4, name: 'Official publication', a: 30, b: 30 }
];
const OUT_FIELDS = [['s', 'Script completed'], ['r', 'Voiceover recorded'], ['v', 'Voiceover reviewed'], ['a', 'Final output accepted']];
const STAGES = ['Script and voiceover reviewed', 'Visual materials collected or created', 'Visual sequence developed', 'Video editing completed',
  'Captions added', 'Audio and sound design reviewed', 'Quality assurance completed', 'Final video exported'];
const P3_TASKS = ['Arrange all 60 videos in publication order', 'Prepare captions and descriptions', 'Prepare hashtags', 'Assign publication dates',
  'Schedule videos where supported', 'Verify the TikTok account', 'Check that every video is ready'];
const dayOfPkg = (n) => Math.floor((n - 1) / 6);            // package 1..60 -> day index 0..9
const dayOfVid = (n) => 11 + Math.floor((n - 1) / 4);       // video 1..60 -> day index 11..25
const pkgsOfDay = (i) => (i <= 9 ? [1, 2, 3, 4, 5, 6].map((x) => i * 6 + x) : []);
const vidsOfDay = (i) => (i >= 11 && i <= 25 ? [1, 2, 3, 4].map((x) => (i - 11) * 4 + x) : []);
const pubDate = (n) => jdnToEth(START + 30 + n - 1);        // video n publishes on launch day + n-1
const pubOk = (s) => /^\d{2}\/\d{2}\/\d{4}$/.test(s);
const isPkg = (o) => !!(o && o.s && o.r && o.v && o.a);
const isFinished = (v) => !!(v && v.st && v.st[6] && v.st[7]);
const isEdited = (v) => !!(v && v.st && v.st[3] && v.st[6]);

// ================= Application =================
function boot() {
  // Show any unexpected error on screen instead of leaving a blank page.
  const showErr = (msg) => { const f = document.getElementById('fatal'); if (f) { f.hidden = false; f.textContent = 'Error: ' + msg; } };
  window.addEventListener('error', (e) => showErr(e.message + (e.lineno ? ' (app.js line ' + e.lineno + ')' : '')));
  window.addEventListener('unhandledrejection', (e) => showErr(String((e.reason && e.reason.message) || e.reason)));

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DBN = 'tiktok-execution-os', SCHEMA = 1;
  const cache = new Map();
  let db = null, selDay = null, openSet = new Set(), memOnly = false;

  // ---------- storage ----------
  function openDb() {
    return new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('IndexedDB is not available in this browser.'));
      const rq = indexedDB.open(DBN, SCHEMA);
      rq.onupgradeneeded = (e) => { // non-destructive: only creates what is missing
        const d = rq.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'k' });
      };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error || new Error('Could not open IndexedDB.'));
      rq.onblocked = () => rej(new Error('Database upgrade blocked by another open tab. Close other tabs and reload.'));
    });
  }
  const store = (mode) => db.transaction('kv', mode).objectStore('kv');
  function loadAll() {
    return new Promise((res, rej) => {
      const rq = store('readonly').getAll();
      rq.onsuccess = () => { rq.result.forEach((r) => cache.set(r.k, r.v)); res(); };
      rq.onerror = () => rej(rq.error);
    });
  }
  async function migrate() {
    const meta = cache.get('meta') || { schema: 0 };
    if (meta.schema < SCHEMA) { // future migrations go here; each step must only add/transform, never delete user records
      put('meta', { schema: SCHEMA, created: meta.created || new Date().toISOString() });
    }
  }
  const get = (k, def) => (cache.has(k) ? cache.get(k) : def);
  function put(k, v) {
    cache.set(k, v);
    if (memOnly || !db) return setSaved('Not saved (storage unavailable)');
    try {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ k, v });
      tx.oncomplete = () => setSaved('Saved ' + new Date().toLocaleTimeString());
      tx.onerror = () => setSaved('Save FAILED');
      tx.onabort = () => setSaved('Save FAILED');
    } catch (e) { setSaved('Save FAILED'); }
  }
  const upd = (k, def, fn) => { const r = JSON.parse(JSON.stringify(get(k, def))); fn(r); put(k, r); };
  const setSaved = (t) => { const el = $('#saved'); if (el) el.textContent = t; };

  // ---------- dates ----------
  const todayJdn = () => { const n = new Date(); return gregToJdn(n.getFullYear(), n.getMonth(), n.getDate()); };
  const tIdx = () => todayJdn() - START;                 // <0 before plan, >30 after
  const todayEth = () => jdnToEth(todayJdn());
  const clamp = (i) => Math.max(0, Math.min(30, i));
  const dayRec = (i) => DAYS[i];

  // ---------- records ----------
  const outRec = (k, n) => get('out:' + k + ':' + n, {});
  const vidRec = (n) => get('vid:' + p2(n), { title: '', st: [0, 0, 0, 0, 0, 0, 0, 0], done: '', notes: '' });
  const pubRec = (n) => get('pub:' + p2(n), { sched: false, pub: false, date: '', views: '', watch: '', ret: '', shares: '', saves: '', com: '', fol: '', notes: '' });
  const chkRec = (id) => !!get('chk:' + id, false);

  function totals() {
    let sc = 0, vo = 0, pk = 0, fin = 0, edt = 0, sch = 0, pub = 0, p3 = 0;
    for (let n = 1; n <= 60; n++) {
      const o = outRec(DAYS[dayOfPkg(n)].k, ((n - 1) % 6) + 1);
      if (o.s) sc++; if (o.r) vo++; if (isPkg(o)) pk++;
      const v = vidRec(n), p = pubRec(n);
      if (isFinished(v)) fin++; if (isEdited(v)) edt++; if (p.sched) sch++; if (p.pub) pub++;
    }
    P3_TASKS.forEach((_, j) => { if (chkRec(j)) p3++; });
    return { sc, vo, pk, fin, edt, sch, pub, p3, overall: Math.round(((pk + fin + sch) / 180) * 100) };
  }
  // assigned items of a day: {done,total,items}
  function dayProgress(i) {
    const d = DAYS[i];
    if (d.type === 'p1') { const ps = pkgsOfDay(i); const done = ps.filter((n) => isPkg(outRec(d.k, ((n - 1) % 6) + 1))).length; return { done, total: 6, unit: 'packages' }; }
    if (d.type === 'p2') { const vs = vidsOfDay(i); return { done: vs.filter((n) => isFinished(vidRec(n))).length, total: vs.length, unit: 'videos' }; }
    if (d.type === 'p3') { let c = 0; P3_TASKS.forEach((_, j) => { if (chkRec(j)) c++; }); return { done: c, total: 7, unit: 'checklist tasks (all due 23/04)' }; }
    if (d.type === 'launch') return { done: pubRec(1).pub ? 1 : 0, total: 1, unit: 'video published' };
    return { done: 0, total: 0, unit: 'buffer day (no production target)' };
  }
  function weekProgress(w) {
    let tp = 0, ap = 0, tv = 0, av = 0;
    for (let i = w.a; i <= w.b; i++) {
      pkgsOfDay(i).forEach((n) => { tp++; if (isPkg(outRec(DAYS[i].k, ((n - 1) % 6) + 1))) ap++; });
      vidsOfDay(i).forEach((n) => { tv++; if (isFinished(vidRec(n))) av++; });
    }
    return { tp, ap, tv, av, p3: w.n === 5 ? totals().p3 : null, pub1: w.n === 5 ? pubRec(1).pub : null };
  }
  const carryItems = (upto) => { // incomplete assigned items from days before index `upto`
    const items = [];
    for (let i = 0; i < Math.min(upto, 26) + 1 && i < upto; i++) {
      pkgsOfDay(i).forEach((n) => { const k = DAYS[i].k, x = ((n - 1) % 6) + 1; if (!isPkg(outRec(k, x))) items.push({ t: 'out', k, x, n, day: i }); });
      vidsOfDay(i).forEach((n) => { if (!isFinished(vidRec(n))) items.push({ t: 'vid', n, day: i }); });
    }
    return items;
  };
  function status() {
    const ti = tIdx(), t = totals();
    if (ti < 0) return { s: 'Not started', d: 'Plan begins in ' + (-ti) + ' day' + (ti === -1 ? '' : 's') + ' (24/03/2019 E.C.).' };
    let expPk = 0, expV = 0;
    for (let i = 0; i < Math.min(ti, 31); i++) { expPk += pkgsOfDay(i).length; expV += vidsOfDay(i).length; }
    const behind = (expPk - t.pk) + (expV - t.fin);
    if (behind > 0) return { s: 'Behind schedule', d: behind + ' item' + (behind > 1 ? 's' : '') + ' overdue (packages and videos due before today).' };
    return { s: 'On schedule', d: 'Nothing overdue as of the end of yesterday.' };
  }

  // ---------- ui helpers ----------
  const bar = (v, m) => '<div class="bar" role="progressbar" aria-valuenow="' + v + '" aria-valuemin="0" aria-valuemax="' + m + '"><i style="width:' + (m ? Math.round((v / m) * 100) : 0) + '%"></i></div>';
  const prog = (label, v, m) => '<div><div class="row"><span>' + label + '</span><span class="num">' + v + ' / ' + m + '</span></div>' + bar(v, m) + '</div>';
  const ck = (attrs, checked, label) => '<label class="ck"><input type="checkbox" ' + attrs + (checked ? ' checked' : '') + '><span>' + label + '</span></label>';
  const daysLeft = (i) => { const d = i - tIdx(); return d > 0 ? d + ' day' + (d > 1 ? 's' : '') + ' left' : d === 0 ? 'due today' : 'passed ' + (-d) + ' day' + (d < -1 ? 's' : '') + ' ago'; };
  const typeLabel = { p1: 'Phase 1 · Production day', buf: 'Phase 1 · Buffer day', p2: 'Phase 2 · Production day', p3: 'Phase 3 · Preparation', launch: 'Phase 4 · Launch day' };

  function outRow(k, x, n, overdue) {
    const o = outRec(k, x);
    return '<div class="out"><div class="row"><strong>Package ' + p2(n) + '</strong>' + (isPkg(o) ? '<span class="tag">Complete</span>' : overdue ? '<span class="tag od">Overdue</span>' : '<span class="tag mute">Open</span>') + '</div><div class="checks">' +
      OUT_FIELDS.map(([f, l]) => ck('data-t="out" data-k="' + k + '" data-x="' + x + '" data-f="' + f + '"', o[f], l)).join('') + '</div></div>';
  }
  function vidCard(n, overdue) {
    const v = vidRec(n), done = v.st.filter(Boolean).length;
    return '<div class="out"><div class="row"><strong>Video ' + p2(n) + (v.title ? ' · ' + esc(v.title) : '') + '</strong>' +
      (isFinished(v) ? '<span class="tag">Finished</span>' : overdue ? '<span class="tag od">Overdue</span>' : '<span class="tag mute">' + done + '/8</span>') + '</div><div class="stages">' +
      STAGES.map((s, i) => ck('data-t="vst" data-n="' + n + '" data-i="' + i + '"', v.st[i], s)).join('') + '</div></div>';
  }

  // ---------- pages ----------
  const pages = {};
  // ---------- icons ----------
  const ICONS = {
    home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
    daily: '<polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
    film: '<rect x="2" y="2" width="20" height="20" rx="2.2"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="2" y1="7" x2="7" y2="7"/><line x1="2" y1="17" x2="7" y2="17"/><line x1="17" y1="17" x2="22" y2="17"/><line x1="17" y1="7" x2="22" y2="7"/>',
    cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    review: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="13" y2="16"/>',
    send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    chart: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
    sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    dl: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
    target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    arrow: '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>'
  };
  const ic = (n) => '<svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + ICONS[n] + '</svg>';

  // ---------- overview helpers ----------
  const weekOf = (i) => WEEKS.find((w) => i >= w.a && i <= w.b) || WEEKS[WEEKS.length - 1];
  function weekTotals(w) {
    const p = weekProgress(w);
    if (w.n === 5) return { planned: 8, done: p.p3 + (p.pub1 ? 1 : 0) }; // 7 checklist tasks + publishing video 01
    return { planned: p.tp + p.tv, done: p.ap + p.av };
  }
  function phaseState(ph, t, ti) {
    const complete = ph.id === 1 ? t.pk === 60 : ph.id === 2 ? t.fin === 60 : ph.id === 3 ? t.p3 === 7 : t.pub === 60;
    if (complete) return { c: 'done', l: 'Completed', n: ph.id === 4 ? '60 / 60 published' : '' };
    if (ti > ph.b && ph.id < 4) return { c: 'late', l: 'Overdue', n: '' };
    if (ti >= ph.a && ti <= ph.b) return { c: 'on', l: 'In Progress', n: '' };
    return { c: '', l: ti < ph.a ? 'Pending' : 'Pending', n: '' };
  }
  // The task list shown on the Overview: real checkboxes bound to the same records as Daily Execution.
  function todayTaskList(ci) {
    const d = DAYS[ci];
    if (d.type === 'p1') {
      const pk = pkgsOfDay(ci), firstOpen = pk.findIndex((n) => !isPkg(outRec(d.k, ((n - 1) % 6) + 1)));
      const start = firstOpen < 0 ? 0 : Math.min(firstOpen, 4), view = pk.slice(start, start + 2);
      const lab = { s: 'Create script', r: 'Record voiceover', v: 'Review voiceover', a: 'Accept final output' };
      let total = 0, done = 0; pk.forEach((n) => { const o = outRec(d.k, ((n - 1) % 6) + 1); OUT_FIELDS.forEach(([f]) => { total++; if (o[f]) done++; }); });
      const html = view.map((n) => { const x = ((n - 1) % 6) + 1, o = outRec(d.k, x);
        return '<div class="cap">Package ' + p2(n) + '</div>' + OUT_FIELDS.map(([f]) => ck('data-t="out" data-k="' + d.k + '" data-x="' + x + '" data-f="' + f + '"', o[f], lab[f] + ' #' + n)).join(''); }).join('');
      return { html, total, done };
    }
    if (d.type === 'p2') {
      const vs = vidsOfDay(ci); if (!vs.length) return { html: '<p class="sub">Reserve day: no new videos assigned. Use it for revisions and delays.</p>', total: 0, done: 0 };
      let total = 0, done = 0; vs.forEach((n) => { total += 8; done += vidRec(n).st.filter(Boolean).length; });
      const firstOpen = vs.findIndex((n) => !isFinished(vidRec(n))), n = vs[firstOpen < 0 ? 0 : firstOpen], v = vidRec(n);
      return { html: '<div class="cap">Video ' + p2(n) + (v.title ? ' · ' + esc(v.title) : '') + '</div>' + STAGES.map((s, i) => ck('data-t="vst" data-n="' + n + '" data-i="' + i + '"', v.st[i], s)).join(''), total, done };
    }
    if (d.type === 'p3') return { html: p3List(), total: 7, done: totals().p3 };
    if (d.type === 'launch') { const p = pubRec(1); return { html: '<p>Video 01 is scheduled for ' + fmtFull(pubDate(1)) + '.</p>' + (p.pub ? '<span class="tag ok">Published ' + esc(p.date) + '</span>' : '<button class="btn" data-act="pub" data-n="1">Confirm video 01 published</button>'), total: 1, done: p.pub ? 1 : 0 }; }
    return { html: '<p class="sub">Buffer day: finish unfinished work, revisions and quality checks. No new production target.</p>', total: 0, done: 0 };
  }

  pages.overview = () => {
    const t = totals(), ti = tIdx(), st = status(), ci = clamp(ti), d = DAYS[ci], left = START + 30 - todayJdn();
    const tl = todayTaskList(ci), w = weekOf(ci), wt = weekTotals(w), pct = wt.planned ? Math.round((wt.done / wt.planned) * 100) : 0;
    const C = 2 * Math.PI * 52, nextI = [10, 26, 29, 30].find((i) => i >= ti);
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const art = '<svg viewBox="0 0 700 260" preserveAspectRatio="xMaxYMid slice" aria-hidden="true"><defs><linearGradient id="ph" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b3550"/><stop offset="1" stop-color="#05080f"/></linearGradient><linearGradient id="pl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6ea2ee"/><stop offset="1" stop-color="#b86ee8"/></linearGradient></defs>' +
      '<g class="wave" fill="none" stroke="#fff" stroke-opacity=".38"><path d="M0 220C120 120 220 260 360 150S600 60 720 120"/><path d="M0 235C130 140 230 270 370 168S610 80 720 140"/><path d="M0 250C140 160 240 280 380 186S620 100 720 160"/><path d="M0 265C150 180 250 290 390 204S630 120 720 180"/></g>' +
      '<g class="wave2" fill="none" stroke="#9fb6e6" stroke-opacity=".3"><path d="M0 120C140 40 260 190 400 90S640 20 720 60"/><path d="M0 135C150 60 270 205 410 108S650 40 720 80"/></g>' +
      '<g transform="translate(-120 0) rotate(12 470 130)"><rect x="395" y="14" width="150" height="250" rx="24" fill="url(#ph)" stroke="#aab3c8" stroke-opacity=".7" stroke-width="2"/><rect x="402" y="21" width="136" height="236" rx="18" fill="#070b14"/><rect x="448" y="27" width="44" height="7" rx="3.5" fill="#1b2336"/><path d="M448 98l46 30-46 30z" fill="url(#pl)"/><rect x="430" y="200" width="80" height="6" rx="3" fill="#fff" fill-opacity=".25"/></g></svg>';
    const phs = PHASES.map((ph) => { const s = phaseState(ph, t, ti);
      const sub = [DAYS[ph.a].k + ' – ' + DAYS[ph.b].k, ['60 scripts + 60 voiceovers', '60 videos', 'Prepare for launch', 'One video daily'][ph.id - 1]];
      const prog = ph.id === 1 ? t.pk + '/60 packages' : ph.id === 2 ? t.fin + '/60 videos' : ph.id === 3 ? t.p3 + '/7 tasks' : t.pub + '/60 published';
      return '<div class="phase ' + s.c + '"><span class="dot"></span><div><div class="pt">Phase ' + ph.id + ' – ' + ['Scripts &amp; Voiceovers', 'Visual Production', 'Scheduling', 'Publishing'][ph.id - 1] + '</div><div class="ps">' + (ph.id === 4 ? '24/04 – ' : sub[0] + ' · ') + sub[1] + ' · <span class="num">' + prog + '</span></div></div><span class="tag ' + (s.c === 'on' ? '' : s.c === 'done' ? 'ok' : s.c === 'late' ? 'od' : 'mute') + '">' + s.l + '</span></div>'; }).join('');
    const bars = []; for (let i = w.a; i <= w.b; i++) { const dp = dayProgress(i), r = dp.total ? Math.round((dp.done / dp.total) * 100) : 0;
      bars.push('<div class="bc' + (i === ti ? ' td' : '') + '"><div class="tr" title="' + DAYS[i].k + ': ' + dp.done + '/' + dp.total + '"><i style="height:' + r + '%"></i></div>' + WEEKDAYS[DAYS[i].wd].slice(0, 3) + '<br><span class="num">' + DAYS[i].k + '</span></div>'); }
    const ms = [[10, 'Script & Voiceover', 'Phase 1'], [26, 'Video Production', 'Phase 2'], [29, 'Final Preparation', 'Phase 3'], [30, 'Launch', 'Phase 4']];
    const dl = ms.map(([i, a, b]) => '<div class="m' + (i === nextI ? ' next' : '') + '"><b>' + DAYS[i].k + '</b><div class="t">' + a + '</div><div class="s">(' + b + ') · ' + (i < ti ? 'passed' : daysLeft(i)) + '</div></div>').join('');
    const hdr = ti < 0 ? 'Plan starts ' + DAYS[0].k + '/2019 E.C.' : WEEKDAYS[d.wd] + ', ' + fmtFull(d.e);
    return '<section class="hero"><div class="art" aria-hidden="true">' + art + '</div><div class="txt"><h1>One-Month TikTok<br>Execution Plan</h1><p class="niche">Psychology × Human Behavior × Behavioral Economics × Business Strategy × Money</p><div class="obj">' + ic('target') + '<span><strong>Objective:</strong> 60 completed videos, ready for publication</span></div></div><div class="quote">Plan well.<br>Execute precisely.<br>Grow consistently.</div></section>' +
      '<section class="kpis"><div class="k"><span class="ic">' + ic('play') + '</span><div class="b"><div class="big">60</div><div class="lbl">Videos Target</div><div class="sm"><strong>' + t.fin + '</strong> Finished · ' + (60 - t.fin) + ' Remaining</div>' + bar(t.fin, 60) + '</div></div>' +
      '<div class="k"><span class="ic">' + ic('cal') + '</span><div class="b"><div class="big">' + (left > 0 ? left : left === 0 ? '0' : '—') + '</div><div class="lbl">Days Remaining</div><div class="sm">24/03 – 24/04 · ' + st.s + '</div></div></div>' +
      '<div class="k okc"><span class="ic">' + ic('check') + '</span><div class="b"><div class="big">' + t.overall + '%</div><div class="lbl">Overall Progress</div>' + bar(t.overall, 100) + '</div></div>' +
      '<div class="k"><span class="ic">' + ic('flag') + '</span><div class="b"><div class="big">24/04</div><div class="lbl">First Publication</div><div class="sm">' + (left > 0 ? 'In ' + left + ' days' : left === 0 ? 'Today' : 'Date passed') + '</div></div></div></section>' +
      '<section class="dash"><div class="card tasklist"><h3 class="ct">Today’s Tasks<span class="datel">' + hdr + '</span></h3>' + tl.html +
      '<div class="row" style="margin-top:12px;align-items:center"><span class="sub" style="margin:0"><span class="num">' + tl.done + ' / ' + tl.total + '</span> tasks done</span><a class="btn alt sm" href="#/daily" data-go="' + ci + '">Open Daily Execution ' + ic('arrow') + '</a></div></div>' +
      '<div class="card"><h3 class="ct">Production Phases<a class="more" href="#/phases">View All ' + ic('arrow') + '</a></h3>' + phs + '</div>' +
      '<div class="card"><h3 class="ct">This Week’s Progress</h3><div class="ringwrap"><div class="ring"><svg viewBox="0 0 128 128"><circle cx="64" cy="64" r="52" fill="none" stroke="#e6e9f0" stroke-width="12"/><circle cx="64" cy="64" r="52" fill="none" stroke="#1f56a5" stroke-width="12" stroke-linecap="round" stroke-dasharray="' + (C * pct / 100).toFixed(1) + ' ' + C.toFixed(1) + '"/></svg><b>' + pct + '%</b></div><div class="legend"><div><span>Planned</span><b>' + wt.planned + '</b></div><div><span>Completed</span><b>' + wt.done + '</b></div><div><span>Remaining</span><b>' + (wt.planned - wt.done) + '</b></div><div class="sub" style="margin:6px 0 0;font-size:12px">Week ' + w.n + ' · ' + DAYS[w.a].k + ' – ' + DAYS[w.b].k + '</div></div></div><div class="bars">' + bars.join('') + '</div></div></section>' +
      '<section class="bottom"><div class="card"><h3 class="ct">Upcoming Deadlines<a class="more" href="#/calendar">View Calendar ' + ic('arrow') + '</a></h3><div class="dl">' + dl + '</div></div>' +
      '<div class="qa"><h3>' + ic('zap') + 'Quick Actions</h3><div class="tiles"><a class="tile" href="#/calendar">' + ic('cal') + 'View Calendar</a><a class="tile" href="#/phases">' + ic('chart') + 'Check Progress</a><button class="tile" data-act="export">' + ic('dl') + 'Export Data</button>' +
      (standalone ? '<button class="tile" disabled>' + ic('check') + 'Installed</button>' : deferred ? '<button class="tile" data-act="install">' + ic('dl') + 'Install App</button>' : '<a class="tile" href="#/settings">' + ic('dl') + 'Install App</a>') + '</div></div></section>';
  };
  function weeklyTable() {
    return '<table><tr><th>Week</th><th class="n">Packages</th><th class="n">Videos</th></tr>' + WEEKS.map((w) => { const p = weekProgress(w); const a = p.tp ? p.ap + ' / ' + p.tp : '—', b = p.tv ? p.av + ' / ' + p.tv : '—';
      return '<tr><td>W' + w.n + ' · ' + DAYS[w.a].k + ' – ' + DAYS[w.b].k + '</td><td class="n">' + a + '</td><td class="n">' + b + '</td></tr>'; }).join('') + '</table>';
  }

  pages.daily = () => {
    const ti = tIdx(); if (selDay === null) selDay = clamp(ti);
    const i = selDay, d = DAYS[i], dp = dayProgress(i), od = i < ti;
    let h = '<h1>Daily Execution</h1><div class="pager"><button class="btn alt sm" data-act="day" data-d="' + (i - 1) + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="Previous day">←</button><select id="daySel" aria-label="Select day">' +
      DAYS.map((x) => '<option value="' + x.i + '"' + (x.i === i ? ' selected' : '') + '>' + x.k + ' · ' + WEEKDAYS[x.wd].slice(0, 3) + ' · ' + typeLabel[x.type] + '</option>').join('') + '</select><button class="btn alt sm" data-act="day" data-d="' + (i + 1) + '"' + (i === 30 ? ' disabled' : '') + ' aria-label="Next day">→</button></div>';
    h += '<div class="card"><div class="row"><div><div class="num" style="font-size:22px">' + fmtFull(d.e) + '</div><div class="sub" style="margin:0">' + WEEKDAYS[d.wd] + ', ' + MONTHS[d.e.m - 1] + ' · ' + typeLabel[d.type] + '</div></div>' + (i === ti ? '<span class="tag">Today</span>' : '') + '</div>';
    const ph = PHASES.find((p) => i >= p.a && i <= p.b), dl = ph.b;
    const unfinishedPhase = d.type === 'p1' || d.type === 'buf' ? totals().pk < 60 : d.type === 'p2' ? totals().fin < 60 : d.type === 'p3' ? totals().p3 < 7 : !pubRec(1).pub;
    h += '<div class="grid g3" style="margin-top:12px"><div><div class="l sub" style="margin:0">Expected output</div><div class="num">' + (d.type === 'buf' ? 'Catch-up only' : dp.total + ' ' + dp.unit.split(' (')[0]) + '</div></div>' +
      '<div><div class="l sub" style="margin:0">Completed output</div><div class="num">' + dp.done + ' / ' + dp.total + '</div></div><div><div class="l sub" style="margin:0">Outstanding</div><div class="num">' + (dp.total - dp.done) + '</div></div></div>' + bar(dp.done, dp.total || 1) +
      '<div class="sub" style="margin:6px 0 0">Phase ' + ph.id + ' deadline ' + DAYS[dl].k + '/2019 E.C. — ' + (ti > dl && unfinishedPhase ? '<strong>overdue, work unfinished</strong>' : daysLeft(dl)) + '.</div></div>';
    if (ti < 0 && i === clamp(ti)) h += '<div class="warn">The plan has not started yet; today is before 24/03/2019 E.C. Nothing is auto-completed.</div>';
    if (d.type === 'p1') h += '<h2>Today’s assigned packages (6 scripts + 6 voiceovers)</h2><div class="card">' + pkgsOfDay(i).map((n) => outRow(d.k, ((n - 1) % 6) + 1, n, od)).join('') + '</div>';
    if (d.type === 'buf') h += '<div class="warn">Buffer day: unfinished work, revisions, quality checks and unexpected delays. This is not an additional production day; there is no new target.</div>';
    if (d.type === 'p2') h += '<h2>Assigned videos (daily target 4)</h2><div class="card">' + (vidsOfDay(i).map((n) => vidCard(n, od)).join('') || '<span class="sub">Day 16 is reserve capacity (4 slots) for revisions and delays. No new videos are assigned; carried-over items appear below.</span>') + '</div>';
    if (d.type === 'p3') h += '<h2>Final preparation checklist</h2><div class="card">' + p3List() + '</div>';
    if (d.type === 'launch') { const p = pubRec(1); h += '<h2>Launch</h2><div class="card"><p>Video 01 is scheduled for ' + fmtFull(pubDate(1)) + '. A video is published only when you confirm it.</p>' + (p.pub ? '<span class="tag">Published ' + esc(p.date) + '</span>' : '<button class="btn" data-act="pub" data-n="1">Confirm video 01 published</button>') + '</div>'; }
    if (i >= ti || d.type === 'buf') { // carried-over (overdue) work
      const c = carryItems(Math.min(i, ti < 0 ? 0 : ti)).filter((x) => x.day < i);
      if (c.length) h += '<h2>Carried over — overdue (' + c.length + ')</h2><div class="card">' + c.map((x) => (x.t === 'out' ? outRow(x.k, x.x, x.n, true) : vidCard(x.n, true))).join('') + '</div>';
    }
    const nk = 'note:' + d.k;
    h += '<h2>Daily notes — reflections and execution problems</h2><div class="card"><textarea data-t="note" data-k="' + nk + '" aria-label="Daily notes" placeholder="Notes for ' + d.k + '">' + esc(get(nk, '')) + '</textarea></div>';
    return h;
  };
  const p3List = () => P3_TASKS.map((t, j) => ck('data-t="chk" data-id="' + j + '"', chkRec(j), t)).join('');

  pages.phases = () => {
    const t = totals();
    const card = (ph, body) => '<div class="card"><div class="row"><h3>Phase ' + ph.id + ' — ' + ph.name + '</h3><span class="tag mute">' + DAYS[ph.a].k + (ph.a !== ph.b ? ' – ' + DAYS[ph.b].k : '') + '</span></div>' + body + '</div>';
    return '<h1>Production Phases</h1><p class="sub">Structure fixed by the plan. Progress derives from saved records.</p><div class="grid g2">' +
      card(PHASES[0], '<p class="sub">10 production days (24/03–30/03: 7 days, 42; 01/04–03/04: 3 days, 18) × 6 per day. Buffer day 04/04 is not a production day.</p>' + prog('Scripts', t.sc, 60) + prog('Voiceovers', t.vo, 60) + prog('Packages accepted', t.pk, 60)) +
      card(PHASES[1], '<p class="sub">16 days × 4 = 64 capacity; 60 required; 4 slots in reserve.</p>' + prog('Edited (QA passed)', t.edt, 60) + prog('Finished (QA + export)', t.fin, 60)) +
      card(PHASES[2], '<p class="sub">21/04 – 23/04. Checklist is saved as you tick.</p>' + prog('Tasks', t.p3, 7) + '<div style="margin-top:8px">' + p3List() + '</div>') +
      card(PHASES[3], '<p class="sub">One video per day for 60 consecutive days from 24/04/2019 E.C.</p>' + prog('Scheduled', t.sch, 60) + prog('Published', t.pub, 60)) + '</div>';
  };

  pages.videos = () => {
    const t = totals();
    return '<h1>Video Tracker</h1><p class="sub">60 records. A video is finished only after quality assurance and final export. Titles are yours to add.</p>' + prog('Finished videos', t.fin, 60) + '<div style="margin-top:14px">' +
      Array.from({ length: 60 }, (_, x) => x + 1).map((n) => { const v = vidRec(n), c = v.st.filter(Boolean).length, id = 'v' + n;
        const status = isFinished(v) ? 'Finished' : c ? 'In progress' : 'Not started';
        const cur = isFinished(v) ? '—' : (STAGES[v.st.indexOf(0)] || '—');
        return '<details data-id="' + id + '"' + (openSet.has(id) ? ' open' : '') + '><summary><span class="num">' + p2(n) + '</span><span class="t">' + (esc(v.title) || '<em class="sub">Untitled</em>') + '</span><span class="tag ' + (isFinished(v) ? '' : 'mute') + '">' + status + ' ' + c + '/8</span></summary><div class="body">' +
          '<label class="f">Working title</label><input type="text" maxlength="140" data-t="vf" data-n="' + n + '" data-f="title" value="' + esc(v.title) + '">' +
          '<div class="sub" style="margin:8px 0 0">Current stage: ' + cur + ' · Completion date: ' + (v.done ? esc(v.done) : '—') + '</div><div class="stages">' + STAGES.map((s, i) => ck('data-t="vst" data-n="' + n + '" data-i="' + i + '"', v.st[i], s)).join('') + '</div>' +
          '<label class="f">Notes</label><textarea data-t="vf" data-n="' + n + '" data-f="notes">' + esc(v.notes) + '</textarea></div></details>'; }).join('') + '</div>';
  };

  pages.calendar = () => {
    const ti = tIdx(), sel = selDay === null ? clamp(ti) : selDay, first = DAYS[0].wd;
    let cells = '<div class="h">' + WEEKDAYS.map((w) => w.slice(0, 3)).join('</div><div class="h">') + '</div>' + '<div class="cell empty"></div>'.repeat(first);
    DAYS.forEach((d) => { const dp = dayProgress(d.i); const lab = { p1: 'Prod', buf: 'Buffer', p2: 'Video', p3: 'Prep', launch: 'LAUNCH' }[d.type];
      cells += '<button class="cell' + (d.type === 'buf' ? ' buf' : '') + (d.i === sel ? ' sel' : '') + (d.i === ti ? ' today' : '') + '" data-act="calsel" data-d="' + d.i + '"><span>' + d.k + '</span><small>' + lab + (dp.total ? ' ' + dp.done + '/' + dp.total : '') + (MILESTONES.some((m) => m.i === d.i) ? ' ◆' : '') + '</small></button>'; });
    const d = DAYS[sel], dp = dayProgress(sel), ms = MILESTONES.find((m) => m.i === sel);
    return '<h1>Calendar</h1><p class="sub">24/03/2019 – 24/04/2019 E.C. Months 03 (' + MONTHS[2] + ') and 04 (' + MONTHS[3] + '). ◆ = milestone. Weekdays are computed from the Ethiopian date.</p><div class="cal">' + cells + '</div>' +
      '<h2>Selected day</h2><div class="card"><div class="num" style="font-size:20px">' + fmtFull(d.e) + '</div><div class="sub" style="margin:0">' + WEEKDAYS[d.wd] + ' · ' + typeLabel[d.type] + '</div>' +
      (ms ? '<p><strong>Milestone:</strong> ' + ms.t + ' — ' + ms.r + '</p>' : '') + '<p>Recorded completion: <span class="num">' + dp.done + ' / ' + dp.total + '</span> ' + dp.unit + '</p>' + (get('note:' + d.k, '') ? '<p class="sub">Note: ' + esc(get('note:' + d.k, '')) + '</p>' : '') +
      '<button class="btn" data-act="open" data-d="' + sel + '">Open this day</button></div>';
  };

  pages.weekly = () => {
    const ti = tIdx();
    return '<h1>Weekly Reviews</h1><p class="sub">Performance is calculated from recorded completion.</p>' + WEEKS.map((w, x) => {
      const p = weekProgress(w), tgt = p.tp + p.tv, act = p.ap + p.av, pct = tgt ? Math.round((act / tgt) * 100) : 0, ended = ti > w.b, rv = get('rev:' + w.n, {}), nx = WEEKS[x + 1];
      const out = carryItems(w.b + 1).filter((c) => c.day >= w.a && c.day <= w.b).length;
      const q = ['What did I complete?', 'What was not completed?', 'What caused delays?', 'What did I learn?', 'What needs adjustment next week?'];
      return '<details data-id="w' + w.n + '"' + (openSet.has('w' + w.n) || (ti >= w.a && ti <= w.b) ? ' open' : '') + '><summary><strong>Week ' + w.n + ' · ' + DAYS[w.a].k + ' – ' + DAYS[w.b].k + '</strong><span class="num">' + (tgt ? act + '/' + tgt : '—') + '</span></summary><div class="body">' +
        '<div class="grid g3"><div><div class="sub" style="margin:0">Weekly target</div><div class="num">' + (p.tp ? p.tp + ' packages' : '') + (p.tp && p.tv ? ' + ' : '') + (p.tv ? p.tv + ' videos' : '') + (!tgt ? 'Phase 3 / launch tasks' : '') + '</div></div><div><div class="sub" style="margin:0">Actual completed</div><div class="num">' + (p.tp ? p.ap + ' packages' : '') + (p.tp && p.tv ? ' + ' : '') + (p.tv ? p.av + ' videos' : '') + (p.p3 !== null ? p.p3 + '/7 checklist, video 01 ' + (p.pub1 ? 'published' : 'not published') : '') + '</div></div><div><div class="sub" style="margin:0">Completion</div><div class="num">' + (tgt ? pct + '%' : '—') + '</div></div></div>' + bar(act, tgt || 1) +
        '<p>Remaining: <span class="num">' + (tgt - act) + '</span> · Missed targets: <span class="num">' + (ended ? tgt - act : '—') + '</span> · Outstanding tasks: <span class="num">' + out + '</span></p><p class="sub">Next week’s objective: ' + (nx ? nx.goal : 'Daily publishing and performance monitoring.') + '</p>' +
        q.map((t, n) => '<label class="f">' + (n + 1) + '. ' + t + '</label><textarea data-t="rev" data-w="' + w.n + '" data-q="q' + (n + 1) + '">' + esc(rv['q' + (n + 1)] || '') + '</textarea>').join('') + '<div class="btns"><button class="btn" data-act="saverev" data-w="' + w.n + '">Save review</button></div></div></details>'; }).join('');
  };

  pages.publishing = () => {
    const t = totals();
    return '<h1>Publishing</h1><p class="sub">One video per day from 24/04/2019 E.C. Nothing is marked published until you confirm it.</p>' + prog('Scheduled', t.sch, 60) + prog('Published', t.pub, 60) + '<div style="margin-top:14px">' +
      Array.from({ length: 60 }, (_, x) => x + 1).map((n) => { const p = pubRec(n), id = 'p' + n, f = (k, l, ty, extra) => '<div><label class="f">' + l + '</label><input ' + (ty === 'number' ? 'type="number" min="0" inputmode="decimal" step="any"' + (extra || '') : 'type="text"') + ' data-t="pf" data-n="' + n + '" data-f="' + k + '" value="' + esc(p[k]) + '"></div>';
        return '<details data-id="' + id + '"' + (openSet.has(id) ? ' open' : '') + '><summary><span class="num">' + p2(n) + '</span><span class="t">Scheduled ' + fmtShort(pubDate(n)) + '/' + pubDate(n).y + '</span><span class="tag ' + (p.pub ? '' : 'mute') + '">' + (p.pub ? 'Published' : p.sched ? 'Scheduled' : 'Pending') + '</span></summary><div class="body">' +
          ck('data-t="sched" data-n="' + n + '"', p.sched, 'Scheduled / ready in TikTok') + '<div class="btns">' + (p.pub ? '<button class="btn alt sm" data-act="unpub" data-n="' + n + '">Revert to not published</button>' : '<button class="btn sm" data-act="pub" data-n="' + n + '">Confirm published</button>') + '</div>' +
          '<div class="grid g3">' + f('date', 'Actual publication date (dd/mm/yyyy E.C.)', 'text') + f('views', 'Views', 'number') + f('watch', 'Average watch time (seconds)', 'number') + f('ret', 'Audience retention (%)', 'number', ' max="100"') + f('shares', 'Shares', 'number') + f('saves', 'Saves', 'number') + f('com', 'Comments', 'number') + f('fol', 'Followers gained', 'number') + '</div>' +
          '<label class="f">Notes and observations</label><textarea data-t="pf" data-n="' + n + '" data-f="notes">' + esc(p.notes) + '</textarea></div></details>'; }).join('') + '</div>';
  };

  pages.analytics = () => {
    const rows = []; for (let n = 1; n <= 60; n++) { const p = pubRec(n); if (p.pub) rows.push({ n, p }); }
    const num = (x) => (x === '' || x == null ? null : Number(x)), sum = (k) => rows.reduce((a, r) => a + (num(r.p[k]) || 0), 0);
    const avg = (k) => { const v = rows.map((r) => num(r.p[k])).filter((x) => x !== null); return v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : '—'; };
    const top = rows.slice().sort((a, b) => (num(b.p.views) || 0) - (num(a.p.views) || 0)).slice(0, 5);
    return '<h1>Analytics</h1><p class="sub">Computed only from figures you enter for videos you confirmed as published. The goal is to learn what resonates, not only to accumulate views.</p>' +
      (rows.length ? '<div class="grid g3">' + [['Published', rows.length], ['Total views', sum('views')], ['Avg watch time (s)', avg('watch')], ['Avg retention (%)', avg('ret')], ['Shares', sum('shares')], ['Saves', sum('saves')], ['Comments', sum('com')], ['Followers gained', sum('fol')]].map(([l, v]) => '<div class="card kpi"><div class="v">' + v + '</div><div class="l">' + l + '</div></div>').join('') + '</div>' +
        '<h2>Top videos by views</h2><div class="card tw"><table><tr><th>Video</th><th>Title</th><th class="n">Views</th><th class="n">Retention</th></tr>' + top.map((r) => '<tr><td class="num">' + p2(r.n) + '</td><td>' + (esc(vidRec(r.n).title) || '—') + '</td><td class="n">' + (r.p.views || '—') + '</td><td class="n">' + (r.p.ret !== '' ? r.p.ret + '%' : '—') + '</td></tr>').join('') + '</table></div>'
        : '<div class="card">No published videos recorded yet. Publish videos from the Publishing section and enter their analytics to see results here.</div>');
  };

  let deferred = null;
  pages.settings = () => {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    return '<h1>Settings</h1><h2>Data backup and restore</h2><div class="card"><p>All execution records are stored locally in this browser (IndexedDB). Export a JSON backup regularly.</p><div class="btns"><button class="btn" data-act="export">Export JSON</button><label class="btn alt" style="display:inline-flex;align-items:center;cursor:pointer">Import JSON<input type="file" id="imp" accept="application/json,.json" hidden></label></div><p class="sub">Import replaces current records after confirmation.</p></div>' +
      '<h2>Install</h2><div class="card"><p>' + (standalone ? 'Running as an installed app (standalone).' : deferred ? 'Installation is available.' : 'No install prompt is available right now.') + '</p>' + (deferred && !standalone ? '<button class="btn" data-act="install">Install App</button>' : '') +
      '<p class="sub">Android Chrome: open this site, tap ⋮ → “Install app” (or “Add to Home screen”). If the option is missing, open the site over HTTPS or localhost, reload once, then retry. Offline: ' + ('serviceWorker' in navigator ? 'service worker supported.' : 'service worker not supported in this browser.') + '</p></div>' +
      '<h2>Danger zone</h2><div class="card"><p>Erase all records stored in this browser. Export a backup first.</p><button class="btn alt" data-act="reset">Erase all data…</button></div><p class="sub">Schema version ' + SCHEMA + ' · App cache v3</p>';
  };

  // ---------- router ----------
  const ROUTES = [['overview', 'Overview', 'home'], ['daily', 'Daily Execution', 'daily'], ['phases', 'Production Phases', 'layers'], ['videos', 'Video Tracker', 'film'], ['calendar', 'Calendar', 'cal'], ['weekly', 'Weekly Reviews', 'review'], ['publishing', 'Publishing', 'send'], ['analytics', 'Analytics', 'chart'], ['settings', 'Settings', 'sliders']];
  const route = () => { const r = (location.hash.replace(/^#\//, '') || 'overview'); return pages[r] ? r : 'overview'; };
  function render(keepScroll) {
    const r = route(), y = window.scrollY;
    $('#nav').innerHTML = ROUTES.map(([k, l, i]) => '<a href="#/' + k + '"' + (k === r ? ' class="on" aria-current="page"' : '') + '>' + ic(i) + '<span>' + l + '</span></a>').join('');
    $('#top').innerHTML = '<div class="range">' + ic('cal') + '<span>24/03/2019 E.C. – 24/04/2019 E.C.</span></div><span class="pill">Ethiopian Calendar (E.C.)</span><span id="net" class="net">Online</span><a class="avatar" href="#/settings" aria-label="Settings">U</a>';
    net();
    $('#main').innerHTML = pages[r]();
    $('#installBtn').hidden = !deferred;
    if (keepScroll) window.scrollTo(0, y); else { window.scrollTo(0, 0); }
    const on = $('#nav a.on'); if (on && on.scrollIntoView) on.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  const net = () => { const el = $('#net'); if (!el) return; const on = navigator.onLine !== false; el.classList.toggle('off', !on); el.textContent = on ? 'Online' : 'Offline'; };
  window.addEventListener('online', net); window.addEventListener('offline', net);

  // ---------- events ----------
  const toast = (m) => setSaved(m);
  document.addEventListener('toggle', (e) => { const id = e.target.dataset && e.target.dataset.id; if (id) e.target.open ? openSet.add(id) : openSet.delete(id); }, true);
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act],[data-go]'); if (!a) return;
    if (a.dataset.go !== undefined) { selDay = +a.dataset.go; return; }
    const act = a.dataset.act, n = +a.dataset.n;
    if (act === 'day') { selDay = clamp(+a.dataset.d); render(); }
    else if (act === 'calsel') { selDay = +a.dataset.d; render(true); }
    else if (act === 'open') { selDay = +a.dataset.d; location.hash = '#/daily'; }
    else if (act === 'pub') { if (confirm('Confirm that video ' + p2(n) + ' has actually been published on TikTok?')) { upd('pub:' + p2(n), pubRec(n), (r) => { r.pub = true; r.sched = true; if (!r.date) r.date = fmtFull(todayEth()).replace(' E.C.', ''); }); render(true); } }
    else if (act === 'unpub') { if (confirm('Mark video ' + p2(n) + ' as NOT published? Analytics you entered are kept.')) { upd('pub:' + p2(n), pubRec(n), (r) => { r.pub = false; }); render(true); } }
    else if (act === 'saverev') { const w = a.dataset.w; const rv = {}; document.querySelectorAll('[data-t="rev"][data-w="' + w + '"]').forEach((t) => { rv[t.dataset.q] = t.value; }); rv.saved = new Date().toISOString(); put('rev:' + w, rv); toast('Review saved ' + new Date().toLocaleTimeString()); }
    else if (act === 'export') exportData();
    else if (act === 'reset') resetData();
    else if (act === 'install') { if (deferred) { deferred.prompt(); deferred.userChoice.finally(() => { deferred = null; render(true); }); } }
  });
  document.addEventListener('change', (e) => {
    const t = e.target, d = t.dataset || {};
    if (t.id === 'daySel') { selDay = +t.value; render(); return; }
    if (t.id === 'imp') { importData(t.files[0]); t.value = ''; return; }
    if (d.t === 'out') { upd('out:' + d.k + ':' + d.x, {}, (r) => { r[d.f] = t.checked; }); render(true); }
    else if (d.t === 'vst') { const n = +d.n; upd('vid:' + p2(n), vidRec(n), (r) => { r.st[+d.i] = t.checked ? 1 : 0; r.done = r.st[6] && r.st[7] ? (r.done || fmtFull(todayEth())) : ''; }); render(true); }
    else if (d.t === 'chk') { put('chk:' + d.id, t.checked); render(true); }
    else if (d.t === 'sched') { upd('pub:' + p2(d.n), pubRec(+d.n), (r) => { r.sched = t.checked; }); render(true); }
    else if (d.t === 'note') put(d.k, t.value);
    else if (d.t === 'vf') upd('vid:' + p2(d.n), vidRec(+d.n), (r) => { r[d.f] = t.value.slice(0, 2000); });
    else if (d.t === 'pf') {
      let v = t.value.trim();
      if (d.f === 'date' && v && !pubOk(v)) { toast('Invalid date. Use dd/mm/yyyy.'); t.value = pubRec(+d.n).date; return; }
      if (t.type === 'number' && v !== '') { const x = Number(v); if (!isFinite(x) || x < 0 || (d.f === 'ret' && x > 100)) { toast('Invalid number'); t.value = pubRec(+d.n)[d.f]; return; } }
      upd('pub:' + p2(d.n), pubRec(+d.n), (r) => { r[d.f] = d.f === 'notes' ? t.value.slice(0, 2000) : v; });
      if (d.f === 'views' || d.f === 'ret') { /* analytics derive on view */ }
    }
  });
  window.addEventListener('hashchange', () => render());

  // ---------- export / import / reset ----------
  function exportData() {
    const records = []; cache.forEach((v, k) => records.push({ k, v }));
    const blob = new Blob([JSON.stringify({ app: 'tiktok-execution-os', schema: SCHEMA, exported: new Date().toISOString(), records }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'tiktok-execution-os-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); toast('Backup exported');
  }
  function importData(file) {
    if (!file) return;
    const fr = new FileReader();
    fr.onload = async () => {
      try {
        const j = JSON.parse(fr.result);
        if (j.app !== 'tiktok-execution-os' || !Array.isArray(j.records) || !j.records.every((r) => r && typeof r.k === 'string' && /^(out|vid|pub|chk|note|rev|meta)/.test(r.k))) throw new Error('Not a valid TikTok Execution OS backup.');
        if (j.schema > SCHEMA) throw new Error('Backup is from a newer app version.');
        if (!confirm('Import ' + j.records.length + ' records? This REPLACES all current records in this browser.')) return;
        await replaceAll(j.records); await migrate(); render(); toast('Import complete');
      } catch (err) { alert('Import failed: ' + err.message); }
    };
    fr.readAsText(file);
  }
  const replaceAll = (records) => new Promise((res, rej) => {
    const tx = db.transaction('kv', 'readwrite'), s = tx.objectStore('kv'); s.clear(); records.forEach((r) => s.put({ k: r.k, v: r.v }));
    tx.oncomplete = () => { cache.clear(); records.forEach((r) => cache.set(r.k, r.v)); res(); }; tx.onerror = tx.onabort = () => rej(tx.error || new Error('Write failed'));
  });
  async function resetData() {
    if (!confirm('Erase ALL execution records in this browser? This cannot be undone.')) return;
    if (prompt('Type ERASE to confirm.') !== 'ERASE') return;
    await replaceAll([]); await migrate(); selDay = null; render(); toast('All data erased');
  }

  // ---------- PWA ----------
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('#installBtn').hidden = false; if (route() === 'settings') render(true); });
  window.addEventListener('appinstalled', () => { deferred = null; $('#installBtn').hidden = true; toast('App installed'); });
  $('#installBtn').addEventListener('click', () => { if (deferred) { deferred.prompt(); deferred.userChoice.finally(() => { deferred = null; $('#installBtn').hidden = true; }); } });
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('service-worker.js').catch(() => {}));

  // ---------- start ----------
  (async () => {
    try { db = await openDb(); await loadAll(); await migrate(); setSaved('Ready · data stored locally'); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); }
    catch (err) { memOnly = true; const f = $('#fatal'); f.hidden = false; f.textContent = 'Local storage unavailable: ' + err.message + ' Changes will NOT be saved.'; setSaved('Not saved'); }
    render();
  })();
}

if (typeof document !== 'undefined') boot();
else module.exports = { ethToJdn, jdnToEth, gregToJdn, weekday, DAYS, WEEKS, START, fmtShort, fmtFull, pubDate, pkgsOfDay, vidsOfDay, dayOfPkg, dayOfVid, isPkg, isFinished, isEdited };
