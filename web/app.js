'use strict';
/* The page of Last Call: Sam's day in seven steps. Everything it shows comes from the REST API of LastCall.API; every press goes back there. */
const $ = (s, root = document) => root.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = v => Math.round(v).toLocaleString('en-US');
const usd = (v, cents) => (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
const back = v => (v < 0 ? `costs ${usd(-v)} to clear` : v ? `${usd(v)} back` : 'no money back');
const SNAPSHOT = '2026-12-11';
const asDate = iso => new Date(iso.slice(0, 10) + 'T12:00:00Z');
const nice = iso => asDate(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).replace(',', '');
const weekday = iso => asDate(iso).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const plus = (iso, days) => { const d = asDate(iso); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const s = (count, word) => `${n(count)} ${word}${count === 1 ? '' : 's'}`;
const pct = one => (one.whole ? 100 * one.part / one.whole : 0);
const sum = (list, key) => list.reduce((a, x) => a + Number(x[key]), 0);
const calm = matchMedia('(prefers-reduced-motion: reduce)'), narrow = matchMedia('(max-width: 899px)');

const state = { tab: null, plan: null, line: null, wh: null, sel: null, open: null, editing: null, split: {}, groups: {}, loaded: {}, busy: false, gone: [], shown: {}, pricesFor: '', sub: {}, seen: {}, stale: {}, news: null };
try { state.gone = JSON.parse(sessionStorage.gone || '[]'); state.seen = JSON.parse(sessionStorage.seen || '{}'); } catch { /* a fresh visit */ }

async function api(method, path, body) {
  if (method !== 'GET') state.stale = { line: true, wh: true };   // a press may move the numbers of every step
  const reply = await fetch('api/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await reply.json(); } catch { /* not JSON: handled below */ }
  if (!reply.ok || !data) throw new Error(data?.error || 'SCO did not answer. Is the container running?');
  return data;
}

const channel = uid => state.plan.channels.find(c => c.uid === uid) || { name: uid };
const kind = cash => (cash > 0 ? 'pay' : cash < 0 ? 'cost' : 'free');

/* Light or dark: the switch in the top bar, kept in this browser. */
function showTheme() {
  const b = $('#theme'), light = document.documentElement.dataset.theme === 'light';
  if (!b) return;
  b.textContent = light ? 'Dark' : 'Light';
  b.setAttribute('aria-label', light ? 'Switch to the dark page' : 'Switch to the light page');
}
showTheme();

let toastTimer;
function hideToast() { $('#toast').className = ''; document.body.style.setProperty('--toast-h', '0px'); }
function toast(text, { undo, bad } = {}) {
  const t = $('#toast');
  t.className = 'on' + (bad ? ' bad' : '');
  t.innerHTML = `<span>${esc(text)}</span>` + (undo ? `<button type="button" data-act="undo" data-ids="${esc(undo.join(','))}">Undo</button>` : '')
    + '<button type="button" class="x" data-act="closetoast" aria-label="Close this message">&times;</button>';
  // The bar sits over the bottom of the page: give the step that much room, so it never covers Next.
  document.body.style.setProperty('--toast-h', `${t.offsetHeight}px`);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, undo ? 14000 : 7000);
}

/* A number that walks to its new value, so Sam sees which totals an action moved. */
function count(el, key, to, show) {
  const from = state.shown[key] ?? to;
  state.shown[key] = to;
  if (!el) return;
  if (calm.matches || from === to) { el.textContent = show(to); return; }
  const t0 = performance.now(), step = now => {
    const k = Math.min(1, (now - t0) / 550), e = 1 - (1 - k) ** 3;
    el.textContent = show(from + (to - from) * e);
    if (k < 1 && el.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------- The day, step by step. The sheet on the left says where Sam is and what each step still holds. ---------- */
const STEPS = [
  { key: 'morning', hash: '', name: 'Morning', go: '' },
  { key: 'decide', hash: 'decide', name: 'Decide', go: 'decide the lots' },
  { key: 'ask', hash: 'ask', name: 'Ask', go: 'ask the buyers' },
  { key: 'load', hash: 'load', name: 'Load', go: 'load what is approved' },
  { key: 'next', hash: 'next', name: 'Next wave', go: 'stop the next wave' },
  { key: 'warehouse', hash: 'warehouse', name: 'The round', go: 'walk the round' },
  { key: 'close', hash: 'close', name: 'Close the day', go: 'close the day' }];
const round = v => Math.round(v * 100) / 100;
const has = v => v !== undefined && v !== null && v !== '';
const dueLots = p => p.lots.filter(l => l.actBy < p.totals.wait.until);
const stepNo = key => STEPS.findIndex(x => x.key === key) + 1;

/* SCO's own words for a KPI against its two thresholds. */
function level(k) {
  if (!has(k.warningThreshold)) return { key: 'plain', text: '' };
  if (k.value >= k.warningThreshold) return { key: 'alarm', text: `Warning: the line is ${n(k.warningThreshold)}` };
  if (k.value >= k.watchingThreshold) return { key: 'watch', text: `Watching: from ${n(k.watchingThreshold)}` };
  return { key: 'fine', text: `Fine: under ${n(k.watchingThreshold)}` };
}

function sheet(p) {
  const t = p.totals, w = t.wait, due = dueLots(p), d = state.line, wh = state.wh;
  const waits = sum(p.doors.map(x => x.waiting), 'units'), yes = sum(p.doors.map(x => x.agreed), 'units'), cameBack = p.lots.filter(l => l.back);
  const moved = p.decided.filter(x => x.status === 'gone').length, toMove = p.decided.length - moved;
  const levels = wh ? wh.kpis.map(level) : [], alarms = levels.filter(x => x.key === 'alarm').length, watch = levels.filter(x => x.key === 'watch').length;
  const info = {
    morning: [`${usd(t.goodButTooOld.cost)} too old for stores`, !!state.seen.decide || p.decided.length > 0],
    decide: due.length ? [`${s(due.length, 'lot')} due today`, false, 'hot'] : [p.lots.length ? `${s(p.lots.length, 'lot')} can wait` : 'every lot has a place', true],
    ask: cameBack.length ? [`${n(sum(cameBack, 'units'))} units came back`, false, 'hot'] : waits ? [`${n(waits)} units wait for a yes`, false] : yes ? [`${n(yes)} units agreed`, true] : ['nobody asked yet', false],
    load: p.decided.length ? [toMove ? `${s(toMove, 'load')} to move${moved ? `, ${moved} gone` : ''}` : `all ${moved} gone`, !toMove] : ['nothing approved yet', false],
    next: !d ? ['', false] : d.holds.some(h => h.waiting) ? [`${s(d.holds.filter(h => h.waiting).length, 'supplier')} to answer`, false] : d.holds.length ? [`${usd(sum(d.holds, 'heldValue'))} held back`, true] : [`${usd(sum(d.buying, 'holdCost'))} to hold back`, false],
    warehouse: !wh ? ['', false] : [alarms ? `${alarms} over the line${watch ? `, ${watch} to watch` : ''}` : 'all under the line', !!state.seen.warehouse && state.tab !== 'warehouse'],
    close: [`report, then ${nice(w.until)}`, false]
  };
  const box = $('#sheet');
  if (!$('.step', box)) {
    box.innerHTML = STEPS.map((x, i) => `<a class="step" href="#${x.hash}" data-step="${x.key}"><span class="no num">${i + 1}</span><span class="tx"><b>${x.name}</b><small></small></span><i class="blk"></i></a>`).join('')
      + `<div class="scoline"><b class="num" id="scoopen"></b><span>SCO issues open<small id="scoclosed"></small></span></div>
      <p class="sheetlinks"><button type="button" class="link" data-act="assume">What the money rests on</button><a href="docs">API</a></p>`;
  }
  for (const x of STEPS) {
    const el = $(`.step[data-step="${x.key}"]`, box), [text, done, tone] = info[x.key], now = x.key === state.tab;
    el.classList.toggle('done', !!done);
    now ? el.setAttribute('aria-current', 'step') : el.removeAttribute('aria-current');
    const small = $('small', el);
    small.textContent = text;
    small.className = tone || '';
    $('.blk', el).className = 'blk' + (done ? ' in' : '');
    el.setAttribute('aria-label', `Step ${stepNo(x.key)}, ${x.name}: ${text}${done ? ', done' : ''}`);
    if (now && narrow.matches) el.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  count($('#scoopen'), 'sco', p.sco.open, v => n(v));
  $('#scoclosed').textContent = p.sco.closed ? `${n(p.sco.closed)} closed` : 'every press moves this';
}

/* Draw a step. Drawn again after a press on the same step, every scrolled list keeps its place. */
function stage(key, html) {
  const m = $('#main'), same = m.dataset.step === key;
  const where = e => { const p = []; for (; e !== m; e = e.parentElement) p.unshift([...e.parentElement.children].indexOf(e)); return p; };
  const kept = same ? [...m.querySelectorAll('*')].filter(e => e.scrollTop || e.scrollLeft).map(e => [where(e), e.scrollTop, e.scrollLeft]) : [];
  const top = same ? m.scrollTop : 0;
  m.dataset.step = key;
  m.innerHTML = html;
  for (const [p, y, x] of kept) {
    const e = p.reduce((at, i) => at && at.children[i], m);
    if (e) { e.scrollTop = y; e.scrollLeft = x; }
  }
  m.scrollTop = top;
}
const head = (key, title, sub = '', extra = '') => `<div><p class="eyebrow">Step ${stepNo(key)} of ${STEPS.length}, ${nice(state.plan.today)}</p><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>${extra}`;
function foot(key, done, note = '') {
  const next = STEPS[stepNo(key)];
  return `${note ? `<span class="soft">${note}</span>` : ''}<a class="button${done ? ' main' : ''}" href="#${next.hash}">Next: ${next.go}</a>`;
}

/* ---------- 1 Morning: the fact, our estimate, and what each way through the day is worth ---------- */
function say(p) {
  const t = p.totals, w = t.wait, due = dueLots(p), friday = p.today === SNAPSHOT, grocer = channel('outlet');
  const lost = sum(state.gone, 'cash'), lostUnits = sum(state.gone, 'units'), hot = p.lots.length && w.cash > 0.5;
  const waits = p.doors.some(d => d.waiting.lines), yes = p.doors.some(d => d.agreed.lines);
  const headline = hot
    ? `<span class="big num" id="bignum"></span><span class="l2 fact">of stock too old for stores</span><span class="l3">${n(t.goodButTooOld.units)} units, none past their date, at what they cost us.</span>
      <span class="soon"><b class="hot num" id="lostnum"></b> gone by ${weekday(w.until)}</span><span class="l3">unless ${due.length === 1 ? 'this lot is' : `these ${n(due.length)} lots are`} dealt with today.</span>`
    : `<span class="big safe num" id="bignum"></span><span class="l2">${yes && !waits ? 'agreed' : 'approved in time'}</span><span class="l3">${waits ? `${usd(t.agreedCash)} agreed so far. ` : ''}${p.lots.length ? `${s(p.lots.length, 'lot')} can wait until ${weekday(w.until)}.` : 'Every lot has a place to go.'}</span>`;
  const low = w.range[0], high = w.range.at(-1), whole = t.waiting.cash + t.decidedCash;
  const notice = hot && grocer.bookDays === 0 ? ` <b class="num">${usd(Math.max(0, t.notice.wait))}</b> if the grocer needs a day's notice.` : '';
  $('#say').innerHTML = `
    <p class="eyebrow">Step 1 of ${STEPS.length}, ${nice(p.today)}${friday ? ', the day the stock was counted' : '. Stock as counted on Fri Dec 11'}</p>
    <h1>${headline}</h1>
    <div class="est"><p>${hot ? `Our estimate, between <b class="num">${usd(low.cash)} and ${usd(high.cash)}</b>.${notice}` : `${yes && !waits ? 'They said yes.' : 'Our estimate, until they say yes.'} The whole plan is ${usd(whole)}.`}</p>
      <details${state.why ? ' open' : ''} id="why"><summary>What this assumes</summary><p>The grocer pays ${n(grocer.payPercent)}% of what the stock cost us; the range is for ${low.payPercent} to ${high.payPercent}%. ${grocer.bookDays === 0 ? `They are <b>local</b>, and <b>our own truck drops the load off the same day</b>. With a day's notice the whole plan is ${usd(t.notice.cash)} instead of ${usd(whole)}.` : `The whole plan is ${usd(whole)}.`} None of this is in CrunchCo's files. <button type="button" class="link" data-act="toprices">Change the assumptions</button></p></details></div>
    ${lost > 0 ? `<p class="lostline"><b class="num">${usd(lost)}</b> already gone since ${nice(state.gone[0].from)}${lostUnits > 0 ? `, and ${n(lostUnits)} more units got too late for a normal food bank pickup` : ''}.</p>` : ''}`;
  count($('#bignum'), hot ? 'old' : 'won', hot ? t.goodButTooOld.cost : Math.max(0, t.decidedCash), v => usd(v));
  count($('#lostnum'), 'lost', w.cash, v => usd(v));
}

/* The four ways, on one scale. The strip under each bar is where the units end up. */
function ways(p) {
  const c = p.choices, box = $('#ways'), until = p.totals.wait.until;
  if (!p.lots.length) { box.innerHTML = `<h2>Nothing left to choose</h2><p class="soft">Every lot has a place to go. Step 3 shows who still has to say yes.</p>`; return; }
  const plan = c[0];
  const name = { plan: 'Follow the plan today', wait: `Wait until ${weekday(until)}`, give: 'Sell nothing: food bank, then bin', bin: 'Bin all of it' };
  const note = x => (x.key === 'plan' ? 'what step 2 asks you to approve' : `${usd(plan.cash - x.cash)} less than the plan`);
  const row = x => {
    const all = x.sold + x.given + x.binned || 1;
    return `<li class="way4 ${x.key}${x.cash < 0 ? ' neg' : ''}"><div class="w4h"><span><b>${name[x.key]}</b> <span class="soft">${note(x)}</span></span><span class="amt num">${usd(x.cash)}</span></div>
      <div class="w4u" role="img" aria-label="${n(x.sold)} units sold, ${n(x.given)} given away, ${n(x.binned)} binned">${['sold', 'given', 'binned'].map(k => (x[k] ? `<i class="${k}" style="flex:${x[k] / all}"></i>` : '')).join('')}</div>
      <p class="soft num">${[x.sold ? `${n(x.sold)} sold` : '', x.given ? `${n(x.given)} given away` : '', x.binned ? `${n(x.binned)} binned` : ''].filter(Boolean).join(', ')}</p></li>`;
  };
  box.innerHTML = `<h2>Four ways through today</h2>
    <p class="soft">For the ${s(p.lots.length, 'lot')} still open: ${n(c[3].binned)} units of food. The money is our estimate, like every dollar here. Each bar shows where those units go.</p>
    <ul class="ways4">${c.map(row).join('')}</ul>
    <p class="legend w4k"><span><i class="k sold"></i>sold</span><span><i class="k given"></i>given to the food bank</span><span><i class="k binned"></i>binned, or asked about first</span></p>`;
}

function facts(p) {
  const t = p.totals, w = t.wait, good = t.goodButTooOld, friday = p.today === SNAPSHOT;
  $('#facts').innerHTML = `<h2>What these numbers rest on</h2>
    <ul class="facts cols">
      <li><b class="num">${n(good.units)} units</b> are still good but too old for stores. They cost us ${usd(good.cost)}. Stores need ${p.storeDays} days left on the day a lot ships; exactly ${p.storeDays} still ships${t.exactlyOnLimit ? `, which keeps ${n(t.exactlyOnLimit)} more units off this list` : ''}. Another ${n(t.expired.units)} units are past their date.</li>
      <li><b class="num">${n(p.decided.length)} of ${n(p.lots.length + p.decided.length)}</b> lots are approved. Approving closes the lot's issue in SCO, Undo opens it again.</li>
      ${w.units > 0 && p.lots.length ? `<li>Waiting until ${nice(w.until)} also makes <b class="num">${n(w.units)}</b> more units too late for a normal food bank pickup. They want a call one working day ahead and come before the date on the pack.</li>` : ''}
      <li>We count on the grocer and the food bank taking nothing on a Saturday, a Sunday, Christmas Day or New Year's Day, so those days are not in the list. Trucks to our own stores run every day.</li>
      <li>${friday ? 'The app opens on Friday, the day CrunchCo counted its stock. The question on a Friday is what can wait until Monday.' : 'Sales since Fri Dec 11 are not in the count.'}</li>
    </ul>`;
}

function renderMorning(p) {
  if ($('#main').dataset.step !== 'morning') stage('morning', `<div class="stage"><div class="body cols2 morning"><section class="claim" id="say"></section><section id="ways"></section></div><footer class="nxt" id="mfoot"></footer></div>`);
  say(p);
  ways(p);
  const due = dueLots(p);
  $('#mfoot').innerHTML = due.length ? `<span class="soft">The day has seven steps. The sheet on the left keeps count.</span><a class="button main" href="#decide">Start: decide the ${s(due.length, 'lot')} due today</a>` : foot('morning', true);
}

/* Everything that has to be decided on one day: what is still open and what is already approved. */
const openOn = (p, day) => p.lots.filter(l => l.actBy === day);
const doneOn = (p, day) => p.decided.filter(d => d.actBy === day);

/* ---------- Last call: the stairs. One band a day. Its length is the money the plan still gets if Sam waits until that day. ---------- */
function stairs(p) {
  const box = $('#stairs'), drain = p.drain, caught = Math.max(0, p.totals.decidedCash), lost = sum(state.gone, 'cash'), pos = v => Math.max(0, v);
  const scale = Math.max(1, caught + pos(drain[0].cash) + lost), w = v => (100 * v / scale).toFixed(2) + '%';
  const byDay = {};
  for (const l of p.lots) (byDay[l.actBy] ||= []).push(l);
  for (const d of p.decided) if (d.actBy >= p.today) byDay[d.actBy] ||= [];
  let last = 0;
  drain.forEach((d, i) => { if (i < drain.length - 1 && (byDay[d.day] || drain[i].cash - drain[i + 1].cash > 0.005)) last = i; });
  const spell = state.wh?.spells?.[0], damp = day => spell && day >= spell.startsAt.slice(0, 10) && day <= spell.endsAt.slice(0, 10);
  const rows = [];
  if (state.gone.length) rows.push({ key: 'gone', gone: true });
  for (let i = 0; i <= last; i++) rows.push({ key: drain[i].day, day: drain[i].day, lots: byDay[drain[i].day], keep: pos(drain[i + 1].cash), cut: pos(drain[i].cash) - pos(drain[i + 1].cash), drop: drain[i].cash - drain[i + 1].cash, after: drain[i + 1].cash });

  if (!$('.shead', box)) {
    box.innerHTML = `<p class="legend"><span><i class="k c"></i><b class="num" id="lg-c"></b> approved, stays whatever the day</span><span><i class="k o"></i><b class="num" id="lg-o"></b> still open</span><span><i class="k t"></i>goes that night</span></p>
      <div class="shead" aria-hidden="true"><span>Decide by</span><span>What the plan still gets if you wait until that day</span><span>Goes that night</span></div><p class="sfoot soft" id="sfoot"></p>`;
  }
  $('#sfoot').textContent = rows.some(r => r.after < 0) ? 'Where the orange has run out, waiting longer only adds what the bin costs.' : '';
  count($('#lg-c'), 'caught', p.totals.decidedCash, v => usd(v));
  count($('#lg-o'), 'open', p.totals.waiting.cash, v => usd(v));

  const have = new Map([...box.querySelectorAll('.row')].map(e => [e.dataset.key, e])), day = $('#day');
  let prev = $('.shead', box);
  for (const r of rows) {
    let el = have.get(r.key);
    const tag = r.lots ? 'BUTTON' : 'DIV';
    if (el && el.firstElementChild.tagName !== tag) {
      const fresh = document.createElement(tag === 'BUTTON' ? 'button' : 'div');
      fresh.innerHTML = el.firstElementChild.innerHTML;
      el.firstElementChild.replaceWith(fresh);
    }
    if (!el) {
      el = document.createElement('div');
      el.className = 'row';
      el.dataset.key = r.key;
      el.innerHTML = `<${tag.toLowerCase()}><span class="when"></span><span class="bar"><i class="c"></i><i class="o"></i><i class="t"></i><i class="g"></i></span><span class="drop num"></span></${tag.toLowerCase()}><div class="slot"></div>`;
    }
    have.delete(r.key);
    if (prev.nextElementSibling !== el) prev.after(el);
    prev = el;
    const band = el.firstElementChild, seg = c => band.querySelector('.bar .' + c);
    if (r.gone) {
      const g = state.gone;
      band.className = 'band past';
      band.querySelector('.when').innerHTML = `<b>${nice(g[0].from)}</b><small>${g.at(-1).to !== g[0].from ? 'to ' + nice(g.at(-1).to) + ', ' : ''}passed</small>`;
      seg('c').style.width = w(caught); seg('o').style.width = w(pos(drain[0].cash)); seg('t').style.width = '0%'; seg('g').style.width = w(lost);
      band.querySelector('.drop').innerHTML = `${usd(lost)}<small>gone</small>`;
      continue;
    }
    const today = r.day === p.today, picked = r.day === state.sel && !!r.lots;
    band.className = 'band' + (today ? ' today' : '') + (r.lots ? ' has' : ' thin') + (picked ? ' sel' : '');
    el.classList.toggle('open', picked);
    band.querySelector('.when').innerHTML = `<b>${nice(r.day)}</b>` + (r.lots || today || damp(r.day) ? `<small>${[today ? 'today' : '', r.lots ? (r.lots.length ? s(r.lots.length, 'lot') : 'all approved') : '', damp(r.day) ? 'damp air' : ''].filter(Boolean).join(', ')}</small>` : '');
    seg('c').style.width = w(caught); seg('o').style.width = w(r.keep); seg('t').style.width = w(r.cut); seg('g').style.width = '0%';
    band.querySelector('.drop').innerHTML = r.drop > 0.005 ? usd(r.drop) + (today ? '<small>tonight</small>' : '') : '';
    if (r.lots) {
      band.type = 'button';
      band.dataset.act = 'pick';
      band.dataset.day = r.day;
      band.setAttribute('aria-expanded', picked);
      band.setAttribute('aria-label', `${nice(r.day)}${today ? ', today' : ''}: ${s(r.lots.length, 'lot')} to decide, ${back(round(sum(r.lots, 'cash')))}. ${usd(Math.max(0, r.drop))} goes that night.`);
    }
  }
  for (const el of have.values()) {
    if (el.contains(day)) $('.work').appendChild(day);
    el.remove();
  }
  const slot = narrow.matches && state.sel ? box.querySelector(`.row[data-key="${state.sel}"] .slot`) : null, home = slot || $('.work');
  if (day.parentNode !== home) home.appendChild(day);
}

/* ---------- Last call: the lots of one day ---------- */
const doorName = l => (l.channel === 'bin' && l.askFirst ? 'Ask the food bank, else bin' : channel(l.channel).name);

function lines(list) {
  return `<ul class="go">${list.map(l => `<li class="${kind(l.cash)}"><b class="num">${n(l.units)}</b><span class="door">${esc(doorName(l))}</span><span class="soft">${l.channel === 'recheck' ? '' : l.channel === 'bin' && l.askFirst ? 'ask today' : 'by ' + nice(l.by)}${l.bookBy && l.channel === 'foodbank' ? `, call by ${nice(l.bookBy)}` : ''}${l.baskets ? `, ${n(l.baskets)} baskets` : ''}</span><span class="num m">${l.cash ? back(l.cash) : ''}</span></li>`).join('')}</ul>`;
}

function expiry(lot) {
  if (lot.daysLeft < 0) return `date was ${nice(lot.expires)}`;
  return lot.daysLeft === 0 ? 'expires today' : `${s(lot.daysLeft, 'day')} left`;
}

function editor(lot) {
  const way = o => {
    const name = esc(channel(o.channel).name), id = `put-${o.channel}`;
    if (!o.open) return `<div class="way shut"><b>${name}</b><span class="soft">${lot.daysLeft < 0 ? 'Closed: past the date' : 'Closed: too close to the date'}</span></div>`;
    const each = o.each > 0 ? `${usd(o.each, true)} back per unit` : o.each < 0 ? `costs ${usd(-o.each, true)} per unit` : 'no money, no cost';
    return `<div class="way"><label for="${id}">${name}</label>
      <div class="put"><input id="${id}" type="number" inputmode="numeric" min="0" max="${o.most || lot.units}" step="1" placeholder="units" value="${state.split[o.channel] || 0}" data-put="${esc(o.channel)}">
      ${o.most ? '' : `<button type="button" data-act="allhere" data-channel="${esc(o.channel)}" aria-label="All units to ${name}">All</button>`}</div>
      <span class="soft">${o.askFirst ? 'only after they said yes' : o.enough ? 'they took less than you offered' : each}${o.lastDay ? `, until ${nice(o.lastDay)}` : ''}${o.most ? `. At most ${n(o.most)}, for the ${esc(o.product)}` : ''}</span></div>`;
  };
  return `<div class="edit"><p>Where should the ${n(lot.units)} units go? You may go over a weekly limit if the buyer has agreed to it.</p>
    <div class="ways">${lot.options.map(way).join('')}</div>
    <div class="end"><p id="tally" aria-live="polite"></p><button type="button" class="main" data-act="savesplit" data-lot="${esc(lot.lot)}">Save my split</button><button type="button" data-act="canceledit">Cancel</button></div></div>`;
}

function tally() {
  const lot = state.plan.lots.find(l => l.lot === state.editing), out = $('#tally');
  if (!lot || !out) return;
  let placed = 0, money = 0;
  for (const o of lot.options) {
    const units = Number(state.split[o.channel] || 0);
    placed += units;
    money += units * o.each;
  }
  const rest = lot.units - placed;
  out.innerHTML = rest === 0 ? `All ${n(lot.units)} units placed: ${back(round(money))}.`
    : `<span class="over">${rest > 0 ? `${s(rest, 'unit')} still without a place.` : `${s(-rest, 'unit')} too many.`}</span>`;
  $('[data-act=savesplit]').disabled = rest !== 0;
}

function lotRow(lot) {
  const id = esc(lot.lot), no = esc(lot.lotNumber), open = state.open === lot.lot, editing = state.editing === lot.lot;
  return `<article class="lot" data-row="${id}">
    <button type="button" class="name" data-act="open" data-lot="${id}" aria-expanded="${open}"><b>${esc(lot.name)}</b><span class="soft num">${s(lot.units, 'unit')}${lot.placed ? ' left of the lot' : ''}, ${expiry(lot)}</span></button>
    <span class="sum num ${kind(lot.cash)}">${lot.cash > 0 ? usd(lot.cash) : lot.cash < 0 ? `costs ${usd(-lot.cash)}` : 'free'}</span>
    <button type="button" class="main" data-act="approve" data-lot="${id}" aria-label="Approve lot ${no}, ${esc(lot.name)}">Approve</button>
    ${open ? `<div class="more">${lines(lot.lines)}<p class="why">${esc(lot.why)}</p><p class="why">Lot ${no}, expires ${nice(lot.expires)}. It cost us ${usd(lot.cost)}.</p>
      ${editing ? editor(lot) : `<div class="do"><button type="button" data-act="edit" data-lot="${id}" aria-label="Change lot ${no}, ${esc(lot.name)}">Change the split</button><button type="button" data-act="sco" data-lot="${id}">See it in SCO</button></div>`}</div>` : ''}
  </article>`;
}

/* The load of one day (or, with no day, everything approved), door by door. One block is 100 units; it fills when its lot is approved. */
function load100(p, day) {
  const doors = new Map(), put = (l, done) => {
    const key = l.channel === 'bin' && l.askFirst ? 'ask' : l.channel, e = doors.get(key) || { key, line: l, units: 0, done: 0, yes: 0, cash: 0 };
    e.units += l.units;
    e.cash += l.cash;
    if (done) e.done += l.units;
    if (l.agreed) e.yes += l.units;
    doors.set(key, e);
  };
  (day ? openOn(p, day) : []).forEach(x => x.lines.forEach(l => put(l, false)));
  (day ? doneOn(p, day) : p.decided).forEach(x => x.split.forEach(l => put(l, true)));
  const order = [...p.channels.map(c => c.uid)], at = e => (e.key === 'ask' ? 3.5 : order.indexOf(e.key));
  return `<ul class="doors" aria-label="The load, door by door">${[...doors.values()].sort((a, b) => at(a) - at(b)).map(e => {
    const all = Math.ceil(e.units / 100), full = e.done === e.units ? all : Math.floor(e.done / 100), yes = e.yes === e.units ? all : Math.floor(e.yes / 100), key = (day || 'all') + e.key, was = state.loaded[key] ?? full;
    state.loaded[key] = full;
    const tail = e.units % 100;
    const blocks = Array.from({ length: all }, (_, i) => `<i class="${i < full ? 'in' : ''}${i < yes ? ' yes' : ''}${i < full && i >= was ? ' new' : ''}" style="${i === all - 1 && tail ? `--part:${tail}%;` : ''}${i < full && i >= was ? `--wait:${Math.min(900, (i - was) * 9)}ms` : ''}"></i>`).join('');
    return `<li class="${e.key === 'ask' || e.key === 'bin' ? 'cost' : e.cash > 0 ? 'pay' : 'free'}"><div class="dhead"><b class="num">${n(e.units)}</b><span class="door">${esc(doorName(e.line))}</span><span class="num m">${e.key === 'ask' ? `${usd(-e.cash)} to bin if they say no` : e.cash ? back(round(e.cash)) : e.key === 'recheck' ? 'boxes and wrap' : 'free pickup'}</span></div>
      <div class="blocks" role="img" aria-label="${n(e.done)} of ${n(e.units)} units approved">${blocks}</div></li>`;
  }).join('')}</ul><p class="scale"><i></i> 100 units to move <i class="in"></i> approved <i class="in yes"></i> they said yes</p>`;
}

/* What a buyer left, with the next best plan for it, one press away. */
function backFrom(p) {
  const lots = p.lots.filter(l => l.back);
  if (!lots.length) return '';
  const to = new Map();
  for (const l of lots) for (const x of l.lines) to.set(doorName(x), (to.get(doorName(x)) || 0) + x.units);
  return `<div class="back"><p><b class="num">${n(sum(lots, 'units'))} units came back</b> from ${s(lots.length, 'lot')}. Next best: ${[...to].map(([name, units]) => `${n(units)} to the ${esc(name.toLowerCase())}`).join(', ')}, ${back(round(sum(lots, 'cash')))}.</p>
    <button type="button" class="main" data-act="approveback">Approve the new plan</button></div>`;
}

const GROUPS = [
  ['go', 'To sell or give away', l => !l.askFirst && l.category !== 'Packaging'],
  ['ask', 'Ask the food bank first', l => l.askFirst],
  ['wrap', 'Boxes and wrap: look at them first', l => l.category === 'Packaging']];

function dayPanel(p) {
  const box = $('#day'), day = state.sel, lots = day ? openOn(p, day) : [], done = day ? doneOn(p, day) : [];
  if (!day || !(lots.length + done.length)) {
    box.innerHTML = p.lots.length ? '' : `<h2>All done.</h2><p class="soft">Every lot has a place to go. <a href="#ask">Step 3</a> shows who still has to say yes.</p>`;
    return;
  }
  const i = p.drain.findIndex(d => d.day === day), drop = i >= 0 && p.drain[i + 1] ? p.drain[i].cash - p.drain[i + 1].cash : 0;
  const due = dueLots(p).length, next = p.lots.map(l => l.actBy).filter(d => d > day).sort()[0];
  const group = ([key, title, fits]) => {
    const mine = lots.filter(fits);
    if (!mine.length) return '';
    const open = state.groups[key] ?? (key === 'go' || !lots.some(GROUPS[0][2]));
    return `<section class="group"><header><h3><button type="button" data-act="group" data-group="${key}" aria-expanded="${open}">${title}<span class="soft num">${s(mine.length, 'lot')}, ${s(sum(mine, 'units'), 'unit')}</span></button></h3>
      <button type="button" data-act="approvegroup" data-group="${key}" aria-label="Approve ${mine.length}: ${title}">Approve ${mine.length > 1 ? 'all ' + mine.length : 'it'}</button></header>${open || mine.some(l => l.lot === state.open) ? mine.map(lotRow).join('') : ''}</section>`;
  };
  const waits = sum(p.doors.map(x => x.waiting), 'units');
  box.innerHTML = `<header><p class="eyebrow">${day === p.today ? 'Decide today' : 'Can wait until'}</p>
      <h2>${nice(day)}</h2>
      <p>${lots.length ? `${s(lots.length, 'lot')} to decide${done.length ? `, ${n(done.length)} approved` : ''}. ${drop > 0.5 ? `<span class="hot num">${usd(drop)}</span> gone by ${weekday(p.drain[i + 1].day)} if they wait.` : ''}`
      : `<b class="safeText">All ${s(done.length, 'lot')} approved.</b> ${next ? `Next: <button type="button" class="link" data-act="pick" data-day="${next}">${nice(next)}</button>` : ''}`}</p></header>
    ${done.length && waits ? `<p class="texts"><b>${n(waits)} units wait for a yes.</b> <a href="#ask">Step 3: ask the buyers</a></p>` : ''}
    ${load100(p, day)}
    ${lots.length && due !== lots.length ? `<div class="go1"><button type="button" class="main" data-act="approveall" data-day="${esc(day)}">Approve ${lots.length > 1 ? `all ${lots.length}` : 'it'} for ${nice(day)}</button><span class="soft num">${back(round(sum(lots, 'cash')))}</span></div>` : ''}
    ${lots.length ? `<button type="button" class="fold" data-act="lots" aria-expanded="${!!state.showLots}">${state.showLots ? 'Hide' : 'Show'} the ${s(lots.length, 'lot')}</button>` : ''}
    <div class="lots${state.showLots || state.open ? ' open' : ''}">${GROUPS.map(group).join('')}</div>`;
  tally();
}

/* ---------- 2 Decide: the stairs and the lots of one day ---------- */
function renderDecide(p) {
  if ($('#main').dataset.step !== 'decide') {
    stage('decide', `<div class="stage"><header class="shd" id="dhead"></header><div class="body cols2 work"><section id="stairs" aria-label="The days ahead and the money that goes each night"></section><aside id="day" aria-label="Lots of the chosen day"></aside></div><footer class="nxt" id="dfoot"></footer></div>`);
  }
  const t = p.totals, w = t.wait, due = dueLots(p), hot = p.lots.length && w.cash > 0.5;
  const days = [...new Set([...p.lots.map(l => l.actBy), ...p.decided.map(d => d.actBy).filter(d => d >= p.today)])].sort();
  if (!days.includes(state.sel)) state.sel = days.find(d => openOn(p, d).length) || days[0] || null;
  $('#dhead').innerHTML = head('decide', due.length ? `${s(due.length, 'lot')} to decide today` : p.lots.length ? `Nothing else is due before ${weekday(w.until)}` : 'Every lot has a place to go',
    `${hot ? `<b class="hot num">${usd(w.cash)}</b> of the plan is gone by ${weekday(w.until)} if they wait. ` : ''}${p.lots.length ? 'Each band is a day. Press one to see its lots.' : ''}${t.askFirst.units ? ` <button type="button" class="link" data-act="askfood">${n(t.askFirst.units)} units to ask the food bank about</button>` : ''}`,
    due.length ? `<div class="go1"><button type="button" class="main" data-act="approvedue">Approve all ${due.length} due before ${nice(w.until)}</button><span class="soft num">${back(round(sum(due, 'cash')))}</span></div>` : '');
  stairs(p);
  dayPanel(p);
  $('#dfoot').innerHTML = foot('decide', !due.length, due.length ? '' : p.decided.length ? `${s(new Set(p.decided.map(x => x.lot)).size, 'lot')} approved. Now the buyers have to say yes.` : '');
}

/* ---------- 3 Ask: each buyer has a page of their own. Sam sends one link and watches the answer come in. ---------- */
const them = uid => (uid === 'outlet' ? 'grocer' : 'food bank');
function renderAsk(p) {
  if ($('#main').dataset.step !== 'ask') {
    stage('ask', `<div class="stage"><header class="shd" id="ahead"></header><div class="body cols2 ask2"><div id="askleft"></div>
      <div id="phone"><p class="eyebrow" id="phonecap"></p><div class="frame"><iframe id="their" title="The page the buyer gets"></iframe></div></div></div><footer class="nxt" id="afoot"></footer></div>`);
    state.framed = null;
  }
  const busy = p.doors.filter(d => d.waiting.lines || d.agreed.lines), waiting = p.doors.filter(d => d.waiting.lines), cameBack = backFrom(p);
  if (!busy.some(d => d.key === state.preview)) state.preview = (waiting[0] || busy[0])?.key || null;
  $('#ahead').innerHTML = head('ask', !busy.length ? 'Nobody to ask yet' : waiting.length ? 'Now they answer' : 'Everybody has answered',
    !busy.length ? 'Approve lots in step 2 first. The grocer and the food bank then each get a page with only their own lines.'
      : waiting.length ? 'Send each of them their own page. The app sends nothing by itself. This page hears the answer within a few seconds.' : 'What they agreed to is fixed. What they left came back to step 2 with the next best plan.');
  const card = d => {
    const all = d.waiting.units + d.agreed.units || 1;
    return `<article class="asked${d.key === state.preview ? ' sel' : ''}"><h2>The ${them(d.channel)}</h2>
      <p>${d.agreed.lines ? `<b class="safeText num">Said yes to ${n(d.agreed.units)} units${d.agreed.cash > 0 ? `, ${usd(d.agreed.cash)}` : ''}.</b> ` : ''}${d.waiting.lines ? `<b class="num">${n(d.waiting.units)} units</b> in ${s(d.waiting.lines, 'line')} wait for an answer${d.waiting.cash > 0 ? `, ${usd(d.waiting.cash)} if they take it all` : ''}.` : d.agreed.lines ? '' : 'Nothing approved for them yet.'}</p>
      ${d.waiting.lines || d.agreed.lines ? `<div class="yesbar" role="img" aria-label="${n(d.agreed.units)} of ${n(d.waiting.units + d.agreed.units)} units agreed">${d.agreed.units ? `<i class="yes" style="flex:${d.agreed.units / all}"></i>` : ''}${d.waiting.units ? `<i style="flex:${d.waiting.units / all}"></i>` : ''}</div>
      <div class="do"><button type="button" class="see" data-act="preview" data-key="${esc(d.key)}" aria-pressed="${d.key === state.preview}">See their page here</button><a class="button" href="door.html#${esc(d.key)}" target="_blank" rel="noopener">Open it in a new tab</a><button type="button" data-act="link" data-key="${esc(d.key)}" data-who="the ${them(d.channel)}">Copy the link</button></div>` : ''}</article>`;
  };
  const texts = p.messages.map((m, k) => `<button type="button" data-act="copy" data-i="${k}">Copy the ${esc(m.title[0].toLowerCase() + m.title.slice(1))}</button>`).join('');
  $('#askleft').innerHTML = `${cameBack}${p.doors.map(card).join('')}
    ${busy.length && texts ? `<details class="words"><summary>Or copy the words for a mail or a call</summary><div class="do">${texts}</div></details>` : ''}
    ${busy.length ? '' : '<p><a class="button main" href="#decide">Back to step 2</a></p>'}`;
  const door = p.doors.find(d => d.key === state.preview), frame = $('#their'), lines = door ? door.waiting.lines + door.agreed.lines : 0;
  $('#phone').hidden = !door;
  if (door && !narrow.matches) {
    $('#phonecap').innerHTML = `What the ${them(door.channel)} sees on their phone. You can answer as them, right here.`;
    if (state.framed?.key !== door.key || lines > state.framed.lines) {   // another buyer, or new lines were approved for this one: their page loads again
      const fresh = frame.cloneNode();   // a new frame, because changing only the part after # does not load their page again
      fresh.src = `door.html#${door.key}`;
      frame.replaceWith(fresh);
    }
    state.framed = { key: door.key, lines };
  }
  $('#afoot').innerHTML = foot('ask', busy.length && !waiting.length && !cameBack, waiting.length ? 'No need to wait here. The sheet shows when they answer.' : '');
}

/* ---------- 4 Load: the pull sheet ---------- */
function renderLoad(p) {
  const list = [...p.decided].sort((a, b) => (a.actBy < b.actBy ? -1 : a.actBy > b.actBy ? 1 : 0)), waiting = list.filter(d => d.status !== 'gone'), gone = list.length - waiting.length;
  stage('load', `<div class="stage"><header class="shd">${head('load', list.length ? (waiting.length ? `Pull sheet: ${s(waiting.length, 'lot')} to move` : `All ${s(gone, 'lot')} gone`) : 'Nothing to load yet',
    list.length ? `${gone ? `${gone} gone. ` : ''}${back(p.totals.decidedCash)} if they all say yes. Tick a lot off when it has left the building.` : 'Approve a lot in step 2 and it lands here with the day it must leave.',
    list.length ? `<div class="go1"><button type="button" data-act="print">Print for the floor</button><a class="button" href="api/reports/pull-sheet.csv" download>pull-sheet.csv</a>${list.length > 1 ? `<button type="button" data-act="undo" data-ids="${esc(list.map(d => d.id).join(','))}">Undo all ${list.length}</button>` : ''}</div>` : '<p><a class="button main" href="#decide">Back to step 2</a></p>')}</header>
    <div class="body cols2 load2">${list.length ? `<ul class="calledlist">${list.map(d => `<li class="${esc(d.status)}"><label class="tick"><input type="checkbox" ${d.status === 'gone' ? 'checked' : ''} data-act="gone" data-id="${esc(d.id)}" aria-label="Lot ${esc(d.lotNumber)}, ${esc(d.name)}, has left"></label><div><b>${esc(d.name)}</b> <span class="soft">lot ${esc(d.lotNumber)}</span><br>${esc(d.summary)}${d.late ? '<br><span class="late">Should have left already. Is it gone?</span>' : ''}</div><span class="num ${kind(d.cash)}">${back(Number(d.cash))}</span>
        <span class="do"><button type="button" data-act="sco" data-lot="${esc(d.lot)}" aria-label="See lot ${esc(d.lotNumber)} in SCO">SCO</button><button type="button" data-act="undo" data-ids="${esc(d.id)}" aria-label="Undo lot ${esc(d.lotNumber)}">Undo</button></span></li>`).join('')}</ul>
      <section class="bydoor"><h2>The load, door by door</h2>${load100(p, null)}</section>` : ''}</div>
    <footer class="nxt">${foot('load', list.length && !waiting.length)}</footer></div>`);
}

const table = (heads, rows) => `<table><thead><tr>${heads.map(h => `<th${h[1] ? ' class="r"' : ''}>${h[0]}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${heads[i][1] ? ' class="r"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

function printSheet() {
  const rows = {};
  for (const d of state.plan.decided) {
    if (d.status !== 'approved') continue;
    for (const l of d.split) (rows[doorName(l)] ||= []).push({ ...l, name: d.name, lot: d.lotNumber });
  }
  const line = r => `<tr><td><span class="box"></span></td><td>${nice(r.by)}</td><td>${esc(r.lot)}</td><td>${esc(r.name)}</td><td class="r">${n(r.units)}</td></tr>`;
  $('#print').innerHTML = `<h1>Pull sheet, ${nice(state.plan.today)}</h1>` + Object.entries(rows).map(([name, list]) => `<h2>${esc(name)}</h2>
    <table><thead><tr><th></th><th>Leave by</th><th>Lot</th><th>Item</th><th class="r">Units</th></tr></thead><tbody>${list.sort((a, b) => (a.by < b.by ? -1 : 1)).map(line).join('')}</tbody></table>`).join('');
  window.print();
}

/* The day on paper: the same numbers as the steps, in the same order. */
function dayReport(p, d, w) {
  const t = p.totals, name = { plan: 'Follow the plan today', wait: `Wait until ${nice(t.wait.until)}`, give: 'Sell nothing: food bank, then bin', bin: 'Bin all of it' };
  const asked = w ? Object.fromEntries(w.asRequestedBySupplier.map(r => [r.label, r])) : {}, late = w ? Object.fromEntries(w.overdue.map(o => [o.name, o.shipments])) : {};
  return `<h1>Last Call: day report, ${nice(p.today)} ${p.today.slice(0, 4)}</h1>
    <p>CrunchCo warehouse. Stock as counted on Fri Dec 11 2026, read from InterSystems Supply Chain Orchestrator. Every dollar is an estimate from the price assumptions at the end.</p>
    <h2>1. Morning</h2>
    <p><b>${usd(t.goodButTooOld.cost)}</b> of stock is still good but too old for stores: ${n(t.goodButTooOld.units)} units in ${s(t.goodButTooOld.lots, 'lot')}. Another ${n(t.expired.units)} units are past their date.</p>
    ${p.lots.length ? table([['Way through the day'], ['Money', 1], ['Sold', 1], ['Given away', 1], ['Binned', 1]], p.choices.map(c => [name[c.key], usd(c.cash), n(c.sold), n(c.given), n(c.binned)])) : ''}
    <h2>2. Decided</h2>
    <p>${s(new Set(p.decided.map(x => x.lot)).size, 'lot')} approved, ${back(t.decidedCash)} if every buyer says yes, ${usd(t.agreedCash)} agreed so far. ${s(p.lots.length, 'lot')} still open${p.lots.length && t.wait.cash > 0.5 ? `: ${usd(t.wait.cash)} of the plan is gone by ${nice(t.wait.until)} if they wait` : ''}.</p>
    ${p.decided.length ? table([['Lot'], ['Item'], ['Where it goes'], ['Money', 1], ['State']], p.decided.map(x => [esc(x.lotNumber), esc(x.name), esc(x.summary), usd(Number(x.cash)), x.status === 'gone' ? 'has left' : 'approved'])) : ''}
    ${p.lots.length ? `<h3>Still open, by the day they must be decided</h3>${table([['Decide by'], ['Lots', 1], ['Units', 1], ['The plan gets', 1]], [...new Set(p.lots.map(l => l.actBy))].sort().map(day => { const mine = openOn(p, day); return [nice(day), n(mine.length), n(sum(mine, 'units')), usd(round(sum(mine, 'cash')))]; }))}` : ''}
    <h2>3. Asked</h2>
    ${table([['Who'], ['Units agreed', 1], ['Money agreed', 1], ['Units waiting', 1]], p.doors.map(x => [`The ${them(x.channel)}`, n(x.agreed.units), usd(x.agreed.cash), n(x.waiting.units)]))}
    <h2>4. Loaded</h2>
    <p>${p.decided.length ? `${n(p.decided.filter(x => x.status === 'gone').length)} of ${s(p.decided.length, 'approved load')} ticked off as gone. The pull sheet for the floor prints from step 4.` : 'Nothing is approved, so nothing was loaded.'}</p>
    ${d ? `<h2>5. The next wave</h2><p>${usd(sum(d.buying, 'holdCost'))} of goods are on purchase orders that nothing needs before ${nice(plus(d.until, 1))}. ${d.holds.length ? `${s(d.holds.length, 'supplier')} asked, ${usd(sum(d.holds, 'heldValue'))} held back so far.` : 'No supplier has been asked yet.'} ${n(sum(d.lots, 'units'))} more units get too old for stores within 7 days.</p>
      ${table([['Item'], ['Good stock', 1], ['On the road', 1], ['Needed', 1], ['Ordered, not shipped', 1], ['Could be held back', 1], ['At cost', 1]], d.buying.filter(b => b.canHold).map(b => [esc(b.name), n(b.stock), n(b.inTransit), n(b.need), n(b.onOrder), n(b.canHold), usd(b.holdCost)]))}` : ''}
    ${w ? `<h2>6. The round</h2>${table([['SCO Business KPI'], ['Value', 1], ['Watching from', 1], ['Warning from', 1], ['State']], w.kpis.map(k => [esc(k.label), k.deepseeKpiSpec.valueType === 'percentage' && k.whole ? pct(k).toFixed(1) + '%' : k.field === 'revenue' ? usd(k.value) : n(k.value), has(k.watchingThreshold) ? n(k.watchingThreshold) : '', has(k.warningThreshold) ? n(k.warningThreshold) : '', level(k).text.split(':')[0]]))}
      <h3>Suppliers</h3>${table([['Supplier'], ['Deliveries', 1], ['By the promised day', 1], ['By the date on our order', 1], ['Trucks overdue now', 1]], w.onTimeBySupplier.map(r => [esc(r.label), n(r.whole), pct(r).toFixed(1) + '%', pct(asked[r.label]).toFixed(1) + '%', n(late[r.label] || 0)]))}` : ''}
    <h2>What the money rests on</h2><p>${terms(p)} None of these prices are in CrunchCo's files.</p>
    <p>SCO issues: ${n(p.sco.closed)} closed, ${n(p.sco.open)} open.</p>`;
}

/* The assumptions in two lines, always in view. */
function terms(p) {
  const by = uid => p.channels.find(c => c.uid === uid), g = by('outlet'), f = by('foodbank');
  const also = ['staff', 'basket'].map(uid => `${by(uid).name.toLowerCase()} ${by(uid).active ? 'on' : 'off'}`).join(', ');
  return `<b>${esc(g.name)}:</b> pays ${g.payPercent}% of our cost, needs ${g.minDaysLeft} days left, takes ${n(g.minUnits)} to ${n(g.weeklyLimit)} units of an item a week, ${g.bookDays ? `wants ${s(g.bookDays, 'working day')} notice` : 'our truck brings it the same day'}.
    <b>Food bank:</b> free pickup, called ${s(f.bookDays, 'working day')} ahead. <b>Bin:</b> ${usd(by('bin').costEach, true)} a unit. <span class="soft">${esc(also[0].toUpperCase() + also.slice(1))}.</span>`;
}

function prices(p) {
  const sig = JSON.stringify(p.channels);
  if (state.pricesFor === sig && $('#prices form')) return;
  state.pricesFor = sig;
  const by = uid => p.channels.find(c => c.uid === uid);
  const field = (c, key, label, step, max) => `<label>${label}<input type="number" min="0" step="${step}" ${max ? `max="${max}"` : ''} value="${c[key] ?? ''}" placeholder="${key === 'weeklyLimit' ? 'no limit' : '0'}" data-price="${esc(c.uid)}.${key}"></label>`;
  const set = (uid, fields, off) => `<fieldset><legend>${esc(by(uid).name)}</legend>${off ? `<label>Use it<input type="checkbox" data-switch="${uid}" ${by(uid).active ? 'checked' : ''}></label>` : ''}${off && !by(uid).active ? '' : fields.map(f => field(by(uid), ...f)).join('')}<p class="soft">${esc(by(uid).note)}</p></fieldset>`;
  const buyer = [['payPercent', 'Pays, % of our cost', 1, 200], ['minDaysLeft', 'Needs days left', 1, 20], ['weeklyLimit', 'Units of an item a week', 1]];
  $('#prices').innerHTML = `<h2><span class="tag">Assumptions</span> Your prices</h2>
    <p class="soft">Not CrunchCo data: the files have no grocer, staff shop or food bank. Every dollar on this page comes from these numbers and from what each unit cost us on the purchase orders. Put in what your buyers really offer, and the days above move.</p>
    <p>${terms(p)}</p>
    <details id="change"${state.change ? ' open' : ''}><summary>Change them</summary>
    <form data-form="prices">${set('outlet', [...buyer, ['bookDays', 'Notice they need, working days', 1, 5], ['minUnits', 'No trip under, units', 1]])}
      ${set('foodbank', [['minDaysLeft', 'Needs days left', 1, 20], ['bookDays', 'Call ahead, working days', 1, 5], ['costEach', 'Costs us, $ a unit', 0.01]])}
      ${set('bin', [['costEach', 'Costs us, $ a unit', 0.01]])}
      ${set('staff', buyer, true)}
      ${set('basket', [['payPercent', 'Sells at, % of list price', 1, 200], ['costEach', 'Wrap and packing, $', 0.01], ['minDaysLeft', 'Needs days left', 1, 20], ['weeklyLimit', 'Of one kind a week', 1]], true)}
      <div class="end"><button class="main">Plan again</button><button type="button" data-act="resetprices">Start values</button></div>
    </form></details>`;
}

function shipments(orders) {
  const all = new Map();
  for (const o of orders) {
    const key = o.shipBy + o.store + o.productName, e = all.get(key) || { ...o, baskets: 0 };
    e.baskets += o.baskets;
    all.set(key, e);
  }
  return [...all.values()];
}

/* Spare units per item, most expensive first. */
function ahead(lots) {
  const items = new Map();
  for (const l of lots) {
    const e = items.get(l.item) || { name: l.name, units: 0, cost: 0, first: l.storesUntil };
    e.units += l.units;
    e.cost += l.cost;
    items.set(l.item, e);
  }
  const all = [...items.values()].sort((a, b) => b.cost - a.cost);
  return all.map(e => `<tr><td><b>${esc(e.name)}</b></td><td class="r">${n(e.units)}</td><td class="r">${usd(e.cost)}</td><td class="wide">${nice(e.first)}</td><td class="barcol" aria-hidden="true"><i style="width:${(100 * e.cost / all[0].cost).toFixed(1)}%"></i></td></tr>`).join('');
}

/* The short list turned round: one entry per missing part, with everything that waits for it. */
function missing(short) {
  const parts = new Map();
  for (const x of short) {
    for (const [name, needed] of Object.entries(x.missing)) {
      const e = parts.get(name) || { name, needed: 0, baskets: [], trucks: x.trucks.filter(k => k.name === name) };
      e.needed += needed;
      e.baskets.push(x);
      parts.set(name, e);
    }
  }
  return [...parts.values()].sort((a, b) => b.needed - a.needed);
}

/* The suppliers we asked: one page each, and what they hold back. */
function held(d) {
  if (!d.holds.length) return '';
  const value = sum(d.holds, 'heldValue'), waiting = sum(d.holds, 'waiting');
  const said = h => (h.waiting ? `${usd(h.askedValue)} in ${s(h.lines, 'order line')}${h.held ? `, ${usd(h.heldValue)} held back so far` : ', no answer yet'}` : h.held ? `holds back ${n(h.held)} of ${n(h.asked)} units` : 'said it is too late');
  return `<section class="block" id="held"><h2>${value ? `<span class="safeText">${usd(value)} held back</span>` : 'The suppliers were asked'}</h2>
    <p class="soft">${waiting ? 'Send each of them their own page. SCO keeps one issue open per supplier, and the purchase orders change only after a yes.' : 'Everybody has answered. SCO has closed the issues, and the purchase orders show what is left.'}</p>
    <ul class="calledlist held">${d.holds.map(h => `<li><div><b>${esc(h.name)}</b><br><span class="soft num">${said(h)}</span></div><span class="num safeText">${h.held ? usd(h.heldValue) : ''}</span>
      <span class="do"><a class="button" href="door.html#${esc(h.key)}" target="_blank" rel="noopener">Open their page</a><button type="button" data-act="link" data-key="${esc(h.key)}" data-who="${esc(h.name)}">Copy the link</button></span></li>`).join('')}</ul>
    <button type="button" data-act="undoholds">Undo: put the purchase orders back</button></section>`;
}

/* tone: 'act' is orange, for what Sam has to do something about. Everything else stays grey. */
function bars(rows, { max, show, tone = '', first = 99 }) {
  const bar = (v, two, mine) => `<div class="track"><i class="${two ? 'two' : mine ?? tone}" style="width:calc((100% - 5em) * ${(v / max).toFixed(3)})"></i><span class="num">${show(v)}</span></div>`;
  const row = r => `<div class="brow" title="${esc(r.tip)}"><span>${esc(r.label)}</span><div>${bar(r.value, false, r.tone)}${r.second === undefined ? '' : bar(r.second, true)}</div></div>`;
  return `<div class="bars">${rows.slice(0, first).map(row).join('')}</div>${rows.length > first ? `<details><summary>${rows.length - first} more</summary><div class="bars">${rows.slice(first).map(row).join('')}</div></details>` : ''}`;
}

function hours(points, spell) {
  if (!points.length) return '<p class="soft">No readings for these days.</p>';
  const days = [...new Set(points.map(p => p.observedAt.slice(0, 10)))];
  return `<div class="hours" role="img" aria-label="Hourly humidity for ${days.length} days. ${spell ? esc(spell.description) : 'No damp spell.'}">
      <span class="line" style="bottom:${((85 - 30) / 70 * 100).toFixed(1)}%"><em>damp from 85%</em></span>
      ${points.map(p => `<i class="${p.humidity >= 85 ? 'damp' : ''}" style="height:${(Math.max(2, p.humidity - 30) / 70 * 100).toFixed(1)}%" title="${nice(p.observedAt)} ${p.observedAt.slice(11, 16)}: ${Math.round(p.humidity)}%"></i>`).join('')}</div>
    <div class="hdays" aria-hidden="true">${days.map(d => `<span>${nice(d)}</span>`).join('')}</div>`;
}

async function nextLot(item, qty) {
  const path = `next-lot/${encodeURIComponent(item)}${qty ? `?qty=${encodeURIComponent(qty)}` : ''}`;
  $('#curl').textContent = `curl "${new URL('api/' + path, location.href).href}"`;
  let a;
  try { a = await api('GET', path); } catch (e) { $('#answer').innerHTML = `<p class="soft">${esc(e.message)}</p>`; $('#json').textContent = JSON.stringify({ error: e.message }, null, 2); return; }
  $('#json').textContent = JSON.stringify(a, null, 2);
  $('#answer').innerHTML = `${a.lot ? `<b class="pick">Lot ${esc(a.lot.lotNumber)}</b><p>${esc(a.name)}: ${s(a.lot.units, 'unit')}, expires ${nice(a.lot.expires)}, ${a.lot.daysLeft} days left.</p>` : `<b class="pick">${esc(a.message)}</b><p>${esc(a.name)}</p>`}
    ${a.pick?.length ? `<p>Take ${a.pick.map(p => `<b>${n(p.take)}</b> from ${esc(p.lotNumber)}`).join(', then ')}.${a.shortBy ? ` <span class="over">${s(a.shortBy, 'unit')} short.</span>` : ''}</p>` : ''}
    ${a.skipped.length ? `<p class="soft">Skipped: ${a.skipped.map(k => `${esc(k.lotNumber)} (${esc(k.why)}, ${nice(k.expires)})`).join(', ')}.</p>` : ''}`;
}

async function showSco(lot) {
  const d = await api('GET', `lots/${encodeURIComponent(lot)}/sco`), box = $('#dialog');
  const list = o => `<dl>${Object.entries(o).filter(([, v]) => v !== '' && v !== null).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  box.innerHTML = `<h2>What SCO holds for lot ${esc(d.inventory[0].lotNumber)}</h2><h3>SC.Data.ProductInventory</h3>${list(d.inventory[0])}
    ${d.issues.slice(0, 1).map(x => `<h3>SC.Data.Issue</h3>${list(x)}`).join('')}${d.decisions.map(x => `<h3>SC.Data.LotDecision</h3>${list(x)}`).join('')}
    ${d.scenarios.length ? `<h3>Choices stored with the issue (SCO action scenarios)</h3><div class="scroll"><table><tbody>${d.scenarios.map(x => `<tr><td><b>${esc(x.option)}</b></td><td>${esc(x.name)}: ${esc(x.text)}</td><td class="r">${usd(Number(x.cash))}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <p style="margin-top:18px"><button type="button" class="main" data-act="closedialog">Close</button></p>`;
  box.showModal();
}

/* ---------- 5 Next wave: the days before a lot lands on the stairs. One question at a time. ---------- */
const subs = (step, list) => `<div class="subs" role="tablist">${list.map(([key, name, fig]) => `<button type="button" role="tab" data-act="sub" data-step="${step}" data-sub="${key}" aria-selected="${state.sub[step] === key}"><b>${name}</b><small class="num">${fig}</small></button>`).join('')}</div>`;

async function renderNext() {
  if (!state.line || state.stale.line || $('#main').dataset.step !== 'next') { state.line = await api('GET', 'next-in-line'); state.stale.line = false; }
  const d = state.line, hold = sum(d.buying, 'holdCost'), most = Math.max(1, ...d.lots.map(l => l.units)), top = Math.max(1, ...d.buying.map(b => b.holdCost)), parts = missing(d.short);
  const asked = d.holds.length, waiting = d.holds.some(h => h.waiting), heldValue = sum(d.holds, 'heldValue');
  const orders = l => {
    const list = shipments(l.orders), cnt = new Set(l.orders.map(o => o.order)).size;
    if (!cnt) return '<span class="soft">No open store order can take it: an older lot covers them.</span>';
    return `<details><summary>${s(cnt, 'store order')} to pack now, the oldest due ${nice(list[0].shipBy)}</summary><ul>${list.slice(0, 40).map(o => `<li>${esc(o.store)}: ${n(o.baskets)} ${esc(o.productName)}, ship by ${nice(o.shipBy)}</li>`).join('')}${list.length > 40 ? `<li>and ${list.length - 40} more lines</li>` : ''}</ul></details>`;
  };
  const views = {
    hold: () => `<div><p><b class="num huge hot">${usd(hold)}</b> of goods are on purchase orders that no supplier has shipped yet and that nothing needs before ${nice(plus(d.until, 1)).slice(4)}.</p>
        ${waiting ? '' : hold > 0.5 ? `<p><button type="button" class="main" data-act="askholds">${asked ? 'Ask others for the rest' : 'Ask the suppliers to hold it back'}</button></p>` : ''}
        ${heldValue ? `<p><b class="num huge safeText">${usd(heldValue)}</b> held back by ${s(d.holds.filter(h => h.held).length, 'supplier')}. Their purchase orders in SCO are smaller now.</p>` : ''}
        ${held(d)}
        <p class="soft">Needed is every open store order plus the whole demand plan to ${nice(d.until)}. Adding both overstates the need on purpose. Stock counts only for the days it can still ship to a store. Goods on the road count in full.</p></div>
      <div class="scroll"><table><thead><tr><th>Item</th><th class="r wide">Good stock</th><th class="r wide">On the road</th><th class="r wide">Needed</th><th class="r wide">Ordered, not shipped</th><th class="r">Could be held back</th><th class="r">At cost</th><th class="barcol" aria-hidden="true"></th></tr></thead><tbody>
        ${d.buying.map(b => `<tr><td><b>${esc(b.name)}</b></td><td class="r wide">${n(b.stock)}</td><td class="r wide">${n(b.inTransit)}</td><td class="r wide">${n(b.need)}</td><td class="r wide">${n(b.onOrder)}</td><td class="r"><b>${n(b.canHold)}</b></td><td class="r">${usd(b.holdCost)}</td><td class="barcol" aria-hidden="true"><i style="width:${(100 * b.holdCost / top).toFixed(1)}%"></i></td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Total</td>${['stock', 'inTransit', 'need', 'onOrder'].map(k => `<td class="r wide">${n(sum(d.buying, k))}</td>`).join('')}<td class="r">${n(sum(d.buying, 'canHold'))}</td><td class="r">${usd(hold)}</td><td class="barcol"></td></tr></tfoot></table>
        <p><a class="button" href="api/reports/purchase-orders.csv" download>purchase-orders.csv</a></p></div>`,
    pack: () => `<section class="stairsish" aria-label="Lots by their last day to ship to a store">
      <p class="legend"><span><i class="k c"></i>store orders can take it if packed now</span><span><i class="k o"></i>left over: joins the Last call list the next day</span></p>
      ${d.lots.filter(l => l.lastShipDay === d.today).map(l => `<div class="row"><div class="band has today"><span class="when"><b>${nice(l.lastShipDay)}</b><small>last day: today</small></span>
        <span class="bar"><i class="c" style="width:${(100 * l.taken / most).toFixed(2)}%"></i><i class="o" style="width:${(100 * l.leftOver / most).toFixed(2)}%"></i></span><span class="drop num plain">${n(l.leftOver)}<small>left over</small></span></div>
        <div class="under"><b>${esc(l.name)}</b> <span class="soft">${s(l.units, 'unit')}, lot ${esc(l.lotNumber)}. Orders can take <b class="num">${n(l.taken)}</b>.</span> ${orders(l)}</div></div>`).join('')}
      ${d.lots.filter(l => l.lastShipDay !== d.today).map(l => `<div class="nline"><b class="lday">${nice(l.lastShipDay)}</b><div><b>${esc(l.name)}</b> <span class="soft">${s(l.units, 'unit')}, lot ${esc(l.lotNumber)}</span>${l.taken ? orders(l) : ''}</div><span class="num r">${l.leftOver ? `${n(l.leftOver)} left over` : '<span class="safeText">all can go</span>'}</span></div>`).join('')}
      ${d.lots.length ? '<p class="soft under">These are days for store trucks. They leave on weekends too: a quarter of CrunchCo\'s past shipments did. Store orders are packed in order of ship day, oldest stock first.</p>' : '<p class="soft under">No lot crosses the line this week.</p>'}</section>`,
    sell: () => (d.sellAhead.units ? `<p class="lead"><b class="num huge">${n(d.sellAhead.units)} units</b> still ship to stores today, but no open order and no demand plan to ${nice(d.until)} uses them before they get too old. They cost us ${usd(d.sellAhead.cost)}. Offer them now: buyers pay more for longer dates.</p>
      <div class="scroll"><table><thead><tr><th>Item</th><th class="r">Spare units</th><th class="r">At cost</th><th class="wide">First lot: last day for stores</th><th class="barcol" aria-hidden="true"></th></tr></thead><tbody>${ahead(d.sellAhead.lots)}</tbody></table></div>` : '<p class="lead">Nothing to sell ahead: every good unit is spoken for.</p>'),
    trucks: () => (parts.length ? `<p class="soft lead">These parts ran out. Every basket that waits for one also holds back ageing stock that would go out with it.</p>
      <ul class="calledlist parts2">${parts.map(m => `<li><div><b class="pick">${esc(m.name)}: ${n(m.needed)} missing</b>${m.trucks.slice(0, 4).map(k => `${n(k.units)} from <b>${esc(k.supplier)}</b>, promised ${nice(k.promised)}${k.late ? ' <span class="late">late</span>' : ''}`).join('<br>') || 'Nothing on the road.'}
        <br><span class="soft">Waiting for it: ${m.baskets.map(x => `${n(x.baskets)} ${esc(x.product)}`).join(', ')}.</span></div></li>`).join('')}</ul>` : '<p class="lead">No basket waits for a missing part.</p>')
  };
  if (!views[state.sub.next]) state.sub.next = 'hold';
  stage('next', `<div class="stage"><header class="shd">${head('next', 'Before the next lots get too old', `${n(sum(d.lots, 'units'))} more units get too old for stores in the next 7 days. Four things can be done about it today.`)}
    ${subs('next', [['hold', 'Hold back', waiting ? 'waiting for answers' : asked ? `${usd(heldValue)} held` : usd(hold)], ['pack', 'Pack now', `${n(sum(d.lots, 'taken'))} units`], ['sell', 'Sell ahead', `${n(d.sellAhead.units)} units`], ['trucks', 'Trucks to call', s(parts.length, 'part')]])}</header>
    <div class="body view${state.sub.next === 'hold' ? ' cols2 hold2' : ''}" role="tabpanel">${views[state.sub.next]()}</div><footer class="nxt">${foot('next', asked && !waiting)}</footer></div>`);
}

/* ---------- 6 The round: seven gauges from SCO's KPI engine. One is looked at closely at a time. ---------- */
const GAUGES = [
  ['tooOld', 'Too old for stores', 'stock'], ['toDecide', 'Lots to decide', 'stock'],
  ['onTime', 'On time, as promised', 'suppliers'], ['asRequested', 'On time, as we ordered', 'suppliers'],
  ['lateOrders', 'Late store orders', 'orders'], ['revenue', 'Store orders', 'orders'], ['damp', 'Damp spells ahead', 'air']];
const AGES = [['Expired', 'x', 'Past the date'], ['TooOld', 'o', 'Too old for stores'], ['NextInLine', 't', 'Crosses the line within 7 days'], ['Good', 'g', 'Good for stores']];

function meter(k) {
  if (!has(k.warningThreshold)) return k.whole ? `<span class="meter plain" aria-hidden="true"><i style="width:${pct(k).toFixed(1)}%"></i></span>` : '';
  const top = Math.max(k.value, k.warningThreshold) * 1.2 || 1, at = v => (100 * v / top).toFixed(1) + '%';
  return `<span class="meter" aria-hidden="true"><i style="width:${at(k.value)}"></i><u style="left:${at(k.watchingThreshold)}"></u><u class="warn" style="left:${at(k.warningThreshold)}"></u></span>`;
}

function fromBox(w, fields, cubes) {
  const one = f => {
    const k = w.kpis.find(x => x.field === f), sp = k.deepseeKpiSpec;
    return `<li><b>${esc(k.label)}</b> is the SCO Business KPI <code>${esc(k.name)}</code>: cube <code>${esc(sp.cube)}</code>, measure <code>${esc(sp.kpiMeasure)}</code>${sp.kpiConditions?.length ? `, where <code>${esc(sp.kpiConditions.join(' AND '))}</code>` : ''}.${has(k.warningThreshold) ? ` SCO watches it from ${n(k.watchingThreshold)} and warns from ${n(k.warningThreshold)}${k.issueKpi ? ', and raises an issue for each' : ''}.` : ''}</li>`;
  };
  return `<details class="from"><summary>Where these numbers come from</summary><ul>${fields.map(one).join('')}
    ${cubes.map(([f, title]) => `<li><b>${title}</b>, asked from the cube: <code>${esc(w.sources[f].mdx)}</code></li>`).join('')}
    <li>All seven KPIs with their thresholds: <a href="api/reports/kpis.csv" download>kpis.csv</a>. The same cubes feed the <a href="/csp/sc/_DeepSee.UserPortal.DashboardViewer.zen?DASHBOARD=Last%20Call/Warehouse.dashboard">IRIS BI dashboard</a> (SCO login).</li></ul></details>`;
}

/* Units by the date on the pack, one bar a day, on a true time axis. The axis stops 12 weeks out; what is dated later is said in words. */
function expiryChart(w, storeDays) {
  const all = w.expiryByDay.filter(r => r.units > 0), end = plus(w.today, 84), rows = all.filter(r => r.day <= end), later = all.filter(r => r.day > end);
  if (!rows.length) return '';
  const day0 = asDate(rows[0].day), days = Math.round((asDate(rows.at(-1).day) - day0) / 864e5) + 1, top = Math.max(...rows.map(r => r.units));
  const x = iso => 100 * Math.round((asDate(iso) - day0) / 864e5) / days, limit = plus(w.today, storeDays);
  const band = iso => (iso < w.today ? 'x' : iso < limit ? 'o' : iso < plus(limit, 7) ? 't' : 'g');
  return `<div class="chart"><div class="exp" role="img" aria-label="Units in stock by the date on the pack, ${nice(rows[0].day)} to ${nice(rows.at(-1).day)}">
      ${rows.map(r => `<i class="${band(r.day)}" style="left:${x(r.day).toFixed(2)}%;width:calc(${(100 / days).toFixed(2)}% - 1px);height:${Math.max(3, 100 * r.units / top).toFixed(1)}%" data-tip="Date on the pack ${nice(r.day)}: ${s(r.lots, 'lot')}, ${s(r.units, 'unit')}, ${usd(r.cost)} at cost"></i>`).join('')}
      <span class="vline" style="left:${x(w.today).toFixed(2)}%"><em>today</em></span><span class="vline" style="left:${x(limit).toFixed(2)}%"><em>stores need ${storeDays} days</em></span></div>
    <div class="expaxis" aria-hidden="true"><span>${nice(rows[0].day)}</span><span>${nice(rows.at(-1).day)}</span></div>
    <p class="readout soft">Point at a bar for the day, its lots and its units.${later.length ? ` Not drawn: ${s(sum(later, 'units'), 'unit')} in ${s(sum(later, 'lots'), 'lot')} dated after ${nice(end)}.` : ''}</p></div>`;
}

function trucks(w, name) {
  const mine = w.overdueLines.filter(l => l.supplier === name), ships = new Map();
  for (const l of mine) (ships.get(l.shipment) || ships.set(l.shipment, { promised: l.promised, lines: [] }).get(l.shipment)).lines.push(l);
  const on = w.onTimeBySupplier.find(r => r.label === name), asked = w.asRequestedBySupplier.find(r => r.label === name);
  return `<div class="detail"><h3>${esc(name)}</h3><p>${n(on.part)} of ${n(on.whole)} deliveries came by the day they promised, ${n(asked.part)} by the date on our order.
      ${ships.size ? `<b class="hot">${s(ships.size, 'truck')} overdue now.</b>` : 'No truck is overdue now.'}</p>
    ${ships.size ? `<ul class="overdue">${[...ships.values()].map(x => `<li><b class="num">${nice(x.promised)}</b><span>${x.lines.map(l => `${n(l.units)} ${esc(l.item)}`).join(', ')}</span></li>`).join('')}</ul>` : ''}</div>`;
}

function panel(w, p) {
  const key = state.sub.round, down = (a, b) => b.value - a.value, spell = w.spells[0];
  if (key === 'stock') {
    const ages = AGES.map(([label, cls, name]) => ({ ...(w.stockByAge.find(r => r.label === label) || { lots: 0, units: 0, cost: 0 }), cls, name })), all = sum(ages, 'units') || 1;
    const old = w.tooOldByItem.map(r => ({ label: r.label, value: pct(r), tip: `${r.label}: ${n(r.part)} of ${n(r.whole)} units` })).sort(down);
    return `<h2>Stock, by how long it has left</h2><p class="soft">All ${n(w.tooOld.whole)} units in the building. ${p.lots.length ? `<a href="#decide">${s(p.lots.length, 'lot')} wait for a decision in step 2.</a>` : 'Every lot that is too old has a place to go.'}</p>
      <div class="agebar" role="img" aria-label="${ages.map(a => `${a.name}: ${n(a.units)} units`).join(', ')}">${ages.map(a => `<i class="${a.cls}" style="flex:${a.units / all}"></i>`).join('')}</div>
      <ul class="agekey">${ages.map(a => `<li><i class="k ${a.cls}"></i><span>${a.name}</span><b class="num">${n(a.units)}</b><small class="num">${s(a.lots, 'lot')}, ${usd(a.cost)}</small></li>`).join('')}</ul>
      <h3>By the date on the pack</h3>${expiryChart(w, p.storeDays)}
      <h3>Too old for stores: the six worst items</h3><div class="two">${bars(old.slice(0, 6), { max: 100, show: v => v.toFixed(0) + '%' })}</div>
      ${fromBox(w, ['tooOld', 'toDecide'], [['stockByAge', 'Stock by age'], ['expiryByDay', 'By the date on the pack']])}`;
  }
  if (key === 'suppliers') {
    const asked = Object.fromEntries(w.asRequestedBySupplier.map(r => [r.label, r])), late = Object.fromEntries(w.overdue.map(o => [o.name, o.shipments]));
    const rows = w.onTimeBySupplier.map(r => ({ label: r.label, value: pct(r), second: pct(asked[r.label]), late: late[r.label] || 0 })).sort((a, b) => a.value - b.value);
    if (!rows.some(r => r.label === state.supplier)) state.supplier = [...rows].sort((a, b) => b.late - a.late)[0]?.label;
    const bar = (v, two) => `<span class="track"><i class="${two ? 'two' : ''}" style="width:calc((100% - 5em) * ${(v / 100).toFixed(3)})"></i><span class="num">${v.toFixed(1)}%</span></span>`;
    return `<h2>Which suppliers deliver late</h2><p class="soft">Share of deliveries on time, worst first. Press a supplier for its overdue trucks.</p>
      <p class="legend"><span><i class="k p"></i>by the day the supplier promised</span><span><i class="k q"></i>by the date on our purchase order</span></p>
      <div class="cols2 sup2"><div class="bars pickable">${rows.map(r => `<button type="button" class="brow" data-act="supplier" data-name="${esc(r.label)}" aria-pressed="${r.label === state.supplier}"><span>${esc(r.label)}${r.late ? `<small class="hot num">${s(r.late, 'truck')} overdue</small>` : ''}</span><span>${bar(r.value)}${bar(r.second, true)}</span></button>`).join('')}</div>
      ${state.supplier ? trucks(w, state.supplier) : ''}</div>
      <p class="alert"><b class="hot">Call today:</b> ${s(sum(w.overdue, 'shipments'), 'truck')} on the road past the promised day. <a href="api/reports/suppliers.csv" download>suppliers.csv</a></p>
      ${fromBox(w, ['onTime', 'asRequested'], [])}`;
  }
  if (key === 'orders') {
    const stores = w.lateByStore.map(r => ({ label: r.label, value: r.value, tip: `${r.label}: ${s(r.value, 'late order')}` })).sort(down);
    const revenue = w.revenueByBasket.map(r => ({ label: r.label, value: r.value, tip: `${r.label}: ${usd(r.value, true)}` })).sort(down);
    const states = ['Late', 'Open', 'Shipped'].map(label => w.ordersByState.find(r => r.label === label)).filter(Boolean), most = Math.max(1, ...states.map(r => r.orders));
    return `<h2>Store orders</h2><p class="soft">Late means not fully shipped, and the ship day we promised the store has passed.</p>
      ${bars(states.map(r => ({ label: `${r.label === 'Late' ? 'Late' : r.label === 'Open' ? 'Open, still in time' : 'Shipped'}, ${usd(r.value)}`, value: r.orders, tip: `${r.label}: ${n(r.orders)} orders, ${usd(r.value, true)}`, tone: r.label === 'Late' ? 'act' : '' })), { max: most, show: v => n(v) })}
      <div class="cols2 ord2"><div><h3>Late orders by store</h3>${bars(stores.slice(0, 6), { max: stores[0]?.value || 1, show: v => n(v), tone: 'act' })}</div>
      <div><h3>Revenue by basket</h3>${bars(revenue.slice(0, 6), { max: revenue[0]?.value || 1, show: v => usd(v) })}</div></div>
      ${fromBox(w, ['lateOrders', 'revenue'], [['ordersByState', 'Orders by state']])}`;
  }
  if (key === 'air') {
    return `<h2>Humidity outside the warehouse, hour by hour</h2><p class="soft">Twelve damp hours in a row open one SCO issue. Step 2 marks those days "damp air".</p>
      ${hours(w.humidity, spell)}
      ${spell ? `<p class="alert"><b class="hot">Damp air ${spell.startsAt.slice(0, 10) <= w.today ? 'now' : 'from ' + nice(spell.startsAt) + ' ' + spell.startsAt.slice(11, 16)}:</b> ${s(spell.hours, 'hour')} in a row at 85% or more, peak ${Math.round(spell.peakHumidity)}%. Keep the dock doors shut and cover the cookies: ${s(w.cookieLots.lots, 'lot')}, ${s(w.cookieLots.units, 'unit')}. ${spell.issue ? `SCO issue ${esc(spell.issueStatus)}.` : ''}</p>`
      : `<p class="alert">${w.humidity.length ? 'No damp spell in the next seven days.' : 'No weather readings for these days yet.'}</p>`}
      ${fromBox(w, ['damp'], [])}`;
  }
  return `<h2>Which lot do I pick next?</h2><p class="soft">The oldest lot that may still ship to a store. A scanner or another system asks the same question over the API.</p>
    <form class="ask" data-form="nextlot"><label>Item<select name="item">${w.items.map(i => `<option value="${esc(i.uid)}"${i.uid === (state.item || 'PART007') ? ' selected' : ''}>${esc(i.name)}</option>`).join('')}</select></label>
      <label>Units needed (optional)<input name="qty" type="number" min="1" step="1" placeholder="for example 3500" value="${esc(state.qty || '')}"></label><button class="main">Find the lot</button></form>
    <div class="cols2 pick2"><div class="answer" id="answer" aria-live="polite"></div><div><p class="curl" id="curl"></p><pre class="json" id="json" tabindex="0" aria-label="The answer as JSON"></pre></div></div>
    <p class="soft">Every route, with examples to try: <a href="docs">the API page</a>, made by the app from its own REST class.</p>`;
}

async function renderRound(p) {
  if (!state.wh || state.stale.wh || $('#main').dataset.step !== 'warehouse') { state.wh = await api('GET', 'warehouse'); state.stale.wh = false; }
  const w = state.wh, spell = w.spells[0];
  if (!['stock', 'suppliers', 'orders', 'air', 'pick'].includes(state.sub.round)) state.sub.round = 'stock';
  const value = { tooOld: pct(w.tooOld).toFixed(1) + '%', toDecide: n(w.toDecide.value), onTime: pct(w.onTime).toFixed(1) + '%', asRequested: pct(w.asRequested).toFixed(1) + '%', lateOrders: n(w.lateOrders.value), revenue: usd(w.revenue.value), damp: n(w.damp.value) };
  const under = { tooOld: `${n(w.tooOld.part)} of ${n(w.tooOld.whole)} units`, toDecide: 'one SCO issue each', onTime: `${n(w.onTime.part)} of ${n(w.onTime.whole)} deliveries`, asRequested: `${n(w.asRequested.part)} of ${n(w.asRequested.whole)} deliveries`, lateOrders: 'ship day passed', revenue: 'since Nov 20', damp: spell ? `from ${nice(spell.startsAt)}` : 'none ahead' };
  const gauge = ([field, name, to]) => {
    const k = w.kpis.find(x => x.field === field), lv = level(k);
    return `<button type="button" class="gauge ${lv.key}" data-act="gauge" data-to="${to}" data-field="${field}" aria-pressed="${state.sub.round === to && (state.gauge || 'tooOld') === field}"><span class="gl">${name}</span><b class="gv num">${value[field]}</b><small class="num">${under[field]}</small>
      ${meter(k)}${lv.text ? `<span class="gs"><i class="dot"></i>${lv.text}</span>` : ''}</button>`;
  };
  stage('warehouse', `<div class="stage"><header class="shd">${head('warehouse', 'The round', 'Seven gauges, read from SCO Business KPIs. Press one to look closer.')}</header>
    <div class="body cols2 round2"><div class="gauges">${GAUGES.map(gauge).join('')}
      <button type="button" class="gauge plain ask" data-act="gauge" data-to="pick" data-field="pick" aria-pressed="${state.sub.round === 'pick'}"><span class="gl">Which lot do I pick next?</span><small>ask it like a scanner would</small></button></div>
    <section class="panel" id="panel">${panel(w, p)}</section></div>
    <footer class="nxt">${foot('warehouse', true)}</footer></div>`);
  if (state.sub.round === 'pick') await nextLot(state.item || 'PART007', state.qty || '');
}

/* ---------- 7 Close the day: what was done, what to take away, and tomorrow ---------- */
const REPORTS = [['plan.csv', 'The plan', 'every lot too old for stores, door by door, open or approved'], ['pull-sheet.csv', 'Pull sheet', 'what is approved, by door and by day'],
  ['purchase-orders.csv', 'Purchase orders', 'what each item needs and what could be held back'], ['suppliers.csv', 'Suppliers', 'on time by both dates, trucks overdue, what they hold back'],
  ['kpis.csv', 'KPIs', 'the seven SCO Business KPIs with their thresholds']];

function renderClose(p) {
  const t = p.totals, w = t.wait, d = state.line, moved = p.decided.filter(x => x.status === 'gone').length;
  const waits = sum(p.doors.map(x => x.waiting), 'units'), yes = sum(p.doors.map(x => x.agreed), 'units');
  const rows = [
    ['Approved', s(new Set(p.decided.map(x => x.lot)).size, 'lot'), p.decided.length ? `${back(t.decidedCash)} if they all say yes` : 'nothing yet', 'decide'],
    ['Still open', s(p.lots.length, 'lot'), p.lots.length && w.cash > 0.5 ? `<span class="hot num">${usd(w.cash)}</span> of the plan is gone by ${weekday(w.until)}` : p.lots.length ? `they can wait until ${weekday(w.until)}` : 'every lot has a place to go', 'decide'],
    ['Buyers', yes ? `${n(yes)} units agreed` : 'no yes so far', waits ? `${n(waits)} units still wait for an answer` : yes ? `${usd(t.agreedCash)} agreed` : 'nobody was asked', 'ask'],
    ['Left the building', `${n(moved)} of ${s(p.decided.length, 'load')}`, p.decided.some(x => x.late) ? '<span class="hot">some should have left already</span>' : '', 'load'],
    ['Suppliers', d ? (d.holds.length ? `${usd(sum(d.holds, 'heldValue'))} held back` : 'not asked') : '', d ? (d.holds.length ? `of ${usd(sum(d.holds, 'askedValue'))} asked` : `${usd(sum(d.buying, 'holdCost'))} could be held back`) : '', 'next'],
    ['SCO issues', `${n(p.sco.closed)} closed`, `${n(p.sco.open)} still open`, 'warehouse']];
  stage('close', `<div class="stage"><header class="shd">${head('close', `Close ${weekday(p.today)}`, 'The day on one page, the files to take away, and then the next working day.')}</header>
    <div class="body cols2 close2"><section><h2>The day so far</h2>
      <ul class="daylist">${rows.map(([what, big, small, to]) => `<li><a href="#${STEPS.find(x => x.key === to).hash}"><span class="soft">${what}</span><b class="num">${big}</b><small>${small}</small></a></li>`).join('')}</ul></section>
    <section><h2>Take it with you</h2>
      <div class="go1"><button type="button" class="main" data-act="printday">Print the day report, or save it as PDF</button></div>
      <ul class="files">${REPORTS.map(([file, name, text]) => `<li><a class="button" href="api/reports/${file}" download>${file}</a><span><b>${name}</b>: ${text}</span></li>`).join('')}</ul>
      <p class="soft">The CSV files open in a spreadsheet. Each is made from the same API answer as the page, so they can not disagree. Other systems read the same numbers: <a href="docs">the API page</a>.</p>
      <p class="soft">For a BI tool, three plain tables from the SQL views in <code>LastCall_BI</code>: ${['shipments', 'lots', 'store-orders'].map(f => `<a href="api/reports/${f}.csv" download>${f}.csv</a>`).join(', ')}.</p></section></div>
    <footer class="nxt"><span class="soft">${p.lots.length && w.cash > 0.5 ? `Going on costs ${usd(w.cash)}: ${s(dueLots(p).length, 'lot')} are still due.` : 'Nothing is lost by going on.'}</span><button type="button" id="fwd"${p.lots.length && w.cash > 0.5 ? '' : ' class="main"'} data-act="forward">Go to ${nice(w.until)}</button></footer></div>`);
}

/* ---------- Wiring ---------- */
const RENDER = { morning: renderMorning, decide: renderDecide, ask: renderAsk, load: renderLoad, next: renderNext, warehouse: renderRound, close: renderClose };

async function load() {
  const hash = location.hash.slice(1), step = STEPS.find(x => x.hash === hash) || STEPS[0], was = state.tab;
  state.tab = step.key;
  state.seen[step.key] = true;
  sessionStorage.seen = JSON.stringify(state.seen);
  document.querySelectorAll('#sheet .step').forEach(a => (a.dataset.step === state.tab ? a.setAttribute('aria-current', 'step') : a.removeAttribute('aria-current')));
  try {
    state.plan = await api('GET', 'plan');
    const p = state.plan;
    state.news = p.news;
    $('#today').textContent = nice(p.today);
    $('#restart').hidden = p.today === SNAPSHOT && !p.decided.length && !state.line?.holds.length;
    if (p.today === SNAPSHOT) state.gone = [];
    sessionStorage.gone = JSON.stringify(state.gone);
    if (state.tab !== was) $('#main').dataset.step = '';
    sheet(p);
    await RENDER[state.tab](p);
    sheet(p);
    if ($('#assume').open) { prices(p); facts(p); }
    refresh();
  } catch (e) {
    $('#main').dataset.step = '';
    $('#main').innerHTML = `<p class="alert" style="margin:30px var(--pad)">${esc(e.message)}</p>`;
  }
}

/* What the sheet borrows from steps 5 and 6. It loads after the step in view, so no step waits for it. */
async function refresh() {
  if (state.refreshing) return;
  const jobs = [];
  if (!state.line || state.stale.line) jobs.push(api('GET', 'next-in-line').then(d => { state.line = d; state.stale.line = false; }));
  if (!state.wh || state.stale.wh) jobs.push(api('GET', 'warehouse').then(w => { state.wh = w; state.stale.wh = false; }));
  if (!jobs.length) return;
  state.refreshing = true;
  try {
    await Promise.all(jobs);
    sheet(state.plan);
    $('#restart').hidden = state.plan.today === SNAPSHOT && !state.plan.decided.length && !state.line.holds.length;
    if (state.tab === 'decide' && $('#stairs')) stairs(state.plan);
    if (state.tab === 'close') renderClose(state.plan);
  } catch { /* the next load tries again */ } finally { state.refreshing = false; }
}

async function run(work) {
  if (state.busy) return;
  state.busy = true;
  try { await work(); } catch (e) { toast(e.message, { bad: true }); } finally { state.busy = false; }
}

/* The approved rows leave towards the stairs before the plan comes back, so the eye follows them into the blue column. */
async function leave(ids) {
  if (calm.matches) return;
  const rows = ids.map(id => $(`[data-row="${id}"]`)).filter(Boolean).slice(0, 24);
  await Promise.all(rows.map((el, i) => el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${narrow.matches ? '-60px' : '-120px'})` }], { duration: 240, delay: Math.min(i * 25, 300), easing: 'ease-in', fill: 'forwards' }).finished));
}

async function approve(body, text) {
  const [done] = await Promise.all([api('POST', 'decisions', body), leave(body.lots || [body.lot])]);
  state.editing = state.open = null;
  await load();
  toast(text(done), { undo: done.map(d => d.decision) });
  ($('#day [data-act=approve]') || $('#day [data-act=copy]') || $('#stairs .band.sel') || $('#toast button'))?.focus({ preventScroll: true });
}

function edit(uid) {
  state.open = uid;
  const lot = state.plan.lots.find(l => l.lot === uid);
  state.editing = state.editing === uid ? null : uid;
  state.split = {};
  for (const l of lot.lines) state.split[l.channel] = (state.split[l.channel] || 0) + l.units;
  dayPanel(state.plan);
  ($('.edit input') || $(`[data-act=edit][data-lot="${uid}"]`))?.focus({ preventScroll: true });
}

async function clip(text) {
  try { await navigator.clipboard.writeText(text); } catch { // no clipboard outside localhost and https
    const box = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(box);
    box.select();
    document.execCommand('copy');
    box.remove();
  }
}

/* While somebody still has to answer, look every few seconds. Never while Sam is typing. */
async function listen() {
  const p = state.plan, waits = p?.doors.some(d => d.waiting.lines) || state.line?.holds.some(h => h.waiting);
  if (document.hidden || state.busy || state.editing || !waits) return;
  let news;
  try { news = await api('GET', 'news'); } catch { return; }
  if (news.count === state.news || state.busy || state.editing || state.plan !== p) return;
  state.stale = { line: true, wh: true };
  await load();
  const maker = state.line?.holds.find(h => 'supplier:' + h.supplier === news.channel);
  if (maker) toast(news.accepted ? `${maker.name} holds back ${n(news.accepted)} of ${n(news.asked)} units.` : `${maker.name} says it is too late.`);
  else if (news.asked && !news.channel.startsWith('supplier')) toast(`The ${them(news.channel)} takes ${news.accepted === news.asked ? `all ${n(news.asked)}` : `${n(news.accepted)} of ${n(news.asked)}`} units.${news.returned ? ` ${n(news.returned)} came back to you.` : ''}`);
}

const many = d => `${s(d.length, 'lot')} approved, ${back(Math.round(sum(d, 'cash') * 100) / 100)}. ${s(d.length, 'SCO issue')} closed.`;
const smooth = () => (calm.matches ? 'auto' : 'smooth');
const acts = {
  open: b => { const uid = b.dataset.lot; state.open = state.open === uid ? null : uid; state.editing = null; dayPanel(state.plan); $(`[data-act=open][data-lot="${uid}"]`)?.focus({ preventScroll: true }); },
  group: b => { const key = b.dataset.group; state.groups[key] = b.getAttribute('aria-expanded') !== 'true'; state.open = state.editing = null; dayPanel(state.plan); $(`[data-act=group][data-group="${key}"]`)?.focus({ preventScroll: true }); },
  approvegroup: b => run(() => approve({ lots: openOn(state.plan, state.sel).filter(GROUPS.find(g => g[0] === b.dataset.group)[2]).map(l => l.lot) }, many)),
  askfood: () => {
    state.sel = state.plan.lots.find(l => l.askFirst).actBy;
    Object.assign(state, { open: null, editing: null, showLots: true, groups: { ...state.groups, go: false, ask: true } });
    stairs(state.plan);
    dayPanel(state.plan);
    const first = $('[data-act=group][data-group=ask]');
    first.scrollIntoView({ block: 'center', behavior: smooth() });
    first.focus({ preventScroll: true });
  },
  gone: b => run(async () => { await api('POST', 'decisions/gone', { decision: b.dataset.id, gone: b.checked }); await load(); $(`[data-act=gone][data-id="${b.dataset.id}"]`)?.focus({ preventScroll: true }); }),
  sco: b => run(() => showSco(b.dataset.lot)),
  closedialog: () => $('#dialog').close(),
  assume: () => { prices(state.plan); facts(state.plan); $('#assume').showModal(); },
  toprices: () => { acts.assume(); $('#change').open = true; },
  closeassume: () => $('#assume').close(),
  print: () => printSheet(),
  theme: () => {
    const light = document.documentElement.dataset.theme !== 'light';
    if (light) document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
    localStorage.setItem('lastcall-theme', light ? 'light' : 'dark');
    showTheme();
  },
  closetoast: () => { clearTimeout(toastTimer); hideToast(); },
  printday: () => { $('#print').innerHTML = dayReport(state.plan, state.line, state.wh); window.print(); },
  preview: b => { state.preview = b.dataset.key; renderAsk(state.plan); $(`[data-act=preview][data-key="${b.dataset.key}"]`)?.focus({ preventScroll: true }); },
  sub: b => { state.sub[b.dataset.step] = b.dataset.sub; run(async () => { await RENDER[state.tab](state.plan); $(`[data-act=sub][data-sub="${b.dataset.sub}"]`)?.focus({ preventScroll: true }); }); },
  gauge: b => { state.sub.round = b.dataset.to; state.gauge = b.dataset.field; run(async () => { await renderRound(state.plan); $(`[data-act=gauge][data-field="${b.dataset.field}"]`)?.focus({ preventScroll: true }); if (narrow.matches) $('#panel').scrollIntoView({ block: 'start', behavior: smooth() }); }); },
  supplier: b => { state.supplier = b.dataset.name; $('#panel').innerHTML = panel(state.wh, state.plan); $(`[data-act=supplier][data-name="${CSS.escape(b.dataset.name)}"]`)?.focus({ preventScroll: true }); },
  link: async b => { await clip(new URL(`door.html#${b.dataset.key}`, location.href).href); toast(`Copied: the page for ${b.dataset.who}.`); },
  askholds: () => run(async () => {
    const r = await api('POST', 'holds', {});
    await load();
    toast(`${s(r.suppliers, 'supplier')} asked to hold back ${n(r.units)} units. ${s(r.suppliers, 'SCO issue')} opened.`);
  }),
  undoholds: () => run(async () => { await api('POST', 'holds/undo', {}); await load(); toast('The purchase orders are as they were.'); }),
  approveback: () => run(() => approve({ lots: state.plan.lots.filter(l => l.back).map(l => l.lot) }, many)),
  copy: async b => {
    const m = state.plan.messages[b.dataset.i];
    await clip(m.text);
    toast(`Copied: ${m.title}, ${s(m.lots, 'lot')}, ${s(m.units, 'unit')}.`);
  },
  lots: () => { state.showLots = !state.showLots; dayPanel(state.plan); $('#day [data-act=lots]')?.focus({ preventScroll: true }); },
  pick: b => {
    state.sel = b.dataset.day;
    state.open = state.editing = null;
    state.showLots = false;
    stairs(state.plan);
    dayPanel(state.plan);
    $(`#stairs .band[data-day="${state.sel}"]`)?.focus({ preventScroll: true });
    if (narrow.matches) $('#day').scrollIntoView({ block: 'nearest', behavior: smooth() });
    else $('#day').scrollTop = 0;
  },
  approve: b => run(() => approve({ lots: [b.dataset.lot] }, d => `Approved. ${d[0].summary}. SCO issue closed.`)),
  approveall: b => run(() => approve({ lots: state.plan.lots.filter(l => l.actBy === b.dataset.day).map(l => l.lot) }, many)),
  approvedue: () => run(() => approve({ lots: dueLots(state.plan).map(l => l.lot) }, many)),
  undo: b => run(async () => {
    const ids = b.dataset.ids.split(',');
    await api('POST', 'decisions/undo', { decisions: ids });
    await load();
    toast(ids.length > 1 ? `${ids.length} decisions undone. Their SCO issues are open again.` : 'Undone. The SCO issue is open again.');
  }),
  edit: b => edit(b.dataset.lot),
  canceledit: () => { const uid = state.editing; state.editing = null; dayPanel(state.plan); $(`[data-act=edit][data-lot="${uid}"]`)?.focus({ preventScroll: true }); },
  allhere: b => {
    state.split = { [b.dataset.channel]: state.plan.lots.find(l => l.lot === state.editing).units };
    document.querySelectorAll('[data-put]').forEach(i => { i.value = state.split[i.dataset.put] || 0; });
    tally();
  },
  savesplit: b => run(() => approve({ lot: b.dataset.lot, split: Object.fromEntries(Object.entries(state.split).filter(([, u]) => Number(u) > 0).map(([c, u]) => [c, Number(u)])) },
    d => `Your split is saved. ${d[0].summary}. SCO issue closed.`)),
  resetprices: () => run(async () => { await api('POST', 'channels/reset', {}); await load(); toast('The start values are back.'); }),
  startover: () => run(async () => {
    await api('POST', 'reset', {});
    Object.assign(state, { editing: null, open: null, sel: null, gone: [], groups: {}, loaded: {}, shown: {}, seen: {}, preview: null, framed: null, line: null, wh: null });
    if (location.hash) { location.hash = ''; await new Promise(done => setTimeout(done, 0)); }
    await load();
    toast('Back to Fri Dec 11: no decisions, start values.');
  }),
  forward: () => run(async () => {
    const p = state.plan, w = p.totals.wait, cash = p.lots.length ? Math.max(0, w.cash) : 0, units = p.lots.length ? Math.max(0, w.units) : 0;
    await api('PUT', 'today', { today: w.until });
    state.gone.push({ from: p.today, to: plus(w.until, -1), cash, units });
    Object.assign(state, { editing: null, open: null, sel: null, seen: {} });
    if (location.hash) { location.hash = ''; await new Promise(done => setTimeout(done, 0)); }
    await load();
    toast(cash > 0 ? `${nice(p.today)} has passed. ${usd(cash)} of the plan is gone${units ? `, and ${n(units)} more units are too late for a normal food bank pickup` : ''}.` : `${nice(p.today)} has passed. Nothing was lost.`, { bad: cash > 0 });
  })
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b || b.type === 'checkbox') return;
  if (b.tagName === 'A') e.preventDefault();
  acts[b.dataset.act]?.(b);
});
document.addEventListener('change', e => { if (e.target.dataset.act === 'gone') acts.gone(e.target); });
document.addEventListener('toggle', e => { if (e.target.id === 'why') state.why = e.target.open; if (e.target.id === 'change') state.change = e.target.open; }, true);
document.addEventListener('input', e => {
  if (!e.target.dataset.put) return;
  state.split[e.target.dataset.put] = Number(e.target.value || 0);
  tally();
});
/* A chart says what is under the pointer in the line below it. */
document.addEventListener('pointerover', e => {
  const mark = e.target.closest?.('[data-tip]'), out = mark?.closest('.chart')?.querySelector('.readout');
  if (out) out.textContent = mark.dataset.tip;
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target;
  if (form.dataset.form === 'nextlot') { state.item = form.item.value; state.qty = form.qty.value; run(() => nextLot(state.item, state.qty)); }
  if (form.dataset.form === 'prices') {
    run(async () => {
      const channels = state.plan.channels.map(c => ({ uid: c.uid, payPercent: c.payPercent, costEach: c.costEach, minDaysLeft: c.minDaysLeft ?? '', weeklyLimit: c.weeklyLimit ?? '', active: c.active ? 1 : 0, bookDays: c.bookDays, minUnits: c.minUnits }));
      form.querySelectorAll('[data-switch]').forEach(i => { channels.find(c => c.uid === i.dataset.switch).active = i.checked ? 1 : 0; });
      form.querySelectorAll('[data-price]').forEach(i => {
        const [uid, key] = i.dataset.price.split('.');
        channels.find(c => c.uid === uid)[key] = i.value === '' ? (key === 'weeklyLimit' ? '' : 0) : Number(i.value);
      });
      await api('PUT', 'channels', { channels });
      state.sel = null;
      await load();
      toast('Planned again with your prices.');
    });
  }
});
narrow.addEventListener('change', () => { if (state.plan) load(); });
addEventListener('hashchange', () => { if (!state.busy) load(); });
setInterval(listen, 3000);
load();
