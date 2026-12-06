// Local-only storage. IndexedDB when available, in-memory fallback (preview mode).
const NAME = 'delivery-log', VER = 1;
const STORES = ['vehicles', 'shifts', 'orders', 'fills', 'expenses', 'places', 'meta'];
export const S = { vehicles: [], shifts: [], orders: [], fills: [], expenses: [], places: [], settings: null };
export const status = { persistent: false, memoryOnly: false };
let db = null;

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

const DEFAULT_SETTINGS = {
  id: 'settings', gasPrice: 3.70, countCancelPaid: true, cancelPaidHours: 1,
  activeVehicle: null, zones: ['N COS', 'S COS', 'Falcon', 'Manitou', 'W Park', 'Hwy 115', 'Pueblo', 'Ellicott', 'Briargate'],
  stations: ['DCS3', 'DCS6', 'VMC2', 'WF', 'COS'], lastBackup: null,
};

const open = () => new Promise((res, rej) => {
  const r = indexedDB.open(NAME, VER);
  r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const tx = (store, mode, fn) => new Promise((res, rej) => {
  const t = db.transaction(store, mode); const out = fn(t.objectStore(store));
  t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error);
});

export async function init() {
  try {
    db = await open();
    for (const s of STORES.filter(s => s !== 'meta')) S[s] = (await tx(s, 'readonly', st => st.getAll())) || [];
    const meta = await tx('meta', 'readonly', st => st.getAll());
    S.settings = { ...DEFAULT_SETTINGS, ...(meta.find(m => m.id === 'settings') || {}) };
  } catch (e) {
    status.memoryOnly = true; db = null; S.settings = { ...DEFAULT_SETTINGS };
  }
  try { if (navigator.storage && navigator.storage.persist) status.persistent = await navigator.storage.persist(); } catch (e) { /* ignore */ }
  if (!S.vehicles.length) await seedVehicles();
  if (!S.settings.activeVehicle) { S.settings.activeVehicle = S.vehicles[0].id; await saveSettings(); }
}

async function seedVehicles() {
  const base = { odometer: null, cpm: 0, idleBurn: 0.65, idleWear: 0, mpg: 20 };
  await put('vehicles', { ...base, id: 'veh-taurus', name: 'Taurus', odometer: 152456, cpm: 0.45, idleWear: 2.31, mpg: 20 });
  await put('vehicles', { ...base, id: 'veh-explorer', name: 'Explorer', odometer: 78505, mpg: 17 });
  await put('vehicles', { ...base, id: 'veh-honda', name: 'Honda', mpg: 30 });
}

export async function put(store, obj) {
  if (!obj.id) obj.id = uid();
  const arr = S[store]; const i = arr.findIndex(x => x.id === obj.id);
  if (i >= 0) arr[i] = obj; else arr.push(obj);
  if (db) await tx(store, 'readwrite', st => st.put(obj));
  return obj;
}
export async function del(store, id) {
  S[store] = S[store].filter(x => x.id !== id);
  if (db) await tx(store, 'readwrite', st => st.delete(id));
}
export async function saveSettings() { if (db) await tx('meta', 'readwrite', st => st.put(S.settings)); }

export function snapshot() {
  return { app: 'delivery-log', version: 1, exported: new Date().toISOString(), settings: S.settings, vehicles: S.vehicles, shifts: S.shifts, orders: S.orders, fills: S.fills, expenses: S.expenses, places: S.places };
}
export async function restore(data, { merge = false } = {}) {
  for (const s of ['vehicles', 'shifts', 'orders', 'fills', 'expenses', 'places']) {
    const incoming = data[s] || [];
    if (!merge) { S[s] = []; if (db) await tx(s, 'readwrite', st => st.clear()); }
    for (const o of incoming) {
      if (merge && S[s].some(x => x.id === o.id)) continue;
      await put(s, o);
    }
  }
  if (data.settings && !merge) { S.settings = { ...DEFAULT_SETTINGS, ...data.settings }; await saveSettings(); }
  if (data.settings && merge && data.settings.customPlatforms) { const have = new Set((S.settings.customPlatforms || []).map(p => p.id)); S.settings.customPlatforms = [...(S.settings.customPlatforms || []), ...data.settings.customPlatforms.filter(p => !have.has(p.id))]; await saveSettings(); }
  if (!S.vehicles.length) await seedVehicles();
  if (!S.vehicles.some(v => v.id === S.settings.activeVehicle)) { S.settings.activeVehicle = S.vehicles[0].id; await saveSettings(); }
}
