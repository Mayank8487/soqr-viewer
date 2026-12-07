const express = require('express');
const crypto = require('crypto');

const app = express();
app.use(express.json({ limit: '1mb' }));

const API_KEY = process.env.API_KEY;
const PORT = process.env.PORT || 3000;
const TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 din baad link expire
const TOKEN_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;

// Memory store: token -> { document, savedAt }
// Note: Render restart par ye data chala jaata hai. Production ke liye database use karein.
const store = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [token, entry] of store) {
    if (now - entry.savedAt > TTL_MS) store.delete(token);
  }
}, 60 * 60 * 1000).unref();

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function money(value) {
  const n = Number(value) || 0;
  return '₹ ' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function field(label, value) {
  return `<div class="field"><div class="lbl">${esc(label)}</div><div class="val">${esc(value) || '&nbsp;'}</div></div>`;
}

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; background: #f3f6fb; color: #1b2430; }
  .card { max-width: 980px; margin: 16px auto; background: #fff; border-radius: 10px; padding: 20px; box-shadow: 0 2px 8px rgba(0,0,0,.08); }
  h1 { font-size: 20px; margin: 0 0 6px; }
  .badge { display: inline-block; font-size: 12px; color: #0a6b4b; background: #e6f7f0; border: 1px solid #9fe0c7; border-radius: 14px; padding: 3px 10px; }
  .head { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #e5e9f0; padding-bottom: 10px; margin-bottom: 14px; flex-wrap: wrap; gap: 8px; }
  h2 { font-size: 16px; border-left: 4px solid #2563eb; padding-left: 8px; margin: 18px 0 10px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 8px; }
  .field { background: #f8fafc; border: 1px solid #e3e8ef; border-radius: 6px; padding: 8px 10px; }
  .lbl { font-size: 11px; color: #6b7785; text-transform: uppercase; letter-spacing: .03em; }
  .val { font-size: 14px; font-weight: bold; margin-top: 3px; word-break: break-word; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 6px; }
  th, td { border: 1px solid #e3e8ef; padding: 7px 8px; text-align: left; vertical-align: top; }
  th { background: #eef4ff; color: #1e3a8a; }
  td.r, th.r { text-align: right; }
  .total { font-size: 16px; font-weight: bold; text-align: right; margin-top: 12px; }
  .msg { text-align: center; padding: 40px 10px; font-size: 15px; }
  .table-wrap { overflow-x: auto; }
</style>
</head>
<body>
  <div class="card">${body}</div>
</body>
</html>`;
}

function renderOrder(d) {
  const lines = Array.isArray(d.lines) ? d.lines : [];

  const rows = lines.map(l => `
    <tr>
      <td>${esc(l.lineNo)}</td>
      <td>${esc(l.type)}</td>
      <td>${esc(l.no)}</td>
      <td>${esc(l.description)}</td>
      <td>${esc(l.location)}</td>
      <td class="r">${esc(l.quantity)}</td>
      <td>${esc(l.uom)}</td>
      <td class="r">${money(l.unitPrice)}</td>
      <td class="r">${money(l.amountInclVat)}</td>
    </tr>`).join('');

  const body = `
    <div class="head">
      <h1>Sales Order: ${esc(d.documentNo)}</h1>
      <span class="badge">Read-only View</span>
    </div>

    <h2>General</h2>
    <div class="grid">
      ${field('Order No.', d.documentNo)}
      ${field('Status', d.status)}
      ${field('Customer No.', d.customerNo)}
      ${field('Customer Name', d.customerName)}
      ${field('Contact', d.contact)}
      ${field('Order Date', d.orderDate)}
      ${field('Posting Date', d.postingDate)}
      ${field('External Document No.', d.externalDocNo)}
      ${field('Currency', d.currency || 'INR')}
    </div>

    <h2>Shipping</h2>
    <div class="grid">
      ${field('Ship-to Name', d.shipToName)}
      ${field('Ship-to Address', d.shipToAddress)}
      ${field('City / Post Code', [d.shipToCity, d.shipToPostCode].filter(Boolean).join(' / '))}
      ${field('Ship-to Contact', d.shipToContact)}
      ${field('Location Code', d.locationCode)}
      ${field('Shipment Method', d.shipmentMethod)}
    </div>

    <h2>Lines</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Line</th><th>Type</th><th>No.</th><th>Description</th><th>Location</th>
            <th class="r">Qty</th><th>UOM</th><th class="r">Unit Price</th><th class="r">Amount incl. VAT</th>
          </tr>
        </thead>
        <tbody>${rows || '<tr><td colspan="9">Koi line nahi hai</td></tr>'}</tbody>
      </table>
    </div>

    <div class="total">Amount: ${money(d.amount)}</div>
    <div class="total">Total (incl. VAT): ${money(d.amountInclVat)}</div>`;

  return page(`Sales Order: ${d.documentNo}`, body);
}

app.get('/health', (req, res) => res.json({ ok: true }));

app.post('/api/documents', (req, res) => {
  if (!API_KEY) return res.status(500).json({ error: 'Server par API_KEY set nahi hai' });

  const key = req.get('x-api-key') || '';
  if (!safeEqual(key, API_KEY)) return res.status(401).json({ error: 'Unauthorized' });

  const { token, document } = req.body || {};
  if (!TOKEN_RE.test(token || '')) return res.status(400).json({ error: 'Invalid token' });
  if (!document || typeof document !== 'object') return res.status(400).json({ error: 'Invalid document' });

  store.set(token.toUpperCase(), { document, savedAt: Date.now() });
  res.json({ ok: true });
});

app.get('/sales-order-view', (req, res) => {
  const token = String(req.query.token || '').toUpperCase();

  if (!TOKEN_RE.test(token)) {
    return res.status(400).send(page('Galat link', '<div class="msg">Ye link galat hai.</div>'));
  }

  const entry = store.get(token);
  if (!entry) {
    return res.status(404).send(page('Not found',
      '<div class="msg">Ye link expire ho chuka hai ya data available nahi hai.</div>'));
  }

  res.send(renderOrder(entry.document));
});

app.listen(PORT, () => console.log(`Viewer running on port ${PORT}`));
