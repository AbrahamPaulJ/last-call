'use strict';
const $ = (s, root = document) => root.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = v => Math.round(v).toLocaleString('en-US');
const usd = (v, cents) => (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
const back = v => (v < 0 ? `costs ${usd(-v)}` : v ? `${usd(v)} back` : 'no money back');
const SNAPSHOT = '2026-12-11';
const asDate = iso => new Date(iso.slice(0, 10) + 'T12:00:00Z');
const nice = iso => asDate(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).replace(',', '');
const plus = (iso, days) => { const d = asDate(iso); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const s = (count, word) => `${n(count)} ${word}${count === 1 ? '' : 's'}`;
const pct = one => (one.whole ? 100 * one.part / one.whole : 0);
const sum = (list, key) => list.reduce((a, x) => a + Number(x[key]), 0);

const state = { tab: 'lastcall', plan: null, editing: null, split: {}, busy: false, unfolded: new Set(), folded: new Set() };

async function api(method, path, body) {
  const reply = await fetch('api/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await reply.json(); } catch { /* not JSON: handled below */ }
  if (!reply.ok || !data) throw new Error(data?.error || 'SCO did not answer. Is the container running?');
  return data;
}

let toastTimer;
function toast(text, { undo, bad } = {}) {
  const t = $('#toast');
  t.className = 'on' + (bad ? ' bad' : '');
  t.innerHTML = `<span>${esc(text)}</span>` + (undo ? `<button type="button" data-act="undo" data-ids="${esc(undo.join(','))}">Undo</button>` : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, undo ? 12000 : 6000);
}

/* ---------- Last Call ---------- */
const colour = uid => `var(--${esc(uid)})`;
const channel = uid => state.plan.channels.find(c => c.uid === uid) || { name: uid };

function loads(lines) {
  const one = l => {
    const when = l.channel === 'recheck' ? '' : ` by ${nice(l.by)}`, money = l.cash > 0 ? `, ${usd(l.cash)}` : '';
    return `<li style="--c:${colour(l.channel)}"><i class="dot"></i><span><b class="num">${n(l.units)}</b> ${esc(channel(l.channel).name)}<span class="soft">${when}${money}</span></span></li>`;
  };
  return `<ul class="loads">${lines.map(one).join('')}</ul>`;
}

function expiry(lot) {
  if (lot.daysLeft < 0) return `Expired ${nice(lot.expires)}`;
  return `Expires ${nice(lot.expires)}, ${lot.daysLeft === 0 ? 'today' : s(lot.daysLeft, 'day') + ' left'}`;
}

function lotRow(lot) {
  const id = esc(lot.lot), no = esc(lot.lotNumber), open = state.editing === lot.lot;
  return `<article class="lot">
    <div class="who"><b>${esc(lot.name)}</b><span class="soft small">${s(lot.units, 'unit')}, lot ${no}<br>${expiry(lot)}</span></div>
    <div class="plan">${loads(lot.lines)}<p class="why">${esc(lot.why)}</p></div>
    <div class="back num">${lot.cash < 0 ? `<b>costs ${usd(-lot.cash)}</b>` : `<b>${usd(lot.cash)} back</b>`}<br><span class="soft small">cost us ${usd(lot.cost)}</span></div>
    <div class="do"><button type="button" class="main" data-act="approve" data-lot="${id}" aria-label="Approve lot ${no}">Approve</button>
      <button type="button" data-act="edit" data-lot="${id}" aria-expanded="${open}" aria-label="Change lot ${no}">Change</button></div>
    ${open ? editor(lot) : ''}
  </article>`;
}

function editor(lot) {
  const way = o => {
    const name = esc(channel(o.channel).name), id = `put-${o.channel}`;
    if (!o.open) return `<div class="way shut"><b>${name}</b><span class="small soft">${lot.daysLeft < 0 ? 'Closed: the lot has expired' : `Closed since ${nice(plus(o.lastDay, 1))}`}</span></div>`;
    const each = o.each > 0 ? `${usd(o.each, true)} back per unit` : o.each < 0 ? `costs ${usd(-o.each, true)} per unit` : 'no money, no cost';
    return `<div class="way" style="--c:${colour(o.channel)}"><label for="${id}"><i class="dot"></i>${name}</label>
      <div class="put"><input id="${id}" type="number" inputmode="numeric" min="0" max="${o.most || lot.units}" step="1" placeholder="units" value="${state.split[o.channel] || 0}" data-put="${esc(o.channel)}">
      ${o.most ? '' : `<button type="button" data-act="allhere" data-channel="${esc(o.channel)}" aria-label="All units to ${name}">All</button>`}</div>
      <span class="small soft">${o.askFirst ? 'only if they said yes' : each}${o.lastDay ? `, until ${nice(o.lastDay)}` : ''}${o.most ? `. At most ${n(o.most)}, for the ${esc(o.product)}` : ''}</span></div>`;
  };
  return `<div class="edit"><p>Where should the ${n(lot.units)} units go? You may go over a weekly limit if the buyer has agreed to it.</p>
    <div class="ways">${lot.options.map(way).join('')}</div>
    <div class="end"><p id="tally"></p><button type="button" class="main" data-act="savesplit" data-lot="${esc(lot.lot)}">Save my split</button><button type="button" data-act="canceledit">Cancel</button></div></div>`;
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
  out.innerHTML = rest === 0 ? `All ${n(lot.units)} units placed: ${back(money)}.`
    : `<span class="over">${rest > 0 ? `${s(rest, 'unit')} still without a place.` : `${s(-rest, 'unit')} too many.`}</span>`;
  $('[data-act=savesplit]').disabled = rest !== 0;
}

function groupsOf(plan) {
  const groups = new Map(), sunday = plus(plan.today, (7 - asDate(plan.today).getUTCDay()) % 7);
  for (const lot of plan.lots) {
    const key = lot.category === 'Packaging' ? 'z-wrap' : lot.daysLeft < 0 ? 'y-expired'
      : lot.actBy <= sunday ? lot.actBy : lot.actBy <= plus(sunday, 7) ? 'n-next' : 'o-later';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(lot);
  }
  return [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

function groupCard([key, lots]) {
  const today = state.plan.today, cash = sum(lots, 'cash'), size = `${s(lots.length, 'lot')}, ${s(sum(lots, 'units'), 'unit')}`;
  const days = lots.map(l => l.actBy).sort(), span = days[0] === days.at(-1) ? nice(days[0]) : `${nice(days[0])} to ${nice(days.at(-1))}`;
  let title = key === 'n-next' ? `Next week, ${span}` : key === 'o-later' ? `Later, ${span}` : key[0] === '2' ? `Act by ${nice(key)}` : '', text = `${size}, ${back(cash)}`;
  if (key === today) title = asDate(today).getUTCDay() === 5 ? `Before the weekend, ${nice(key)}` : `Act today, ${nice(key)}`;
  if (key === 'y-expired') { title = 'Past the date: ask the food bank first'; text = `${size}. Counted as binned (${usd(-cash)}) until they say yes.`; }
  if (key === 'z-wrap') { title = 'Boxes and wrap: check the printed date'; text = `${size}, ${usd(sum(lots, 'cost'))} at cost. Not counted as money back.`; }
  if (key === today) text += '. After that the best way out for these is gone.';
  // Only what has to happen first is open. The rest is one line each, with its totals, until Sam wants to look.
  const open = state.unfolded.has(key) || (key === groupsOf(state.plan)[0][0] && !state.folded.has(key)) || lots.some(l => l.lot === state.editing);
  const total = new Map();
  for (const line of lots.flatMap(l => l.lines)) total.set(line.channel, (total.get(line.channel) || 0) + line.units);
  const where = [...total].map(([uid, units]) => `<li style="--c:${colour(uid)}"><i class="dot"></i><span><b class="num">${n(units)}</b> ${esc(channel(uid).name)}</span></li>`).join('');
  return `<section class="card${key === today ? ' now' : ''}"><header><div><h2>${title}</h2><p>${text}</p></div>
    <div class="do"><button type="button" data-act="fold" data-group="${esc(key)}" data-open="${open}" aria-expanded="${open}">${open ? 'Hide' : 'Show'} ${s(lots.length, 'lot')}</button>
    <button type="button" class="main" data-act="approveall" data-group="${esc(key)}">Approve ${lots.length > 1 ? `all ${lots.length}` : 'it'}</button></div></header>
    ${open ? lots.map(lotRow).join('') : `<div class="body"><ul class="loads">${where}</ul><p class="why">${esc([...new Set(lots.map(l => l.name.replace(/ \(.*/, '')))].join(', '))}</p></div>`}</section>`;
}

function pullSheet(plan) {
  if (!plan.decided.length) {
    return `<section class="card"><header><div><h2>Pull sheet</h2><p>Nothing approved yet.</p></div></header>
      <div class="body soft">Approve a lot and it lands here with the day it must leave. Print the sheet for the floor and tick lots off as they go.</div></section>`;
  }
  const item = d => `<li class="${esc(d.status)}"><input type="checkbox" ${d.status === 'gone' ? 'checked' : ''} data-act="gone" data-id="${esc(d.id)}" aria-label="Lot ${esc(d.lotNumber)} has left">
    <div><b class="what">${esc(d.name)}</b><br><span class="small"><span class="soft">Lot ${esc(d.lotNumber)}:</span> ${esc(d.summary)}</span>
      ${d.late ? '<br><span class="late small">Should have left already. Is it gone?</span>' : ''}
      <div class="acts"><button type="button" class="link" data-act="undo" data-ids="${esc(d.id)}">Undo</button><button type="button" class="link" data-act="sco" data-lot="${esc(d.lot)}">See it in SCO</button></div></div>
    <span class="num">${back(Number(d.cash))}</span></li>`;
  const open = plan.decided.filter(d => d.status === 'approved').sort((a, b) => (a.actBy < b.actBy ? -1 : 1)), gone = plan.decided.filter(d => d.status === 'gone');
  return `<section class="card"><header><div><h2>Pull sheet</h2><p>${s(open.length, 'lot')} to move${gone.length ? `, ${gone.length} gone` : ''}, ${back(plan.totals.decidedCash)}</p></div>
    <button type="button" data-act="print">Print</button></header><div class="body sheet">${plan.messages.length ? `<div class="texts">${plan.messages.map((m, i) => `<button type="button" data-act="copy" data-i="${i}">Copy: ${esc(m.title.toLowerCase())} (${s(m.units, 'unit')})</button>`).join('')}<p class="small soft">The app sends nothing. Paste it into your own mail.</p></div>` : ''}<ul>${(state.sheetAll ? [...open, ...gone] : [...open, ...gone].slice(0, 6)).map(item).join('')}</ul>
      ${open.length + gone.length > 6 ? `<button type="button" data-act="sheet">${state.sheetAll ? 'Show fewer' : `Show all ${open.length + gone.length}`}</button>` : ''}</div></section>`;
}

function prices(plan) {
  const by = uid => plan.channels.find(c => c.uid === uid);
  const field = (c, key, label, step, max) => `<label>${label}<input type="number" min="0" step="${step}" ${max ? `max="${max}"` : ''} value="${c[key] ?? ''}" placeholder="${key === 'weeklyLimit' ? 'no limit' : '0'}" data-price="${esc(c.uid)}.${key}"></label>`;
  const set = (uid, fields) => `<fieldset${fields.length > 3 ? ' class="four"' : ''}><legend style="--c:${colour(uid)}"><i class="dot"></i>${esc(by(uid).name)}</legend>${fields.map(f => field(by(uid), ...f)).join('')}</fieldset>`;
  const onOff = uid => `<label class="switch"><input type="checkbox" data-switch="${uid}" ${by(uid).active ? 'checked' : ''}> Use the ${esc(by(uid).name.toLowerCase())}</label>`;
  const buyer = [['payPercent', 'Pays, % of cost', 1, 200], ['minDaysLeft', 'Needs days left', 1, 20], ['weeklyLimit', 'Units of an item a week', 1]];
  return `<section class="card"><header><div><h2>Your prices</h2><p>Assumptions, not CrunchCo data: the files have no grocer, staff shop or food bank. Put in what your buyers really offer.</p></div></header>
    <form class="body prices" data-form="prices">${set('outlet', [...buyer, ['minUnits', 'No trip under, units', 1]])}${onOff('staff')}${by('staff').active ? set('staff', buyer) : ''}
      ${onOff('basket')}${!by('basket').active ? '' : set('basket', [['payPercent', 'Sells at, % of list price', 1, 200], ['costEach', 'Wrap and packing, $', 0.01], ['minDaysLeft', 'Needs days left', 1, 20], ['weeklyLimit', 'Of one kind a week', 1]])}
      ${set('foodbank', [['minDaysLeft', 'Needs days left', 1, 20], ['bookDays', 'Book ahead, working days', 1, 5], ['costEach', 'Costs us, $ a unit', 0.01]])}
      ${set('bin', [['costEach', 'Costs us, $ a unit', 0.01]])}
      <div class="end"><button class="main">Plan again</button><button type="button" class="link" data-act="resetprices">Start values</button></div>
    </form></section>`;
}

function renderLastCall() {
  const p = state.plan, t = p.totals, good = t.goodButTooOld, all = p.lots.length + p.decided.length, wait = t.wait;
  const worse = wait.cash > 0 || wait.units > 0;
  const friday = p.today === SNAPSHOT;
  $('#main').innerHTML = `
    <section class="hero"><div><h1>${s(good.units, 'unit')} are still good, but too old for stores.</h1>
      <p>They cost us ${usd(good.cost)}. Stores need ${p.storeDays} days left on the day a lot ships. Exactly ${p.storeDays} still ships${t.exactlyOnLimit ? `, which keeps ${n(t.exactlyOnLimit)} more units off this list` : ''}. Another ${n(t.expired.units)} units have already expired.</p>
      <p>${friday ? 'The app opens on Friday, the day CrunchCo counted its stock.' : 'Stock as counted on Fri Dec 11. Sales since then are not in it.'} <button type="button" class="link inline" data-act="goto" data-day="${friday ? plus(SNAPSHOT, 3) : SNAPSHOT}">${friday ? 'See Monday morning' : 'Back to Friday'}</button></p></div>
      <div class="facts"><div class="fact"><b class="num">${usd(t.waiting.cash + t.decidedCash)}</b><span>could come back. It depends on the grocer: ${usd(t.range[0].cash)} if they pay ${t.range[0].payPercent}% of our cost, ${usd(t.range.at(-1).cash)} at ${t.range.at(-1).payPercent}%.</span></div>
        ${p.lots.length ? `<div class="fact${worse ? ' hot' : ''}"><b class="num">${usd(Math.max(0, wait.cash))}</b><span>lost by waiting until ${nice(wait.until)}${wait.units > 0 ? `, and ${n(wait.units)} more units are then too late for a normal food bank pickup` : ''}.</span></div>` : ''}
        <div class="fact"><b class="num">${p.decided.length} of ${all}</b><span>lots decided. ${p.lots.length ? `${s(p.lots.length, 'SCO issue')} still open.` : 'Nothing is waiting for you.'}</span></div></div></section>
    <p class="note" id="held">Why does this keep happening? <a href="#next">See what is still on order</a>.</p>
    <div class="cols"><div class="stack">${p.lots.length ? groupsOf(p).map(groupCard).join('')
      : '<section class="card"><div class="body"><h2>All done for today.</h2><p class="soft">Every lot has a place to go. <a href="#next">Next in line</a> shows the lots that get too old next.</p></div></section>'}</div>
      <aside class="stack">${pullSheet(p)}${prices(p)}</aside></div>`;
  tally();
  heldBack();
}

/* The reason behind the list, from the second page. It loads after the list, so the list never waits for it. */
async function heldBack() {
  const day = state.plan.today;
  try {
    if (state.held?.day !== day) state.held = { day, cost: sum((await api('GET', 'next-in-line')).buying, 'holdCost') };
    const line = $('#held');
    if (line) line.innerHTML = `<b>Why this keeps happening:</b> ${usd(state.held.cost)} of goods is on order, across all items, that no supplier has shipped yet and nothing needs before Feb 1. <a href="#next">See how much of each item</a>`;
  } catch { /* the plain link stays */ }
}

function printSheet() {
  const rows = {};
  for (const d of state.plan.decided) {
    if (d.status !== 'approved') continue;
    for (const l of d.split) (rows[l.channel] ||= []).push({ ...l, name: d.name, lot: d.lotNumber });
  }
  const line = r => `<tr><td><span class="box"></span></td><td>${nice(r.by)}</td><td>${esc(r.lot)}</td><td>${esc(r.name)}</td><td class="r">${n(r.units)}</td></tr>`;
  $('#print').innerHTML = `<h1>Pull sheet, ${nice(state.plan.today)}</h1>` + Object.entries(rows).map(([uid, list]) => `<h2>${esc(channel(uid).name)}</h2>
    <table><thead><tr><th></th><th>Leave by</th><th>Lot</th><th>Item</th><th class="r">Units</th></tr></thead><tbody>${list.sort((a, b) => (a.by < b.by ? -1 : 1)).map(line).join('')}</tbody></table>`).join('');
  window.print();
}

/* ---------- Next in line ---------- */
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
  return [...items.values()].sort((a, b) => b.cost - a.cost).map(e => `<tr><td><b>${esc(e.name)}</b></td><td class="r">${n(e.units)}</td><td class="r">${usd(e.cost)}</td><td>${nice(e.first)}</td></tr>`).join('');
}

async function renderNext() {
  const d = await api('GET', 'next-in-line'), hold = sum(d.buying, 'holdCost');
  const orders = l => {
    const list = shipments(l.orders), count = new Set(l.orders.map(o => o.order)).size;
    if (!count) return '<span class="soft">None: an older lot covers the orders.</span>';
    return `<details><summary>${s(count, 'store order')}, the oldest due ${nice(list[0].shipBy)}</summary><ul>${list.slice(0, 40).map(o => `<li>${esc(o.store)}: ${n(o.baskets)} ${esc(o.productName)}, ship by ${nice(o.shipBy)}</li>`).join('')}${list.length > 40 ? `<li>and ${list.length - 40} more lines</li>` : ''}</ul></details>`;
  };
  $('#main').innerHTML = `
    <section class="hero"><div><h1>${s(sum(d.lots, 'units'), 'more unit')} get too old for stores in the next 7 days.</h1>
      <p>Open store orders could use ${n(sum(d.lots, 'taken'))} of them if you pack now. The rest joins the Last Call list, because we hold far more than stores have ordered.</p></div>
      <div class="facts"><div class="fact hot"><b class="num">${usd(hold)}</b><span>of goods are on purchase orders that no supplier has shipped yet and that nothing needs before Feb 1. Holding those back is the cheapest fix on this page.</span></div></div></section>
    <section class="card"><header><div><h2>Which lots, and who could still take them</h2><p>Store orders packed in order of ship day, oldest stock first.</p></div></header>
      <div class="scroll"><table><thead><tr><th>Item</th><th>Last day to ship</th><th class="r">Units</th><th class="r">Orders can take</th><th class="r">Left over</th><th>Orders to pack now</th></tr></thead><tbody>
      ${d.lots.map(l => `<tr><td><b>${esc(l.name)}</b><br><span class="soft small">lot ${esc(l.lotNumber)}, expires ${nice(l.expires)}</span></td><td>${l.lastShipDay === d.today ? '<span class="late">Today</span>' : nice(l.lastShipDay)}</td><td class="r">${n(l.units)}</td><td class="r"><b>${n(l.taken)}</b></td><td class="r">${n(l.leftOver)}</td><td>${orders(l)}</td></tr>`).join('') || '<tr><td colspan="6" class="soft">No lot crosses the line this week.</td></tr>'}</tbody></table></div></section>
    ${d.sellAhead.units ? `<section class="card"><header><div><h2>Sell ahead: ${n(d.sellAhead.units)} units will get too old before anything uses them</h2><p>They cost us ${usd(d.sellAhead.cost)}. They still ship to stores today, but no open order and no demand plan to ${nice(d.until)} needs them in time. Buyers pay more for longer dates, so offer them now.</p></div></header>
      <div class="scroll"><table><thead><tr><th>Item</th><th class="r">Spare units</th><th class="r">At cost</th><th>First lot: last day for stores</th></tr></thead><tbody>${ahead(d.sellAhead.lots)}</tbody></table></div></section>` : ''}
    <section class="card"><header><div><h2>Stop buying what we already have</h2>
      <p>Needed is every open store order plus the whole demand plan to ${nice(d.until)}. Adding both overstates the need on purpose. Stock counts only for the days it can still ship to a store. Goods on the road count in full.</p></div></header>
      <div class="scroll"><table><thead><tr><th>Item</th><th class="r">Good stock</th><th class="r">On the road</th><th class="r">Needed</th><th class="r">Ordered, not shipped</th><th class="r">Could be held back</th><th class="r">At cost</th></tr></thead><tbody>
      ${d.buying.map(b => `<tr><td><b>${esc(b.name)}</b></td><td class="r">${n(b.stock)}</td><td class="r">${n(b.inTransit)}</td><td class="r">${n(b.need)}</td><td class="r">${n(b.onOrder)}</td><td class="r"><b>${n(b.canHold)}</b></td><td class="r">${usd(b.holdCost)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td>${['stock', 'inTransit', 'need', 'onOrder', 'canHold'].map(k => `<td class="r">${n(sum(d.buying, k))}</td>`).join('')}<td class="r">${usd(hold)}</td></tr></tfoot></table></div></section>
    ${d.short.length ? `<section class="card"><header><div><h2>Baskets that wait for a part</h2><p>Each one that ships takes ageing stock with it. These are the trucks to call about.</p></div></header><div class="scroll"><table><thead><tr><th>Basket</th><th class="r">Waiting</th><th>Part that ran out</th><th>On the road</th></tr></thead><tbody>
      ${d.short.map(x => `<tr><td><b>${esc(x.product)}</b></td><td class="r">${n(x.baskets)}</td><td>${Object.entries(x.missing).map(([i, u]) => `${esc(i)}, ${n(u)} needed`).join('; ')}</td><td>${x.trucks.slice(0, 3).map(k => `${n(k.units)} from ${esc(k.supplier)}, ${k.late ? `<span class="late">promised ${nice(k.promised)}, late</span>` : `promised ${nice(k.promised)}`}`).join('<br>') || 'Nothing on the road'}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
}

/* ---------- Warehouse ---------- */
function bars(rows, { max, show }) {
  const bar = (v, kind) => `<div class="track"><i class="fill ${kind}" style="width:calc((100% - 4.8em) * ${(v / max).toFixed(3)})"></i><span class="num small">${show(v)}</span></div>`;
  return `<div class="bars">${rows.map(r => `<div class="row" data-tip="${esc(r.tip)}"><span>${esc(r.label)}</span><div class="pair">${bar(r.value, '')}${r.second === undefined ? '' : bar(r.second, 'two')}</div></div>`).join('')}</div>`;
}

const plot = { W: 900, H: 300, L: 48, R: 14, T: 14, B: 34, low: 30 };
const plotX = (i, count) => plot.L + (plot.W - plot.L - plot.R) * i / Math.max(1, count - 1);
const plotY = v => plot.T + (plot.H - plot.T - plot.B) * (100 - Math.max(plot.low, v)) / (100 - plot.low);
let humidity = [];

function humidityChart(points) {
  if (!points.length) return '<p class="soft">No readings for these days.</p>';
  const { W, H, L, R, low } = plot, x = i => plotX(i, points.length), y = plotY;
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.humidity).toFixed(1)}`).join('');
  const days = points.map((p, i) => [p, i]).filter(([p, i]) => p.observedAt.slice(11, 13) === '00' && i < points.length - 12);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Hourly humidity with the damp line at 85 percent" data-chart="humidity">
    ${[40, 60, 80, 100].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${L - 6}" y="${y(v) + 5}" text-anchor="end">${v}%</text>`).join('')}
    ${days.map(([p, i], k) => `<text class="d${k % 2}" x="${x(i)}" y="${H - 8}">${nice(p.observedAt)}</text>`).join('')}
    <path d="${line}L${x(points.length - 1)} ${y(low)}L${x(0)} ${y(low)}Z" fill="var(--outlet)" opacity=".1"/>
    <line x1="${L}" x2="${W - R}" y1="${y(85)}" y2="${y(85)}" stroke="var(--soft)" stroke-width="1.5" stroke-dasharray="6 4"/><text x="${W - R}" y="${y(85) - 6}" text-anchor="end">damp from 85%</text>
    <path d="${line}" fill="none" stroke="var(--outlet)" stroke-width="2" stroke-linejoin="round"/><circle r="5" fill="var(--outlet)" stroke="var(--card)" stroke-width="2" display="none"/></svg>`;
}

async function renderWarehouse() {
  const w = await api('GET', 'warehouse');
  humidity = w.humidity;
  const asked = Object.fromEntries(w.asRequestedBySupplier.map(r => [r.label, r])), down = (a, b) => b.value - a.value;
  const suppliers = w.onTimeBySupplier.map(r => ({ label: r.label, value: pct(r), second: pct(asked[r.label]), tip: `${r.label}: of ${r.whole} deliveries, ${r.part} by the promised day, ${asked[r.label].part} by the date on our order` })).sort((a, b) => a.value - b.value);
  const revenue = w.revenueByBasket.map(r => ({ label: r.label, value: r.value, tip: `${r.label}: ${usd(r.value, true)}` })).sort(down);
  const old = w.tooOldByItem.map(r => ({ label: r.label, value: pct(r), tip: `${r.label}: ${n(r.part)} of ${n(r.whole)} units` })).sort(down);
  const stores = w.lateByStore.map(r => ({ label: r.label, value: r.value, tip: `${r.label}: ${s(r.value, 'late order')}` })).sort(down);
  const spell = w.spells[0], card = (size, title, text, body) => `<section class="card ${size}"><header><div><h2>${title}</h2><p>${text}</p></div></header><div class="body">${body}</div></section>`;
  const alert = spell ? `<p class="note"><b>Damp air ${spell.startsAt.slice(0, 10) <= w.today ? 'now' : 'from ' + nice(spell.startsAt) + ' ' + spell.startsAt.slice(11, 16)}:</b> ${s(spell.hours, 'hour')} in a row at 85% or more, peak ${Math.round(spell.peakHumidity)}%. Keep the dock doors shut and cover the cookies: ${s(w.cookieLots.lots, 'lot')}, ${s(w.cookieLots.units, 'unit')}. ${spell.issue ? `SCO issue ${esc(spell.issueStatus)}.` : ''}</p>`
    : `<p class="note">${w.humidity.length ? 'No damp spell in the next seven days.' : 'No weather readings for these days yet. SCO asks the weather source every minute until it answers.'}</p>`;
  $('#main').innerHTML = `
    <section class="hero"><div><h1>${pct(w.tooOld).toFixed(1)}% of our stock can no longer ship to a store.</h1>
      <p>The numbers here are SCO Business KPIs over analytics cubes. The same cubes feed the <a href="/csp/sc/_DeepSee.UserPortal.DashboardViewer.zen?DASHBOARD=Last%20Call/Warehouse.dashboard">IRIS BI dashboard</a> (SCO login).</p></div>
      <div class="facts"><div class="fact"><b class="num">${n(w.lateOrders.value)}</b><span>store orders are late: not fully shipped, and the ship day we promised has passed.</span></div>
        <div class="fact"><b class="num">${pct(w.onTime).toFixed(1)}%</b><span>of supplier deliveries came by the day the supplier promised.</span></div>
        <div class="fact"><b class="num">${usd(w.revenue.value)}</b><span>of store orders placed since Nov 20.</span></div></div></section>
    ${alert}
    <div class="grid">
      <div class="stack w6">${card('', 'Which suppliers deliver late', 'Share of deliveries that were on time, worst first.', `<div class="legend"><span style="--c:var(--outlet)"><i class="dot"></i>By the day the supplier promised</span><span style="--c:var(--staff)"><i class="dot"></i>By the date on our purchase order</span></div>${bars(suppliers, { max: 100, show: v => v.toFixed(1) + '%' })}
        <p class="small soft" style="margin-top:12px">On the road and past the promised day: ${w.overdue.map(o => `${esc(o.name)} ${o.shipments}`).join(', ') || 'none'}.</p>`)}
      ${card('', 'Late orders by store', 'Who to call first.', bars(stores, { max: stores[0]?.value || 1, show: v => n(v) }))}
      ${card('', 'Revenue by basket', 'All store orders in the snapshot.', bars(revenue, { max: revenue[0]?.value || 1, show: v => usd(v) }))}</div>
      <div class="stack w6">${card('', 'Humidity outside the warehouse', 'Twelve damp hours in a row open one SCO issue.', humidityChart(w.humidity))}
      ${card('', 'Which lot do I pick next?', 'The oldest lot that may still ship to a store. Scanners can ask the same at <code>/lastcall/api/next-lot/PART007</code>.', `<form class="ask" data-form="nextlot">
        <label>Item<select name="item">${w.items.map(i => `<option value="${esc(i.uid)}"${i.uid === 'PART007' ? ' selected' : ''}>${esc(i.name)}</option>`).join('')}</select></label>
        <label>Units needed (optional)<input name="qty" type="number" min="1" step="1" placeholder="for example 3500"></label><button class="main">Find the lot</button></form><div class="answer" id="answer"></div>`)}
      ${card('', 'Too old for stores, by item', 'Share of units expired or under 21 days.', bars(old, { max: 100, show: v => v.toFixed(0) + '%' }))}</div>
    </div>`;
  await nextLot('PART007', '');
}

async function nextLot(item, qty) {
  const a = await api('GET', `next-lot/${encodeURIComponent(item)}${qty ? `?qty=${encodeURIComponent(qty)}` : ''}`);
  $('#answer').innerHTML = `${a.lot ? `<b class="big">Lot ${esc(a.lot.lotNumber)}</b><p>${esc(a.name)}: ${s(a.lot.units, 'unit')}, expires ${nice(a.lot.expires)}, ${a.lot.daysLeft} days left.</p>` : `<b class="big">${esc(a.message)}</b><p>${esc(a.name)}</p>`}
    ${a.pick?.length ? `<p>Take ${a.pick.map(p => `<b>${n(p.take)}</b> from ${esc(p.lotNumber)}`).join(', then ')}.${a.shortBy ? ` <span class="over">${s(a.shortBy, 'unit')} short.</span>` : ''}</p>` : ''}
    ${a.skipped.length ? `<p class="soft">Skipped: ${a.skipped.map(k => `${esc(k.lotNumber)} (${esc(k.why)}, ${nice(k.expires)})`).join(', ')}.</p>` : ''}`;
}

/* ---------- What SCO holds ---------- */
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
  const tab = location.hash.slice(1);
  state.tab = ['next', 'warehouse'].includes(tab) ? tab : 'lastcall';
  document.querySelectorAll('nav a').forEach(a => (a.hash.slice(1) === state.tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  try {
    state.plan = await api('GET', 'plan');
    $('#day').textContent = nice(state.plan.today);
    if (state.tab === 'lastcall') renderLastCall();
    else if (state.tab === 'next') await renderNext();
    else await renderWarehouse();
  } catch (e) {
    $('#main').innerHTML = `<p class="note">${esc(e.message)}</p>`;
  }
}

async function run(work) {
  if (state.busy) return;
  state.busy = true;
  document.body.style.cursor = 'progress';
  try { await work(); } catch (e) { toast(e.message, { bad: true }); } finally { state.busy = false; document.body.style.cursor = ''; }
}

async function approve(body, text) {
  const done = await api('POST', 'decisions', body);
  state.editing = null;
  await load();
  toast(text(done), { undo: done.map(d => d.decision) });
}

function edit(uid) {
  const lot = state.plan.lots.find(l => l.lot === uid), y = scrollY;
  state.editing = state.editing === uid ? null : uid;
  state.split = {};
  for (const l of lot.lines) state.split[l.channel] = (state.split[l.channel] || 0) + l.units;
  renderLastCall();
  scrollTo(0, y);
  $('.edit input')?.focus({ preventScroll: true });
}

const acts = {
  approve: b => run(() => approve({ lots: [b.dataset.lot] }, d => `Approved. ${d[0].summary}.${d[0].issue ? ' SCO issue closed.' : ''}`)),
  approveall: b => run(() => approve({ lots: groupsOf(state.plan).find(g => g[0] === b.dataset.group)[1].map(l => l.lot) },
    d => `${s(d.length, 'lot')} approved, ${back(sum(d, 'cash'))}. ${s(d.filter(x => x.issue).length, 'SCO issue')} closed.`)),
  undo: b => run(async () => {
    const ids = b.dataset.ids.split(',');
    await api('POST', 'decisions/undo', { decisions: ids });
    await load();
    toast(ids.length > 1 ? `${ids.length} decisions undone. Their SCO issues are open again.` : 'Undone. The SCO issue is open again.');
  }),
  edit: b => edit(b.dataset.lot),
  fold: b => {
    const key = b.dataset.group, close = b.dataset.open === 'true', y = scrollY;
    state[close ? 'folded' : 'unfolded'].add(key);
    state[close ? 'unfolded' : 'folded'].delete(key);
    if (close) state.editing = null;
    renderLastCall();
    scrollTo(0, y);
    $(`[data-act=fold][data-group="${key}"]`)?.focus({ preventScroll: true });
  },
  canceledit: () => { state.editing = null; renderLastCall(); },
  allhere: b => {
    state.split = { [b.dataset.channel]: state.plan.lots.find(l => l.lot === state.editing).units };
    document.querySelectorAll('[data-put]').forEach(i => { i.value = state.split[i.dataset.put] || 0; });
    tally();
  },
  savesplit: b => run(() => approve({ lot: b.dataset.lot, split: Object.fromEntries(Object.entries(state.split).filter(([, u]) => Number(u) > 0).map(([c, u]) => [c, Number(u)])) },
    d => `Your split is saved. ${d[0].summary}. SCO issue closed.`)),
  gone: b => run(async () => { await api('POST', 'decisions/gone', { decision: b.dataset.id, gone: b.checked }); await load(); }),
  sco: b => run(() => showSco(b.dataset.lot)),
  closedialog: () => $('#dialog').close(),
  print: () => printSheet(),
  copy: async b => {
    const m = state.plan.messages[b.dataset.i];
    try { await navigator.clipboard.writeText(m.text); } catch {  // no clipboard outside localhost and https
      const box = Object.assign(document.createElement('textarea'), { value: m.text });
      document.body.append(box); box.select(); document.execCommand('copy'); box.remove();
    }
    toast(`Copied: ${m.title.toLowerCase()}, ${s(m.lots, 'lot')}.`);
  },
  sheet: () => { const y = scrollY; state.sheetAll = !state.sheetAll; renderLastCall(); scrollTo(0, y); },
  resetprices: () => run(async () => { await api('POST', 'channels/reset', {}); await load(); toast('The start values are back.'); }),
  startover: () => run(async () => { await api('POST', 'reset', {}); state.editing = null; await load(); toast('Back to Fri Dec 11: no decisions, start values.'); }),
  goto: b => run(async () => { await api('PUT', 'today', { today: b.dataset.day }); state.editing = null; await load(); scrollTo(0, 0); }),
  day: b => run(async () => { await api('PUT', 'today', { today: plus(state.plan.today, Number(b.dataset.step)) }); state.editing = null; await load(); })
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b && b.type !== 'checkbox') acts[b.dataset.act]?.(b);
});
document.addEventListener('change', e => { if (e.target.dataset.act === 'gone') acts.gone(e.target); });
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
      await load();
      toast('Planned again with your prices.');
    });
  }
});

const tip = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'tip' }));
document.addEventListener('pointermove', e => {
  let text = e.target.closest?.('[data-tip]')?.dataset.tip;
  const chart = e.target.closest?.('[data-chart=humidity]');
  if (chart && humidity.length) {
    const r = chart.getBoundingClientRect(), at = (e.clientX - r.left) / r.width * plot.W;
    const i = Math.min(humidity.length - 1, Math.max(0, Math.round((at - plot.L) / (plot.W - plot.L - plot.R) * (humidity.length - 1)))), p = humidity[i], dot = chart.querySelector('circle');
    text = `${nice(p.observedAt)} ${p.observedAt.slice(11, 16)}: ${Math.round(p.humidity)}%`;
    dot.setAttribute('cx', plotX(i, humidity.length));
    dot.setAttribute('cy', plotY(p.humidity));
    dot.setAttribute('display', 'inline');
  }
  tip.style.display = text ? 'block' : 'none';
  if (text) {
    tip.textContent = text;
    tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, e.clientX + 14) + 'px';
    tip.style.top = e.clientY + 16 + 'px';
  }
});
addEventListener('hashchange', () => { scrollTo(0, 0); load(); });
load();
