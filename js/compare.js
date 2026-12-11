/* Compare AI: read the SAME bill with each configured provider, side by side, to pick the best. */
'use strict';

const CMP = { blob: null };

PAGES.compare = () => {
  setTop('Compare AI');
  const prov = AI.PROVIDERS.map(p => ({ ...p, key: DB.getSetting(p.keySetting, ''), model: DB.getSetting(p.modelSetting, '') || p.def }));
  const anyKey = prov.some(p => p.key);
  $('page').innerHTML = `
    <div class="note">Scan the <b>same</b> bill with each AI you've set up and compare which reads it best. Add Claude / OpenAI keys in <a href="#/settings">Settings</a> to include them. (Claude & OpenAI are paid; Gemini has a free tier.)</div>
    <div class="card">
      <div class="row-flex"><button class="btn pri" id="cmpPick">📷 Pick / scan a bill</button><span id="cmpWhich" class="muted small"></span></div>
      <div id="cmpImg" style="margin-top:10px"></div>
      <div class="row-flex" style="margin-top:12px">${prov.map(p => `<label class="chip ${p.key ? '' : 'muted'}"><input type="checkbox" class="cmpP" value="${p.id}" ${p.key ? 'checked' : 'disabled'}> ${esc(p.name)}${p.key ? '' : ' — no key'}</label>`).join('')}</div>
      <div class="row-flex" style="margin-top:12px"><button class="btn pri" id="cmpRun" ${anyKey ? '' : 'disabled'}>▶ Read with selected</button><span id="cmpMsg" class="small"></span></div>
    </div>
    <div id="cmpOut" class="grid-cmp"></div>`;
  const name = id => (prov.find(x => x.id === id) || {}).name || id;
  const showImg = async () => {
    if (!CMP.blob) return;
    $('cmpWhich').textContent = CMP.blob.name || 'bill selected';
    if (/^image\//.test(CMP.blob.type)) $('cmpImg').innerHTML = `<img src="${URL.createObjectURL(CMP.blob)}" alt="" style="max-height:220px;max-width:100%;border:1px solid var(--line);border-radius:10px">`;
    else $('cmpImg').innerHTML = '<span class="pill">PDF selected</span>';
  };
  if (CMP.blob) showImg();
  $('cmpPick').onclick = async () => {
    let blob = null;
    if (window.Scanner && Scanner.available()) { const r = await Scanner.open(); if (r === null) return; if (r && !r.error) blob = r; }
    if (!blob) { const f = await pickFile('image/*,application/pdf', false, false); if (!f.length) return; blob = f[0]; }
    CMP.blob = blob; showImg(); $('cmpOut').innerHTML = '';
  };
  $('cmpRun').onclick = async () => {
    const sel = [...document.querySelectorAll('.cmpP:checked')].map(c => c.value);
    if (!CMP.blob) return toast('Pick a bill first');
    if (!sel.length) return toast('Tick at least one AI');
    $('cmpOut').innerHTML = sel.map(id => `<div class="card" id="cmp-${id}"><h2>${esc(name(id))}</h2><div class="small muted"><span class="spin"></span> reading…</div></div>`).join('');
    for (const id of sel) {
      const p = prov.find(x => x.id === id), t0 = performance.now();
      try { const bill = await AI.readBillWith(id, [CMP.blob]); const ms = Math.round(performance.now() - t0); p.model = DB.getSetting(p.modelSetting, '') || p.def; const el = $('cmp-' + id); if (el) el.outerHTML = cmpCard(p, { bill, ms }); }
      catch (e) { const el = $('cmp-' + id); if (el) el.outerHTML = cmpCard(p, { error: e.message }); }
    }
    toast('Done — compare the columns and pick the AI with the fewest wrong cells');
  };
};

function cmpCard(p, r) {
  if (r.error) return `<div class="card" id="cmp-${p.id}"><h2>${esc(p.name)}</h2><div class="small muted">${esc(p.model)}</div><div class="note bad" style="margin-top:8px">${esc(r.error)}</div></div>`;
  const b = r.bill, net = DB.r2x(b.lines.reduce((a, l) => a + DB.num(l.net), 0));
  const tot = b.billTotal ? (Math.abs(b.billTotal - net) <= Math.max(2, net * 0.01) ? '<span class="pill ok">matches bill total</span>' : '<span class="pill warn">bill total ' + money(b.billTotal) + '</span>') : '';
  return `<div class="card" id="cmp-${p.id}"><h2>${esc(p.name)} <span class="sub">${r.ms} ms</span></h2>
    <div class="small muted">${esc(p.model)}</div>
    <div class="small" style="margin:8px 0"><b>${esc(b.distributorMatch ? b.distributorMatch.name : (b.distributorRaw || '?'))}</b> · Inv ${esc(b.invoiceNo || '?')} · ${b.lines.length} line(s) · <b>${money(net)}</b> ${tot}</div>
    <div class="tw"><table class="t"><thead><tr><th>Item</th><th>Batch</th><th>Exp</th><th class="n">Qty</th><th class="n">Free</th><th class="n">MRP</th><th class="n">Rate</th><th class="n">GST</th><th class="n">Net</th></tr></thead><tbody>
    ${b.lines.map(l => `<tr><td>${esc(l.item)}</td><td>${esc(l.batch)}</td><td>${esc(l.exp)}</td><td class="n">${qty(l.qty)}</td><td class="n">${qty(l.free)}</td><td class="n">${DB.num(l.mrp).toFixed(2)}</td><td class="n">${DB.num(l.rate).toFixed(2)}</td><td class="n">${qty(DB.num(l.cgst) + DB.num(l.sgst))}</td><td class="n">${money(l.net)}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">No lines read.</td></tr>'}
    </tbody></table></div></div>`;
}
