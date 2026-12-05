// Reads a Spark offer screenshot on the device (no upload). Library + language data are bundled in vendor/ocr.
let loading = null;
function loadLib() {
  if (window.Tesseract) return Promise.resolve();
  return loading || (loading = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/ocr/tesseract.min.js'; s.onload = res; s.onerror = () => rej(new Error('OCR library not available offline')); document.head.appendChild(s); }));
}
// upscale and convert to grayscale: small status-bar and map text reads better
async function prep(file) {
  try {
    const bmp = await createImageBitmap(file); const k = Math.max(1, 2000 / bmp.width);
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d'); g.filter = 'grayscale(1) contrast(1.25)'; g.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(r, 'image/png'));
  } catch (e) { return file; }
}
export async function readImage(file, onProgress) {
  await loadLib();
  const worker = await Tesseract.createWorker('eng', 1, { workerPath: 'vendor/ocr/worker.min.js', corePath: 'vendor/ocr/', langPath: 'vendor/ocr/', gzip: true,
    logger: m => onProgress && m.status === 'recognizing text' && onProgress(m.progress) });
  try {
    const a = (await worker.recognize(file)).data.text; const b = (await worker.recognize(await prep(file))).data.text;
    return [a, b];
  } finally { await worker.terminate(); }
}
const money = s => { const v = parseFloat(String(s).replace(/[, ]/g, '')); return isNaN(v) ? null : v; };
function parseOne(text) {
  const out = {}; const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
  const t = text.replace(/[•·●]/g, ' ');
  let m = t.match(/(\d+)\s*stops?/i); if (m) out.stops = +m[1];
  m = t.match(/([\d.]+)\s*miles?/i); if (m) out.estMiles = parseFloat(m[1]);
  m = t.match(/(?:(\d+)\s*hrs?,?\s*)?(\d+)\s*mins?/i); if (m) out.estMins = (m[1] ? +m[1] * 60 : 0) + +m[2];
  m = t.match(/Trip\s*#?\s*(\d{3,})/i); if (m) out.tripNo = m[1];
  m = t.match(/Estimated\s*total\s*\$?\s*([\d,.]+)/i); if (m) out.total = money(m[1]);
  let promo = 0, found = false;
  for (const l of lines) {
    const v = l.match(/\$\s*([\d,]+\.\d{2})\s*$/); if (!v) continue; const amt = money(v[1]);
    if (/^base/i.test(l)) out.base = amt;
    else if (/estimated\s*total/i.test(l)) out.total = amt;
    else if (/incentive|multiplier|boost|bonus|promo|surge|peak/i.test(l)) { promo += amt; found = true; }
    else if (/\btips?\b/i.test(l)) out.tipEst = amt;
  }
  if (found) out.promo = Math.round(promo * 100) / 100;
  if (/sam'?s\s*club/i.test(text)) out.chain = "Sam's Club"; else if (/walmart/i.test(text)) out.chain = 'Walmart';
  return out;
}

// texts: one string or several OCR passes; first pass wins per field, later passes fill the gaps
export function parseOffer(texts) {
  const out = {};
  for (const t of [].concat(texts)) { const p = parseOne(t); for (const k in p) if (out[k] == null) out[k] = p[k]; }
  // the offer total lets us repair one missed line
  if (out.total != null && out.base != null) {
    const r = Math.round((out.total - out.base - (out.promo || 0) - (out.tipEst || 0)) * 100) / 100;
    if (Math.abs(r) >= 0.02 && r > 0) { if (out.tipEst == null) out.tipEst = r; else out.promo = Math.round(((out.promo || 0) + r) * 100) / 100; out.repaired = true; }
  }
  const sum = (out.base || 0) + (out.promo || 0) + (out.tipEst || 0);
  out.checks = out.total != null ? Math.abs(sum - out.total) < 0.02 : null;
  return out;
}
