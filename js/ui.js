// Small UI helpers: escaping, sheets, forms, bars, toast.
import * as C from './calc.js';

export const $ = (s, r = document) => r.querySelector(s);
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastT;
export function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2600); }

let onClose = null;
export function openSheet(html, mount) {
  const root = $('#sheetRoot'); root.innerHTML = `<div class="ov"><div class="sh">${html}</div></div>`;
  const ov = root.firstElementChild; ov.addEventListener('mousedown', e => { if (e.target === ov) closeSheet(); });
  if (mount) mount(ov.firstElementChild);
}
export const sheetOpen = () => !!$('#sheetRoot').innerHTML;
export function closeSheet() { $('#sheetRoot').innerHTML = ''; if (onClose) { onClose(); onClose = null; } }

function fld(f, v) {
  if (f.sep) return `<h3 style="margin-top:18px">${esc(f.sep)}</h3>${f.hint ? `<div class="muted small">${esc(f.hint)}</div>` : ''}`;
  let val = v[f.k]; const nm = `name="${f.k}"`;
  if (f.t === 'dt') val = C.toLocalInput(val);
  if (val == null) val = '';
  const ph = f.ph ? ` placeholder="${esc(f.ph)}"` : '';
  const hint = f.hint ? `<span class="muted small"> ${esc(f.hint)}</span>` : '';
  switch (f.t) {
    case 'check': return `<label class="chk"><input type="checkbox" ${nm} ${val ? 'checked' : ''}> ${esc(f.label)}</label>`;
    case 'select': return `<label class="f">${esc(f.label)}${hint}<select ${nm}>${f.opts.map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
    case 'number': return `<label class="f">${esc(f.label)}${hint}<input ${nm} type="number" inputmode="decimal" step="any" value="${esc(val)}"${ph}></label>`;
    case 'dt': return `<label class="f">${esc(f.label)}${hint}<input ${nm} type="datetime-local" value="${esc(val)}"></label>`;
    case 'time': return `<label class="f">${esc(f.label)}${hint}<input ${nm} type="time" value="${esc(val)}"></label>`;
    case 'date': return `<label class="f">${esc(f.label)}${hint}<input ${nm} type="date" value="${esc(val)}"></label>`;
    case 'area': return `<label class="f">${esc(f.label)}${hint}<textarea ${nm} rows="${f.rows || 3}"${ph}>${esc(val)}</textarea></label>`;
    case 'list': return `<label class="f">${esc(f.label)}${hint}<input ${nm} list="dl_${f.k}" value="${esc(val)}"${ph}><datalist id="dl_${f.k}">${(f.opts || []).map(o => `<option value="${esc(o)}">`).join('')}</datalist></label>`;
    default: return `<label class="f">${esc(f.label)}${hint}<input ${nm} type="text" value="${esc(val)}"${ph}></label>`;
  }
}
export function readForm(root, fields) {
  const o = {};
  for (const f of fields) {
    if (f.sep) continue; const el = root.querySelector(`[name="${f.k}"]`); if (!el) continue;
    if (f.t === 'check') o[f.k] = el.checked;
    else if (f.t === 'number') o[f.k] = el.value === '' ? null : +el.value;
    else if (f.t === 'dt') o[f.k] = C.fromLocalInput(el.value);
    else if (f.t === 'select' && f.num) o[f.k] = +el.value;
    else o[f.k] = el.value.trim ? el.value.trim() : el.value;
  }
  return o;
}
export function formSheet({ title, fields, vals = {}, onSave, onDelete, saveLabel = 'Save', note, after, top = '', mount, another }) {
  openSheet(`<h2>${esc(title)}</h2>${note ? `<p class="muted small">${note}</p>` : ''}${top}<form id="frm" onsubmit="return false">${fields.map(f => fld(f, vals)).join('')}</form>
    <div class="row" style="margin-top:18px">${onDelete ? '<button class="danger" id="fDel">Delete</button>' : ''}<span class="grow"></span><button class="ghost" id="fCancel">Cancel</button>${another ? '<button class="ghost" id="fAnother">Save + add another</button>' : ''}<button class="primary" id="fSave">${esc(saveLabel)}</button></div>`, root => {
    root.querySelector('#fCancel').onclick = closeSheet; if (mount) mount(root);
    root.querySelector('#fSave').onclick = async () => {
      const o = readForm(root, fields);
      for (const f of fields) if (f.req && (o[f.k] == null || o[f.k] === '')) { toast(`${f.label} is required`); return; }
      try { await onSave(o); } catch (e) { toast(e.message || 'Could not save'); return; }
      closeSheet(); after && after();
    };
    const an = root.querySelector('#fAnother');
    if (an) an.onclick = async () => {
      const o = readForm(root, fields);
      for (const f of fields) if (f.req && (o[f.k] == null || o[f.k] === '')) { toast(`${f.label} is required`); return; }
      try { await onSave(o); } catch (e) { toast(e.message || 'Could not save'); return; }
      closeSheet(); another();
    };
    if (onDelete) { const d = root.querySelector('#fDel'); let armed = false; d.onclick = async () => { if (!armed) { armed = true; d.textContent = 'Tap again to delete'; return; } await onDelete(); closeSheet(); after && after(); }; }
  });
}

export function infoSheet(html, buttons = []) {
  openSheet(`${html}<div class="row" style="margin-top:16px"><span class="grow"></span>${buttons.map((b, i) => `<button class="${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}<button class="ghost" id="iClose">Close</button></div>`, root => {
    root.querySelector('#iClose').onclick = closeSheet;
    root.querySelectorAll('[data-i]').forEach(el => (el.onclick = async () => { await buttons[+el.dataset.i].run(); }));
  });
}

export const kpi = (l, v, cls = '') => `<div class="kpi"><div class="v ${cls}">${v}</div><div class="l">${esc(l)}</div></div>`;

// horizontal bar list. rows: {label, n, v}. fmt: value formatter.
export function bars(rows, fmt, { minN = 3, empty = 'Not enough data yet.' } = {}) {
  const r = rows.filter(x => x.v != null && isFinite(x.v));
  if (!r.length) return `<div class="muted small">${esc(empty)}</div>`;
  const max = Math.max(...r.map(x => Math.abs(x.v)), 0.0001);
  return r.map(x => `<div class="bar"><div class="nm" title="${esc(x.label)}">${esc(x.label)}</div><div class="track"><div class="fill ${x.v < 0 ? 'neg' : ''} ${x.n < minN ? 'low' : ''}" style="width:${Math.max(2, Math.abs(x.v) / max * 100)}%"></div></div><div class="val">${fmt(x.v)}<span class="muted small"> ·${x.n}</span></div></div>`).join('');
}
