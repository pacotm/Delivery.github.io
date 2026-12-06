// Exports: Excel, PDF, CSV (mileage log + income), JSON backup. Works offline (libraries are bundled).
import { S, snapshot, saveSettings } from './db.js';
import * as C from './calc.js';
import * as ST from './stats.js';
const { n, has, sum } = C;

const r2 = v => Math.round((+v || 0) * 100) / 100;
const hm = ts => (ts ? new Date(ts).toTimeString().slice(0, 5) : '');

export async function deliver(blob, name, share) {
  if (share && navigator.canShare) {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
    }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return 'downloaded';
}

export function rangeOf(year) {
  if (year === 'all') return { from: null, to: null, label: 'All dates' };
  if (/^\d{4}-\d{2}$/.test(year)) { const [yy, mm] = year.split('-').map(Number); return { from: new Date(yy, mm - 1, 1).getTime(), to: new Date(yy, mm, 0, 23, 59, 59).getTime(), label: year }; }
  const y = +year; return { from: new Date(y, 0, 1).getTime(), to: new Date(y, 11, 31, 23, 59, 59).getTime(), label: String(y) };
}
function data(range) {
  const D = C.derive(); const f = { from: range.from, to: range.to };
  const shifts = ST.filterShifts(D, f).filter(m => m.status !== 'scheduled').sort((a, b) => a.date.localeCompare(b.date) || (a.s.startTs || 0) - (b.s.startTs || 0));
  const orders = ST.filterOrders(D, f);
  return { D, shifts, orders, f };
}
const inR = (ts, range) => (!range.from || ts >= range.from) && (!range.to || ts <= range.to);
const vName = (D, id) => D.vById[id]?.name || (id === 'shared' ? 'Shared' : '');

