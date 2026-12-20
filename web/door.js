'use strict';
/* The page of the grocer, the food bank or a supplier. The key after the # says who they are; it is the only thing they need. */
const $ = (s, root = document) => root.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = v => Math.round(v).toLocaleString('en-US');
const usd = (v, cents) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
const nice = iso => new Date(iso.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).replace(',', '');
const s = (count, word) => `${n(count)} ${word}${count === 1 ? '' : 's'}`;
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
const key = () => encodeURIComponent(location.hash.slice(1)), take = {};
const id = l => `${l.decision}.${l.line}`;
let door = null, busy = false, toastTimer;

function toast(text, bad) {
  const t = $('#toast');
  t.className = 'on' + (bad ? ' bad' : '');
  t.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, 8000);
}

async function api(method, body) {
  const reply = await fetch('api/doors/' + key(), { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  let data = null;
  try { data = await reply.json(); } catch { /* handled below */ }
  if (!reply.ok || !data) throw new Error(data?.error || 'The warehouse did not answer. Try again in a minute.');
  return data;
}

const open = () => door.lines.filter(l => !l.agreed && !l.late && !l.gone);

function row(l) {
  const k = esc(id(l));
  return `<li><div class="what"><b>${esc(l.name)}</b><span class="soft num">${n(l.units)} units${l.each === null ? '' : `, ${usd(l.each, true)} each`}</span><span class="soft">${door.channel === 'supplier' ? `delivery ${nice(l.by)}, order` : `date on the pack ${nice(l.expires)}, lot`} ${esc(l.lotNumber)}</span></div>
    <div class="put"><button type="button" data-set="0" data-id="${k}" aria-label="None of ${esc(l.name)}, lot ${esc(l.lotNumber)}">None</button>
      <input type="number" inputmode="numeric" min="0" max="${l.units}" step="1" placeholder="units" value="${take[id(l)] ?? ''}" data-take="${k}" aria-label="Units of ${esc(l.name)} you take, lot ${esc(l.lotNumber)}">
      <button type="button" data-set="${l.units}" data-id="${k}" aria-label="All ${n(l.units)} of ${esc(l.name)}, lot ${esc(l.lotNumber)}">All</button></div></li>`;
}

function total() {
  const mine = open().filter(l => take[id(l)] !== undefined), units = sum(mine, l => take[id(l)]), bad = mine.some(l => !(Number.isInteger(take[id(l)]) && take[id(l)] >= 0 && take[id(l)] <= l.units));
  $('#sum').innerHTML = bad ? '<b class="over">One number is larger than what we have.</b>'
    : mine.length ? `<b class="num">${n(units)} units</b>${door.channel !== 'foodbank' ? ` for <b class="num">${usd(sum(mine, l => take[id(l)] * l.each), true)}</b>` : ''}<span class="soft">${s(mine.length, 'line')} of ${n(open().length)} answered</span>`
      : '<span class="soft">Pick All, None, or type a number. Lines you leave empty stay open.</span>';
  $('#send').disabled = bad || !mine.length;
}

function render() {
  $('#today').textContent = nice(door.today);
  const lines = open(), yes = door.lines.filter(l => l.agreed), late = door.lines.filter(l => l.late && !l.gone), grocer = door.channel === 'outlet', maker = door.channel === 'supplier';
  const when = [...new Set(lines.filter(l => !l.askFirst).map(l => l.by))].sort();
  const part = (list, title, text) => {
    if (!list.length) return '';
    if (maker) return `<section class="block"><h2>${title}</h2><p class="soft">${text}</p><ul class="offer">${list.map(row).join('')}</ul></section>`;
    const days = [...new Set(list.map(l => l.by))];
    return `<section class="block"><h2>${title}</h2><p class="soft">${text}</p>${days.map(d => `${list[0].askFirst ? '' : `<h3>${grocer ? 'Our truck brings it by' : 'Pickup on'} ${nice(d)}</h3>`}<ul class="offer">${list.filter(l => l.by === d).map(row).join('')}</ul>`).join('')}</section>`;
  };
  $('#main').innerHTML = `<div class="say"><section class="claim"><p class="eyebrow">For ${maker ? esc(door.name) : 'the ' + esc(door.name.toLowerCase())}</p>
      <h1>${lines.length ? `<span class="big num">${n(sum(lines, l => l.units))}</span><span class="l2">${maker ? 'units we ordered too many' : 'units, yours if you want them'}</span>` : `<span class="l2">${yes.length ? 'Thank you. Nothing else is waiting for you.' : 'Nothing is waiting for you today.'}</span>`}</h1>
      ${lines.length ? `<p class="l3">${maker ? 'You have not shipped them yet. How many can you hold back? Our purchase orders change when you answer, not before.' : `${grocer ? 'Sealed holiday snacks, too close to their date for our stores, not for yours.' : 'Sealed snacks, free of charge.'} Say how many you take. The warehouse sees your answer at once.`}</p>
      <div class="go1"><button type="button" class="main" data-all>${maker ? 'Hold back everything' : 'Take everything'}</button><button type="button" data-none>${maker ? 'Too late for all of it' : 'Nothing this time'}</button></div>` : ''}</section>
    ${lines.length ? `<ul class="facts side"><li><b>${maker ? 'Delivery was planned' : grocer ? 'Our truck comes' : 'Pickup'}</b> ${when.length ? `${nice(when[0])}${when.length > 1 ? ` to ${nice(when.at(-1))}` : ''}` : 'as soon as you say yes'}</li><li><b>${maker ? 'Ordered by' : 'The stock is at'}</b> ${esc(door.place)}</li><li><b>If you say no</b> ${maker ? 'The order stays as it is.' : grocer ? 'We ask the food bank.' : 'We bin it. Nothing more is asked of you.'}</li></ul>` : ''}</div>
    ${part(lines.filter(l => !l.askFirst), maker ? 'The order lines' : grocer ? 'The offer' : 'To pick up', maker ? 'Latest deliveries first: we can do without those most easily.' : 'One line is one lot, with one date on the pack.')}
    ${part(lines.filter(l => l.askFirst), 'Past the date, or close to it', 'Do you still take any of these? We bin what you cannot use.')}
    ${yes.length ? `<section class="block"><h2 class="safeText">You ${maker ? 'hold back' : 'said yes to'} ${n(sum(yes, l => l.units))} units</h2><ul class="offer done">${yes.map(l => `<li><div class="what"><b>${esc(l.name)}</b><span class="soft num">${n(l.units)} units${l.each === null ? '' : `, ${usd(l.each * l.units, true)}`}, ${maker ? `order ${esc(l.lotNumber)}` : `${grocer ? 'we bring it by' : 'pickup on'} ${nice(l.by)}`}</span></div></li>`).join('')}</ul></section>` : ''}
    ${late.length ? `<section class="block"><h2>Too late to answer here</h2><p class="soft">The day for ${s(late.length, 'line')} has passed. Please call the warehouse.</p></section>` : ''}
    ${lines.length ? '<div class="sendbar"><p id="sum" aria-live="polite"></p><button type="button" class="main" id="send">Send the answer</button></div>' : ''}`;
  if (lines.length) total();
}

function setAll(f) {
  for (const l of open()) take[id(l)] = f(l);
  document.querySelectorAll('[data-take]').forEach(i => { i.value = take[i.dataset.take]; });
  total();
}

async function load() {
  try { door = await api('GET'); render(); } catch (e) { $('#main').innerHTML = `<p class="alert" style="margin:40px var(--pad)">${esc(e.message)}</p>`; }
}

async function send() {
  if (busy) return;
  busy = true;
  $('#send').disabled = true;
  try {
    const said = await api('POST', { answers: open().filter(l => take[id(l)] !== undefined).map(l => ({ decision: l.decision, line: l.line, asked: l.units, units: take[id(l)] })) });
    for (const k of Object.keys(take)) delete take[k];
    await load();
    scrollTo(0, 0);
    toast(said.accepted ? `Thank you. You ${door.channel === 'supplier' ? 'hold back' : 'take'} ${n(said.accepted)} of ${n(said.asked)} units.` : 'Thank you for telling us.');
  } catch (e) { toast(e.message, true); if ($('#send')) total(); } finally { busy = false; }
}

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'send') send();
  else if ('all' in b.dataset) setAll(l => l.units);
  else if ('none' in b.dataset) setAll(() => 0);
  else if (b.dataset.id) { take[b.dataset.id] = Number(b.dataset.set); $(`[data-take="${CSS.escape(b.dataset.id)}"]`).value = b.dataset.set; total(); }
});
document.addEventListener('input', e => {
  const k = e.target.dataset.take;
  if (!k) return;
  if (e.target.value === '') delete take[k]; else take[k] = Number(e.target.value);
  total();
});
addEventListener('hashchange', load);
load();
