/* Import the existing PHARMACY_BILL.xlsm workbook (runs on this device, the file is never uploaded). */
'use strict';

const SYSTEM_SHEETS = ['BILL ENTRY', 'MEDICINE SEARCH', 'STOCKS', 'EXPIRY SEARCH', 'SALES INVOICE', 'SALES', 'SALEITEMS', 'GST',
  'PARTY DETAILS', 'PURCHASE DETAILS', 'INVOICEPRINT', 'NET FIX LOG', 'STOCKADJUST', 'STOCKADJUST UNDONE', 'IMPORTFORMATS'];

function loadXLSX() {
  if (window.XLSX) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/xlsx.full.min.js';
    s.onload = res; s.onerror = () => rej(new Error('Could not load the Excel reader.'));
    document.head.appendChild(s);
  });
}

/* Excel serial number -> {y,m,d} */
function serial(v) { const p = XLSX.SSF.parse_date_code(v); return p ? { y: p.y, m: p.m, d: p.d } : null; }
function dateCell(v) {
  if (typeof v === 'number' && v > 20000) { const p = serial(v); return p ? p.y + '-' + String(p.m).padStart(2, '0') + '-' + String(p.d).padStart(2, '0') : ''; }
  return DB.toISO(v);
}
/* Expiry typed as 8/26 sometimes became a date in Excel: turn it back to M/YY the same way the macro did */
function expCell(v) {
  if (typeof v === 'number' && v > 20000) {
    const p = serial(v); if (!p) return '';
    const thisYear = new Date().getFullYear();
    const yy = p.d === 1 ? p.y % 100 : p.y <= thisYear ? p.d : p.y % 100;
    return p.m + '/' + String(yy).padStart(2, '0');
  }
  return DB.expNorm(v);
}
const txt = v => v == null ? '' : String(v).trim();

/* Each field lists header names a distributor's bill might use. Matching is flexible:
   punctuation and spacing are ignored, and a header is matched exactly, then by start, then by contains. */
const ALIAS = {
  billDate: ['bill date', 'invoice date', 'inv date', 'date'],
  invoiceNo: ['invoice no', 'invoice number', 'bill no', 'bill number', 'inv no', 'invoice'],
  distributor: ['distributor name', 'distributor', 'supplier name', 'supplier', 'party name', 'party', 'vendor'],
  item: ['item name', 'product name', 'medicine name', 'product', 'medicine', 'item', 'particulars', 'description'],
  mfg: ['mfg', 'manufacturer', 'company', 'mfr', 'maker', 'comp'],
  hsn: ['hsn code', 'hsn', 'hsncode', 'hsn sac'],
  batch: ['batch no', 'batch number', 'batch', 'bno', 'b no', 'lot no', 'lot'],
  exp: ['exp date', 'expiry date', 'expiry', 'exp dt', 'exp', 'expdt', 'edate'],
  qty: ['quantity', 'qty', 'qnty', 'qty.'],
  free: ['free quantity', 'free qty', 'free', 'scheme qty', 'scheme', 'bonus'],
  mrp: ['mrp', 'm r p', 'mrp rs', 'mrp.'],
  rate: ['rate', 'ptr', 'purchase rate', 'p rate', 'prate'],
  disc: ['discount', 'disc', 'disc %', 'disc percent', 'cd', 'cd %', 'scheme disc'],
  cgst: ['cgst', 'cgst %', 'c gst'],
  sgst: ['sgst', 'sgst %', 's gst'],
  igst: ['igst', 'igst %', 'i gst'],
  gst: ['gst', 'gst %', 'tax', 'gst rate'],
  net: ['net amount', 'net amt', 'net value', 'amount', 'line total', 'net'],
};
const normH = s => txt(s).toLowerCase().replace(/[^a-z0-9]/g, '');
function headMap(row) {
  const h = row.map(normH);
  const out = {}, used = new Set();
  const al = Object.entries(ALIAS).map(([k, names]) => [k, names.map(normH).filter(Boolean)]);
  const pick = test => { for (const [k, cands] of al) { if (out[k] != null) continue; const i = h.findIndex((x, idx) => x && !used.has(idx) && test(x, cands)); if (i >= 0) { out[k] = i; used.add(i); } } };
  pick((x, c) => c.includes(x));                               // exact (ignoring punctuation)
  pick((x, c) => c.some(a => x.startsWith(a) || a.startsWith(x)));   // header starts the alias or vice-versa
  pick((x, c) => c.some(a => a.length >= 3 && x.includes(a)));  // header contains an alias word
  return out;
}