function tables(range) {
  const { D, shifts, orders } = data(range);
  const dow = d => C.parseYmd(d).toLocaleDateString('en-US', { weekday: 'short' });
  const shiftRows = shifts.map(m => ({
    Date: m.date, Day: dow(m.date), Platform: C.PLATFORMS[m.s.platform], Vehicle: m.v?.name || '', Status: C.STATUS[m.status],
    Start: hm(m.s.startTs), End: hm(m.s.endTs), Hours: r2(m.hours), 'Start odometer': m.s.startOdo ?? '', 'End odometer': m.s.endOdo ?? '', Miles: r2(m.miles), 'Deadhead miles': r2(m.deadhead), 'MPG used': m.mpgUsed ? r2(m.mpgUsed) : '',
    Orders: m.orders.length || m.s.ordersCount || '', 'Pay (gross)': r2(m.pay), 'Idle hrs': r2(m.idleHrs), 'Vehicle cost': r2(m.cost), Net: r2(m.net),
    'Est. gallons': r2(m.gallons), 'Est. gas $': r2(m.gasCost), 'Station / zone': m.s.station || m.s.zone || '', Stops: m.s.stops ?? '', Packages: m.s.packages ?? '', 'Expected pay': m.s.expectedPay ?? '', Notes: m.s.notes || '',
  }));
  const orderRows = orders.map(r => ({
    Date: r.shift.date, Vehicle: r.v?.name || '', 'Trip #': r.o.tripNo || '', Type: C.ORDER_TYPES[r.type] || r.type, Status: r.o.status || '', Store: r.store, Zone: r.zone, Items: r.items ?? '',
    Base: r2(n(r.o.base)), Promotion: r2(n(r.o.promo)), 'Tip (est)': r2(n(r.o.tipEst)), 'Tip (final)': has(r.o.tipFinal) ? r2(r.o.tipFinal) : '', Pay: r2(r.pay),
    'Est. miles': r2(n(r.o.estMiles)), 'Miles used': r2(r.miles), 'Spark est. min': r.o.estMins ?? '', 'Actual min': r.times.total != null ? r2(r.times.total) : '',
    'Shop/wait min': r.times.shop != null ? r2(r.times.shop) : '', 'Drive min': r.times.drive != null ? r2(r.times.drive) : '', 'Odometer at delivery': r.o.endOdo ?? '', 'Idle min': r2(n(r.o.idleMin)), 'Vehicle cost': r2(r.cost), Net: r2(r.net), Notes: r.o.notes || '',
  }));
  const mileage = shifts.filter(m => m.done && m.miles > 0).map(m => ({
    Date: m.date, Vehicle: m.v?.name || '', 'Start odometer': m.s.startOdo ?? '', 'End odometer': m.s.endOdo ?? '', Miles: r2(m.miles),
    Purpose: `Delivery - ${C.PLATFORMS[m.s.platform]}`, 'Odometer-based': m.odoMiles != null ? 'Yes' : 'No (entered/estimated)',
  }));
  const fuel = S.fills.filter(f => inR(f.ts, range)).sort((a, b) => a.ts - b.ts).map(f => ({
    Date: C.ymd(f.ts), Vehicle: vName(D, f.vehicleId), Odometer: f.odo ?? '', 'Trip odometer': f.tripOdo ?? '', Gallons: r2(f.gallons), 'Price/gal': r2(f.price), Total: r2(n(f.gallons) * n(f.price)), 'Full tank': f.full ? 'Yes' : 'No',
  }));
  const tanksX = S.vehicles.flatMap(v => C.tanks(v.id, D.shifts.filter(m => m.s.vehicleId === v.id && m.done).map(m => m.s)).map(t => ({ t, v }))).filter(x => inR(x.t.fill.ts, range)).sort((a, b) => a.t.fill.ts - b.t.fill.ts).map(({ t, v }) => ({
    'Fill-up': C.ymd(t.fill.ts), Vehicle: v.name, Gallons: r2(t.gallons), 'Cost': r2(t.cost), 'Trip miles': t.miles != null ? r2(t.miles) : '', MPG: t.mpg ? r2(t.mpg) : '', 'Shifts on tank': t.under.length, 'Tracked (work) miles': r2(t.biz), 'Untracked miles': t.personalMiles != null ? r2(t.personalMiles) : '', 'Untracked gas $': t.personalCost != null ? r2(t.personalCost) : '' }));
  const expenses = S.expenses.filter(e => inR(e.ts, range)).sort((a, b) => a.ts - b.ts).map(e => ({ Date: C.ymd(e.ts), Vehicle: vName(D, e.vehicleId), Category: e.category, Amount: r2(e.amount), Note: e.note || '' }));
  const missed = shifts.filter(m => m.isLost || m.paidCancel).map(m => ({
    Date: m.date, Platform: C.PLATFORMS[m.s.platform], Status: C.STATUS[m.status], 'Expected pay': r2(n(m.s.expectedPay)), 'Pay lost': r2(m.lost), 'Paid anyway': r2(m.paidCancel ? m.pay : 0), Reason: m.s.notes || '',
  }));
  // monthly summary
  const months = [...new Set(shifts.map(m => m.date.slice(0, 7)))].sort();
  const summary = [];
  for (const mo of months) for (const p of Object.keys(C.PLATFORMS)) {
    const g = shifts.filter(m => m.date.startsWith(mo) && m.s.platform === p && (m.done || m.paidCancel));
    if (!g.length) continue;
    const t = ST.totals(g);
    summary.push({ Month: mo, Platform: C.PLATFORMS[p], Shifts: g.length, Hours: r2(t.hours), Miles: r2(t.miles), 'Gross pay': r2(t.pay), 'Vehicle cost': r2(t.cost), Net: r2(t.net), 'Net / hr': t.netHr != null ? r2(t.netHr) : '' });
  }
  const income = shifts.filter(m => m.pay > 0).map(m => ({ Date: m.date, Platform: C.PLATFORMS[m.s.platform], Description: m.paidCancel ? 'Cancelled block (paid)' : 'Delivery earnings', Amount: r2(m.pay) }));
  return { D, shifts, summary, shiftRows, orderRows, mileage, fuel, tanksX, expenses, missed, income };
}

