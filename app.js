{
const $ = id => document.getElementById(id);
const view = $('view');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/* ---------- Classic schedule: 13 weeks ---------- */
const blockA = [['cb', 'abs'], ['ply'], ['sa', 'abs'], ['yoga'], ['lb', 'abs'], ['kenpo'], ['rest']];
const blockB = [['cst', 'abs'], ['ply'], ['bb', 'abs'], ['yoga'], ['lb', 'abs'], ['kenpo'], ['rest']];
const recovery = [['yoga'], ['core'], ['kenpo'], ['xs'], ['core'], ['yoga'], ['rest']];
const WEEKS = [blockA, blockA, blockA, recovery, blockB, blockB, blockB, recovery, blockA, blockB, blockA, blockB, recovery];
const DAYS = WEEKS.flat();
const LAST = DAYS.length;
const phase = w => w <= 4 ? 1 : w <= 8 ? 2 : 3;
const weekOf = n => Math.ceil(n / 7);
const titleOf = ids => ids[0] === 'rest' ? 'Rest or X Stretch' : ids.map(i => WORKOUTS[i].title).join(' + ');

/* ---------- saved state: this device first, then the account ---------- */
const KEY = 'classic-13wk';
const app = window.Android;                        // set only inside the Android app
const saved = () => app?.load() || localStorage.getItem(KEY) || '{}';
let store = { meta: { cur: 1, u: 0 } };            // meta, day-1 .. day-91
try { store = { ...store, ...JSON.parse(saved()) }; } catch {}
let base = {};                                     // u of the account's copy each doc was last level with
try { base = JSON.parse(localStorage.getItem(KEY + '-base') || '{}'); } catch {}
let remote = null;
const pending = new Set();
let busy = false;

const day = n => store['day-' + n] || {};
function put(id, data) {
  store[id] = { ...data, u: Date.now() };
  persist();
  pending.add(id);
  clearTimeout(put.t);
  put.t = setTimeout(flush, 700);
}
function persist() { app?.save(JSON.stringify(store)); try { localStorage.setItem(KEY, JSON.stringify(store)); localStorage.setItem(KEY + '-base', JSON.stringify(base)); } catch {} }
async function flush() {
  if (!remote || busy) return;
  busy = true;
  for (const id of [...pending]) {
    const was = base[id];
    pending.delete(id);
    base[id] = store[id].u;
    try { await remote.doc(id).set(store[id]); persist(); }
    catch (e) {
      base[id] = was; pending.add(id);
      if (e?.code !== 'unavailable') { busy = false; return; }
      setTimeout(flush, 5000); break;
    }
  }
  busy = false;
  if (pending.size && !flush.wait) { flush.wait = setTimeout(() => { flush.wait = 0; flush(); }, 1000); }
}
/* changed here and in the account since they were last level: keep the work from both */
function merge(id, theirs, mine) {
  if (id === 'meta') return { ...theirs, ...mine, cur: Math.max(theirs.cur || 1, mine.cur || 1) };
  const log = { ...theirs.log };
  for (const k in mine.log) log[k] = { ...log[k], ...mine.log[k] };
  return { ...theirs, ...mine, done: { ...theirs.done, ...mine.done }, log };
}
/* a copy of everything, as text, to carry progress between the web page and the Android app */
function takeIn(text) {
  let from;
  try { from = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { return false; }
  const ids = Object.keys(from || {}).filter(k => /^(meta|day-([1-9]|[1-8]\d|9[01]))$/.test(k) && from[k] && typeof from[k] === 'object');
  if (!ids.length) return false;
  for (const id of ids) {
    const mine = store[id], { u, ...theirs } = from[id];
    put(id, !mine?.u ? theirs : (u || 0) > mine.u ? merge(id, mine, theirs) : merge(id, theirs, mine));
  }
  return true;
}
async function connect() {
  const [db, user] = await Promise.all([window.claude?.use?.('db'), window.claude?.use?.('user')]);
  const id = await user?.id();
  if (!db || !id) return;
  const col = db.collection('data/users/' + id);
  col.onSnapshot(snap => {
    let changed = false;
    const seen = {};
    for (const d of snap.docs) {
      const body = structuredClone(d.data()), id = d.id, u = body.u || 0, mine = store[id]?.u || 0;
      seen[id] = u;
      if (u < (base[id] || 0)) continue;           // an older copy than one already dealt with
      if (mine && mine !== u && mine !== base[id] && u !== base[id]) {
        store[id] = { ...merge(id, body, store[id]), u: Date.now() };
        pending.add(id); changed = true;
      } else if (u > mine) { store[id] = body; changed = true; }
      base[id] = u;
    }
    if (changed) { persist(); if (!view.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') render(); }
    if (!snap.metadata.fromCache && !remote) {     // first confirmed read: send up anything newer here
      remote = col;
      for (const k in store) if ((store[k].u || 0) > (seen[k] || 0)) pending.add(k);
    }
    if (remote && pending.size) flush();
  }, () => { remote = null; });
}

/* ---------- which day is showing ---------- */
let tab = ['plan', 'extra'].find(t => location.hash === '#' + t) || 'today';
let part = 'warm';  // section showing in the warm-up & abs tab
let peek = 0;       // a day opened from the plan, or 0 for the current one
let opened = '';    // key of the expanded move
const cur = () => Math.min(store.meta.cur, LAST + 1);
const shown = () => peek || cur();
const isToday = ts => ts && new Date(ts).toDateString() === new Date().toDateString();

function listFor(n) {
  let ids = DAYS[n - 1];
  if (ids[0] === 'rest') ids = day(n).stretch ? ['xs'] : [];
  return ids.filter(id => id !== 'abs').map(group);
}
/* keys use the position before filtering, so saved ticks and logs keep matching */
const group = id => ({ id, w: WORKOUTS[id], moves: WORKOUTS[id].moves.map((m, i) => ({ ...m, id, key: `${id}-${i}` })).filter(m => !m.shared) });
const hasAbs = n => DAYS[n - 1]?.includes('abs');
/* finished earlier today: the next day is up, but today isn't over */
const justDone = () => cur() > 1 && isToday(day(cur() - 1).fin) && !day(cur()).go;
/* the warm-up & abs tab always belongs to the day being trained, so a late cool down doesn't tick off tomorrow's */
const viewDay = () => tab === 'extra' ? Math.min(justDone() ? cur() - 1 : cur(), LAST) : shown();
const viewGroups = () => tab === 'extra' ? [group(part)] : listFor(viewDay());
const viewMoves = () => viewGroups().flatMap(g => g.moves);

function work(m) {
  if (m.reps) return m.reps + ' reps' + (m.sides ? ' each side' : '');
  return m.t.map(clock).join(' + ');
}
/* ---------- rep and weight suggestions ---------- */
/* First-time starting points for [light, medium, heavy]. Weights are lb per dumbbell at 12-15 reps;
   the last five kinds are bodyweight reps. Once a move is logged, only the log counts. */
const START = { row: [15, 25, 35], curl: [10, 15, 25], press: [10, 15, 25], tricep: [5, 10, 15], overhead: [15, 25, 35],
  fly: [5, 8, 12], light: [3, 5, 8], leg: [10, 20, 30], core: [5, 8, 12],
  pushup: [8, 15, 25], hardpushup: [5, 10, 15], onearm: [2, 5, 10], dip: [10, 15, 25], tririse: [8, 12, 18], pullup: [3, 6, 10] };
const GOALS = { lean: [12, 15], size: [8, 10] };
const SIZES = { lb: [2, 3, 5, 8, 10, 12, 15, ...Array.from({ length: 28 }, (_, i) => 20 + i * 5)],
  kg: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, ...Array.from({ length: 30 }, (_, i) => 12 + i * 2)] };
const pref = () => ({ goal: 'lean', level: 1, unit: 'lb', ...store.meta });
const heavier = w => SIZES[pref().unit].find(s => s > w) || w + 5;
const lighter = w => SIZES[pref().unit].findLast(s => s < w) || w;
const nearest = w => SIZES[pref().unit].reduce((a, b) => Math.abs(b - w) < Math.abs(a - w) ? b : a);
const num = x => parseFloat(String(x ?? '').replace(',', '.')) || 0;
/* a logged weight in the unit now in use */
function weight(l) {
  const w = num(l.w), { unit } = pref();
  return !w || !l.u || l.u === unit ? w : nearest(unit === 'kg' ? w / 2.2046 : w * 2.2046);
}
/* the log to build on: this slot on an earlier day, else the same move anywhere up to now */
function basis(n, m) {
  const own = lastLog(n, m.key);
  if (own) return { l: own };
  for (let d = n; d > 0; d--) for (const [k, l] of Object.entries(day(d).log || {}).reverse()) {
    const [id, i] = k.split('-');
    if (k !== m.key && (l.r || l.w) && WORKOUTS[id]?.moves[i]?.n === m.n) return { l, today: d === n };
  }
}
function suggest(m, n) {
  const p = pref(), b = basis(n, m), r = num(b?.l.r), start = START[m.kind][p.level], each = m.each ? ' ' + m.each : '';
  if (m.log === 'r') {
    const aim = !r ? start : b.today ? Math.max(1, Math.round(r * .8)) : r + (r >= 20 ? 2 : 1);
    return { reps: aim, short: `aim for ${aim} reps`, text: `Aim for ${aim} reps${each}`,
      why: !r ? 'A starting guess. Do what you can with good form and log it.' : b.today ? `You did ${r} earlier today, so a few less is normal.` : `You did ${r} last time.` };
  }
  const [lo, hi] = m.aim === undefined ? GOALS[p.goal] : [m.aim, m.aim], timed = m.aim === 0;
  const range = timed ? '' : lo === hi ? `${lo} reps` : `${lo} to ${hi} reps`;
  let w = b ? weight(b.l) : 0, why;
  if (!w) {
    if (b?.l.w) return { short: range && `aim for ${range}`, text: `Use ${b.l.w} again${range && `, ${range}${each}`}`, why: 'Go up when that gets easy.' };
    w = nearest(p.unit === 'kg' ? start / 2.2046 : start);
    if (p.goal === 'size' && m.aim === undefined) w = heavier(w);
    why = timed ? 'A starting guess. You should just last the full time.' : 'A starting guess. The last 2 reps should be hard; if not, change the weight.';
  } else if (timed) why = `Same as last time. Go up to ${heavier(w)} ${p.unit} if you finished with plenty left.`;
  else if (!r) why = 'Same weight as last time. Log your reps too and this will adjust.';
  else if (b.today) why = 'Same weight as earlier today. A rep or two less is normal.';
  else if (r >= hi) { why = `You did ${r} at ${w} last time, so go up a size.`; w = heavier(w); }
  else if (r <= lo - 4 && lighter(w) < w) { why = `Only ${r} at ${w} last time, so go down a size.`; w = lighter(w); }
  else why = `You did ${r} at ${w} last time. Stay here until you reach ${hi}.`;
  const at = `${w} ${p.unit}`;
  return { short: range ? `aim for ${range.replace(' reps', '')} at ${at}` : `use ${at}`,
    text: range ? `Aim for ${range}${each} at ${at}` : `Use ${at} for the full time`, why };
}
/* most recent earlier day with numbers logged for this same slot */
function lastLog(n, key) {
  for (let d = n - 1; d > 0; d--) { const l = day(d).log?.[key]; if (l && (l.r || l.w)) return l; }
}
const logText = l => [l.r && l.r + ' reps', l.w && 'at ' + l.w + (num(l.w) ? ' ' + (l.u || pref().unit) : '')].filter(Boolean).join(' ');

/* ---------- drawing ---------- */
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l5 5 9-11"/></svg>';
function thumb(m) {
  const rows = Math.ceil(WORKOUTS[m.id].clips / 8), x = m.c % 8, y = Math.floor(m.c / 8);
  return `<span class="thumb" style="background:url(clips/${m.id}.jpg) ${x / 7 * 100}% ${rows > 1 ? y / (rows - 1) * 100 : 0}%/800% ${rows * 100}%"></span>`;
}
function rowHTML(m, n, nextKey) {
  const d = day(n), done = d.done?.[m.key], log = d.log?.[m.key];
  if (m.break) return `<li class="break" data-key="${m.key}"><button type="button" class="open" data-rest="${m.key}">
    <strong>${esc(m.n)}</strong><small>${work(m)}</small></button></li>`;
  const extra = log && (log.r || log.w) ? logText(log) : [m.bonus && 'bonus', m.log && suggest(m, n).short].filter(Boolean).join(', ');
  return `<li class="${done ? 'done' : ''} ${m.key === nextKey ? 'next' : ''}" data-key="${m.key}">
    <div class="row"><button type="button" class="open" data-open="${m.key}" aria-expanded="${opened === m.key}">${thumb(m)}
      <span><strong>${esc(m.n)}</strong><small>${work(m)}${extra && !m.log ? ', ' + esc(extra) : ''}</small>${extra && m.log ? `<small class="aim">${esc(extra[0].toUpperCase() + extra.slice(1))}</small>` : ''}</span></button>
    <button type="button" class="tick" data-tick="${m.key}" aria-pressed="${!!done}" aria-label="Done: ${esc(m.n)}"><span>${CHECK}</span></button></div>
    ${opened === m.key ? panelHTML(m, n) : ''}</li>`;
}
function panelHTML(m, n) {
  const s = m.log && suggest(m, n);
  const log = day(n).log?.[m.key] || {}, last = lastLog(n, m.key);
  const field = (f, label) => `<label>${label}<input id="${f}-${m.key}" data-log="${f}" data-key="${m.key}" inputmode="decimal" autocomplete="off" enterkeyhint="${f === 'r' && m.log === 'w' ? 'next' : 'done'}"
    value="${esc(log[f] || '')}" placeholder="${last?.[f] ? 'last ' + esc(f === 'w' && weight(last) || last[f]) : ''}"></label>`;
  return `<div class="panel"><video data-clip="${m.id}:${m.c}" muted autoplay playsinline aria-label="${esc(m.n)} demo"></video>
    <p class="how">${esc(m.how)}</p>
    ${s ? `<p class="tip"><strong>${esc(s.text)}</strong>${esc(s.why)}</p>` : ''}
    ${m.log ? `<div class="log">${field('r', 'Reps')}${m.log === 'w' ? field('w', `Weight (${log.u || pref().unit})`) : ''}</div>` : ''}
    <div class="acts">${m.t ? `<button type="button" class="btn" data-start="${m.key}">Start ${clock(m.t[0])}</button>` : ''}
    <button type="button" class="btn hot" data-nextup="${m.key}">Done, next</button></div></div>`;
}
function minutes(moves) {
  const s = moves.reduce((a, m) => a + (m.t ? m.t.reduce((x, y) => x + y, 0) : m.reps * (m.sides ? 2 : 1) * 1.8), 0);
  return Math.round(s / 60);
}
function todayHTML() {
  const n = shown();
  if (!peek && n > LAST) return `<header><h1>All 13 weeks done</h1><p class="soft">Open Plan to look back at any day, or pick a day to start again from.</p></header>`;
  const w = weekOf(n), where = `Week ${w}, day ${(n - 1) % 7 + 1}`;
  if (!peek && justDone()) return `<header><p class="soft">Today is done</p><h1>${esc(titleOf(DAYS[n - 2]))}</h1></header>
    ${hasAbs(n - 1) ? absLink(n - 1) : ''}<div class="note"><p>Next up: <strong>${esc(titleOf(DAYS[n - 1]))}</strong></p>
    <button type="button" class="btn" data-act="go">Show it now</button>
    <button type="button" class="btn" data-act="undo">Reopen today's workout</button></div>`;
  const d = day(n), groups = listFor(n), all = groups.flatMap(g => g.moves).filter(m => !m.break);
  const doneN = all.filter(m => d.done?.[m.key]).length, next = all.find(m => !d.done?.[m.key])?.key;
  const peekNote = peek && peek !== cur() ? `<div class="note"><p>You're looking at another day.</p>
    <button type="button" class="btn" data-act="jump">Make this my current day</button>
    <button type="button" class="btn" data-act="back">Back to today</button></div>` : '';
  if (DAYS[n - 1][0] === 'rest' && !d.stretch) return `<header><p class="soft">${where}</p><h1>Rest day</h1></header>${peekNote}
    <div class="finish">${d.fin ? '' : '<button type="button" class="btn hot" data-act="finish">Rested, on to the next day</button>'}
    <button type="button" class="btn" data-act="stretch">Do X Stretch instead</button></div>`;
  const gear = [...new Set(groups.flatMap(g => g.w.gear.split(', ')))].join(', ');
  return `<header><p class="soft">${where}, about ${minutes(groups.flatMap(g => g.moves))} min of work</p>
    <h1>${esc(groups.map(g => g.w.title).join(' + '))}</h1><p>${esc(groups[0].w.about)}</p><p class="soft">You need: ${esc(gear)}</p>
    <div class="bar" role="img" aria-label="${doneN} of ${all.length} done"><i style="width:${doneN / all.length * 100}%"></i></div></header>${peekNote}
    ${groups.map(g => `<section><ol>${g.moves.map(m => rowHTML(m, n, next)).join('')}</ol></section>`).join('')}
    ${hasAbs(n) && n === cur() ? absLink(n) : ''}<div class="finish">${d.fin ? '<button type="button" class="btn" data-act="unfinish">Finished. Mark as not finished</button>'
      : `<button type="button" class="btn ${doneN === all.length ? 'hot' : ''}" data-act="finish">Finish workout</button>`}
    ${d.stretch && !d.fin ? '<button type="button" class="btn" data-act="nostretch">Rest instead</button>' : ''}</div>`;
}
const absDone = n => group('abs').moves.every(m => day(n).done?.[m.key]);
const absLink = n => `<button type="button" class="link" data-part="abs"><strong>Ab Ripper X</strong><small>${absDone(n) ? 'Done' : 'Also today'}</small></button>`;
function extraHTML() {
  const n = viewDay(), g = group(part), d = day(n), c = g.moves.filter(m => d.done?.[m.key]).length;
  const note = part === 'warm' ? 'Before any workout except yoga and X Stretch' : part === 'cool' ? 'After any workout except yoga and X Stretch'
    : hasAbs(n) ? 'On the plan today' : 'Not on the plan today';
  return `<div class="seg">${['warm', 'abs', 'cool'].map(p => `<button type="button" data-part="${p}" aria-pressed="${p === part}">${WORKOUTS[p].title}</button>`).join('')}</div>
    <header><h1>${g.w.title}</h1><p class="soft">${note}, about ${minutes(g.moves)} min</p><p>${esc(g.w.about)}</p>
    <div class="bar" role="img" aria-label="${c} of ${g.moves.length} done"><i style="width:${c / g.moves.length * 100}%"></i></div></header>
    <ol>${g.moves.map(m => rowHTML(m, n, g.moves.find(x => !d.done?.[x.key])?.key)).join('')}</ol>`;
}
let moving = '';     // last message in the move-progress box
function prefsHTML() {
  const p = pref();
  const row = (label, key, opts) => `<p id="p-${key}">${label}</p><div class="seg" role="group" aria-labelledby="p-${key}">${opts.map(([v, t]) =>
    `<button type="button" data-pref="${key}" data-val="${v}" aria-pressed="${p[key] === v}">${t}</button>`).join('')}</div>`;
  return `<div class="prefs"><h2>Your targets</h2>
    ${row('Goal', 'goal', [['lean', 'Lean, 12 to 15 reps'], ['size', 'Size, 8 to 10 reps']])}
    ${row('First-time weights and reps', 'level', [[0, 'Light'], [1, 'Medium'], [2, 'Heavy']])}
    ${row('Units', 'unit', [['lb', 'lb'], ['kg', 'kg']])}
    <p class="soft">After you log a move, its suggestion follows your own numbers.</p></div>
    <details class="prefs move"${moving ? ' open' : ''}><summary>Move or back up my progress</summary>
    <p class="soft">Copy it here, then paste it in the app on your other device, or keep it in a note. Pasting adds to what's there.</p>
    <button type="button" class="btn" data-act2="copy">Copy my progress</button>
    <label for="paste">Paste progress here</label><textarea id="paste" rows="3" autocomplete="off" spellcheck="false"></textarea>
    <button type="button" class="btn" data-act2="paste">Add pasted progress</button>
    <p id="moved" role="status">${esc(moving)}</p></details>`;
}
function planHTML() {
  return `<header><h1>Classic plan</h1><p class="soft">Tap a day to see its moves. If you miss a day, the plan waits for you.</p></header>
  ${prefsHTML()}
  ${WEEKS.map((wk, i) => `<div class="week"><h2>Week ${i + 1}<small>Phase ${phase(i + 1)}${wk === recovery ? ', recovery' : ''}</small></h2>
    ${wk.map((ids, j) => { const n = i * 7 + j + 1; return `<button type="button" class="day ${n === cur() ? 'cur' : ''}" data-day="${n}">
      <b>${n}</b><span>${esc(titleOf(ids))}</span><em>${day(n).fin ? 'Done' : n === cur() ? 'Now' : ''}</em></button>`; }).join('')}</div>`).join('')}`;
}
function render() {
  const y = view.scrollTop;
  view.innerHTML = tab === 'plan' ? planHTML() : tab === 'extra' ? extraHTML() : todayHTML();
  view.scrollTop = y;
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  playClip();
  if (tab === 'extra' || tab === 'today' && shown() <= LAST) for (const g of viewGroups()) load(g.id);
}
function go(t, n = 0) {
  tab = t; peek = n === cur() ? 0 : n; opened = ''; moving = '';
  render();
  view.scrollTop = 0;
  if (t === 'plan') view.querySelector('.cur')?.scrollIntoView({ block: 'center' });
}
/* Each workout's clips are one file, 6 seconds per move. It is fetched whole when the
   day opens, so every clip after that starts at once and needs no signal. */
const CLIP = 6, files = {};
function load(id) {
  return files[id] ||= fetch(`clips/${id}.mp4`).then(r => { if (!r.ok) throw r.status; return r.blob(); })
    .then(b => URL.createObjectURL(new Blob([b], { type: 'video/mp4' }))).catch(() => { delete files[id]; });
}
async function playClip() {
  const v = view.querySelector('video');
  if (!v || v.dataset.on) return v?.play().catch(() => {});
  v.dataset.on = 1;
  const [id, c] = v.dataset.clip.split(':'), from = c * CLIP + .04, to = (+c + 1) * CLIP - .3;
  v.addEventListener('loadedmetadata', () => { v.currentTime = from; v.play().catch(() => {}); });
  v.addEventListener('timeupdate', () => { if (v.currentTime >= to || v.currentTime < from - .1) v.currentTime = from; });
  v.addEventListener('ended', () => { v.currentTime = from; v.play().catch(() => {}); });
  const src = await load(id);
  if (src && v.isConnected) v.src = src;
}
/* redraw one row (and progress) without touching the others */
function redraw(...keys) {
  const n = viewDay(), moves = viewMoves(), work = moves.filter(m => !m.break), done = day(n).done || {};
  const next = work.find(m => !done[m.key])?.key;
  for (const key of new Set(keys)) {
    const li = view.querySelector(`li[data-key="${key}"]`), m = moves.find(x => x.key === key);
    if (!li || !m) continue;
    if (document.activeElement.tagName === 'INPUT' && li.contains(document.activeElement)) {  // don't close the keyboard mid-typing
      li.classList.toggle('done', !!done[key]);
      li.querySelector('.tick').setAttribute('aria-pressed', !!done[key]);
    } else li.outerHTML = rowHTML(m, n, next);
  }
  view.querySelectorAll('li[data-key]').forEach(li => li.classList.toggle('next', li.dataset.key === next));
  const c = work.filter(m => done[m.key]).length;
  const bar = view.querySelector('.bar');
  if (bar) { bar.firstChild.style.width = c / work.length * 100 + '%'; bar.setAttribute('aria-label', `${c} of ${work.length} done`); }
  view.querySelector('[data-act=finish]')?.classList.toggle('hot', c === work.length);
  playClip();
}
function open(key) {
  const was = opened;
  opened = key;
  redraw(...[was, key].filter(Boolean));
  if (key) {
    view.querySelector(`li[data-key="${key}"]`)?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
}
function setDone(key, on, n = viewDay()) {
  const d = structuredClone(day(n));
  d.done = d.done || {};
  if (on) d.done[key] = 1; else delete d.done[key];
  put('day-' + n, d);
}
function advance(key) {
  setDone(key, true);
  const l = viewMoves().filter(m => !m.break), done = day(viewDay()).done;
  const i = l.findIndex(m => m.key === key), m = l.slice(i + 1).find(x => !done[x.key]);
  open(m ? m.key : '');
}

/* ---------- timer ---------- */
let T = null, audio, lock;
function beep(freq, len = .15) {
  if (!audio) return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.frequency.value = freq; g.gain.setValueAtTime(.35, t); g.gain.exponentialRampToValueAtTime(.001, t + len);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len);
}
function startTimer(m, n) {
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {}
  navigator.wakeLock?.request('screen').then(l => { lock?.release(); lock = l; if (!T) { l.release(); lock = null; } }).catch(() => {});
  const steps = m.break ? [] : [{ s: 5, ready: 1, rest: 1 }];
  m.t.forEach((s, i) => { if (i) steps.push({ s: 6, rest: 1 }); steps.push({ s, i }); });
  stopTimer();
  if (!m.break) beep(440);
  app?.awake(steps.reduce((a, x) => a + x.s, 0) + 600);
  T = { m, n, steps, at: 0, end: Date.now() + steps[0].s * 1000, left: 0, beeped: 0, h: setInterval(tick, 200) };
  tick();
  view.scrollTop += $('timer').offsetHeight;       // the bar takes room at the bottom; keep the same buttons in view
}
function stopTimer() { if (T) clearInterval(T.h); T = null; $('timer').hidden = true; lock?.release(); lock = null; }
function tick() {
  if (!T) return;
  const st = T.steps[T.at], ms = T.left || T.end - Date.now(), s = Math.max(0, Math.ceil(ms / 1000));
  $('timer').hidden = false;
  $('timer').classList.toggle('rest', !!(st.rest || T.m.break));
  $('tname').textContent = T.m.n;
  $('tpart').textContent = st.ready ? 'Get ready' : st.rest ? 'Switch sides or reset' : T.m.t.length > 1 ? `Part ${st.i + 1} of ${T.m.t.length}` : T.m.break ? T.m.how || '' : '';
  $('tleft').textContent = clock(s);
  $('tpause').textContent = T.left ? 'Resume' : 'Pause';
  $('fill').style.transform = `scaleX(${1 - Math.max(0, ms) / (st.s * 1000)})`;
  if (T.left) return;
  if (s <= 3 && s > 0 && T.beeped !== s) { T.beeped = s; beep(660); }
  if (ms > 0) return;
  beep(990, .5); navigator.vibrate?.(300);
  if (T.at < T.steps.length - 1) { T.at++; T.beeped = 0; T.end += T.steps[T.at].s * 1000; return; }
  const { m, n } = T;
  stopTimer();
  if (m.break) return;
  if (tab !== 'plan' && n === viewDay() && viewMoves().some(x => x.key === m.key)) {
    /* moves with numbers to log stay open so you can type them in */
    if (m.log || opened !== m.key) { setDone(m.key, true); redraw(m.key); } else advance(m.key);
  } else setDone(m.key, true, n);
}
$('tpause').onclick = () => { if (T.left) { T.end = Date.now() + T.left; T.left = 0; } else T.left = Math.max(1, T.end - Date.now()); tick(); };
$('tstop').onclick = stopTimer;

/* ---------- taps ---------- */
document.querySelector('nav').onclick = e => { const t = e.target.dataset.tab; if (t) go(t); };
view.onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  const s = b.dataset, n = viewDay(), find = k => viewMoves().find(m => m.key === k);
  if (s.open) open(opened === s.open ? '' : s.open);
  else if (s.tick) { setDone(s.tick, !day(n).done?.[s.tick]); redraw(s.tick); }
  else if (s.nextup) advance(s.nextup);
  else if (s.start) startTimer(find(s.start), n);
  else if (s.rest) startTimer(find(s.rest), n);
  else if (s.pref) { put('meta', { ...store.meta, [s.pref]: s.pref === 'level' ? +s.val : s.val }); render(); }
  else if (s.part) { part = s.part; go('extra'); }
  else if (s.day) go('today', +s.day);
  else if (s.act2) move(s.act2);
  else if (s.act) act(s.act, n);
};
async function move(a) {
  if (a === 'paste') {
    const ok = takeIn($('paste').value);
    moving = ok ? `Added. You're on day ${cur()}.` : "That doesn't look like copied progress. Copy it again and paste all of it.";
    if (ok) return render();
  } else {
    const text = JSON.stringify(store);
    try { if (app) app.copy(text); else await navigator.clipboard.writeText(text); moving = 'Copied.'; }
    catch { $('paste').value = text; $('paste').select(); moving = document.execCommand('copy') ? 'Copied.' : 'Select the text above and copy it.'; }
  }
  $('moved').textContent = moving;
}
function act(a, n) {
  const d = structuredClone(day(n)), meta = c => put('meta', { ...store.meta, cur: c });
  if (a === 'finish') { stopTimer(); put('day-' + n, { ...d, fin: Date.now() }); if (n === cur()) meta(n + 1); }
  if (a === 'unfinish') { delete d.fin; put('day-' + n, d); }
  if (a === 'undo') { const p = structuredClone(day(n - 1)); delete p.fin; put('day-' + (n - 1), p); meta(n - 1); }
  if (a === 'go') put('day-' + n, { ...d, go: 1 });
  if (a === 'jump') { put('day-' + n, { ...d, go: 1 }); meta(n); }
  if (a === 'stretch') put('day-' + n, { ...d, stretch: 1 });
  if (a === 'nostretch') { delete d.stretch; put('day-' + n, d); }
  go('today', ['jump', 'back', 'undo'].includes(a) ? 0 : peek);
}
view.oninput = e => {
  const { log, key } = e.target.dataset;
  if (!log) return;
  const n = viewDay(), d = structuredClone(day(n));
  d.log = d.log || {};
  d.log[key] = { ...d.log[key], [log]: e.target.value.trim(), ...(log === 'w' && { u: d.log[key]?.u || pref().unit }) };
  put('day-' + n, d);
};
view.onkeydown = e => {
  if (e.key !== 'Enter' || !e.target.dataset.log) return;
  const next = e.target.dataset.log === 'r' && $('w-' + e.target.dataset.key);
  next ? next.focus() : e.target.blur();
};
/* Android's back button: close the open move, then go to today, then leave the app */
window.onBack = () => {
  if (opened) open('');
  else if (tab !== 'today' || peek) go('today');
  else return false;
  return true;
};
addEventListener('hashchange', () => go(['plan', 'extra'].find(t => location.hash === '#' + t) || 'today'));
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); else if (!T && document.activeElement?.tagName !== 'INPUT') render(); });

render();
connect().catch(() => {});
}