async function importWorkbook(file, onProgress) {
  await loadXLSX();
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
  const purchases = [], parties = [], sales = [], saleItems = [], adjust = [], adjustUndone = [];
  const report = { sheets: 0, lines: 0 };
  const rowsOf = n => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: false });

  for (const name of wb.SheetNames) {
    if (SYSTEM_SHEETS.includes(name.toUpperCase())) continue;
    const rows = rowsOf(name);
    if (!rows.length) continue;
    const h = headMap(rows[0]);
    if (h.item == null || h.qty == null) continue;              // not a distributor sheet
    report.sheets++;
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i], g = k => h[k] == null ? null : r[h[k]];
      const item = txt(g('item'));
      if (!item) continue;
      let cg = DB.num(g('cgst')), sg = DB.num(g('sgst'));
      if (!cg && !sg && DB.num(g('igst'))) { cg = sg = DB.num(g('igst')) / 2; }   // IGST bill: show half as each
      if (!cg && !sg && DB.num(g('gst'))) { cg = sg = DB.num(g('gst')) / 2; }
      purchases.push({
        billDate: dateCell(g('billDate')), invoiceNo: txt(g('invoiceNo')), distributor: txt(g('distributor')) || name,
        item: item.toUpperCase(), mfg: txt(g('mfg')), hsn: txt(g('hsn')), batch: txt(g('batch')).toUpperCase(), exp: expCell(g('exp')),
        qty: DB.num(g('qty')), free: DB.num(g('free')), mrp: DB.num(g('mrp')), rate: DB.num(g('rate')), disc: DB.num(g('disc')),
        cgst: cg, sgst: sg, net: DB.num(g('net')), source: 'excel',
      });
    }
    onProgress && onProgress('Read ' + name);
  }
  report.lines = purchases.length;

  // Party Details: header row has "Distributor Name" in column C
  if (wb.Sheets['Party Details']) {
    const rows = rowsOf('Party Details');
    const hr = rows.findIndex(r => r && txt(r[2]).toLowerCase() === 'distributor name' && txt(r[1]).toLowerCase() === 'sr');
    if (hr >= 0) for (const r of rows.slice(hr + 1)) {
      const n = txt(r[2]); if (!n) continue;
      parties.push({ name: n.toUpperCase(), address: txt(r[3]), gstin: txt(r[4]).toUpperCase(), pan: txt(r[5]).toUpperCase(), phone: txt(r[6]), licence: txt(r[7]) });
    }
  }
  if (wb.Sheets['Sales']) for (const r of rowsOf('Sales').slice(1)) {
    if (!txt(r[1])) continue;
    sales.push({ patient: txt(r[0]), invoiceNo: txt(r[1]), date: dateCell(r[2]), total: DB.num(r[3]), address: txt(r[4]), doctor: txt(r[5]), drReg: txt(r[6]) });
  }
  if (wb.Sheets['SaleItems']) for (const r of rowsOf('SaleItems').slice(1)) {
    if (!txt(r[1])) continue;
    saleItems.push({ date: dateCell(r[0]), item: txt(r[1]).toUpperCase(), qtyPacks: DB.num(r[2]), batch: txt(r[3]).toUpperCase(), invoiceNo: txt(r[4]),
      mrp: DB.num(r[5]), disc: DB.num(r[6]), net: DB.num(r[7]), pack: DB.num(r[8]), strip: DB.num(r[9]), loose: DB.num(r[10]), exp: expCell(r[11]),
      gst: DB.num(r[12]), patient: txt(r[13]), mfg: txt(r[14]), hsn: txt(r[15]), freePcs: DB.num(r[16]) });
  }
  const adj = (n, arr, undone) => { if (wb.Sheets[n]) for (const r of rowsOf(n).slice(1)) {
    if (!txt(r[1])) continue;
    const a = { date: dateCell(r[0]), item: txt(r[1]).toUpperCase(), batch: txt(r[2]).toUpperCase(), add: DB.num(r[3]), reduce: DB.num(r[4]), reason: txt(r[5]), enteredOn: txt(r[6]) };
    if (undone) a.undoneOn = txt(r[7]);
    arr.push(a);
  } };
  adj('StockAdjust', adjust); adj('StockAdjust Undone', adjustUndone, true);

  // Shop details for the invoice header (Sales Invoice A1, B2..B5; phone line from InvoicePrint A4)
  let shop = '';
  const shopInfo = {};
  const cell = (n, a) => { const c = wb.Sheets[n] && wb.Sheets[n][a]; return c ? txt(c.v) : ''; };
  if (wb.Sheets['Sales Invoice']) {
    shop = cell('Sales Invoice', 'A1');
    shopInfo.shopAddress = cell('Sales Invoice', 'B2'); shopInfo.shopGstin = cell('Sales Invoice', 'B3');
    shopInfo.shopLic1 = cell('Sales Invoice', 'B4'); shopInfo.shopLic2 = cell('Sales Invoice', 'B5');
  }
  const ph = cell('InvoicePrint', 'A4').replace(/^phone\s*:?\s*/i, '');
  if (ph) shopInfo.shopPhone = ph.replace(/\s{2,}/g, ', ');

  // the per-distributor sheets also give distributors that are not in Party Details
  const known = new Set(parties.map(p => DB.normKey(p.name)));
  for (const l of purchases) { const k = DB.normKey(l.distributor); if (k && !known.has(k)) { known.add(k); parties.push({ name: k, address: '', gstin: '', pan: '', phone: '', licence: '' }); } }

  return { purchases, parties, sales, saleItems, adjust, adjustUndone, shop, shopInfo, report };
}