const qcsv = rows => { if (!rows.length) return ''; const k = Object.keys(rows[0]); const q = v => { v = String(v ?? ''); return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }; return [k.join(','), ...rows.map(r => k.map(c => q(r[c])).join(','))].join('\r\n') + '\r\n'; };
const csv = rows => { if (!rows.length) return ''; const k = Object.keys(rows[0]); const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`; return [k.map(q).join(','), ...rows.map(r => k.map(c => q(r[c])).join(','))].join('\r\n'); };

export async function exportXlsx(range, share) {
  const t = tables(range); const wb = XLSX.utils.book_new();
  const add = (name, rows) => {
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Note: 'No data in this period' }]);
    const keys = Object.keys(rows[0] || { Note: 1 }); ws['!cols'] = keys.map(k => ({ wch: Math.max(k.length + 2, 11) }));
    ws['!freeze'] = { xSplit: 0, ySplit: 1 }; XLSX.utils.book_append_sheet(wb, ws, name);
  };
  add('Summary', t.summary); add('Shifts', t.shiftRows); add('Orders', t.orderRows); add('Mileage Log', t.mileage);
  add('Fuel', t.fuel); add('Tanks & MPG', t.tanksX); add('Expenses', t.expenses); add('Missed & Cancelled', t.missed);
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return deliver(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `Delivery-Data-${range.label}.xlsx`.replace(/\s+/g, '-'), share);
}
export async function exportCsv(kind, range, share) {
  const t = tables(range);
  const mdy = d => { const [y, m, dd] = String(d).split('-'); return `${m}/${dd}/${y}`; };
  const place = 'Colorado Springs, CO';
  let text, name;
  if (kind === 'income') { text = csv(t.income); name = 'Income'; }
  else if (kind === 'mileage_qb') { // QuickBooks trip-log layout (matches its own "Download trips" file)
    text = qcsv(t.mileage.map(r => ({ Date: mdy(r.Date), Type: 'Business', 'Trip Purpose': r.Purpose, Vehicle: r.Vehicle, 'Start Address': place, 'End Address': place, Distance: r.Miles, Deduction: 0, 'Logging Method': 'Manual' })));
    name = 'QuickBooks-Mileage';
  } else if (kind === 'mileage_miq') { // MileIQ / QBSE import layout
    text = qcsv(t.mileage.map(r => ({ START_DATE: mdy(r.Date), END_DATE: mdy(r.Date), CATEGORY: 'Business', START: place, STOP: place, MILES: r.Miles, MILES_VALUE: '', PARKING: '', TOLLS: '', TOTAL: '', VEHICLE: r.Vehicle, PURPOSE: r.Purpose, NOTES: '' })));
    name = 'MileIQ-Format-Mileage';
  } else { text = csv(t.mileage.map(({ 'Odometer-based': _, ...r }) => r)); name = 'Mileage-Log'; }
  return deliver(new Blob([text], { type: 'text/csv' }), `${name}-${range.label}.csv`.replace(/\s+/g, '-'), share);
}
export async function exportPdf(range, share) {
  const t = tables(range); const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const W = doc.internal.pageSize.getWidth(); let y = 48;
  doc.setFontSize(18); doc.text('Delivery Driving Report', 40, y); y += 20;
  doc.setFontSize(10); doc.setTextColor(110); doc.text(`Period: ${range.label}    Generated: ${new Date().toLocaleDateString()}`, 40, y); doc.setTextColor(0); y += 18;
  const tot = ST.totals(t.shifts);
  const tab = (head, body, opts = {}) => { doc.autoTable({ startY: y, head: [head], body, styles: { fontSize: 8, cellPadding: 3 }, headStyles: { fillColor: [30, 90, 90] }, margin: { left: 40, right: 40 }, ...opts }); y = doc.lastAutoTable.finalY + 18; };
  doc.setFontSize(12); doc.text('Totals', 40, y); y += 6;
  tab(['Gross pay', 'Vehicle cost', 'Net', 'Hours', 'Miles', 'Shifts'], [[C.money(tot.pay), C.money(tot.cost), C.money(tot.net), C.num(tot.hours), C.num(tot.miles), String(tot.n)]]);
  doc.setFontSize(12); doc.text('Income by platform', 40, y); y += 6;
  const plat = ST.groupShifts(t.shifts, m => m.s.platform, k => C.PLATFORMS[k]).sort((a, b) => b.pay - a.pay);
  tab(['Platform', 'Shifts', 'Hours', 'Miles', 'Gross', 'Vehicle cost', 'Net'], plat.map(p => [p.label, p.n, C.num(p.hours), C.num(p.miles), C.money(p.pay), C.money(p.cost), C.money(p.net)]));
  doc.setFontSize(12); doc.text('Mileage by vehicle', 40, y); y += 6;
  const veh = ST.groupShifts(t.shifts.filter(m => m.done), m => m.s.vehicleId, k => vName(t.D, k));
  tab(['Vehicle', 'Shifts', 'Business miles', 'Vehicle cost'], veh.map(v => [v.label, v.n, C.num(v.miles), C.money(v.cost)]));
  const lost = t.shifts.filter(m => m.isLost);
  if (lost.length) { doc.setFontSize(12); doc.text('Missed & cancelled shifts', 40, y); y += 6;
    tab(['Date', 'Platform', 'Status', 'Pay lost'], lost.map(m => [m.date, C.PLATFORMS[m.s.platform], C.STATUS[m.status], C.money(m.lost)])); }
  doc.addPage(); y = 48; doc.setFontSize(12); doc.text('Mileage log', 40, y); y += 6;
  tab(['Date', 'Vehicle', 'Start odo', 'End odo', 'Miles', 'Purpose'], t.mileage.map(r => [r.Date, r.Vehicle, r['Start odometer'], r['End odometer'], r.Miles, r.Purpose]));
  const pages = doc.getNumberOfPages(); for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(130); doc.text(`Page ${i} of ${pages}`, W - 90, 760); }
  return deliver(doc.output('blob'), `Delivery-Report-${range.label}.pdf`.replace(/\s+/g, '-'), share);
}
export async function exportBackup(share) {
  S.settings.lastBackup = Date.now(); await saveSettings();
  return deliver(new Blob([JSON.stringify(snapshot())], { type: 'application/json' }), `Delivery-Backup-${C.ymd(Date.now())}.json`, share);
}
