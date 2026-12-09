import { S, init, put, del, restore, saveSettings, status, snapshot, uid } from './db.js';
import * as C from './calc.js';
import * as ST from './stats.js';
import * as EX from './export.js';
import * as OCR from './ocr.js';
import { $, esc, toast, openSheet, closeSheet, formSheet, infoSheet, kpi, bars, sheetOpen } from './ui.js';
const { money, num, dur, n, has } = C;

let tab = 'home';
const ui = { sort: 'date', stat: 'overview', range: '30', plat: '', veh: '', hist: 'all', histN: 40, exYear: String(new Date().getFullYear()), share: true };
let installEvt = null;

// ---------- helpers ----------
const veh = id => S.vehicles.find(v => v.id === id);
const vehOpts = () => S.vehicles.map(v => [v.id, v.name]);
const activeShift = () => S.shifts.find(s => s.active);
const activeOrder = () => S.orders.find(o => o.status === 'active');
const pill = p => `<span class="pill ${p}">${esc(C.PLATFORMS[p] || p)}</span>`;
const fmtDay = d => C.parseYmd(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const fmtTime = ts => (ts ? new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '');
const bump = async (v, odo) => { if (v && has(odo) && odo > n(v.odometer)) { v.odometer = +odo; await put('vehicles', v); } };
const netCls = x => (x < 0 ? 'bad' : 'good');
const hr = v => (v == null ? '–' : money(v) + '/hr');

// ---------- shell ----------
const TABS = [['home', '🚗', 'Today'], ['history', '📋', 'History'], ['stats', '📊', 'Stats'], ['vehicles', '⛽', 'Vehicles'], ['more', '⚙️', 'More']];
function render() {
  C.syncPlatforms();
  const b = $('#banner'); b.hidden = !status.memoryOnly;
  if (status.memoryOnly) b.textContent = 'Preview mode: this page cannot save data. Install the app to keep your entries.';
  $('#nav').innerHTML = TABS.map(([k, i, l]) => `<button data-act="tab" data-k="${k}" class="${tab === k ? 'on' : ''}"><b>${i}</b>${l}</button>`).join('');
  $('#main').innerHTML = { home: viewHome, history: viewHistory, stats: viewStats, vehicles: viewVehicles, more: viewMore }[tab]();
  tick();
}
function tick() {
  document.querySelectorAll('[data-since]').forEach(el => {
    const s = Math.max(0, Math.floor((Date.now() - +el.dataset.since) / 1000)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
    el.textContent = (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + ':' + String(ss).padStart(2, '0');
  });
}
setInterval(tick, 1000);

// ---------- HOME ----------
function viewHome() { const s = activeShift(); return s ? homeActive(s) : homeIdle(); }

function homeIdle() {
  const v = veh(S.settings.activeVehicle); const D = C.derive(); const today = C.ymd(Date.now());
  const t = ST.totals(D.shifts.filter(m => m.date === today));
  const lb = S.settings.lastBackup;
  return `<h1>Today</h1>
  <div class="card"><label class="f">Vehicle<select data-change="setVeh">${vehOpts().map(([k, l]) => `<option value="${k}" ${k === v.id ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <div class="muted small" style="margin-top:8px">Odometer ${v.odometer ? num(v.odometer, 0) : '<span class="warn">not set</span>'} · Cost per mile ${v.cpm ? money(v.cpm) : '<span class="warn">not set</span>'}</div></div>
  <div class="grid2" style="margin:12px 0"><button class="primary big" data-act="start" data-p="spark">Spark</button><button class="primary big" data-act="start" data-p="amazon">Amazon block</button></div>
  <div class="grid2"><button data-act="start" data-p="uber">Uber Eats</button><button data-act="start" data-p="dd">DoorDash</button></div>
  ${(S.settings.customPlatforms || []).length ? `<div class="grid2" style="margin-top:10px">${S.settings.customPlatforms.map(p => `<button data-act="start" data-p="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>` : ''}
  <div class="grid2" style="margin-top:10px"><button class="ghost" data-act="schedule">+ Schedule a shift</button><button class="ghost" data-act="past">Add past shift</button></div>
  ${todayHtml(D)}
  ${upcomingHtml()}
  <p class="muted small" style="margin-top:24px">Last backup: ${lb ? new Date(lb).toLocaleDateString() : 'never'}</p>`;
}

// ---- goals: day goal (explicit, else sum of the day's shift goals); week goal stored per week
const mondayOf = ymd => { const d = C.parseYmd(ymd); const k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return C.ymd(d.getTime()); };
const weekEnd = wk => { const d = C.parseYmd(wk); d.setDate(d.getDate() + 6); return C.ymd(d.getTime()); };
const weekGoal = wk => { const s = S.settings; if (s.weekGoals && has(s.weekGoals[wk])) return +s.weekGoals[wk]; const h = (s.weekGoalHist || []).filter(x => x.from <= wk).sort((p, q) => (p.from < q.from ? -1 : 1)); return h.length ? +h[h.length - 1].amt : null; };
const dayGoal = day => { const s = S.settings; if (s.dayGoals && has(s.dayGoals[day])) return +s.dayGoals[day]; const g = C.sum(S.shifts.filter(x => x.date === day && x.status !== 'missed' && x.status !== 'cancel_me'), x => n(x.goal)); return g || null; };
function progress(label, earned, goal) {
  const pct = goal ? Math.min(100, Math.round(earned / goal * 100)) : 0;
  return `<div style="margin:8px 0"><div class="row between small"><span>${label}</span><span>${money(earned)}${goal ? ` of ${money(goal)}` : ' <span class="muted">· no goal set</span>'}</span></div>${goal ? `<div style="height:8px;border-radius:6px;background:var(--card2,#1e2f33);overflow:hidden"><div style="width:${pct}%;height:100%;background:var(--accent,#3ecfb5)"></div></div>` : ''}</div>`;
}
function todayHtml(D) {
  const today = C.ymd(Date.now()), wk = mondayOf(today);
  const dayRows = D.shifts.filter(m => m.date === today && m.status !== 'scheduled'); const t = ST.totals(dayRows);
  const wkEarn = C.sum(D.shifts.filter(m => m.status !== 'scheduled' && m.date >= wk && m.date <= weekEnd(wk)), m => m.pay);
  return `<h2>Today</h2><div class="card" data-act="goals" style="cursor:pointer">
    ${t.n ? `<div class="grid3">${kpi('Gross', money(t.pay))}${kpi('Net', money(t.net), netCls(t.net))}${kpi('Hours', num(t.hours))}</div>` : '<div class="muted small">Nothing worked yet today.</div>'}
    ${progress('Today', t.pay, dayGoal(today))}${progress('This week', wkEarn, weekGoal(wk))}<div class="muted small">Tap to set goals</div></div>`;
}
function goalsSheet() {
  const today = C.ymd(Date.now()), wk = mondayOf(today); const s = S.settings;
  formSheet({ title: 'Goals', vals: { dayGoal: has(s.dayGoals?.[today]) ? s.dayGoals[today] : '', weekGoal: weekGoal(wk), applyWeek: 'later' },
    note: 'Today\'s goal left blank = the total of the goals on today\'s shifts. Past weeks keep the goal they had.',
    fields: [{ k: 'dayGoal', label: 'Goal for today', t: 'number' }, { k: 'weekGoal', label: 'Weekly goal', t: 'number', hint: '(week starts Monday)' },
      { k: 'applyWeek', label: 'Apply weekly goal to', t: 'select', opts: [['later', 'This week and later weeks'], ['this', 'This week only']] }],
    onSave: async o => {
      s.dayGoals = s.dayGoals || {}; if (has(o.dayGoal)) s.dayGoals[today] = +o.dayGoal; else delete s.dayGoals[today];
      if (has(o.weekGoal)) {
        if (o.applyWeek === 'this') { s.weekGoals = s.weekGoals || {}; s.weekGoals[wk] = +o.weekGoal; }
        else { s.weekGoalHist = (s.weekGoalHist || []).filter(x => x.from !== wk); s.weekGoalHist.push({ from: wk, amt: +o.weekGoal }); if (s.weekGoals) delete s.weekGoals[wk]; }
      }
      await saveSettings();
    }, after: render });
}
function upcomingHtml() {
  const up = S.shifts.filter(s => s.status === 'scheduled').sort((a, b) => a.startTs - b.startTs);
  if (!up.length) return '';
  const now = Date.now();
  return `<h2>Upcoming</h2><div class="card list">${up.map(s => {
    const over = now > s.startTs + Math.max(n(s.schedHrs), 1) * 36e5;
    return `<div class="item"><div class="main" data-act="schedEdit" data-id="${s.id}"><div class="t">${fmtDay(C.ymd(s.startTs))} · ${fmtTime(s.startTs)} ${pill(s.platform)}${over ? ' <span class="pill warnp">what happened?</span>' : ''}</div>
      <div class="s">${s.station ? esc(s.station) + ' · ' : ''}${s.schedHrs ? s.schedHrs + ' hr' : ''}${s.expectedPay ? ' · ' + money(s.expectedPay) : ''}${s.goal ? ' · goal ' + money(s.goal) : ''}${veh(s.vehicleId) ? ' · ' + esc(veh(s.vehicleId).name) : ''}</div></div>
      ${over ? `<button class="sm" data-act="schedResolve" data-id="${s.id}">Update</button>` : `<button class="primary sm" data-act="schedStart" data-id="${s.id}">Start</button><button class="ghost sm" data-act="schedResolve" data-id="${s.id}">Missed</button>`}</div>`;
  }).join('')}</div>`;
}

const fmtClock = ms => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + ':' + String(s % 60).padStart(2, '0'); };
function homeActive(s) {
  const D = C.derive(); const m = D.shifts.find(x => x.s.id === s.id); const v = veh(s.vehicleId); const o = activeOrder();
  const spark = s.platform === 'spark'; const paused = !!s.pauseTs;
  let body = '';
  if (spark) {
    body = (o && o.shiftId === s.id ? orderPanel(o) : paused ? '<div class="card muted small">Paused. Resume to log more trips.</div>' : `<button class="primary big" data-act="newOrder" style="margin:12px 0">+ New trip</button>`)
      + (m.orders.filter(x => x.status !== 'active').length ? `<h2>This shift</h2><div class="list card">${m.orders.filter(x => x.status !== 'active').map(x => orderItem(x, D)).join('')}</div>` : '');
  } else {
    const loading = s.loadStartTs && !s.loadEndTs;
    body = `<div class="card muted small">${s.station ? `Station ${esc(s.station)} · ` : ''}${s.schedHrs ? `${s.schedHrs} hr block · ` : ''}${s.expectedPay ? `Expected ${money(s.expectedPay)}` : 'Enter pay when you finish.'}</div>`
      + (s.platform === 'amazon' && !paused ? `<div class="card">${loading ? `<div class="muted small" style="text-align:center">Loading packages</div><div class="timer" data-since="${s.loadStartTs}">0:00</div><button class="primary big" data-act="loadDone">Done loading — start delivering</button>`
        : s.loadEndTs ? `<div class="muted small">Loaded in ${num(s.loadMin, 0)} min</div>` : `<button class="ghost" style="width:100%" data-act="loadStart">Start loading at the station</button>`}</div>` : '');
  }
  const today = C.ymd(Date.now()); const t = ST.totals(D.shifts.filter(x => x.date === today && x.status !== 'scheduled'));
  const elapsed = (paused ? s.pauseTs : Date.now()) - s.startTs - n(s.pausedMs);
  return `<h1>${pill(s.platform)} ${esc(v?.name || '')}</h1>
  <div class="card"><div class="muted small">Started ${fmtTime(s.startTs)}${n(s.pausedMs) || paused ? ` · paused ${num((n(s.pausedMs) + (paused ? Date.now() - s.pauseTs : 0)) / 6e4, 0)} min` : ''}</div>
    ${paused ? `<div class="timer">${fmtClock(elapsed)}</div><div class="warn small" style="text-align:center">Clock paused</div>` : `<div class="timer" data-since="${s.startTs + n(s.pausedMs)}">0:00</div>`}
    <div class="grid3">${kpi('Earned', money(m.pay))}${kpi(spark ? 'Trips' : 'Start odo', spark ? m.orders.length : num(s.startOdo || 0, 0))}${kpi('Est. miles', num(m.miles, 0))}</div>
    <div class="row" style="margin-top:10px"><button class="${paused ? 'primary' : 'ghost'} grow" data-act="${paused ? 'resume' : 'pause'}">${paused ? 'Resume shift' : 'Pause'}</button></div></div>
  <div class="card" data-act="goals" style="cursor:pointer">${progress('Today, all shifts', t.pay, dayGoal(today))}${s.goal ? `<div class="muted small">This shift's goal ${money(s.goal)} · earned ${money(m.pay)}</div>` : ''}</div>
  ${body}
  <div class="grid2" style="margin-top:14px"><button class="primary" data-act="endShift">End shift</button><button class="danger" data-act="discardShift">Discard</button></div>`;
}

function orderItem(x, D) {
  const r = D.orders.find(q => q.o.id === x.id); const p = D.pById[x.placeId];
  return `<div class="item" data-act="orderEdit" data-id="${x.id}"><div class="main"><div class="t">${esc(p?.label || 'Unknown store')} ${x.status === 'cancelled' ? '<span class="pill badp">cancelled</span>' : ''}</div>
    <div class="s">${esc(C.ORDER_TYPES[x.type] || x.type)}${has(x.items) ? ` · ${x.items} items` : ''}${has(x.stops) ? ` · ${x.stops} stops` : ''} · ${dur(r?.minutes)}${(() => { const tt = C.orderTimes(x); return (tt.shop != null ? ` · store ${dur(tt.shop)}` : '') + (tt.unload != null ? ` · unload ${dur(tt.unload)}` : ''); })()}${r ? ` · ${r.exact ? '' : '~'}${num(r.miles, 1)} mi` : ''}</div></div>
    <div class="right"><div class="t">${money(C.orderPay(x))}</div><div class="s ${r ? netCls(r.net) : ''}">net ${money(r?.net || 0)}</div></div></div>`;
}

function orderPanel(o) {
  const ph = o.phase || 'toStore'; const p = S.places.find(q => q.id === o.placeId);
  const since = ph === 'toStore' ? o.arriveTs : ph === 'shop' ? o.shopStartTs : ph === 'drive' ? o.shopEndTs : o.arriveCustTs;
  const lbl = { toStore: 'Driving to store', shop: o.type === 'pickup' ? 'Waiting for / loading the order' : o.type === 'return' ? 'At store (return)' : 'Shopping and loading', drive: 'Delivering', unload: 'Unloading at the customer' }[ph];
  const next = { toStore: 'Arrived at store', shop: o.type === 'pickup' ? 'Loaded — start driving' : 'Loaded — start driving', drive: 'Arrived at customer', unload: 'Unloaded — finish' }[ph];
  const step = i => ['toStore', 'shop', 'drive', 'unload'].indexOf(ph) >= i ? 'on' : '';
  return `<div class="card"><div class="row between"><div><div class="t" style="font-weight:650">${esc(p?.label || 'Unknown store')}</div>
    <div class="muted small">${esc(C.ORDER_TYPES[o.type])}${has(o.items) ? ` · ${o.items} items` : ''}${has(o.stops) ? ` · ${o.stops} stops` : ''}${o.tripNo ? ` · #${esc(o.tripNo)}` : ''}</div></div>
    <div class="right"><div style="font-weight:650">${money(C.orderPay(o))}</div><div class="muted small">${has(o.estMins) ? 'Spark est ' + o.estMins + 'm' : ''}</div></div></div>
    <div class="steps"><i class="${step(0)}"></i><i class="${step(1)}"></i><i class="${step(2)}"></i><i class="${step(3)}"></i></div>
    <div class="muted small" style="text-align:center">${lbl}</div><div class="timer" data-since="${since}">0:00</div>
    <button class="primary big" data-act="orderNext">${next}</button>
    <div class="row" style="margin-top:10px"><button class="${o.idleSince ? 'primary' : 'ghost'} grow sm" data-act="idle">${o.idleSince ? 'Engine running: <span data-since="' + o.idleSince + '">0:00</span> (tap to stop)' : 'Engine running while parked?'}</button></div>
    <div class="row" style="margin-top:8px">${ph === 'toStore' ? '<button class="ghost sm" data-act="orderSkip">Skip store stop</button>' : ''}<button class="ghost sm" data-act="orderEditActive">Edit</button><span class="grow"></span><button class="danger sm" data-act="orderCancel">Cancel trip</button></div></div>`;
}

// ---- starting / ending shifts
function startSheet(p, ex) {
  const v = veh(ex ? ex.vehicleId : S.settings.activeVehicle) || veh(S.settings.activeVehicle);
  const fields = [
    { k: 'vehicleId', label: 'Vehicle', t: 'select', opts: vehOpts() },
    { k: 'startOdo', label: 'Start odometer', t: 'number', hint: '(from the dash)' },
    { k: 'startGal', label: 'Gallons in tank now (computer)', t: 'number', hint: '(so you do not have to remember at the end)' },
    { k: 'startTs', label: 'Start time', t: 'dt' },
    { k: 'goal', label: 'Goal for this shift', t: 'number', hint: '(optional)' },
  ];
  if (p === 'amazon') fields.push({ k: 'station', label: 'Station / warehouse', t: 'list', opts: S.settings.stations }, { k: 'schedHrs', label: 'Block hours', t: 'number' }, { k: 'expectedPay', label: 'Block pay', t: 'number' });
  formSheet({ title: `Start ${C.PLATFORMS[p]}`, saveLabel: 'Start', fields, vals: { vehicleId: v.id, startOdo: v.odometer, startGal: ex?.startGal, goal: ex?.goal, startTs: Date.now(), schedHrs: ex ? ex.schedHrs : (p === 'amazon' ? 4 : null), station: ex?.station, expectedPay: ex?.expectedPay },
    onSave: async o => {
      const vv = veh(o.vehicleId); S.settings.activeVehicle = vv.id; await saveSettings();
      const rec = { platform: p, vehicleId: vv.id, startTs: o.startTs || Date.now(), date: C.ymd(o.startTs || Date.now()), startOdo: o.startOdo, status: 'completed', active: true, station: o.station || '', schedHrs: o.schedHrs, expectedPay: o.expectedPay, startGal: o.startGal, goal: o.goal };
      await put('shifts', ex ? Object.assign(ex, rec, { schedTs: ex.startTs }) : rec);
    }, after: render });
}

function endSheet(s) {
  const p = s.platform; const fields = [{ k: 'endOdo', label: 'End odometer', t: 'number' }, { k: 'endTs', label: 'End time', t: 'dt' }];
  if (p === 'amazon') fields.push({ k: 'pay', label: 'Block pay', t: 'number' }, { k: 'tips', label: 'Tips / extra', t: 'number' }, { k: 'stops', label: 'Stops', t: 'number' }, { k: 'packages', label: 'Packages', t: 'number' }, { k: 'zone', label: 'Area / city', t: 'list', opts: S.settings.zones });
  if (p === 'uber' || p === 'dd') fields.push({ k: 'pay', label: 'Fares', t: 'number' }, { k: 'tips', label: 'Tips', t: 'number' }, { k: 'promo', label: 'Promotions', t: 'number' }, { k: 'ordersCount', label: 'Orders', t: 'number' });
  fields.push({ sep: 'Optional' }, { k: 'deadheadMiles', label: 'Deadhead miles included', t: 'number', hint: '(tracked miles after the last stop, driving back to town)' }, { k: 'idleHrs', label: 'Idle hours (engine running, parked)', t: 'number' }, { k: 'startGal', label: 'Gallons at start (computer)', t: 'number' }, { k: 'endGal', label: 'Gallons at end (computer)', t: 'number' }, { k: 'notes', label: 'Notes', t: 'area', rows: 2 });
  formSheet({ title: 'End shift', saveLabel: 'Finish', fields, vals: { endTs: Date.now(), pay: s.expectedPay, idleHrs: s.idleHrs, startGal: s.startGal, endGal: s.endGal },
    onSave: async o => {
      if (has(o.endOdo) && has(s.startOdo) && o.endOdo < s.startOdo) throw new Error('End odometer is lower than start');
      const open = activeOrder(); if (open && open.shiftId === s.id) { open.status = 'cancelled'; open.doneTs = Date.now(); await put('orders', open); }
      if (s.pauseTs) { s.pausedMs = n(s.pausedMs) + ((o.endTs || Date.now()) - s.pauseTs); s.pauseTs = null; }
      Object.assign(s, o, { active: false, endTs: o.endTs || Date.now() }); await put('shifts', s); await bump(veh(s.vehicleId), o.endOdo);
    }, after: () => { toast('Shift saved'); render(); } });
}

// ---- Spark trips
function orderFields(edit) {
  const places = [...S.places].sort((a, b) => (b.uses || 0) - (a.uses || 0));
  const f = [
    { k: 'type', label: 'Type', t: 'select', opts: Object.entries(C.ORDER_TYPES) },
    { k: 'placeId', label: 'Store', t: 'select', opts: [['', '— choose —'], ...places.map(p => [p.id, `${p.label}${p.zone ? ' · ' + p.zone : ''}`])] },
    { k: 'newStore', label: 'Or new store', t: 'text', ph: 'e.g. Walmart #5132', hint: '(name and number)' },
    { k: 'newZone', label: 'Zone for new store', t: 'list', opts: S.settings.zones },
    { sep: 'From the Spark offer' },
    { k: 'items', label: 'Items', t: 'number' }, { k: 'stops', label: 'Stops', t: 'number' },
    { k: 'base', label: 'Base pay', t: 'number' }, { k: 'promo', label: 'Promotion (incentive + multiplier + boost)', t: 'number' }, { k: 'tipEst', label: 'Estimated tip', t: 'number' },
    { k: 'estMiles', label: 'Offer miles', t: 'number' }, { k: 'estMins', label: 'Spark time estimate (min)', t: 'number' }, { k: 'tripNo', label: 'Trip #', t: 'text' },
    { k: 'arriveTs', label: 'Trip started', t: 'dt' },
  ];
  if (edit) f.push({ sep: 'After the trip' }, { k: 'tipFinal', label: 'Final tip', t: 'number', hint: '(blank = use estimate)' }, { k: 'status', label: 'Status', t: 'select', opts: [['completed', 'Completed'], ['cancelled', 'Cancelled'], ['active', 'In progress']] },
    { k: 'shopStartTs', label: 'Arrived at store', t: 'dt' }, { k: 'shopEndTs', label: 'Left store', t: 'dt' }, { k: 'doneTs', label: 'Delivered', t: 'dt' },
    { k: 'idleMin', label: 'Idle minutes (engine running, parked)', t: 'number' }, { k: 'endOdo', label: 'Odometer at delivery', t: 'number', hint: '(exact run miles)' }, { k: 'miles', label: 'Miles override', t: 'number', hint: '(blank = from odometer or offer)' }, { k: 'notes', label: 'Notes', t: 'area', rows: 2 });
  return f;
}
async function resolvePlace(o) {
  if (/#\s*$/.test(o.newStore || '')) o.newStore = '';
  if (o.newStore) {
    let p = S.places.find(q => q.label.toLowerCase() === o.newStore.toLowerCase());
    if (!p) p = await put('places', { label: o.newStore, zone: o.newZone || '', uses: 0 });
    else if (o.newZone && !p.zone) { p.zone = o.newZone; await put('places', p); }
    if (o.newZone && !S.settings.zones.includes(o.newZone)) { S.settings.zones.push(o.newZone); await saveSettings(); }
    o.placeId = p.id;
  }
  delete o.newStore; delete o.newZone;
  const p = S.places.find(q => q.id === o.placeId); if (p) { p.uses = (p.uses || 0) + 1; await put('places', p); }
  return o;
}
function newOrderSheet() {
  const s = activeShift(); const last = S.settings.lastOrder || {};
  formSheet({ title: 'New Spark trip', saveLabel: 'Start trip', fields: orderFields(false), top: `<button type="button" id="ocrBtn" class="ghost" style="width:100%;margin-top:6px">📷 Fill from a Spark offer screenshot</button><input type="file" id="ocrFile" accept="image/*" hidden><div id="ocrMsg" class="muted small" style="margin-top:6px"></div>`, mount: ocrMount, vals: { type: last.type || 'shopping', placeId: last.placeId || '', arriveTs: Date.now(), promo: 0 },
    onSave: async o => {
      if (!o.placeId && !o.newStore) throw new Error('Choose or add a store');
      await resolvePlace(o); S.settings.lastOrder = { type: o.type, placeId: o.placeId }; await saveSettings();
      await put('orders', { ...o, shiftId: s.id, status: 'active', phase: 'toStore', arriveTs: o.arriveTs || Date.now(), idleMin: 0 });
    }, after: render });
}
const ocrTop = () => `<button type="button" id="ocrBtn" class="ghost" style="width:100%;margin-top:6px">📷 Fill from a Spark offer screenshot</button><input type="file" id="ocrFile" accept="image/*" hidden><div id="ocrMsg" class="muted small" style="margin-top:6px"></div>`;
function ocrMount(root) {
  const btn = root.querySelector('#ocrBtn'), inp = root.querySelector('#ocrFile'), msg = root.querySelector('#ocrMsg');
  btn.onclick = () => inp.click();
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return; btn.disabled = true; msg.textContent = 'Reading screenshot on this phone…';
    try {
      const o = OCR.parseOffer(await OCR.readImage(f, p => (msg.textContent = `Reading screenshot… ${Math.round(p * 100)}%`)));
      const set = (k, v) => { const el = root.querySelector(`[name="${k}"]`); if (el && v != null) el.value = v; };
      set('base', o.base); set('promo', o.promo ?? 0); set('tipEst', o.tipEst ?? 0); set('estMiles', o.estMiles); set('estMins', o.estMins); set('stops', o.stops); set('tripNo', o.tripNo);
      if (o.chain && !root.querySelector('[name="placeId"]').value && !root.querySelector('[name="newStore"]').value) set('newStore', o.chain + ' #');
      msg.innerHTML = o.checks ? `Filled in. Pay lines add up to the offer total (${money(o.total)}). <b>Check miles</b> and add the store number${o.chain ? '' : ' and store'}.` : 'Filled in what I could read. <b>Check every number</b> against the screenshot — the pay lines did not add up to the total.';
    } catch (e) { msg.textContent = 'Could not read that image: ' + (e.message || e); }
    btn.disabled = false; inp.value = '';
  };
}
async function orderNext() {
  const o = activeOrder(); if (!o) return; const now = Date.now();
  if (o.phase === 'toStore') { o.phase = 'shop'; o.shopStartTs = now; }
  else if (o.phase === 'shop') { await closeIdle(o, now); o.phase = 'drive'; o.shopEndTs = now; o.driveStartTs = now; }
  else if (o.phase === 'drive') { o.phase = 'unload'; o.arriveCustTs = now; }
  else return finishSheet(o);
  await put('orders', o); render();
}
async function closeIdle(o, now) { if (o.idleSince) { o.idleMin = n(o.idleMin) + (now - o.idleSince) / 60000; o.idleSince = null; } }
function finishSheet(o) {
  formSheet({ title: 'Finish trip', saveLabel: 'Save trip', note: 'Tips can change for 24 hours — you can edit the trip later from History.',
    fields: [{ k: 'outcome', label: 'Outcome', t: 'select', opts: [['completed', 'Delivered'], ['return', 'Became a return'], ['cancelled', 'Cancelled']] },
      { k: 'base', label: 'Base pay', t: 'number' }, { k: 'promo', label: 'Promotion', t: 'number' }, { k: 'tipFinal', label: 'Tip', t: 'number', hint: '(blank = keep estimate)' },
      { k: 'endOdo', label: 'Odometer now', t: 'number', hint: '(optional — gives exact miles for this run, including the drive back to the store)' }, { k: 'miles', label: 'Miles override', t: 'number', hint: '(optional)' }, { k: 'notes', label: 'Notes', t: 'area', rows: 2 }],
    vals: { outcome: 'completed', base: o.base, promo: o.promo, tipFinal: o.tipFinal, miles: o.miles, endOdo: o.endOdo },
    onSave: async v => {
      const now = Date.now(); await closeIdle(o, now);
      Object.assign(o, { base: v.base, promo: v.promo, tipFinal: v.tipFinal, miles: v.miles, endOdo: v.endOdo, notes: v.notes, doneTs: now, status: v.outcome === 'cancelled' ? 'cancelled' : 'completed', phase: 'done' });
      if (v.outcome === 'return') o.type = 'return';
      if (!o.driveStartTs) o.driveStartTs = o.shopEndTs || now;
      await put('orders', o); const sh = S.shifts.find(x => x.id === o.shiftId); await bump(sh && veh(sh.vehicleId), v.endOdo);
    }, after: render });
}
function editOrder(o) {
  formSheet({ title: 'Edit trip', fields: orderFields(true), top: ocrTop(), mount: ocrMount, vals: { ...o, placeId: o.placeId || '' },
    onSave: async v => { await resolvePlace(v); if (v.status === 'completed' && !v.doneTs) v.doneTs = Date.now(); if (v.status !== 'active') { v.phase = 'done'; v.idleSince = null; } Object.assign(o, v); await put('orders', o); },
    onDelete: async () => del('orders', o.id), after: render });
}

// ---- past trips (added to a finished shift)
function addPastTrip(s) {
  formSheet({ title: 'Add past trip', saveLabel: 'Save trip', note: 'For a trip you already finished. Times are optional.', fields: orderFields(true), top: ocrTop(), mount: ocrMount, vals: { type: 'shopping', status: 'completed', placeId: '' },
    onSave: async o => { await resolvePlace(o); await put('orders', { ...o, shiftId: s.id, phase: 'done', status: o.status === 'active' ? 'completed' : o.status }); },
    after: () => { render(); shiftDetail(s.id); } });
}
function batchTrips(s) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
  inp.onchange = async () => {
    const files = [...inp.files]; if (!files.length) return;
    infoSheet(`<h2>Reading screenshots</h2><div id="bMsg" class="muted">Starting…</div>`, []);
    const msg = $('#bMsg'); let added = 0, skipped = 0, check = 0; const failed = [];
    for (let i = 0; i < files.length; i++) {
      try {
        const o = OCR.parseOffer(await OCR.readImage(files[i], p => (msg.textContent = `Screenshot ${i + 1} of ${files.length}… ${Math.round(p * 100)}%`)));
        if (o.base == null && o.total == null) { failed.push(i + 1); continue; }
        if (o.tripNo && S.orders.some(x => x.shiftId === s.id && String(x.tripNo) === String(o.tripNo))) { skipped++; continue; }
        if (!o.checks) check++;
        await put('orders', { type: 'shopping', shiftId: s.id, phase: 'done', status: 'completed', base: o.base, promo: o.promo ?? 0, tipEst: o.tipEst ?? 0, estMiles: o.estMiles, estMins: o.estMins, stops: o.stops, tripNo: o.tripNo || '', placeId: '', notes: o.chain ? `Read from screenshot (${o.chain}) — add store #` : 'Read from screenshot' });
        added++;
      } catch (e) { failed.push(i + 1); }
    }
    render(); infoSheet(`<h2>Screenshots done</h2><p>Added ${added} trip${added === 1 ? '' : 's'}.${skipped ? ` Skipped ${skipped} already on this shift.` : ''}${failed.length ? ` Could not read screenshot${failed.length > 1 ? 's' : ''} ${failed.join(', ')}.` : ''}</p>
      <p class="muted small">Open each trip to choose its store and check the miles${check ? `. ${check} of them had pay lines that did not add up to the offer total, so check those numbers closely` : ''}.</p>`, [{ label: 'Open shift', cls: 'primary', run: () => { closeSheet(); shiftDetail(s.id); } }]);
  };
  inp.click();
}

// ---- scheduled shifts
function scheduleSheet(s, preset) {
  const lastA = [...S.shifts].filter(x => x.platform === 'amazon' && n(x.pay) > 0).sort((a, b) => (b.startTs || 0) - (a.startTs || 0))[0];
  const when = new Date(); when.setDate(when.getDate() + 1); when.setHours(6, 0, 0, 0);
  const vals = s ? { ...s, applyFuture: 'one' } : { platform: 'amazon', vehicleId: S.settings.activeVehicle, startTs: when.getTime(), schedHrs: lastA?.schedHrs || 4, expectedPay: lastA ? (lastA.expectedPay || lastA.pay) : null, station: lastA?.station || '', repeat: 'none', repeatWeeks: 4, ...preset };
  const fields = [{ k: 'platform', label: 'Platform', t: 'select', opts: Object.entries(C.PLATFORMS) }, { k: 'startTs', label: 'Starts', t: 'dt', req: true }, { k: 'schedHrs', label: 'Hours', t: 'number' },
    { k: 'expectedPay', label: 'Block pay / expected pay', t: 'number' }, { k: 'goal', label: 'Goal for this shift', t: 'number', hint: '(optional — separate from block pay)' }, { k: 'station', label: 'Station / warehouse / store', t: 'list', opts: stationOpts() }, { k: 'vehicleId', label: 'Vehicle', t: 'select', opts: vehOpts() }, { k: 'notes', label: 'Notes', t: 'text' }];
  const series = s && s.recurId ? S.shifts.filter(x => x.recurId === s.recurId && x.status === 'scheduled' && x.startTs > s.startTs) : [];
  if (!s) fields.push({ sep: 'Repeat' }, { k: 'repeat', label: 'Repeat', t: 'select', opts: [['none', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Weekdays (Mon–Fri)'], ['weekly', 'Weekly, same weekday']] }, { k: 'repeatWeeks', label: 'Schedule ahead (weeks)', t: 'number', hint: '(creates the shifts now; you can edit or delete any one)' });
  else if (series.length) fields.push({ sep: 'Repeating shift' }, { k: 'applyFuture', label: `Apply to`, t: 'select', opts: [['one', 'This shift only'], ['future', `This and the ${series.length} later ones in the series`]], hint: '(also used by Delete)' });
  let lastBase = null;
  formSheet({ title: s ? 'Edit scheduled shift' : 'Schedule a shift', saveLabel: 'Save', vals, fields,
    onSave: async o => {
      const { repeat, repeatWeeks, applyFuture, ...core } = o;
      const rec = Object.assign(s || { active: false }, core, { status: 'scheduled', date: C.ymd(o.startTs) });
      if (!s && repeat && repeat !== 'none') rec.recurId = uid();
      await put('shifts', rec); lastBase = rec;
      if (s && applyFuture === 'future') {
        const t0 = new Date(o.startTs);
        for (const x of series) { const d = new Date(x.startTs); d.setHours(t0.getHours(), t0.getMinutes(), 0, 0); Object.assign(x, { platform: o.platform, schedHrs: o.schedHrs, expectedPay: o.expectedPay, goal: o.goal, station: o.station, vehicleId: o.vehicleId, startTs: d.getTime(), date: C.ymd(d.getTime()) }); await put('shifts', x); }
      }
      if (!s && repeat && repeat !== 'none') {
        const weeks = Math.min(26, Math.max(1, Math.round(n(repeatWeeks) || 4))); const start = new Date(o.startTs); let made = 0;
        for (let k = 1; k <= weeks * 7 && made < 150; k++) {
          const d = new Date(start); d.setDate(start.getDate() + k); const dow = d.getDay();
          if (repeat === 'weekdays' && (dow === 0 || dow === 6)) continue; if (repeat === 'weekly' && dow !== start.getDay()) continue;
          const ts = d.getTime(); if (S.shifts.some(x => x.platform === o.platform && x.startTs === ts)) continue;
          await put('shifts', { ...core, startTs: ts, date: C.ymd(ts), status: 'scheduled', active: false, recurId: rec.recurId }); made++;
        }
        toast(`Scheduled ${made + 1} shifts`);
      }
    },
    onDelete: s ? async () => { const fut = document.querySelector('#frm [name="applyFuture"]'); if (fut && fut.value === 'future') for (const x of series) await del('shifts', x.id); await del('shifts', s.id); } : null,
    after: render, another: s ? null : () => scheduleSheet(null, { platform: lastBase.platform, station: lastBase.station, expectedPay: lastBase.expectedPay, goal: lastBase.goal, schedHrs: lastBase.schedHrs, vehicleId: lastBase.vehicleId, startTs: lastBase.startTs + 864e5 }) });
}
function resolveSheet(s) {
  formSheet({ title: 'What happened?', saveLabel: 'Save', vals: { status: s.platform === 'amazon' ? 'amz_cancel_paid' : 'cancel_me', expectedPay: s.expectedPay, notes: s.notes },
    note: `${fmtDay(C.ymd(s.startTs))} · ${fmtTime(s.startTs)} ${esc(C.PLATFORMS[s.platform])}${s.station ? ' · ' + esc(s.station) : ''}`,
    fields: [{ k: 'status', label: 'Outcome', t: 'select', opts: [['cancel_me', 'I cancelled'], ['missed', 'I missed it'], ['amz_cancel_paid', 'Amazon cancelled — paid (under 24 hrs)'], ['amz_cancel_unpaid', 'Amazon cancelled — unpaid'], ['completed', 'I worked it (enter details)']] },
      { k: 'expectedPay', label: 'Pay (what it would have paid)', t: 'number' }, { k: 'notes', label: 'Reason', t: 'text' }],
    onSave: async o => {
      if (o.status === 'completed') { Object.assign(s, { expectedPay: o.expectedPay, notes: o.notes }); await put('shifts', s); return; }
      Object.assign(s, o, { active: false, unreviewed: false }); if (o.status === 'amz_cancel_paid') s.pay = o.expectedPay; await put('shifts', s);
    }, after: () => { render(); } });
}

// ---- manual / missed shifts
const stationOpts = () => [...new Set([...S.settings.stations, ...S.places.map(p => p.label)])];
function shiftFields(missed) {
  if (missed) return [
    { k: 'platform', label: 'Platform', t: 'select', opts: Object.entries(C.PLATFORMS) }, { k: 'vehicleId', label: 'Vehicle', t: 'select', opts: vehOpts() },
    { k: 'status', label: 'What happened', t: 'select', opts: [['cancel_me', 'I cancelled'], ['missed', 'I missed it'], ['amz_cancel_paid', 'Amazon cancelled — paid (under 24 hrs)'], ['amz_cancel_unpaid', 'Amazon cancelled — unpaid']] },
    { k: 'startTs', label: 'Scheduled start', t: 'dt', req: true }, { k: 'schedHrs', label: 'Scheduled hours', t: 'number' },
    { k: 'expectedPay', label: 'Expected pay', t: 'number', hint: '(what the shift would have paid)' },
    { k: 'station', label: 'Station / store / zone', t: 'list', opts: [...stationOpts(), ...S.settings.zones] }, { k: 'notes', label: 'Reason', t: 'area', rows: 2 }];
  return [
    { k: 'date', label: 'Date', t: 'date', req: true }, { k: 'platform', label: 'Platform', t: 'select', opts: Object.entries(C.PLATFORMS) },
    { k: 'vehicleId', label: 'Vehicle', t: 'select', opts: vehOpts() }, { k: 'status', label: 'Status', t: 'select', opts: Object.entries(C.STATUS) },
    { k: 'startTime', label: 'Start time', t: 'time' }, { k: 'endTime', label: 'End time', t: 'time', hint: '(earlier than start = ends after midnight)' },
    { k: 'startOdo', label: 'Start odometer', t: 'number' }, { k: 'endOdo', label: 'End odometer', t: 'number' },
    { sep: 'Pay', hint: 'For Spark shifts with logged trips, pay comes from the trips.' },
    { k: 'pay', label: 'Pay / fares', t: 'number' }, { k: 'tips', label: 'Tips', t: 'number' }, { k: 'promo', label: 'Promotions / extra', t: 'number' }, { k: 'ordersCount', label: 'Number of orders', t: 'number' },
    { sep: 'If no start/end times or odometer' }, { k: 'hours', label: 'Hours worked', t: 'number' }, { k: 'miles', label: 'Miles', t: 'number' },
    { sep: 'Details' }, { k: 'station', label: 'Station / warehouse / store', t: 'list', opts: stationOpts() }, { k: 'zone', label: 'Area', t: 'list', opts: S.settings.zones },
    { k: 'schedHrs', label: 'Scheduled hours', t: 'number' }, { k: 'expectedPay', label: 'Expected / block pay', t: 'number' }, { k: 'stops', label: 'Stops', t: 'number' }, { k: 'packages', label: 'Packages', t: 'number' },
    { k: 'deadheadMiles', label: 'Deadhead miles (included in tracked miles)', t: 'number' }, { k: 'idleHrs', label: 'Idle hours', t: 'number' }, { k: 'loadMin', label: 'Loading time (minutes)', t: 'number' }, { k: 'goal', label: 'Goal for this shift', t: 'number' }, { k: 'startGal', label: 'Gallons at start (computer)', t: 'number' }, { k: 'endGal', label: 'Gallons at end (computer)', t: 'number' }, { k: 'notes', label: 'Notes', t: 'area', rows: 2 }];
}
function shiftSheet(s, missed) {
  const isNew = !s;
  const hhmm = ts => (ts ? new Date(ts).toTimeString().slice(0, 5) : '');
  const vals = s ? { ...s, startTime: hhmm(s.startTs), endTime: hhmm(s.endTs) } : missed ? { platform: 'amazon', status: 'cancel_me', startTs: Date.now(), vehicleId: S.settings.activeVehicle } : { date: C.ymd(Date.now()), platform: 'spark', vehicleId: S.settings.activeVehicle, status: 'completed' };
  formSheet({ title: isNew ? (missed ? 'Missed / cancelled shift' : 'Add past shift') : 'Edit shift', fields: shiftFields(missed && isNew), vals,
    onSave: async o => {
      if ('startTime' in o) { // one date for the shift; times are just times
        const at = (d, t, plus) => { if (!d || !t) return null; const [y, m, dd] = d.split('-').map(Number), [h, mi] = t.split(':').map(Number); return new Date(y, m - 1, dd + plus, h, mi).getTime(); };
        o.startTs = at(o.date, o.startTime, 0); o.endTs = at(o.date, o.endTime, o.startTime && o.endTime && o.endTime < o.startTime ? 1 : 0);
        if (o.startTs && o.endTs && o.endTs < o.startTs) o.endTs = at(o.date, o.endTime, 1);
        delete o.startTime; delete o.endTime;
      }
      const oldVeh = s && s.vehicleId;
      const rec = Object.assign(s || { active: false }, o); rec.unreviewed = false;
      if (oldVeh && rec.vehicleId !== oldVeh) delete rec.cpmUsed; // imported rate belongs to the old vehicle
      if (missed && isNew) { rec.vehicleId = rec.vehicleId || S.settings.activeVehicle; rec.date = C.ymd(rec.startTs); if (rec.status === 'amz_cancel_paid') rec.pay = rec.expectedPay; }
      if (!rec.date) rec.date = C.ymd(rec.startTs || Date.now());
      await put('shifts', rec); if (rec.status === 'completed') await bump(veh(rec.vehicleId), rec.endOdo);
    },
    onDelete: s ? async () => { for (const o of S.orders.filter(x => x.shiftId === s.id)) await del('orders', o.id); await del('shifts', s.id); } : null, after: render });
}
function shiftDetail(id) {
  const D = C.derive(); const m = D.shifts.find(x => x.s.id === id); if (!m) return; const s = m.s;
  infoSheet(`<h2>${pill(s.platform)} ${fmtDay(m.date)}</h2><div class="muted small">${esc(m.v?.name || '')} · ${esc(C.STATUS[m.status])}${s.startTs ? ` · ${fmtTime(s.startTs)}–${fmtTime(s.endTs)}` : ''}</div>
    <div class="grid3" style="margin-top:12px">${kpi('Gross', money(m.pay))}${kpi('Vehicle cost', money(m.cost))}${kpi('Net', money(m.net), netCls(m.net))}${kpi('Hours', num(m.hours))}${kpi('Miles', num(m.miles))}${kpi('Net / hr', m.hours ? money(m.net / m.hours) : '–')}${m.done ? kpi('Pay / mile', m.perMile != null ? money(m.perMile) : '–') + kpi('Net / mile', m.netPerMile != null ? money(m.netPerMile) : '–') : ''}${m.loadMin ? kpi('Loading', num(m.loadMin, 0) + ' min') : ''}</div>
    ${m.done ? `<p class="muted small" style="margin:10px 0 0">Tracked miles ${num(m.miles, 1)}${m.deadhead ? ` (includes ${num(m.deadhead, 1)} deadhead)` : ''}${m.pausedMin >= 1 ? ` · paused ${num(m.pausedMin, 0)} min${n(s.pauseMiles) ? `, ${num(s.pauseMiles, 1)} personal mi` : ''}` : ''}${m.mpgUsed ? ` · ${num(m.mpgUsed, 1)} mpg · ≈${num(m.gallons, 1)} gal` : ''}${m.orders.length && s.platform === 'spark' ? `<br>Shift ${num(m.hours, 2)} h, of which in trips ${num(C.sum(D.orders.filter(r => r.shift.s.id === s.id && !r.cancelled), r => r.minutes || 0) / 60, 2)} h · run miles total ${num(C.sum(D.orders.filter(r => r.shift.s.id === s.id), r => r.miles), 1)}` : ''}</p>` : ''}
    ${m.cpmMissing && m.done ? '<p class="warn small">This vehicle has no cost per mile yet, so vehicle cost shows $0.</p>' : ''}
    ${m.isLost ? `<p class="small bad">Pay lost: ${money(m.lost)}</p>` : ''}${s.notes ? `<p class="small">${esc(s.notes)}</p>` : ''}
    ${m.orders.length ? `<h3 style="margin-top:14px">Trips</h3><div class="list">${m.orders.map(x => orderItem(x, D)).join('')}</div>` : ''}`,
    [{ label: 'Edit shift', cls: 'primary', run: () => { closeSheet(); shiftSheet(s, false); } }, ...(m.done && s.platform === 'spark' ? [{ label: '+ Trip', run: () => { closeSheet(); addPastTrip(s); } }, { label: '📷 Trips from screenshots', run: () => { closeSheet(); batchTrips(s); } }] : [])]);
}

// ---------- HISTORY ----------
function viewHistory() {
  const D = C.derive(); const f = ui.hist;
  const core = ['spark', 'amazon', 'uber', 'dd'];
  let rows = f === 'scheduled' ? D.shifts.filter(m => m.status === 'scheduled').sort((a, b) => (a.s.startTs || 0) - (b.s.startTs || 0))
    : D.shifts.filter(m => m.status !== 'scheduled' && (f === 'all' || (f === 'missed' ? (m.isLost || m.paidCancel) : f === 'uber' ? (m.s.platform === 'uber' || m.s.platform === 'dd') : f === 'other' ? !core.includes(m.s.platform) : m.s.platform === f)));
  if (ui.sort === 'permile') rows = rows.filter(m => m.perMile != null).sort((p, q) => q.perMile - p.perMile); else if (ui.sort === 'nethr') rows = rows.filter(m => m.done && m.hours > 0).sort((p, q) => q.net / q.hours - p.net / p.hours);
  const total = rows.length; rows = rows.slice(0, ui.histN);
  const seg = [['all', 'All'], ['spark', 'Spark'], ['amazon', 'Amazon'], ['uber', 'Uber/DD'], ['other', 'Other'], ['missed', 'Missed'], ['scheduled', 'Scheduled']];
  return `<h1>History</h1><div class="seg">${seg.map(([k, l]) => `<button data-act="histF" data-k="${k === 'uber' ? 'uber' : k}" class="${f === k ? 'on' : ''}">${l}</button>`).join('')}</div>
  <label class="f" style="margin:8px 0">Sort<select data-change="hsort"><option value="date" ${ui.sort === 'date' ? 'selected' : ''}>Newest first</option><option value="permile" ${ui.sort === 'permile' ? 'selected' : ''}>Best pay per mile</option><option value="nethr" ${ui.sort === 'nethr' ? 'selected' : ''}>Best net per hour</option></select></label>
  <div class="card list">${rows.length ? rows.map(m => `<div class="item" data-act="shiftOpen" data-id="${m.s.id}"><div class="main"><div class="t">${fmtDay(m.date)} ${pill(m.s.platform)}${m.s.active ? ' <span class="pill warnp">active</span>' : ''}${m.status !== 'completed' ? ` <span class="pill ${m.isLost ? 'badp' : 'warnp'}">${esc(C.STATUS[m.status])}</span>` : ''}${m.s.unreviewed ? ' <span class="pill warnp">review</span>' : ''}</div>
    <div class="s">${esc(m.v?.name || '')} · ${num(m.hours)} h · ${num(m.miles, 0)} mi${m.perMile != null ? ` · ${money(m.perMile)}/mi` : ''}${m.orders.length ? ` · ${m.orders.length} trips` : ''}</div></div>
    <div class="right"><div class="t">${m.status === 'scheduled' ? `<span class="muted">${m.s.expectedPay ? money(m.s.expectedPay) : ''}</span>` : m.isLost ? (m.s.unreviewed || !m.lost ? '<span class="muted">–</span>' : '<span class="bad">-' + money(m.lost) + '</span>') : money(m.pay)}</div>${m.done ? `<div class="s ${netCls(m.net)}">net ${money(m.net)}</div>` : ''}</div></div>`).join('') : '<div class="muted">Nothing here yet.</div>'}</div>
  ${total > rows.length ? `<button class="ghost" style="width:100%" data-act="histMore">Show more (${total - rows.length})</button>` : ''}`;
}

// ---------- STATS ----------
function viewStats() {
  const D = C.derive(); const f = { ...ST.rangeFor(ui.range), platform: ui.plat, vehicleId: ui.veh };
  const shAll = ST.filterShifts(D, f); const sh = shAll; const od = ST.filterOrders(D, f);
  const sel = (k, opts) => `<select data-change="stat_${k}" style="min-height:40px;padding:8px">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(ui[k]) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const tabs = [['overview', 'Overview'], ['orders', 'Spark trips'], ['times', 'Best times'], ['missed', 'Missed pay'], ['vehicles', 'Vehicles']];
  let body = '';
  const t = ST.totals(sh);
  if (ui.stat === 'overview') {
    const plat = ST.groupShifts(sh, m => m.s.platform, k => C.PLATFORMS[k]).sort((a, b) => b.net - a.net);
    const months = ST.groupShifts(sh, m => m.date.slice(0, 7)).sort((a, b) => a.key.localeCompare(b.key));
    const paidN = sh.filter(m => m.paidCancel).length;
    body = `<div class="grid3">${kpi('Net', money(t.net), netCls(t.net))}${kpi('Gross', money(t.pay))}${kpi('Vehicle cost', money(t.cost))}${kpi('Hours', num(t.hours))}${kpi('Net / hr', hr(t.netHr))}${kpi('Gross / mile', t.perMile != null ? money(t.perMile) : '–')}${kpi('Miles', num(t.miles, 0))}${kpi('Shifts', t.n)}${kpi('Net / shift', t.perShift != null ? money(t.perShift) : '–')}</div>
    ${paidN ? `<p class="muted small">Includes ${paidN} paid cancellation${paidN > 1 ? 's' : ''}${S.settings.countCancelPaid ? ` counted as ${S.settings.cancelPaidHours} hr each (change in More).` : ' with no hours counted.'}</p>` : ''}
    ${sh.some(m => m.cpmMissing && m.done) ? '<p class="warn small">Some shifts use a vehicle with no cost per mile set — their vehicle cost shows $0.</p>' : ''}
    ${(() => { const am = sh.filter(m => m.s.platform === 'amazon' && m.done && m.loadMin); if (!am.length) return ''; const lm = C.sum(am, m => m.loadMin) / am.length, hh = C.sum(am, m => m.hours) / am.length; return `<h2>Amazon loading</h2><div class="grid3">${kpi('Avg loading', num(lm, 0) + ' min')}${kpi('Avg shift', num(hh, 1) + ' h')}${kpi('Loading share', hh ? num(lm / 60 / hh * 100, 0) + '%' : '–')}</div><p class="muted small">From ${am.length} shifts where you timed the loading.</p>`; })()}
    <h2>By platform</h2><table><tr><th></th><th>Shifts</th><th>Net</th><th>Net/hr</th></tr>${plat.map(p => `<tr><td>${esc(p.label)}</td><td>${p.n}</td><td>${money(p.net, 0)}</td><td>${hr(p.netHr)}</td></tr>`).join('')}</table>
    <h2>Net by month</h2>${bars(months.map(x => ({ label: x.key, n: x.n, v: x.net })), v => money(v, 0), { minN: 1 })}`;
  } else if (ui.stat === 'orders') {
    const ot = ST.orderTotals(od);
    if (!od.length) body = '<div class="card muted">Log Spark trips with the trip timer to see which stores, zones, hours and order types pay best.</div>';
    else {
      const hrOrd = a => a.sort((x, y) => (y.netHr ?? -1e9) - (x.netHr ?? -1e9)).map(x => ({ label: x.label, n: x.n, v: x.netHr }));
      const sp = sh.filter(m => m.s.platform === 'spark' && m.done); const spo = od.filter(r => r.shift.s.platform === 'spark');
      const spCard = sp.length ? `<h2>Spark totals</h2><div class="grid3">${kpi('Shift hours', num(C.sum(sp, m => m.hours)))}${kpi('Hours in trips', num(C.sum(spo.filter(r => !r.cancelled), r => r.minutes || 0) / 60))}${kpi('Shift miles', num(C.sum(sp, m => m.miles), 0))}${kpi('Run miles', num(C.sum(spo, r => r.miles), 0))}${kpi('Miles / trip', ot.n ? num(C.sum(spo.filter(r => !r.cancelled), r => r.miles) / ot.n) : '–')}${kpi('Shifts', sp.length)}</div><p class="muted small">Shift hours and miles cover the whole shift; run figures add up the individual trips. Run miles are exact when you enter the odometer at each delivery, estimated from the offers otherwise.</p>` : '';
      body = spCard + `<div class="grid3" style="margin-top:12px">${kpi('Trips', ot.n)}${kpi('Net / hr', hr(ot.netHr))}${kpi('Net / trip', ot.perOrder != null ? money(ot.perOrder) : '–')}</div>
      ${(() => { const t2 = spo.map(r => C.orderTimes(r.o)); const avg = k => { const v = t2.map(x => x[k]).filter(x => x != null); return v.length ? C.sum(v, x => x) / v.length : null; }; const s1 = avg('shop'), s2 = avg('drive'), s3 = avg('unload'); return s1 != null || s3 != null ? `<div class="grid3" style="margin-top:12px">${kpi('Avg in store', s1 != null ? num(s1, 0) + ' min' : '–')}${kpi('Avg drive', s2 != null ? num(s2, 0) + ' min' : '–')}${kpi('Avg unload', s3 != null ? num(s3, 0) + ' min' : '–')}</div>` : ''; })()}
      <p class="muted small">Net per hour counts each trip's own time, from accepting it to delivery. Faded bars have fewer than 3 trips.</p>
      <h2>By order type</h2>${bars(hrOrd(ST.groupOrders(od, r => r.type, k => C.ORDER_TYPES[k])), hr)}
      <h2>By store</h2>${bars(hrOrd(ST.groupOrders(od, r => r.store)), hr)}
      <h2>By zone</h2>${bars(hrOrd(ST.groupOrders(od, r => r.zone)), hr)}
      <h2>By hour you started</h2>${bars(ST.groupOrders(od, r => r.hour, ST.hourLabel).sort((a, b) => a.key - b.key).map(x => ({ label: x.label, n: x.n, v: x.netHr })), hr)}
      <h2>Shopping time vs items</h2>${itemTable(ST.itemBuckets(od))}`;
    }
  } else if (ui.stat === 'times') {
    const sh = shAll.filter(m => m.s.platform !== 'amazon' && m.s.platform !== 'other');
    body = `<p class="muted small">Amazon blocks and other income are left out here — they pay by the block, so time of day doesn't change much. This is for Spark, Uber Eats and DoorDash.</p><h2>Net per hour by day</h2>${bars(ST.groupShifts(sh, m => C.parseYmd(m.date).getDay(), k => ST.DAYS[k]).sort((a, b) => a.key - b.key).map(x => ({ label: x.label, n: x.n, v: x.netHr })), hr)}
    <h2>Net per hour by start time</h2>${bars(ST.groupShifts(sh.filter(m => m.s.startTs), m => new Date(m.s.startTs).getHours(), ST.hourLabel).sort((a, b) => a.key - b.key).map(x => ({ label: x.label, n: x.n, v: x.netHr })), hr, { empty: 'Needs shifts with a start time.' })}
    <h2>Net per shift by platform</h2>${bars(ST.groupShifts(sh, m => m.s.platform, k => C.PLATFORMS[k]).map(x => ({ label: x.label, n: x.n, v: x.perShift })), v => money(v, 0))}`;
  } else if (ui.stat === 'missed') {
    const L = ST.lostPay(D, f);
    body = `<div class="grid3">${kpi('Pay lost', money(L.total), L.total ? 'bad' : '')}${kpi('Missed / cancelled', L.rows.length)}${kpi('Amazon dings', L.dings)}</div>
    <h2>By type</h2><table>${L.byStatus.map(x => `<tr><td>${esc(x.label)}</td><td>${x.n}</td><td>${money(x.amt, 0)}</td></tr>`).join('')}</table>
    <h2>Pay lost by day</h2>${bars(L.byDow.map(x => ({ label: x.label, n: x.n, v: x.amt || null })), v => money(v, 0), { minN: 1, empty: 'Nothing lost in this period.' })}
    ${L.review.length ? `<h2>Imported rows to review (${L.review.length})</h2><div class="muted small">These came from your spreadsheet without a reason or pay amount. Open one, set what happened and the pay lost, and it moves into the numbers above.</div><div class="list card">${L.review.slice(0, 40).map(m => `<div class="item" data-act="shiftOpen" data-id="${m.s.id}"><div class="main"><div class="t">${fmtDay(m.date)} ${pill(m.s.platform)}</div><div class="s">${esc(C.STATUS[m.status])}${m.s.station ? ' · ' + esc(m.s.station) : ''}</div></div><div class="right muted small">review</div></div>`).join('')}</div>` : ''}
    <h2>Recent</h2><div class="list card">${L.rows.slice(0, 15).map(m => `<div class="item" data-act="shiftOpen" data-id="${m.s.id}"><div class="main"><div class="t">${fmtDay(m.date)} ${pill(m.s.platform)}</div><div class="s">${esc(C.STATUS[m.status])}${m.s.notes ? ' · ' + esc(m.s.notes) : ''}</div></div><div class="right bad">-${money(m.lost)}</div></div>`).join('') || '<div class="muted">None.</div>'}</div>`;
  } else {
    const rows = ST.groupShifts(sh, m => m.s.vehicleId, k => D.vById[k]?.name || '?').sort((a, b) => (b.netHr ?? -1e9) - (a.netHr ?? -1e9));
    body = `<h2>Vehicle comparison</h2><table><tr><th></th><th>Shifts</th><th>Miles</th><th>Net</th><th>Net/hr</th></tr>${rows.map(r => `<tr><td>${esc(r.label)}</td><td>${r.n}</td><td>${num(r.miles, 0)}</td><td>${money(r.net, 0)}</td><td>${hr(r.netHr)}</td></tr>`).join('')}</table>
    <p class="muted small">Net uses each vehicle's cost per mile, so vehicles without one set look better than they are.</p>`;
  }
  return `<h1>Stats</h1><div class="row wrap" style="margin-bottom:10px">${sel('range', [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['month', 'This month'], ['year', 'This year'], ['all', 'All time']])}
    ${sel('plat', [['', 'All platforms'], ...Object.entries(C.PLATFORMS)])}${sel('veh', [['', 'All vehicles'], ...vehOpts()])}</div>
    <div class="seg" style="margin-bottom:6px">${tabs.map(([k, l]) => `<button data-act="statTab" data-k="${k}" class="${ui.stat === k ? 'on' : ''}">${l}</button>`).join('')}</div>${body}`;
}
function itemTable(b) {
  if (!b.length) return '<div class="muted small">Needs shopping trips with item counts and an "Arrived at store" tap.</div>';
  return `<table><tr><th></th><th>Trips</th><th>Shop time</th><th>Total / Spark est</th><th>Net/hr</th></tr>${b.map(x => `<tr><td>${esc(x.label)}</td><td>${x.n}</td><td>${dur(x.shop)}<div class="muted small">${num(x.perItem, 1)}m/item</div></td><td>${dur(x.total)} / ${x.est != null ? dur(x.est) : '–'}${x.beat != null ? `<div class="muted small">beat est ${Math.round(x.beat * 100)}%</div>` : ''}</td><td>${x.netHr != null ? money(x.netHr, 0) : '–'}</td></tr>`).join('')}</table>`;
}

// ---------- VEHICLES ----------
function viewVehicles() {
  const D = C.derive();
  const cards = S.vehicles.map(v => {
    const mp = C.vehicleMpg(v); const mine = D.shifts.filter(m => m.s.vehicleId === v.id && m.done);
    const miles = C.sum(mine, m => m.miles), setAside = C.sum(mine, m => m.cost);
    return `<div class="card" data-act="vehEdit" data-id="${v.id}"><div class="row between"><h3>${esc(v.name)}</h3><span class="muted small">Edit</span></div>
      <div class="grid3">${kpi('Odometer', v.odometer ? num(v.odometer, 0) : '–')}${kpi('Cost / mile', v.cpm ? money(v.cpm) : 'not set', v.cpm ? '' : 'warn')}${kpi('MPG', num(mp.mpg, 1))}</div>
      <div class="muted small" style="margin-top:8px">MPG from ${mp.source}${mp.n ? ` (${mp.n} tank${mp.n > 1 ? 's' : ''})` : ' — log full-tank fill-ups to calibrate'} · ${num(miles, 0)} business miles · ${money(setAside, 0)} set aside</div></div>`;
  }).join('');
  const allTanks = S.vehicles.flatMap(v => C.tanks(v.id, D.shifts.filter(m => m.s.vehicleId === v.id && m.done).map(m => m.s)).map(t => ({ ...t, v }))).sort((a, b) => b.fill.ts - a.fill.ts).slice(0, 14);
  const exps = [...S.expenses].sort((a, b) => b.ts - a.ts).slice(0, 12);
  return `<h1>Vehicles</h1>${cards}<button class="ghost" data-act="vehAdd" style="width:100%">+ Add vehicle</button>
  <div class="row" style="margin-top:18px"><h2 class="grow" style="margin:0">Fuel tanks</h2><button class="primary sm" data-act="fillAdd">+ Fill-up</button></div>
  <div class="card list">${allTanks.map(t => `<div class="item" data-act="tankOpen" data-id="${t.fill.id}"><div class="main"><div class="t">${esc(t.v.name)} · ${num(t.gallons, 2)} gal · ${money(t.fill.price)}/gal</div><div class="s">${C.ymd(t.fill.ts)}${t.miles != null ? ` · trip ${num(t.miles, 0)} mi` : ''}${t.mpg ? ` · <b>${num(t.mpg, 1)} mpg</b>` : t.fill.full ? '' : ' · partial'} · ${t.under.length} shift${t.under.length === 1 ? '' : 's'}${t.valid ? ` · untracked ≈${num(t.personalMiles, 0)} mi (${money(t.personalCost)})` : ''}</div></div><div class="right t">${money(t.cost)}</div></div>`).join('') || '<div class="muted">No fill-ups yet. Log each fill with the trip odometer and the app works out MPG per tank and which shifts were on it.</div>'}</div>
  <div class="row" style="margin-top:18px"><h2 class="grow" style="margin:0">Other vehicle costs</h2><button class="primary sm" data-act="expAdd">+ Expense</button></div>
  <div class="card list">${exps.map(e => `<div class="item" data-act="expEdit" data-id="${e.id}"><div class="main"><div class="t">${esc(e.category)}</div><div class="s">${C.ymd(e.ts)} · ${esc(e.vehicleId === 'shared' ? 'Shared' : veh(e.vehicleId)?.name || '')}${e.note ? ' · ' + esc(e.note) : ''}</div></div><div class="right t">${money(e.amount)}</div></div>`).join('') || '<div class="muted">Oil changes, tires, repairs, insurance. Optional.</div>'}</div>`;
}
function vehSheet(v) {
  formSheet({ title: v ? `Edit ${v.name}` : 'Add vehicle', vals: v || { idleBurn: 0.65, idleWear: 0, mpg: 25 },
    fields: [{ k: 'name', label: 'Name', t: 'text', req: true }, { k: 'odometer', label: 'Odometer', t: 'number' }, { k: 'cpm', label: 'Cost per mile ($)', t: 'number', hint: '(set-aside per business mile)' },
      { k: 'mpg', label: 'Starting MPG guess', t: 'number', hint: '(replaced by real MPG after full-tank fill-ups)' }, { k: 'idleBurn', label: 'Idle fuel burn (gal/hr)', t: 'number' }, { k: 'idleWear', label: 'Idle wear ($/hr)', t: 'number', hint: '(engine wear while idling)' }],
    onSave: async o => put('vehicles', Object.assign(v || {}, o)),
    onDelete: v && S.vehicles.length > 1 && !S.shifts.some(s => s.vehicleId === v.id) ? async () => del('vehicles', v.id) : null, after: render });
}
function fillSheet(f) {
  const v = veh(S.settings.activeVehicle);
  formSheet({ title: f ? 'Edit fill-up' : 'Fill-up', vals: f ? { ...f, total: has(f.gallons) && has(f.price) ? +(f.gallons * f.price).toFixed(2) : null } : { vehicleId: v.id, ts: Date.now(), odo: v.odometer, price: S.settings.gasPrice, full: true },
    note: 'Enter any two of gallons, price per gallon and total cost. Fill to the click, note the trip odometer, then reset it. The app works out MPG for that tank and applies it to every shift driven on it.',
    fields: [{ k: 'vehicleId', label: 'Vehicle', t: 'select', opts: vehOpts() }, { k: 'ts', label: 'When', t: 'dt' },
      { k: 'total', label: 'Total cost ($)', t: 'number' }, { k: 'price', label: 'Price per gallon ($)', t: 'number' }, { k: 'gallons', label: 'Gallons', t: 'number' },
      { k: 'tripOdo', label: 'Trip odometer (miles since the last fill-up)', t: 'number' }, { k: 'odo', label: 'Odometer', t: 'number', hint: '(optional)' }, { k: 'full', label: 'Filled the tank completely', t: 'check' }],
    onSave: async o => {
      let { gallons, price, total } = o;
      if (!has(gallons) && has(price) && has(total)) gallons = total / price;
      if (!has(price) && has(gallons) && has(total)) price = total / gallons;
      if (!has(gallons) || !has(price)) throw new Error('Enter any two of gallons, price and total');
      const { total: _t, ...rest } = o; const rec = Object.assign(f || {}, rest, { gallons: +(+gallons).toFixed(3), price: +(+price).toFixed(3), ts: o.ts || Date.now() });
      await put('fills', rec); await bump(veh(rec.vehicleId), rec.odo); S.settings.gasPrice = rec.price; await saveSettings();
    },
    onDelete: f ? async () => del('fills', f.id) : null, after: render });
}
function tankSheet(id) {
  const D = C.derive(); const f = S.fills.find(x => x.id === id); if (!f) return;
  const t = C.tanks(f.vehicleId, D.shifts.filter(m => m.s.vehicleId === f.vehicleId && m.done).map(m => m.s)).find(x => x.fill.id === id); const v = veh(f.vehicleId);
  const shifts = D.shifts.filter(m => t.under.some(s => s.id === m.s.id)).sort((a, b) => (a.s.startTs || 0) - (b.s.startTs || 0));
  infoSheet(`<h2>${esc(v?.name || '')} tank · ${C.ymd(f.ts)}</h2><div class="muted small">${t.from === -Infinity ? 'Everything up to this fill-up' : 'Fill-up on ' + C.ymd(t.from) + ' to this one'}</div>
    <div class="grid3" style="margin-top:12px">${kpi('MPG', t.mpg ? num(t.mpg, 1) : '–')}${kpi('Gallons', num(t.gallons, 2))}${kpi('Cost', money(t.cost))}${kpi('Trip miles', t.miles != null ? num(t.miles, 0) : '–')}${kpi('Tracked', num(t.biz, 0))}${kpi('Untracked', t.personalMiles != null ? num(t.personalMiles, 0) : '–')}</div>
    ${t.valid ? `<p class="small muted">Untracked miles (home, to the warehouse, errands) used ≈ ${num(t.personalGal, 1)} gal, ${money(t.personalCost)}.</p>` : '<p class="warn small">MPG needs a full fill-up and the trip odometer.</p>'}
    <h3 style="margin-top:12px">Shifts on this tank (${shifts.length})</h3><div class="list">${shifts.map(m => `<div class="item" data-act="shiftOpen" data-id="${m.s.id}"><div class="main"><div class="t">${fmtDay(m.date)} ${pill(m.s.platform)}</div><div class="s">${num(m.miles, 1)} mi · ≈${num(m.gallons, 1)} gal</div></div><div class="right s">${money(m.gasCost)}</div></div>`).join('') || '<div class="muted small">No shifts logged on this tank.</div>'}</div>`,
    [{ label: 'Edit fill-up', cls: 'primary', run: () => { closeSheet(); fillSheet(f); } }]);
}
function expSheet(e) {
  formSheet({ title: e ? 'Edit expense' : 'Vehicle expense', vals: e || { ts: Date.now(), vehicleId: S.settings.activeVehicle, category: 'Oil change' },
    fields: [{ k: 'ts', label: 'When', t: 'dt' }, { k: 'vehicleId', label: 'Vehicle', t: 'select', opts: [...vehOpts(), ['shared', 'Shared (e.g. insurance)']] },
      { k: 'category', label: 'Category', t: 'list', opts: ['Oil change', 'Tires', 'Repair', 'Maintenance', 'Insurance', 'Registration', 'Car wash', 'Parking / tolls', 'Supplies', 'Other'] }, { k: 'amount', label: 'Amount', t: 'number', req: true }, { k: 'note', label: 'Note', t: 'text' }],
    onSave: async o => put('expenses', Object.assign(e || {}, o, { ts: o.ts || Date.now() })), onDelete: e ? async () => del('expenses', e.id) : null, after: render });
}

// ---------- MORE ----------
function viewMore() {
  const years = [...new Set(S.shifts.map(s => (s.date || '').slice(0, 4)).filter(Boolean))].sort().reverse(); if (!years.includes(ui.exYear) && ui.exYear !== 'all') years.unshift(ui.exYear);
  const canShare = !!navigator.canShare;
  const mset = new Set(S.shifts.map(s => (s.date || '').slice(0, 7)).filter(x => /^\d{4}-\d{2}$/.test(x))); if (/^\d{4}-\d{2}$/.test(ui.exYear)) mset.add(ui.exYear);
  const months = [...mset].sort().reverse().map(v => [v, new Date(+v.slice(0, 4), +v.slice(5) - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' })]);
  return `<h1>More</h1>
  <div class="card"><h3>Export</h3><label class="f">Period<select data-change="exYear"><optgroup label="Months">${months.map(([v, l]) => `<option value="${v}" ${ui.exYear === v ? 'selected' : ''}>${l}</option>`).join('')}</optgroup><optgroup label="Years">${[...years, 'all'].map(y => `<option value="${y}" ${ui.exYear === y ? 'selected' : ''}>${y === 'all' ? 'All dates' : y}</option>`).join('')}</optgroup></select></label>
    ${canShare ? `<label class="chk"><input type="checkbox" data-change="share" ${ui.share ? 'checked' : ''}> Use the share sheet (send straight to Proton Drive)</label>` : ''}
    <div class="grid2" style="margin-top:12px"><button data-act="ex" data-k="xlsx">Excel</button><button data-act="ex" data-k="pdf">PDF report</button><button data-act="ex" data-k="mileage_qb">Mileage for QuickBooks (CSV)</button><button data-act="ex" data-k="mileage_miq">Mileage, MileIQ format (CSV)</button><button data-act="ex" data-k="mileage">Mileage log, detailed (CSV)</button><button data-act="ex" data-k="income">Income (CSV)</button></div></div>
  <div class="card"><h3>Backup &amp; restore</h3><div class="muted small">Your data lives only on this phone. A backup file holds everything.</div>
    <div class="grid2" style="margin-top:10px"><button data-act="backup">Back up now</button><button data-act="restoreFile">Restore / import file</button></div><input type="file" id="restoreInput" accept=".json,application/json" hidden>
    <div class="muted small" style="margin-top:8px">Last backup: ${S.settings.lastBackup ? new Date(S.settings.lastBackup).toLocaleString() : 'never'}</div></div>
  <div class="card"><h3>Settings</h3><div class="grid2"><button data-act="settings">Rates &amp; options</button><button data-act="lists">Zones &amp; stations</button><button data-act="places">Stores</button><button data-act="sources">Income sources</button>${installEvt ? '<button class="primary" data-act="install">Install app</button>' : ''}</div></div>
  <div class="card muted small"><b>Storage:</b> ${status.memoryOnly ? 'not saving (preview)' : status.persistent ? 'saved on this device, protected from automatic clearing' : 'saved on this device'}. ${S.shifts.length} shifts, ${S.orders.length} trips, ${S.fills.length} fill-ups.</div>`;
}
function settingsSheet() {
  formSheet({ title: 'Rates & options', vals: S.settings, note: 'Vehicle cost per mile and idle rates are edited per vehicle, on the Vehicles tab.',
    fields: [{ k: 'gasPrice', label: 'Default gas price ($/gal)', t: 'number', hint: '(used until you log a fill-up)' }, { k: 'countCancelPaid', label: 'Count paid cancellations as worked hours', t: 'check' }, { k: 'cancelPaidHours', label: 'Hours credited per paid cancellation', t: 'number' }],
    onSave: async o => { Object.assign(S.settings, o); await saveSettings(); }, after: render });
}
function listsSheet() {
  formSheet({ title: 'Zones & stations', vals: { zones: S.settings.zones.join('\n'), stations: S.settings.stations.join('\n') }, note: 'One per line.',
    fields: [{ k: 'zones', label: 'Zones', t: 'area', rows: 7 }, { k: 'stations', label: 'Amazon stations', t: 'area', rows: 5 }],
    onSave: async o => { S.settings.zones = o.zones.split('\n').map(x => x.trim()).filter(Boolean); S.settings.stations = o.stations.split('\n').map(x => x.trim()).filter(Boolean); await saveSettings(); }, after: render });
}
function sourcesSheet() {
  const cur = S.settings.customPlatforms || [];
  formSheet({ title: 'Income sources', vals: { names: cur.map(p => p.name).join('\n') }, note: 'Built in: Spark, Amazon Flex, Uber Eats, DoorDash, Other. Add any other app or income source here, one per line. It then appears on Today, in History, Stats and exports. A source with logged shifts cannot be removed.',
    fields: [{ k: 'names', label: 'Your own sources', t: 'area', rows: 5, ph: 'Instacart\nGrubHub\nCash jobs' }],
    onSave: async o => {
      const lines = [...new Set(o.names.split('\n').map(x => x.trim()).filter(Boolean))]; const out = [];
      for (const nm of lines) { const ex = cur.find(p => p.name.toLowerCase() === nm.toLowerCase()); out.push(ex || { id: 'x_' + (nm.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'src') + '_' + Math.random().toString(36).slice(2, 5), name: nm }); }
      for (const p of cur) if (!out.some(x => x.id === p.id) && S.shifts.some(s => s.platform === p.id)) out.push(p);
      S.settings.customPlatforms = out; await saveSettings(); C.syncPlatforms();
    }, after: render });
}
function addStoreSheet() {
  formSheet({ title: 'Add store', vals: {}, fields: [{ k: 'label', label: 'Name and number', t: 'text', req: true, ph: 'e.g. Walmart #5132', hint: '(or Sams Club #6219)' }, { k: 'zone', label: 'Zone', t: 'list', opts: S.settings.zones }],
    onSave: async o => { if (S.places.some(p => p.label.toLowerCase() === o.label.toLowerCase())) throw new Error('That store is already in the list'); await put('places', { label: o.label, zone: o.zone || '', uses: 0 }); if (o.zone && !S.settings.zones.includes(o.zone)) { S.settings.zones.push(o.zone); await saveSettings(); } }, after: placesSheet });
}
function importStoresSheet() {
  formSheet({ title: 'Import stores', vals: {}, note: 'Paste or type one store per line. Add a zone after a comma or tab, e.g. <i>Walmart #5132, Northgate</i>. Stores already in the list are skipped.',
    fields: [{ k: 'text', label: 'Stores', t: 'area', rows: 10, req: true, ph: 'Walmart #5132, Northgate\nSams Club #6219, Powers' }],
    onSave: async o => {
      let added = 0;
      for (const line of o.text.split('\n')) {
        const [label, zone] = line.split(/\t|,(?=[^,]*$)/).map(x => (x || '').trim()); if (!label) continue;
        if (S.places.some(p => p.label.toLowerCase() === label.toLowerCase())) continue;
        await put('places', { label, zone: zone || '', uses: 0 }); added++;
        if (zone && !S.settings.zones.includes(zone)) S.settings.zones.push(zone);
      }
      await saveSettings(); toast(`Added ${added} stores`);
    }, after: placesSheet });
}
function placesSheet() {
  infoSheet(`<h2>Stores</h2><div class="list">${[...S.places].sort((a, b) => a.label.localeCompare(b.label)).map(p => `<div class="item" data-place="${p.id}"><div class="main"><div class="t">${esc(p.label)}</div><div class="s">${esc(p.zone || 'no zone')} · ${p.uses || 0} trips</div></div><span class="muted">Edit</span></div>`).join('') || '<div class="muted">No stores yet. Add them here or when you log a trip.</div>'}</div>`,
    [{ label: '+ Add store', cls: 'primary', run: () => { closeSheet(); addStoreSheet(); } }, { label: 'Import list', run: () => { closeSheet(); importStoresSheet(); } }]);
  $('#sheetRoot').querySelectorAll('[data-place]').forEach(el => (el.onclick = () => { const p = S.places.find(x => x.id === el.dataset.place); closeSheet();
    formSheet({ title: 'Edit store', vals: p, fields: [{ k: 'label', label: 'Name and number', t: 'text', req: true }, { k: 'zone', label: 'Zone', t: 'list', opts: S.settings.zones }], onSave: async o => put('places', Object.assign(p, o)),
      onDelete: !S.orders.some(x => x.placeId === p.id) ? async () => del('places', p.id) : null, after: placesSheet }); }));
}
async function doRestore(file) {
  try {
    const data = JSON.parse(await file.text()); if (data.app !== 'delivery-log') throw new Error('Not a Delivery Log file');
    infoSheet(`<h2>Import file</h2><p>${(data.shifts || []).length} shifts, ${(data.orders || []).length} trips, ${(data.fills || []).length} fill-ups.</p><p class="muted small">"Add" keeps what you have and adds anything new. "Replace" swaps everything on this phone for the file's contents.</p>`,
      [{ label: 'Add to existing', cls: 'primary', run: async () => { await restore(data, { merge: true }); closeSheet(); toast('Imported'); render(); } }, { label: 'Replace all', cls: 'danger', run: async () => { await restore(data); closeSheet(); toast('Restored'); render(); } }]);
  } catch (e) { toast(e.message || 'Could not read that file'); }
}
async function runExport(k) {
  const range = EX.rangeOf(ui.exYear); const sh = ui.share && !!navigator.canShare;
  try { const r = k === 'xlsx' ? await EX.exportXlsx(range, sh) : k === 'pdf' ? await EX.exportPdf(range, sh) : await EX.exportCsv(k, range, sh); if (r !== 'cancelled') toast(r === 'shared' ? 'Shared' : 'Saved to Downloads'); }
  catch (e) { toast('Export failed: ' + e.message); }
}

// ---------- events ----------
const A = {
  tab: d => { tab = d.k; render(); window.scrollTo(0, 0); },
  start: d => startSheet(d.p), schedule: () => scheduleSheet(null), schedEdit: d => scheduleSheet(S.shifts.find(s => s.id === d.id)),
  schedStart: d => { const s = S.shifts.find(x => x.id === d.id); startSheet(s.platform, s); },
  schedResolve: d => resolveSheet(S.shifts.find(x => x.id === d.id)), missed: () => shiftSheet(null, true), past: () => shiftSheet(null, false),
  goals: goalsSheet,
  pause: () => { const s = activeShift(), o = activeOrder(); if (o && o.shiftId === s.id) return toast('Finish or cancel the current trip first'); const v = veh(s.vehicleId);
    formSheet({ title: 'Pause shift', saveLabel: 'Pause', note: 'Enter the odometer so any personal driving while paused is not counted as work miles. Leave blank if you are staying put.', fields: [{ k: 'odo', label: 'Odometer now', t: 'number' }], vals: { odo: '' },
      onSave: async o2 => { s.pauseTs = Date.now(); s.pauseOdo = has(o2.odo) ? +o2.odo : null; await put('shifts', s); await bump(v, o2.odo); }, after: render }); },
  resume: () => { const s = activeShift(), v = veh(s.vehicleId);
    formSheet({ title: 'Resume shift', saveLabel: 'Resume', note: has(s.pauseOdo) ? `Odometer when you paused: ${num(s.pauseOdo, 0)}. The miles driven in between are marked personal.` : 'Leave blank if you did not drive.', fields: [{ k: 'odo', label: 'Odometer now', t: 'number' }], vals: { odo: '' },
      onSave: async o2 => { const now = Date.now(); s.pausedMs = n(s.pausedMs) + (now - s.pauseTs);
        if (has(o2.odo) && has(s.pauseOdo) && +o2.odo >= s.pauseOdo) s.pauseMiles = n(s.pauseMiles) + (+o2.odo - s.pauseOdo);
        s.pauseTs = null; s.pauseOdo = null; await put('shifts', s); await bump(v, o2.odo); }, after: render }); },
  loadStart: async () => { const s = activeShift(); s.loadStartTs = Date.now(); await put('shifts', s); render(); },
  loadDone: async () => { const s = activeShift(); s.loadEndTs = Date.now(); s.loadMin = (s.loadEndTs - s.loadStartTs) / 6e4; await put('shifts', s); render(); },
  endShift: () => endSheet(activeShift()),
  discardShift: () => infoSheet('<h2>Discard this shift?</h2><p class="muted">The shift and its trips are removed.</p>', [{ label: 'Discard', cls: 'danger', run: async () => { const s = activeShift(); for (const o of S.orders.filter(x => x.shiftId === s.id)) await del('orders', o.id); await del('shifts', s.id); closeSheet(); render(); } }]),
  newOrder: newOrderSheet, orderNext,
  orderSkip: async () => { const o = activeOrder(); const now = Date.now(); o.phase = 'drive'; o.shopStartTs = now; o.shopEndTs = now; o.driveStartTs = now; await put('orders', o); render(); },
  idle: async () => { const o = activeOrder(); if (o.idleSince) await closeIdle(o, Date.now()); else o.idleSince = Date.now(); await put('orders', o); render(); },
  orderCancel: () => infoSheet('<h2>Cancel this trip?</h2><p class="muted">It stays in your history as cancelled, with no pay.</p>', [{ label: 'Cancel trip', cls: 'danger', run: async () => { const o = activeOrder(); await closeIdle(o, Date.now()); o.status = 'cancelled'; o.doneTs = Date.now(); o.phase = 'done'; await put('orders', o); closeSheet(); render(); } }]),
  orderEditActive: () => editOrder(activeOrder()), orderEdit: d => editOrder(S.orders.find(o => o.id === d.id)),
  shiftOpen: d => shiftDetail(d.id), histF: d => { ui.hist = d.k; ui.histN = 40; render(); }, histMore: () => { ui.histN += 40; render(); },
  statTab: d => { ui.stat = d.k; render(); },
  vehEdit: d => vehSheet(veh(d.id)), vehAdd: () => vehSheet(null), fillAdd: () => fillSheet(null), tankOpen: d => tankSheet(d.id), expAdd: () => expSheet(null), expEdit: d => expSheet(S.expenses.find(e => e.id === d.id)),
  ex: d => runExport(d.k), backup: async () => { const r = await EX.exportBackup(ui.share && !!navigator.canShare); if (r !== 'cancelled') { toast('Backup saved'); render(); } },
  restoreFile: () => $('#restoreInput').click(), settings: settingsSheet, lists: listsSheet, places: placesSheet, sources: sourcesSheet,
  install: async () => { if (installEvt) { installEvt.prompt(); installEvt = null; render(); } },
};
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el && A[el.dataset.act]) { e.preventDefault(); A[el.dataset.act](el.dataset); } });
document.addEventListener('change', async e => {
  const el = e.target; const k = el.dataset.change; if (el.id === 'restoreInput') { if (el.files[0]) doRestore(el.files[0]); el.value = ''; return; } if (!k) return;
  if (k === 'setVeh') { S.settings.activeVehicle = el.value; await saveSettings(); render(); }
  else if (k.startsWith('stat_')) { ui[k.slice(5)] = el.value; render(); }
  else if (k === 'hsort') { ui.sort = el.value; render(); }
  else if (k === 'exYear') { ui.exYear = el.value; render(); } else if (k === 'share') { ui.share = el.checked; }
});
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (tab === 'more') render(); });

// Android back key: close an open sheet first, then go back to Today, then exit on a second press
let lastExit = 0;
try { history.replaceState({ base: 1 }, ''); history.pushState({ app: 1 }, ''); } catch (e) {}
window.addEventListener('popstate', () => {
  const keep = () => { try { history.pushState({ app: 1 }, ''); } catch (e) {} };
  if (sheetOpen()) { closeSheet(); keep(); return; }
  if (tab !== 'home') { tab = 'home'; render(); keep(); return; }
  if (Date.now() - lastExit > 2000) { lastExit = Date.now(); toast('Press back again to exit'); keep(); }
});
(async () => {
  await init(); render();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  window.__app = { S, C, ST, EX, render }; // handy for debugging
})();
