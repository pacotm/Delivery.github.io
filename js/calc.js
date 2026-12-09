// Pure calculations: pay, hours, miles, vehicle cost, gallons, MPG.
import { S } from './db.js';

export const PLATFORMS = { spark: 'Spark', amazon: 'Amazon Flex', uber: 'Uber Eats', dd: 'DoorDash', other: 'Other' };
export function syncPlatforms() { for (const p of (S.settings && S.settings.customPlatforms) || []) PLATFORMS[p.id] = p.name; }
export const STATUS = {
  scheduled: 'Scheduled', completed: 'Completed', cancel_me: 'Cancelled by me', missed: 'Missed',
  amz_cancel_paid: 'Amazon cancelled (paid)', amz_cancel_unpaid: 'Amazon cancelled (unpaid)',
};
export const LOST = new Set(['cancel_me', 'missed', 'amz_cancel_unpaid']);
export const ORDER_TYPES = { shopping: 'Shopping', pickup: 'Pickup', return: 'Return' };

export const has = v => v !== '' && v != null && !isNaN(+v);
export const n = v => (has(v) ? +v : 0);
export const sum = (arr, f) => arr.reduce((a, x) => a + (+f(x) || 0), 0);

export const money = (v, d = 2) => (v < 0 ? '-$' : '$') + Math.abs(+v || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const num = (v, d = 1) => (+v || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const dur = mins => { if (!isFinite(mins) || mins == null) return '–'; const m = Math.round(mins); return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`; };

export const ymd = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const toLocalInput = ts => { if (!ts) return ''; const d = new Date(ts); return `${ymd(ts)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export const fromLocalInput = s => (s ? new Date(s).getTime() : null);

// ---- orders -----------------------------------------------------------------
export function orderPay(o) {
  if (o.status === 'cancelled') return 0;
  return n(o.base) + n(o.promo) + (has(o.tipFinal) ? n(o.tipFinal) : n(o.tipEst));
}
export const mins = (a, b) => (a && b && b >= a ? (b - a) / 60000 : null);
export function orderTimes(o) {
  const shopEnd = o.shopEndTs || o.driveStartTs || o.doneTs;
  return {
    shop: mins(o.shopStartTs, shopEnd),
    drive: mins(o.driveStartTs, o.arriveCustTs || o.doneTs),
    unload: o.arriveCustTs ? mins(o.arriveCustTs, o.doneTs) : null,
    total: mins(o.arriveTs, o.doneTs) ?? (has(o.minutes) ? +o.minutes : null),
  };
}

// ---- fuel / MPG -------------------------------------------------------------
// A "tank" is one fill-up: it closes the stretch of driving since the previous fill-up of that vehicle.
// MPG for the tank = trip-odometer miles / gallons (needs a full fill). Shifts that started in that stretch use that MPG.
const shiftStamp = s => s.startTs || (s.date ? parseYmd(s.date).getTime() + 12 * 36e5 : 0);
export function tanks(vehicleId, shiftList) {
  const fills = S.fills.filter(x => x.vehicleId === vehicleId && has(x.gallons)).sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const shifts = shiftList || S.shifts.filter(s => s.vehicleId === vehicleId && (s.status || 'completed') === 'completed' && !s.active);
  return fills.map((f, i) => {
    const prev = fills[i - 1];
    const from = prev ? prev.ts : -Infinity;
    const miles = has(f.tripOdo) ? +f.tripOdo : (prev && has(f.odo) && has(prev.odo) && f.odo > prev.odo ? f.odo - prev.odo : null);
    const gallons = +f.gallons;
    const under = shifts.filter(s => shiftStamp(s) > from && shiftStamp(s) <= (f.ts || 0));
    const biz = sum(under, s => (has(s.startOdo) && has(s.endOdo) && s.endOdo >= s.startOdo ? s.endOdo - s.startOdo : n(s.miles)));
    const valid = !!f.full && miles > 0 && gallons > 0;
    const mpg = valid ? miles / gallons : null;
    const personalMiles = miles != null ? Math.max(0, miles - biz) : null;
    const personalGal = valid ? gallons * personalMiles / miles : null;
    return { fill: f, from, miles, gallons, mpg, valid, under, biz, personalMiles, personalGal, personalCost: personalGal != null ? personalGal * n(f.price) : null, cost: gallons * n(f.price) };
  });
}
export function vehicleMpg(v) {
  const t = tanks(v.id).filter(x => x.valid).slice(-5);
  if (t.length) return { mpg: sum(t, x => x.miles) / sum(t, x => x.gallons), source: 'fill-ups', n: t.length };
  return { mpg: n(v.mpg) || 20, source: 'starting guess', n: 0 };
}
export function priceFor(vehicleId, ts) {
  const f = S.fills.filter(x => x.vehicleId === vehicleId && has(x.price) && (x.ts || 0) <= ts).sort((a, b) => b.ts - a.ts)[0]
    || S.fills.filter(x => x.vehicleId === vehicleId && has(x.price)).sort((a, b) => b.ts - a.ts)[0];
  return f ? +f.price : n(S.settings.gasPrice);
}
// MPG that applies to a shift: its own tank if that tank is complete, else the vehicle's recent average
function mpgForShift(s, tankList, fallback) {
  const t = tankList.find(x => shiftStamp(s) > x.from && shiftStamp(s) <= (x.fill.ts || 0));
  return t && t.valid ? { mpg: t.mpg, tankId: t.fill.id } : { mpg: fallback, tankId: t ? t.fill.id : null };
}

// ---- derived metrics --------------------------------------------------------
export function derive() {
  const vById = Object.fromEntries(S.vehicles.map(v => [v.id, v]));
  const pById = Object.fromEntries(S.places.map(p => [p.id, p]));
  const mpgBy = {}, tankBy = {}; for (const v of S.vehicles) { mpgBy[v.id] = vehicleMpg(v).mpg; tankBy[v.id] = tanks(v.id); }
  const byShift = {};
  for (const o of S.orders) (byShift[o.shiftId] ||= []).push(o);
  const set = S.settings;
  const now = Date.now();
  const orderRows = [];

  const shifts = S.shifts.map(s => {
    const v = vById[s.vehicleId];
    const status = s.status || 'completed';
    const orders = (byShift[s.id] || []).sort((a, b) => (a.arriveTs || 0) - (b.arriveTs || 0));
    const paidCancel = status === 'amz_cancel_paid';
    const done = status === 'completed';
    const endTs = s.endTs || (s.active ? now : null);

    const pay = done ? (orders.length ? sum(orders, orderPay) : n(s.pay) + n(s.tips) + n(s.promo)) : paidCancel ? (n(s.pay) || n(s.expectedPay)) : 0;
    const pausedMs = n(s.pausedMs) + (s.pauseTs && endTs ? Math.max(0, endTs - s.pauseTs) : 0);
    const spanHrs = s.startTs && endTs ? Math.max(0, endTs - s.startTs - pausedMs) / 36e5 : n(s.hours);
    const hours = done ? spanHrs : paidCancel ? (set.countCancelPaid ? n(set.cancelPaidHours) : 0) : 0;

    const odoMiles = has(s.startOdo) && has(s.endOdo) && s.endOdo >= s.startOdo ? s.endOdo - s.startOdo : null;
    const estMiles = sum(orders, o => (has(o.miles) ? o.miles : n(o.estMiles)));
    const miles = done ? (odoMiles != null ? Math.max(0, odoMiles - n(s.pauseMiles)) : (estMiles || n(s.miles))) : 0;

    const idleHrs = done ? n(s.idleHrs) + sum(orders, o => n(o.idleMin)) / 60 : 0;
    const price = priceFor(s.vehicleId, s.endTs || s.startTs || now);
    const cpmOk = has(s.cpmUsed) && (s.cpmVeh || 'veh-taurus') === s.vehicleId; // imported rate only applies to the vehicle it was set for
    const cpmUse = cpmOk ? +s.cpmUsed : v ? n(v.cpm) : 0;
    const cost = v && done ? miles * cpmUse + idleHrs * (n(v.idleBurn) * price + n(v.idleWear)) : 0;

    let gallons = 0, tankId = null, mpgUsed = null;
    if (done && v) {
      const g = has(s.startGal) && has(s.endGal) ? Math.abs(s.endGal - s.startGal) : null;
      const mp = mpgForShift(s, tankBy[v.id], mpgBy[v.id] || 20); tankId = mp.tankId; mpgUsed = mp.mpg;
      gallons = g != null && g > 0 && g < 60 ? g : miles / mp.mpg + idleHrs * n(v.idleBurn);
    }
    const date = s.date || ymd(s.startTs || now);
    const deadhead = done ? n(s.deadheadMiles) : 0;
    const m = { s, v, status, orders, pay, hours, miles, odoMiles, deadhead, tankId, mpgUsed, idleHrs, price, cost, net: pay - cost, perMile: done && miles > 0 ? pay / miles : null, netPerMile: done && miles > 0 ? (pay - cost) / miles : null, loadMin: n(s.loadMin) || null, pausedMin: pausedMs / 6e4, gallons, gasCost: gallons * price, date,
      lost: LOST.has(status) && !s.unreviewed ? n(s.expectedPay) : 0, isLost: LOST.has(status), paidCancel, done, cpmMissing: !!v && !n(v.cpm) && !cpmOk };

    // per-order rows: scale estimated miles to the shift's odometer miles when we have it
    const scale = odoMiles != null && estMiles > 0 ? odoMiles / estMiles : 1;
    let prevOdo = has(s.startOdo) ? +s.startOdo : null, prevOk = prevOdo != null;
    for (const o of orders) {
      let exactMiles = null;
      if (has(o.endOdo) && prevOk && o.endOdo >= prevOdo) exactMiles = o.endOdo - prevOdo;
      if (has(o.endOdo)) { prevOdo = +o.endOdo; prevOk = true; } else prevOk = false;
      const t = orderTimes(o);
      const om = has(o.miles) ? +o.miles : exactMiles != null ? exactMiles : (o.status === 'cancelled' ? 0 : n(o.estMiles) * scale);
      const idle = n(o.idleMin) / 60;
      const oc = v ? om * ((has(s.cpmUsed) && (s.cpmVeh || 'veh-taurus') === s.vehicleId) ? +s.cpmUsed : n(v.cpm)) + idle * (n(v.idleBurn) * price + n(v.idleWear)) : 0;
      const p = pById[o.placeId];
      const op = orderPay(o);
      const minutes = t.total ?? (has(o.estMins) ? +o.estMins : null);
      orderRows.push({ o, shift: m, exact: exactMiles != null || has(o.miles), v, place: p, store: p ? p.label : 'Unknown store', zone: p?.zone || 'No zone', type: o.type, pay: op, miles: om, cost: oc,
        net: op - oc, minutes, times: t, hour: new Date(o.arriveTs || s.startTs || now).getHours(), dow: new Date(o.arriveTs || s.startTs || now).getDay(), items: has(o.items) ? +o.items : null, cancelled: o.status === 'cancelled' });
    }
    return m;
  }).sort((a, b) => (b.s.startTs || parseYmd(b.date).getTime()) - (a.s.startTs || parseYmd(a.date).getTime()));

  return { shifts, orders: orderRows, vById, pById, mpgBy };
}