/* MERGE the workbook into the existing data (keep old data, add only new rows, skip duplicates). */
const invK = s => String(s || '').toUpperCase().trim();
const sig = parts => parts.map(v => typeof v === 'number' ? DB.r2(v) : DB.normKey(String(v == null ? '' : v))).join('|');
const purSig = l => sig([l.distributor, l.invoiceNo, l.item, l.batch, l.exp, l.qty, l.free, l.mrp, l.rate, l.disc, l.cgst, l.sgst, l.net]);
const itemSig = it => sig([it.date, it.item, it.batch, it.invoiceNo, it.qtyPacks, it.net, it.mrp, it.strip, it.loose, it.freePcs]);
const adjSig = a => sig([a.date, a.item, a.batch, a.add, a.reduce, a.reason, a.enteredOn]);
/* same contents -> same short id on every device, so importing the same bill on the laptop AND the
   phone makes one record after sync (not two). Manually typed bills keep their own random id. */
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
const detUid = (prefix, sigStr) => prefix + cyrb53(sigStr);

async function applyImport(x) {
  const rep = { parties: 0, purchases: 0, pSkip: 0, sales: 0, saleItems: 0, adjust: 0, adjustUndone: 0 };

  // distributors: add new; fill only blank fields on existing ones (never overwrite)
  const pset = new Set(DB.D.parties.map(p => DB.normKey(p.name))), newParties = [];
  for (const p of x.parties) {
    const k = DB.normKey(p.name);
    if (!pset.has(k)) { pset.add(k); p._uid = detUid('pty_', k); newParties.push(p); continue; }
    const ex = DB.D.parties.find(q => DB.normKey(q.name) === k);
    if (ex) { let ch = false; for (const f of ['address', 'gstin', 'pan', 'phone', 'licence']) if (!ex[f] && p[f]) { ex[f] = p[f]; ch = true; } if (ch) await DB.putMany('parties', [ex]); }
  }
  if (newParties.length) { await DB.putMany('parties', newParties); rep.parties = newParties.length; }

  // purchase lines: add only lines not already present (same bill + item + batch + numbers)
  const psig = new Set(DB.D.purchases.map(purSig)), addP = [];
  for (const l of x.purchases) { const s = purSig(l); if (psig.has(s)) { rep.pSkip++; continue; } psig.add(s); l._uid = detUid('pur_', s); addP.push(l); }
  if (addP.length) { await DB.putMany('purchases', addP); rep.purchases = addP.length; }

  // sales header: add invoices not already present
  const sset = new Set(DB.D.sales.map(s => invK(s.invoiceNo)));
  const addS = x.sales.filter(s => { const k = invK(s.invoiceNo); if (sset.has(k)) return false; sset.add(k); s._uid = detUid('sal_', k); return true; });
  if (addS.length) { await DB.putMany('sales', addS); rep.sales = addS.length; }

  const iset = new Set(DB.D.saleItems.map(itemSig));
  const addI = x.saleItems.filter(it => { const s = itemSig(it); if (iset.has(s)) return false; iset.add(s); it._uid = detUid('sit_', s); return true; });
  if (addI.length) { await DB.putMany('saleItems', addI); rep.saleItems = addI.length; }

  const aset = new Set(DB.D.adjust.map(adjSig));
  const addA = x.adjust.filter(a => { const s = adjSig(a); if (aset.has(s)) return false; aset.add(s); a._uid = detUid('adj_', s); return true; });
  if (addA.length) { await DB.putMany('adjust', addA); rep.adjust = addA.length; }

  const uset = new Set(DB.D.adjustUndone.map(a => adjSig(a) + '|' + DB.normKey(a.undoneOn || '')));
  const addU = x.adjustUndone.filter(a => { const s = adjSig(a) + '|' + DB.normKey(a.undoneOn || ''); if (uset.has(s)) return false; uset.add(s); a._uid = detUid('adu_', s); return true; });
  if (addU.length) { await DB.putMany('adjustUndone', addU); rep.adjustUndone = addU.length; }

  if (x.shop && !DB.getSetting('shopName')) await DB.setSetting('shopName', x.shop);
  for (const [k, v] of Object.entries(x.shopInfo || {})) if (v && !DB.getSetting(k)) await DB.setSetting(k, v);
  return rep;
}

