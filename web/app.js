'use strict';
/* The page of Last Call. Everything it shows comes from the REST API of LastCall.API; every press goes back there. */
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

const state = { tab: 'lastcall', plan: null, sel: null, open: null, editing: null, split: {}, groups: {}, loaded: {}, busy: false, gone: [], shown: {}, pricesFor: '' };
try { state.gone = JSON.parse(sessionStorage.gone || '[]'); } catch { /* a fresh visit */ }

async function api(method, path, body) {
  const reply = await fetch('api/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await reply.json(); } catch { /* not JSON: handled below */ }
  if (!reply.ok || !data) throw new Error(data?.error || 'SCO did not answer. Is the container running?');
  return data;
}

const channel = uid => state.plan.channels.find(c => c.uid === uid) || { name: uid };
const kind = cash => (cash > 0 ? 'pay' : cash < 0 ? 'cost' : 'free');

let toastTimer;
function toast(text, { undo, bad } = {}) {
  const t = $('#toast');
  t.className = 'on' + (bad ? ' bad' : '');
  t.innerHTML = `<span>${esc(text)}</span>` + (undo ? `<button type="button" data-act="undo" data-ids="${esc(undo.join(','))}">Undo</button>` : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, undo ? 14000 : 7000);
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

/* ---------- Last call: the statement ---------- */
const round = v => Math.round(v * 100) / 100;

function say(p) {
  const t = p.totals, w = t.wait, due = p.lots.filter(l => l.actBy < w.until), friday = p.today === SNAPSHOT, grocer = channel('outlet');
  const lost = sum(state.gone, 'cash'), lostUnits = sum(state.gone, 'units'), hot = p.lots.length && w.cash > 0.5;
  const waits = p.doors.some(d => d.waiting.lines), yes = p.doors.some(d => d.agreed.lines);
  const head = hot
    ? `<span class="big num" id="bignum"></span><span class="l2 fact">of stock too old for stores</span><span class="l3">${n(t.goodButTooOld.units)} units, none past their date, at what they cost us.</span>
      <span class="soon"><b class="hot num" id="lostnum"></b> gone by ${weekday(w.until)}</span><span class="l3">unless ${due.length === 1 ? 'this lot is' : `these ${n(due.length)} lots are`} dealt with today.</span>`
    : `<span class="big safe num" id="bignum"></span><span class="l2">${yes && !waits ? 'agreed' : 'approved in time'}</span><span class="l3">${waits ? `${usd(t.agreedCash)} agreed so far. ` : ''}${p.lots.length ? `${s(p.lots.length, 'lot')} can wait until ${weekday(w.until)}.` : 'Every lot has a place to go.'}</span>`;
  const low = w.range[0], high = w.range.at(-1), whole = t.waiting.cash + t.decidedCash;
  const notice = hot && grocer.bookDays === 0 ? ` <b class="num">${usd(Math.max(0, t.notice.wait))}</b> if the grocer needs a day's notice.` : '';
  const estimate = `<div class="est"><p>${hot ? `Our estimate, between <b class="num">${usd(low.cash)} and ${usd(high.cash)}</b>.${notice}` : `${yes && !waits ? 'They said yes.' : 'Our estimate, until they say yes.'} The whole plan is ${usd(whole)}.`}</p>
      <details${state.why ? ' open' : ''} id="why"><summary>What this assumes</summary><p>The grocer pays ${n(grocer.payPercent)}% of what the stock cost us; the range is for ${low.payPercent} to ${high.payPercent}%. ${grocer.bookDays === 0 ? `They are <b>local</b>, and <b>our own truck drops the load off the same day</b>. With a day's notice the whole plan is ${usd(t.notice.cash)} instead of ${usd(whole)}.` : `The whole plan is ${usd(whole)}.`} None of this is in CrunchCo's files. <a href="#prices" data-act="toprices">Change the assumptions</a></p></details></div>`;
  $('#say').innerHTML = `
    <p class="eyebrow">${nice(p.today)}${friday ? ', the day the stock was counted' : '. Stock as counted on Fri Dec 11'}</p>
    <h1>${head}</h1>
    ${due.length ? `<div class="go1"><button type="button" class="main" data-act="approvedue">Approve all ${due.length} due before ${nice(w.until)}</button><span class="soft num">${back(round(sum(due, 'cash')))}</span></div>` : ''}
    ${estimate}
    ${lost > 0 ? `<p class="lostline"><b class="num">${usd(lost)}</b> already gone since ${nice(state.gone[0].from)}${lostUnits > 0 ? `, and ${n(lostUnits)} more units got too late for a normal food bank pickup` : ''}.</p>` : ''}
    <ul class="also">
      ${t.askFirst.units ? `<li><button type="button" class="link" data-act="askfood"><b class="num">${n(t.askFirst.units)} units</b> to ask the food bank about</button> One call, ${s(t.askFirst.lots, 'lot')}.</li>` : ''}
      <li><a href="#next">${state.held === undefined ? 'Goods' : `<b class="num">${usd(state.held)}</b>`} on order that nothing needs before Feb 1</a> Ask the suppliers to hold it back.</li>
    </ul>`;
  count($('#bignum'), hot ? 'old' : 'won', hot ? t.goodButTooOld.cost : Math.max(0, t.decidedCash), v => usd(v));
  count($('#lostnum'), 'lost', w.cash, v => usd(v));
  const good = t.goodButTooOld;
  $('#facts').innerHTML = `<h2>What these numbers rest on</h2>
    <ul class="facts cols">
      <li><b class="num">${n(good.units)} units</b> are still good but too old for stores. They cost us ${usd(good.cost)}. Stores need ${p.storeDays} days left on the day a lot ships; exactly ${p.storeDays} still ships${t.exactlyOnLimit ? `, which keeps ${n(t.exactlyOnLimit)} more units off this list` : ''}. Another ${n(t.expired.units)} units are past their date.</li>
      <li><b class="num">${n(p.decided.length)} of ${n(p.lots.length + p.decided.length)}</b> lots are approved. Approving closes the lot's issue in SCO, Undo opens it again.</li>
      ${w.units > 0 && p.lots.length ? `<li>Waiting until ${nice(w.until)} also makes <b class="num">${n(w.units)}</b> more units too late for a normal food bank pickup. They want a call one working day ahead and come before the date on the pack.</li>` : ''}
      <li>We count on the grocer and the food bank taking nothing on a Saturday, a Sunday, Christmas Day or New Year's Day, so those days are not in the list. Trucks to our own stores run every day.</li>
      <li>${friday ? 'The app opens on Friday, the day CrunchCo counted its stock. The question on a Friday is what can wait until Monday.' : 'Sales since Fri Dec 11 are not in the count.'}</li>
    </ul>`;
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

/* The load of the day, door by door. One block is 100 units; it fills when its lot is approved. */
function load100(p, day) {
  const doors = new Map(), put = (l, done) => {
    const key = l.channel === 'bin' && l.askFirst ? 'ask' : l.channel, e = doors.get(key) || { key, line: l, units: 0, done: 0, yes: 0, cash: 0 };
    e.units += l.units;
    e.cash += l.cash;
    if (done) e.done += l.units;
    if (l.agreed) e.yes += l.units;
    doors.set(key, e);
  };
  openOn(p, day).forEach(x => x.lines.forEach(l => put(l, false)));
  doneOn(p, day).forEach(x => x.split.forEach(l => put(l, true)));
  const order = [...p.channels.map(c => c.uid)], at = e => (e.key === 'ask' ? 3.5 : order.indexOf(e.key));
  return `<ul class="doors" aria-label="The load, door by door">${[...doors.values()].sort((a, b) => at(a) - at(b)).map(e => {
    const all = Math.ceil(e.units / 100), full = e.done === e.units ? all : Math.floor(e.done / 100), yes = e.yes === e.units ? all : Math.floor(e.yes / 100), key = day + e.key, was = state.loaded[key] ?? full;
    state.loaded[key] = full;
    const tail = e.units % 100;
    const blocks = Array.from({ length: all }, (_, i) => `<i class="${i < full ? 'in' : ''}${i < yes ? ' yes' : ''}${i < full && i >= was ? ' new' : ''}" style="${i === all - 1 && tail ? `--part:${tail}%;` : ''}${i < full && i >= was ? `--wait:${Math.min(900, (i - was) * 9)}ms` : ''}"></i>`).join('');
    return `<li class="${e.key === 'ask' || e.key === 'bin' ? 'cost' : e.cash > 0 ? 'pay' : 'free'}"><div class="dhead"><b class="num">${n(e.units)}</b><span class="door">${esc(doorName(e.line))}</span><span class="num m">${e.key === 'ask' ? `${usd(-e.cash)} to bin if they say no` : e.cash ? back(round(e.cash)) : e.key === 'recheck' ? 'boxes and wrap' : 'free pickup'}</span></div>
      <div class="blocks" role="img" aria-label="${n(e.done)} of ${n(e.units)} units approved">${blocks}</div></li>`;
  }).join('')}</ul><p class="scale"><i></i> 100 units to move <i class="in"></i> approved <i class="in yes"></i> they said yes</p>`;
}

/* Who was asked, and what they said. Each has a page of their own, so Sam sends one link and watches the answer come in. */
const them = uid => (uid === 'outlet' ? 'grocer' : 'food bank');
function doorsBox(p) {
  const busy = p.doors.filter(d => d.waiting.lines || d.agreed.lines);
  if (!busy.length) return '';
  return `<div class="texts"><p><b>${busy.some(d => d.waiting.lines) ? 'Now they answer.' : 'Everybody has answered.'}</b> ${busy.some(d => d.waiting.lines) ? 'Send each of them their own page. The app sends nothing by itself.' : ''}</p>
    ${busy.map(d => `<div class="asked"><p><b>The ${them(d.channel)}</b> ${d.agreed.lines ? `<span class="safeText">said yes to ${n(d.agreed.units)} units${d.agreed.cash > 0 ? `, ${usd(d.agreed.cash)}` : ''}.</span> ` : ''}${d.waiting.lines ? `${n(d.waiting.units)} units wait for an answer.` : ''}</p>
      <div class="do"><a class="button" href="door.html#${esc(d.key)}" target="_blank" rel="noopener">Open their page</a><button type="button" data-act="link" data-key="${esc(d.key)}" data-who="the ${them(d.channel)}">Copy the link</button></div></div>`).join('')}</div>`;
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
    box.innerHTML = p.lots.length ? '' : `<h2>All done.</h2><p class="soft">Every lot has a place to go. <a href="#next">Next in line</a> shows the lots that get too old next.</p>`;
    return;
  }
  const i = p.drain.findIndex(d => d.day === day), drop = i >= 0 && p.drain[i + 1] ? p.drain[i].cash - p.drain[i + 1].cash : 0;
  const due = p.lots.filter(l => l.actBy < p.totals.wait.until).length, next = p.lots.map(l => l.actBy).filter(d => d > day).sort()[0];
  const group = ([key, title, fits]) => {
    const mine = lots.filter(fits);
    if (!mine.length) return '';
    const open = state.groups[key] ?? (key === 'go' || !lots.some(GROUPS[0][2]));
    return `<section class="group"><header><h3><button type="button" data-act="group" data-group="${key}" aria-expanded="${open}">${title}<span class="soft num">${s(mine.length, 'lot')}, ${s(sum(mine, 'units'), 'unit')}</span></button></h3>
      <button type="button" data-act="approvegroup" data-group="${key}" aria-label="Approve ${mine.length}: ${title}">Approve ${mine.length > 1 ? 'all ' + mine.length : 'it'}</button></header>${open || mine.some(l => l.lot === state.open) ? mine.map(lotRow).join('') : ''}</section>`;
  };
  const back100 = backFrom(p), texts = p.messages.map((m, k) => `<button type="button" data-act="copy" data-i="${k}">Copy the ${esc(m.title[0].toLowerCase() + m.title.slice(1))}</button>`).join('');
  box.innerHTML = `<header><p class="eyebrow">${day === p.today ? 'Decide today' : 'Can wait until'}</p>
      <h2>${nice(day)}</h2>
      <p>${lots.length ? `${s(lots.length, 'lot')} to decide${done.length ? `, ${n(done.length)} approved` : ''}. ${drop > 0.5 ? `<span class="hot num">${usd(drop)}</span> gone by ${weekday(p.drain[i + 1].day)} if they wait.` : ''}`
      : `<b class="safeText">All ${s(done.length, 'lot')} approved.</b> ${next ? `Next: <button type="button" class="link" data-act="pick" data-day="${next}">${nice(next)}</button>` : ''}`}</p></header>
    ${back100}
    ${doorsBox(p)}
    ${load100(p, day)}
    ${done.length && texts ? `<details class="words"><summary>Or copy the words for a mail or a call</summary><div class="do">${texts}</div></details>` : ''}
    ${lots.length && due !== lots.length ? `<div class="go1"><button type="button" class="main" data-act="approveall" data-day="${esc(day)}">Approve ${lots.length > 1 ? `all ${lots.length}` : 'it'} for ${nice(day)}</button><span class="soft num">${back(round(sum(lots, 'cash')))}</span></div>` : ''}
    ${lots.length ? `<button type="button" class="fold" data-act="lots" aria-expanded="${!!state.showLots}">${state.showLots ? 'Hide' : 'Show'} the ${s(lots.length, 'lot')}</button>` : ''}
    <div class="lots${state.showLots || state.open ? ' open' : ''}">${GROUPS.map(group).join('')}</div>`;
  tally();
}

function called(p) {
  const list = [...p.decided].sort((a, b) => (a.actBy < b.actBy ? -1 : a.actBy > b.actBy ? 1 : 0));
  const waiting = list.filter(d => d.status !== 'gone'), shown = state.sheetAll ? list : list.filter(d => d.status === 'gone' || waiting.indexOf(d) < 8);
  $('#called').innerHTML = `<h2 class="safeText">Pull sheet${list.length ? `: ${s(waiting.length, 'lot')} to move` : ''}</h2>
    ${list.length ? `<div class="go1"><span class="soft num">${list.length - waiting.length ? `${list.length - waiting.length} gone. ` : ''}${back(p.totals.decidedCash)} if they say yes.</span><button type="button" data-act="print">Print for the floor</button>${list.length > 1 ? `<button type="button" data-act="undo" data-ids="${esc(list.map(d => d.id).join(','))}">Undo all ${list.length}</button>` : ''}</div>
      <ul class="calledlist">${shown.map(d => `<li class="${esc(d.status)}"><label class="tick"><input type="checkbox" ${d.status === 'gone' ? 'checked' : ''} data-act="gone" data-id="${esc(d.id)}" aria-label="Lot ${esc(d.lotNumber)}, ${esc(d.name)}, has left"></label><div><b>${esc(d.name)}</b> <span class="soft">lot ${esc(d.lotNumber)}</span><br>${esc(d.summary)}${d.late ? '<br><span class="late">Should have left already. Is it gone?</span>' : ''}</div><span class="num ${kind(d.cash)}">${back(Number(d.cash))}</span>
        <span class="do"><button type="button" data-act="sco" data-lot="${esc(d.lot)}" aria-label="See lot ${esc(d.lotNumber)} in SCO">SCO</button><button type="button" data-act="undo" data-ids="${esc(d.id)}" aria-label="Undo lot ${esc(d.lotNumber)}">Undo</button></span></li>`).join('')}</ul>
      ${waiting.length > 8 ? `<button type="button" data-act="sheet">${state.sheetAll ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}`
    : '<p class="soft">Nothing approved yet. Approve a lot and it lands here with the day it must leave. Tick it off when it has left.</p>'}`;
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

function renderLastCall() {
  const p = state.plan;
  if (!$('#stairs')) {
    $('#main').innerHTML = `<div class="work"><div class="left"><section class="claim" id="say"></section><section id="stairs" aria-label="The days ahead and the money that goes each night"></section></div>
        <aside id="day" aria-label="Lots of the chosen day"></aside></div>
      <section class="block" id="called"></section><section class="block" id="prices"></section><section class="block" id="facts"></section>`;
    state.pricesFor = '';
  }
  const days = [...new Set([...p.lots.map(l => l.actBy), ...p.decided.map(d => d.actBy).filter(d => d >= p.today)])].sort();
  if (!days.includes(state.sel)) state.sel = days.find(d => openOn(p, d).length) || days[0] || null;
  say(p); stairs(p); dayPanel(p); called(p); prices(p);
}

/* ---------- Next in line: the days before a lot lands on the stairs ---------- */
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

async function renderNext() {
  const d = state.line = await api('GET', 'next-in-line'), hold = sum(d.buying, 'holdCost'), most = Math.max(1, ...d.lots.map(l => l.units)), top = Math.max(1, ...d.buying.map(b => b.holdCost));
  const orders = l => {
    const list = shipments(l.orders), cnt = new Set(l.orders.map(o => o.order)).size;
    if (!cnt) return '<span class="soft">No open store order can take it: an older lot covers them.</span>';
    return `<details><summary>${s(cnt, 'store order')} to pack now, the oldest due ${nice(list[0].shipBy)}</summary><ul>${list.slice(0, 40).map(o => `<li>${esc(o.store)}: ${n(o.baskets)} ${esc(o.productName)}, ship by ${nice(o.shipBy)}</li>`).join('')}${list.length > 40 ? `<li>and ${list.length - 40} more lines</li>` : ''}</ul></details>`;
  };
  $('#main').innerHTML = `
    <section class="say"><div class="claim"><p class="eyebrow">The next 7 days, before a lot lands on the Last call list</p>
      <h1><span class="big num">${n(sum(d.lots, 'units'))}</span><span class="l2">more units get too old for stores</span><span class="l3">Open store orders could use ${n(sum(d.lots, 'taken'))} of them if you pack now.</span></h1></div>
      <ul class="facts"><li><b class="num huge hot">${usd(hold)}</b> of goods are on purchase orders that no supplier has shipped yet and that nothing needs before ${nice(plus(d.until, 1)).slice(4)}. ${d.holds.some(h => h.waiting) ? `<br><a class="button" href="#held" data-act="toheld">See who has answered</a>` : hold > 0.5 ? `<br><button type="button" class="main" data-act="askholds">${d.holds.length ? 'Ask others for the rest' : 'Ask the suppliers to hold it back'}</button>` : ''}</li>
        ${sum(d.holds, 'heldValue') ? `<li><b class="num huge safeText">${usd(sum(d.holds, 'heldValue'))}</b> held back by ${s(d.holds.filter(h => h.held).length, 'supplier')}. Their purchase orders in SCO are smaller now.</li>` : ''}
        <li>The rest joins the Last call list, because we hold far more than stores have ordered. Store orders are packed in order of ship day, oldest stock first.</li></ul></section>
    <section class="stairsish" aria-label="Lots by their last day to ship to a store">
      <p class="legend"><span><i class="k c"></i>store orders can take it if packed now</span><span><i class="k o"></i>left over: joins Last call the next day</span></p>
      ${d.lots.filter(l => l.lastShipDay === d.today).map(l => `<div class="row"><div class="band has today"><span class="when"><b>${nice(l.lastShipDay)}</b><small>last day: today</small></span>
        <span class="bar"><i class="c" style="width:${(100 * l.taken / most).toFixed(2)}%"></i><i class="o" style="width:${(100 * l.leftOver / most).toFixed(2)}%"></i></span><span class="drop num plain">${n(l.leftOver)}<small>left over</small></span></div>
        <div class="under"><b>${esc(l.name)}</b> <span class="soft">${s(l.units, 'unit')}, lot ${esc(l.lotNumber)}. Orders can take <b class="num">${n(l.taken)}</b>.</span> ${orders(l)}</div></div>`).join('')}
      ${d.lots.filter(l => l.lastShipDay !== d.today).map(l => `<div class="nline"><b class="lday">${nice(l.lastShipDay)}</b><div><b>${esc(l.name)}</b> <span class="soft">${s(l.units, 'unit')}, lot ${esc(l.lotNumber)}</span>${l.taken ? orders(l) : ''}</div><span class="num r">${l.leftOver ? `${n(l.leftOver)} left over` : '<span class="safeText">all can go</span>'}</span></div>`).join('')}
      ${d.lots.length ? '<p class="soft under">These are days for store trucks. They leave on weekends too: a quarter of CrunchCo\'s past shipments did.</p>' : '<p class="soft under">No lot crosses the line this week.</p>'}
    </section>
    ${held(d)}
    ${d.sellAhead.units ? `<section class="block"><h2>Sell ahead</h2>
      <p><b class="num huge">${n(d.sellAhead.units)} units</b> still ship to stores today, but no open order and no demand plan to ${nice(d.until)} uses them before they get too old. They cost us ${usd(d.sellAhead.cost)}. Offer them now: buyers pay more for longer dates.</p>
      <div class="scroll"><table><thead><tr><th>Item</th><th class="r">Spare units</th><th class="r">At cost</th><th class="wide">First lot: last day for stores</th><th class="barcol" aria-hidden="true"></th></tr></thead><tbody>${ahead(d.sellAhead.lots)}</tbody></table></div></section>` : ''}
    <section class="block" id="hold"><h2>Stop buying what we already have</h2>
      <p class="soft">Needed is every open store order plus the whole demand plan to ${nice(d.until)}. Adding both overstates the need on purpose. Stock counts only for the days it can still ship to a store. Goods on the road count in full.</p>
      <div class="scroll"><table><thead><tr><th>Item</th><th class="r wide">Good stock</th><th class="r wide">On the road</th><th class="r wide">Needed</th><th class="r wide">Ordered, not shipped</th><th class="r">Could be held back</th><th class="r">At cost</th><th class="barcol" aria-hidden="true"></th></tr></thead><tbody>
      ${d.buying.map(b => `<tr><td><b>${esc(b.name)}</b></td><td class="r wide">${n(b.stock)}</td><td class="r wide">${n(b.inTransit)}</td><td class="r wide">${n(b.need)}</td><td class="r wide">${n(b.onOrder)}</td><td class="r"><b>${n(b.canHold)}</b></td><td class="r">${usd(b.holdCost)}</td><td class="barcol" aria-hidden="true"><i style="width:${(100 * b.holdCost / top).toFixed(1)}%"></i></td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td>${['stock', 'inTransit', 'need', 'onOrder'].map(k => `<td class="r wide">${n(sum(d.buying, k))}</td>`).join('')}<td class="r">${n(sum(d.buying, 'canHold'))}</td><td class="r">${usd(hold)}</td><td class="barcol"></td></tr></tfoot></table></div></section>
    ${d.short.length ? `<section class="block"><h2>The trucks to call about</h2><p class="soft">These parts ran out. Every basket that waits for one also holds back ageing stock that would go out with it.</p>
      <ul class="calledlist parts2">${missing(d.short).map(m => `<li><div><b class="pick">${esc(m.name)}: ${n(m.needed)} missing</b>${m.trucks.slice(0, 4).map(k => `${n(k.units)} from <b>${esc(k.supplier)}</b>, promised ${nice(k.promised)}${k.late ? ' <span class="late">late</span>' : ''}`).join('<br>') || 'Nothing on the road.'}
        <br><span class="soft">Waiting for it: ${m.baskets.map(x => `${n(x.baskets)} ${esc(x.product)}`).join(', ')}.</span></div></li>`).join('')}</ul></section>` : ''}`;
}

/* ---------- Warehouse ---------- */
/* tone: 'act' is orange, for what Sam has to do something about. Everything else stays grey. */
function bars(rows, { max, show, tone = '', first = 99 }) {
  const bar = (v, two) => `<div class="track"><i class="${two ? 'two' : tone}" style="width:calc((100% - 5em) * ${(v / max).toFixed(3)})"></i><span class="num">${show(v)}</span></div>`;
  const row = r => `<div class="brow" title="${esc(r.tip)}"><span>${esc(r.label)}</span><div>${bar(r.value)}${r.second === undefined ? '' : bar(r.second, true)}</div></div>`;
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

async function renderWarehouse() {
  const w = await api('GET', 'warehouse');
  const asked = Object.fromEntries(w.asRequestedBySupplier.map(r => [r.label, r])), down = (a, b) => b.value - a.value;
  const suppliers = w.onTimeBySupplier.map(r => ({ label: r.label, value: pct(r), second: pct(asked[r.label]), tip: `${r.label}: of ${r.whole} deliveries, ${r.part} by the promised day, ${asked[r.label].part} by the date on our order` })).sort((a, b) => a.value - b.value);
  const revenue = w.revenueByBasket.map(r => ({ label: r.label, value: r.value, tip: `${r.label}: ${usd(r.value, true)}` })).sort(down);
  const old = w.tooOldByItem.map(r => ({ label: r.label, value: pct(r), tip: `${r.label}: ${n(r.part)} of ${n(r.whole)} units` })).sort(down);
  const stores = w.lateByStore.map(r => ({ label: r.label, value: r.value, tip: `${r.label}: ${s(r.value, 'late order')}` })).sort(down);
  const spell = w.spells[0], part = (title, text, body, cls = '') => `<section class="part ${cls}"><h2>${title}</h2><p class="soft">${text}</p>${body}</section>`;
  const alert = spell ? `<p class="alert"><b class="hot">Damp air ${spell.startsAt.slice(0, 10) <= w.today ? 'now' : 'from ' + nice(spell.startsAt) + ' ' + spell.startsAt.slice(11, 16)}:</b> ${s(spell.hours, 'hour')} in a row at 85% or more, peak ${Math.round(spell.peakHumidity)}%. Keep the dock doors shut and cover the cookies: ${s(w.cookieLots.lots, 'lot')}, ${s(w.cookieLots.units, 'unit')}. ${spell.issue ? `SCO issue ${esc(spell.issueStatus)}.` : ''}</p>`
    : `<p class="alert">${w.humidity.length ? 'No damp spell in the next seven days.' : 'No weather readings for these days yet.'}</p>`;
  $('#main').innerHTML = `
    <section class="say"><div class="claim"><p class="eyebrow">The warehouse on ${nice(w.today)}</p>
      <h1><span class="big num">${pct(w.tooOld).toFixed(1)}%</span><span class="l2">of our stock can no longer ship to a store</span><span class="l3">${n(w.tooOld.part)} of ${n(w.tooOld.whole)} units are past their date or under 21 days.</span></h1></div>
      <ul class="facts"><li><b class="num huge">${n(w.lateOrders.value)}</b> store orders are late: not fully shipped, and the ship day we promised has passed.</li>
        <li><b class="num huge">${pct(w.onTime).toFixed(1)}%</b> of supplier deliveries came by the day the supplier promised (${pct(w.asRequested).toFixed(1)}% by the date on our order).</li>
        <li><b class="num huge">${usd(w.revenue.value)}</b> of store orders placed since Nov 20.</li>
        <li class="soft">These numbers are SCO Business KPIs over analytics cubes. The same cubes feed the <a href="/csp/sc/_DeepSee.UserPortal.DashboardViewer.zen?DASHBOARD=Last%20Call/Warehouse.dashboard">IRIS BI dashboard</a> (SCO login).</li></ul></section>
    <section class="block air"><h2>Humidity outside the warehouse, hour by hour</h2><p class="soft">Twelve damp hours in a row open one SCO issue. The first page marks these days "damp air".</p>
      ${hours(w.humidity, spell)}${alert}</section>
    <div class="parts">
      ${part('Which suppliers deliver late', 'Share of deliveries on time, worst first.', `<p class="legend"><span><i class="k p"></i>by the day the supplier promised</span><span><i class="k q"></i>by the date on our purchase order</span></p>${bars(suppliers, { max: 100, show: v => v.toFixed(1) + '%' })}
        <p class="alert"><b class="hot">Call today:</b> ${s(sum(w.overdue, 'shipments'), 'truck')} on the road past the promised day. ${[...w.overdue].sort((a, b) => b.shipments - a.shipments).map(o => `${esc(o.name)} ${o.shipments}`).join(', ') || 'None'}.</p>`)}
      ${part('Which lot do I pick next?', 'The oldest lot that may still ship to a store. Scanners can ask the same at <code>/lastcall/api/next-lot/PART007</code>.', `<form class="ask" data-form="nextlot">
        <label>Item<select name="item">${w.items.map(i => `<option value="${esc(i.uid)}"${i.uid === 'PART007' ? ' selected' : ''}>${esc(i.name)}</option>`).join('')}</select></label>
        <label>Units needed (optional)<input name="qty" type="number" min="1" step="1" placeholder="for example 3500"></label><button class="main">Find the lot</button></form><div class="answer" id="answer" aria-live="polite"></div>`)}
    </div>
    <div class="parts three">
      ${part('Late orders by store', 'Our own promise to the store has passed.', bars(stores, { max: stores[0]?.value || 1, show: v => n(v), tone: 'act', first: 5 }))}
      ${part('Too old for stores, by item', 'Share of units past their date or under 21 days.', bars(old, { max: 100, show: v => v.toFixed(0) + '%', first: 5 }))}
      ${part('Revenue by basket', 'All store orders in the snapshot.', bars(revenue, { max: revenue[0]?.value || 1, show: v => usd(v), first: 5 }))}
    </div>`;
  await nextLot('PART007', '');
}

async function nextLot(item, qty) {
  let a;
  try { a = await api('GET', `next-lot/${encodeURIComponent(item)}${qty ? `?qty=${encodeURIComponent(qty)}` : ''}`); } catch (e) { $('#answer').innerHTML = `<p class="soft">${esc(e.message)}</p>`; return; }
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

/* ---------- Wiring ---------- */
async function load() {
  const tab = location.hash.slice(1), was = state.tab;
  state.tab = ['next', 'warehouse'].includes(tab) ? tab : 'lastcall';
  document.querySelectorAll('nav a').forEach(a => (a.dataset.tab === state.tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  try {
    state.plan = await api('GET', 'plan');
    const p = state.plan, w = p.totals.wait;
    $('#today').textContent = nice(p.today);
    $('#fwd').textContent = `Go to ${nice(w.until)}`;
    $('#fwd').hidden = state.tab !== 'lastcall';
    $('#restart').hidden = p.today === SNAPSHOT && !p.decided.length;
    if (p.today === SNAPSHOT) state.gone = [];
    sessionStorage.gone = JSON.stringify(state.gone);
    if (state.tab !== was) $('#main').innerHTML = '';
    if (state.tab === 'lastcall') { renderLastCall(); background(p.today); }
    else if (state.tab === 'next') await renderNext();
    else await renderWarehouse();
  } catch (e) {
    $('#main').innerHTML = `<p class="alert">${esc(e.message)}</p>`;
  }
}

/* The two things the first page borrows from the others. They load after it, so the list never waits for them. */
async function background(day) {
  if (state.extra === day) return;
  state.extra = day;
  try {
    const [line, wh] = await Promise.all([api('GET', 'next-in-line'), api('GET', 'warehouse')]);
    if (state.plan.today !== day) return;
    state.held = sum(line.buying, 'holdCost');
    state.wh = wh;
    if (state.tab === 'lastcall') { say(state.plan); stairs(state.plan); }
  } catch { state.extra = null; }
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
  const p = state.plan, first = state.tab === 'lastcall', seen = first ? p?.news : state.line?.news;
  const waits = first ? p?.doors.some(d => d.waiting.lines) : state.tab === 'next' && state.line?.holds.some(h => h.waiting);
  if (document.hidden || state.busy || state.editing || !waits) return;
  let news;
  try { news = await api('GET', 'news'); } catch { return; }
  if (news.count === seen || state.busy || state.editing || state.plan !== p) return;
  await load();
  const maker = state.line?.holds.find(h => 'supplier:' + h.supplier === news.channel);
  if (maker) toast(news.accepted ? `${maker.name} holds back ${n(news.accepted)} of ${n(news.asked)} units.` : `${maker.name} says it is too late.`);
  else if (news.asked && !news.channel.startsWith('supplier')) toast(`The ${them(news.channel)} takes ${news.accepted === news.asked ? `all ${n(news.asked)}` : `${n(news.accepted)} of ${n(news.asked)}`} units.${news.returned ? ` ${n(news.returned)} came back to you.` : ''}`);
}

const many = d => `${s(d.length, 'lot')} approved, ${back(Math.round(sum(d, 'cash') * 100) / 100)}. ${s(d.length, 'SCO issue')} closed.`;
const acts = {
  open: b => { const uid = b.dataset.lot; state.open = state.open === uid ? null : uid; state.editing = null; dayPanel(state.plan); $(`[data-act=open][data-lot="${uid}"]`)?.focus({ preventScroll: true }); },
  group: b => { const key = b.dataset.group; state.groups[key] = b.getAttribute('aria-expanded') !== 'true'; state.open = state.editing = null; dayPanel(state.plan); $(`[data-act=group][data-group="${key}"]`)?.focus({ preventScroll: true }); },
  approvegroup: b => run(() => approve({ lots: openOn(state.plan, state.sel).filter(GROUPS.find(g => g[0] === b.dataset.group)[2]).map(l => l.lot) }, many)),
  askfood: () => {
    state.sel = state.plan.lots.find(l => l.askFirst).actBy;
    Object.assign(state, { open: null, editing: null, showLots: true, groups: { ...state.groups, go: false, ask: true } });
    stairs(state.plan);
    dayPanel(state.plan);
    const head = $('[data-act=group][data-group=ask]');
    head.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
    head.focus({ preventScroll: true });
  },
  gone: b => run(async () => { await api('POST', 'decisions/gone', { decision: b.dataset.id, gone: b.checked }); await load(); $(`[data-act=gone][data-id="${b.dataset.id}"]`)?.focus({ preventScroll: true }); }),
  sco: b => run(() => showSco(b.dataset.lot)),
  closedialog: () => $('#dialog').close(),
  print: () => printSheet(),
  sheet: () => { state.sheetAll = !state.sheetAll; called(state.plan); $('[data-act=sheet]')?.focus({ preventScroll: true }); },
  link: async b => { await clip(new URL(`door.html#${b.dataset.key}`, location.href).href); toast(`Copied: the page for ${b.dataset.who}.`); },
  askholds: () => run(async () => {
    const r = await api('POST', 'holds', {});
    await load();
    toast(`${s(r.suppliers, 'supplier')} asked to hold back ${n(r.units)} units. ${s(r.suppliers, 'SCO issue')} opened.`);
    $('#held')?.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
  }),
  toheld: () => $('#held')?.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' }),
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
    if (narrow.matches) $('#day').scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
  },
  approve: b => run(() => approve({ lots: [b.dataset.lot] }, d => `Approved. ${d[0].summary}. SCO issue closed.`)),
  approveall: b => run(() => approve({ lots: state.plan.lots.filter(l => l.actBy === b.dataset.day).map(l => l.lot) }, many)),
  approvedue: () => run(() => approve({ lots: state.plan.lots.filter(l => l.actBy < state.plan.totals.wait.until).map(l => l.lot) }, many)),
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
  toprices: () => { $('#change').open = true; $('#prices')?.scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth' }); },
  resetprices: () => run(async () => { await api('POST', 'channels/reset', {}); await load(); toast('The start values are back.'); }),
  startover: () => run(async () => { await api('POST', 'reset', {}); Object.assign(state, { editing: null, open: null, sel: null, gone: [], groups: {}, loaded: {}, shown: {}, sheetAll: false }); await load(); toast('Back to Fri Dec 11: no decisions, start values.'); }),
  forward: () => run(async () => {
    const p = state.plan, w = p.totals.wait, cash = p.lots.length ? Math.max(0, w.cash) : 0, units = p.lots.length ? Math.max(0, w.units) : 0;
    await api('PUT', 'today', { today: w.until });
    state.gone.push({ from: p.today, to: plus(w.until, -1), cash, units });
    state.editing = state.open = null;
    state.sel = null;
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
document.addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target;
  if (form.dataset.form === 'nextlot') run(() => nextLot(form.item.value, form.qty.value));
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
narrow.addEventListener('change', () => { if (state.tab === 'lastcall' && state.plan) { stairs(state.plan); } });
addEventListener('hashchange', () => { scrollTo(0, 0); load(); });
setInterval(listen, 3000);
load();
