// Grouping and analysis on top of calc.derive()
import * as C from './calc.js';
const { sum, n, has } = C;

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const hourLabel = h => `${((h + 11) % 12) + 1}${h < 12 ? 'a' : 'p'}`;

export function rangeFor(key) {
  const now = new Date(); const day = 864e5; const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  switch (key) {
    case '7': return { from: t0 - 6 * day };
    case '30': return { from: t0 - 29 * day };
    case '90': return { from: t0 - 89 * day };
    case 'month': return { from: new Date(now.getFullYear(), now.getMonth(), 1).getTime() };
    case 'year': return { from: new Date(now.getFullYear(), 0, 1).getTime() };
    default: return {};
  }
}
const shiftTs = m => m.s.startTs || C.parseYmd(m.date).getTime();
export function filterShifts(D, f) {
  return D.shifts.filter(m => (!f.from || shiftTs(m) >= f.from) && (!f.to || shiftTs(m) <= f.to)
    && (!f.platform || m.s.platform === f.platform) && (!f.vehicleId || m.s.vehicleId === f.vehicleId));
}
export function filterOrders(D, f) {
  return D.orders.filter(r => (!f.from || shiftTs(r.shift) >= f.from) && (!f.to || shiftTs(r.shift) <= f.to) && (!f.vehicleId || r.shift.s.vehicleId === f.vehicleId));
}

function aggShifts(rows, key, label) {
  const a = rows.filter(m => m.done || m.paidCancel);
  const pay = sum(a, m => m.pay), cost = sum(a, m => m.cost), hours = sum(a, m => m.hours), miles = sum(a, m => m.miles);
  return { key, label: label ?? key, n: a.length, pay, cost, net: pay - cost, hours, miles,
    netHr: hours > 0 ? (pay - cost) / hours : null, grossHr: hours > 0 ? pay / hours : null, perMile: miles > 0 ? pay / miles : null, perShift: a.length ? (pay - cost) / a.length : null };
}
export function groupShifts(rows, keyFn, labelFn) {
  const g = new Map();
  for (const m of rows) { const k = keyFn(m); if (k == null) continue; (g.get(k) || g.set(k, []).get(k)).push(m); }
  return [...g].map(([k, v]) => aggShifts(v, k, labelFn ? labelFn(k) : k));
}
export const totals = rows => aggShifts(rows, 'all');

function aggOrders(rows, key, label) {
  const a = rows.filter(r => !r.cancelled);
  const timed = a.filter(r => r.minutes > 0);
  const hours = sum(timed, r => r.minutes) / 60;
  const netT = sum(timed, r => r.net);
  return { key, label: label ?? key, n: a.length, cancelled: rows.length - a.length, pay: sum(a, r => r.pay), cost: sum(a, r => r.cost), net: sum(a, r => r.net),
    hours, miles: sum(a, r => r.miles), netHr: hours > 0 ? netT / hours : null, perOrder: a.length ? sum(a, r => r.net) / a.length : null,
    perMile: sum(a, r => r.miles) > 0 ? sum(a, r => r.pay) / sum(a, r => r.miles) : null, avgMin: timed.length ? sum(timed, r => r.minutes) / timed.length : null, timedN: timed.length };
}
export function groupOrders(rows, keyFn, labelFn) {
  const g = new Map();
  for (const r of rows) { const k = keyFn(r); if (k == null) continue; (g.get(k) || g.set(k, []).get(k)).push(r); }
  return [...g].map(([k, v]) => aggOrders(v, k, labelFn ? labelFn(k) : k));
}
export const orderTotals = rows => aggOrders(rows, 'all');

const BUCKETS = [[1, 10], [11, 20], [21, 30], [31, 45], [46, 999]];
export function itemBuckets(rows) {
  const a = rows.filter(r => r.type === 'shopping' && !r.cancelled && r.items > 0 && r.times.shop > 0);
  return BUCKETS.map(([lo, hi]) => {
    const g = a.filter(r => r.items >= lo && r.items <= hi);
    if (!g.length) return null;
    const withEst = g.filter(r => r.times.total != null && has(r.o.estMins));
    const timed = g.filter(r => r.minutes > 0);
    return { label: hi === 999 ? `${lo}+ items` : `${lo}–${hi} items`, n: g.length, shop: sum(g, r => r.times.shop) / g.length,
      perItem: sum(g, r => r.times.shop) / sum(g, r => r.items), total: timed.length ? sum(timed, r => r.minutes) / timed.length : null,
      est: withEst.length ? sum(withEst, r => +r.o.estMins) / withEst.length : null,
      beat: withEst.length ? withEst.filter(r => r.times.total <= +r.o.estMins).length / withEst.length : null,
      pay: sum(g, r => r.pay) / g.length, netHr: sum(timed, r => r.minutes) > 0 ? sum(timed, r => r.net) / (sum(timed, r => r.minutes) / 60) : null };
  }).filter(Boolean);
}

export function lostPay(D, f) {
  const all = filterShifts(D, f).filter(m => m.isLost || m.paidCancel);
  const rows = all.filter(m => !m.s.unreviewed); const review = all.filter(m => m.s.unreviewed);
  const lost = rows.filter(m => m.isLost);
  const byDow = DAYS.map((d, i) => ({ label: d, n: lost.filter(m => C.parseYmd(m.date).getDay() === i).length, amt: sum(lost.filter(m => C.parseYmd(m.date).getDay() === i), m => m.lost) }));
  const byStatus = Object.keys(C.STATUS).filter(k => k !== 'completed').map(k => {
    const g = rows.filter(m => m.status === k);
    return { key: k, label: C.STATUS[k], n: g.length, amt: k === 'amz_cancel_paid' ? sum(g, m => m.pay) : sum(g, m => m.lost) };
  });
  const dings = lost.filter(m => m.s.platform === 'amazon' && (m.status === 'cancel_me' || m.status === 'missed')).length;
  return { rows: lost, paid: rows.filter(m => m.paidCancel), review, total: sum(lost, m => m.lost), byDow, byStatus, dings };
}