/* Export everything back to an Excel file in the same layout (one sheet per distributor) */
async function exportWorkbook() {
  await loadXLSX();
  const wb = XLSX.utils.book_new();
  const H = ['Bill Date', 'Invoice No', 'Distributor Name', 'Item Name', 'Mfg', 'HSN Code', 'Batch No', 'Exp Date', 'Quantity', 'Free Quantity', 'MRP', 'Rate', 'Discount', 'CGST', 'SGST', 'Net Amount'];
  const st = DB.stock().rows;
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Product Name', 'Batch No', 'Purchased', 'Free', 'Total Qty', 'Sold Qty', 'Add Stock', 'Reduce Stock', 'Remaining', 'Total Value'],
    ...st.map(s => [s.name, s.batch, s.pur, s.free, s.total, s.sold, s.add, s.red, s.rem, s.value])]), 'Stocks');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Distributor Name', 'Address', 'GSTIN', 'PAN', 'Phone No', 'Licence No', 'Bills', 'Total Purchase'],
    ...DB.partyStats().map(p => [p.name, p.address, p.gstin, p.pan, p.phone, p.licence, p.bills, p.total])]), 'Party Details');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Patient Name', 'Invoice No', 'Invoice Date', 'Total Invoice Amount', 'Patient Address', 'Doctor Name', 'Dr. Register No'],
    ...DB.D.sales.map(x => [x.patient, x.invoiceNo, DB.showDate(x.date), x.total, x.address, x.doctor, x.drReg])]), 'Sales');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Date', 'Medicine Name', 'Qty Sold (packs)', 'Batch No', 'Invoice No', 'MRP', 'Discount %', 'Net Amount', 'Pack Size', 'Strip Qty', 'Loose Qty', 'Exp Date', 'GST %', 'Patient Name', 'MFG', 'HSN Code', 'Free Qty (pieces)'],
    ...DB.D.saleItems.map(x => [DB.showDate(x.date), x.item, x.qtyPacks, x.batch, x.invoiceNo, x.mrp, x.disc, x.net, x.pack, x.strip, x.loose, x.exp, x.gst, x.patient, x.mfg, x.hsn, x.freePcs])]), 'SaleItems');
  const by = new Map();
  for (const l of DB.D.purchases) { const k = DB.normKey(l.distributor) || 'UNKNOWN'; if (!by.has(k)) by.set(k, []); by.get(k).push(l); }
  const used = new Set(['STOCKS', 'PARTY DETAILS', 'SALES', 'SALEITEMS']);
  for (const [k, ls] of [...by.entries()].sort()) {
    let n = k.replace(/[\\\/\?\*\[\]:]/g, ' ').slice(0, 31).trim(); let i = 2;
    while (used.has(n.toUpperCase())) n = k.slice(0, 28) + ' ' + i++;
    used.add(n.toUpperCase());
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([H, ...ls.map(l => [DB.showDate(l.billDate), l.invoiceNo, l.distributor, l.item, l.mfg, l.hsn, l.batch, l.exp, l.qty, l.free, l.mrp, l.rate, l.disc, l.cgst, l.sgst, l.net])]), n);
  }
  XLSX.writeFile(wb, 'PHARMACY_BILL_export_' + DB.todayISO() + '.xlsx');
}

window.Importer = { importWorkbook, applyImport, exportWorkbook, loadXLSX };
