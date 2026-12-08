// Bills and GST papers: the GST working (lib/gst.js), and the papers made for
// a paid pickup and for our own sales (lib/tax-docs.js).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const gst = require('../lib/gst');
const {
  pool, client, adminLogin, makeRequest, cleanUp,
} = require('./helpers');

after(cleanUp);

test('GST working: reverse charge, seller invoice, TDS, TCS, words', () => {
  const items = [
    { material: 'Iron', hsn: '7204', gstRate: 18, amount: 3000 },
    { material: 'Newspaper', hsn: '4707', gstRate: 5, amount: 1000 },
  ];
  // Unregistered seller in Delhi: GST only on the metal, paid by us.
  const local = gst.purchase(items, { pincode: '110020' }, { gstin: '07ABCDE1234F1Z5' });
  assert.equal(local.registered, false);
  assert.equal(local.intraState, true);
  assert.equal(local.rcm.taxable, 3000);
  assert.deepEqual(local.rcm.tax, {
    cgst: 270, sgst: 270, igst: 0, total: 540,
  });
  assert.equal(local.sellerInvoice, null);
  // From Haryana: IGST.
  const haryana = gst.purchase(items, { pincode: '122001' }, { gstin: '07ABCDE1234F1Z5' });
  assert.equal(haryana.rcm.tax.igst, 540);
  // Registered seller: their invoice carries GST on every line; TDS only over ₹2.5 lakh of metal.
  const reg = gst.purchase(items, { gstin: '07AAACB1234C1Z1' }, { gstin: '07ABCDE1234F1Z5' });
  assert.equal(reg.rcm, null);
  assert.equal(reg.sellerInvoice.tax.total, 590);
  assert.equal(reg.sellerInvoice.total, 4590);
  assert.equal(reg.gstTds, null);
  const big = gst.purchase([{ material: 'Iron', hsn: '7204', gstRate: 18, amount: 300000 }], { gstin: '07AAACB1234C1Z1' }, { gstin: '07ABCDE1234F1Z5' });
  assert.equal(big.gstTds.tax.total, 6000);
  // Our sale: 1% TCS on the value including GST.
  const sale = gst.sale([{ description: 'Iron', hsn: '7204', qty: 1000, rate: 30, gstRate: 18 }], { gstin: '06AAACB1234C1Z1' }, { gstin: '07ABCDE1234F1Z5' });
  assert.equal(sale.intraState, false);
  assert.equal(sale.tax.igst, 5400);
  assert.equal(sale.tcs.amount, 354);
  assert.equal(sale.roundedTotal, 35754);
  assert.equal(gst.inWords(125050.5), 'Rupees One Lakh Twenty Five Thousand Fifty and Fifty Paise Only');
  assert.equal(gst.financialYear(new Date('2027-03-31T12:00:00Z')), '2026-27');
  assert.equal(gst.financialYear(new Date('2027-04-01T12:00:00Z')), '2027-28');
  assert.equal(gst.rateTaxError({ hsn: '72' }), 'The HSN code should be 4 to 8 digits.');
  assert.equal(gst.rateTaxError({ hsn: '7204', gst_rate: '18' }), null);
});

async function paidPickup(company, extra = {}) {
  const r = await makeRequest({ company, status: 'completed' });
  await pool.query(
    `UPDATE pickup_requests SET weighed_items = $2, weighed_kg = 110, amount_due = 9000, amount_paid = 9000, payment_method = 'cash',
       paid_at = NOW(), weighed_at = NOW(), gstin = $3 WHERE id = $1`,
    [r.id, JSON.stringify([
      { material: 'Iron', unit: 'per kg', rate: 30, qty: 100, kg: 100, amount: 3000 },
      { material: 'Copper', unit: 'per kg', rate: 600, qty: 10, kg: 10, amount: 6000 },
    ]), extra.gstin || null]
  );
  return r;
}

test('pickup papers: drafts without our GSTIN, numbered once it is set', async () => {
  const { rows: [before] } = await pool.query("SELECT value FROM app_settings WHERE key = 'legal'");
  const admin = await adminLogin();
  try {
    const blank = { entityName: '', gstin: '', officer: {}, recyclers: [] };
    assert.equal((await admin.put('/api/admin/legal', blank)).status, 200);
    const r = await paidPickup('Test Bills Co');

    // Not paid yet: no papers.
    const unpaid = await makeRequest({ company: 'Test Bills Unpaid' });
    assert.equal((await admin.get(`/api/admin/tax/requests/${unpaid.id}`)).data.ready, false);

    let list = await admin.get(`/api/admin/tax/requests/${r.id}`);
    assert.equal(list.status, 200);
    assert.equal(list.data.draft, true);
    assert.deepEqual(list.data.papers.map((p) => p.kind), ['pv', 'si', 'rv'], 'no GSTIN, metal: reverse charge');
    let page = await admin.page(`/api/admin/tax/requests/${r.id}/si`);
    assert.ok(page.includes('DRAFT'));
    assert.ok(page.includes('810.00') && page.includes('10,620.00'), '18% of ₹9,000 under reverse charge, as CGST + SGST');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM tax_documents WHERE request_id = $1', [r.id])).rows[0].n, 0, 'drafts use no numbers');

    assert.equal((await admin.put('/api/admin/legal', { ...blank, entityName: 'Test Traders LLP', gstin: '07ABCDE1234F1Z5' })).status, 200);
    page = await admin.page(`/api/admin/tax/requests/${r.id}/pv`);
    assert.ok(!page.includes('DRAFT'));
    const number = /PV\/\d{4}-\d{2}\/\d{4}/.exec(page)[0];
    assert.ok(number.length <= 16, 'GST invoice numbers are at most 16 characters');
    // Opening it again shows the same paper.
    assert.ok((await admin.page(`/api/admin/tax/requests/${r.id}/pv`)).includes(number));
    // The seller sees their purchase voucher from the quote link, but not our RCM papers.
    assert.ok((await client().page(`/quote/${r.token}/papers/pv`)).includes(number));
    assert.equal((await fetch(`${process.env.TEST_BASE_URL}/quote/${r.token}/papers/si`)).status, 404);

    // Cancelling (owner) and opening again gives the next number.
    list = await admin.get(`/api/admin/tax/requests/${r.id}`);
    const pv = list.data.papers.find((p) => p.kind === 'pv');
    assert.equal((await admin.post(`/api/admin/tax/papers/${pv.id}/cancel`, {})).status, 400, 'reason needed');
    assert.equal((await admin.post(`/api/admin/tax/papers/${pv.id}/cancel`, { reason: 'Test wrong weight' })).status, 200);
    const again = await admin.page(`/api/admin/tax/requests/${r.id}/pv`);
    assert.notEqual(/PV\/\d{4}-\d{2}\/\d{4}/.exec(again)[0], number);

    // A registered seller: details for their invoice, and they can upload it.
    const reg = await paidPickup('Test Bills Registered', { gstin: '07AAACB1234C1Z1' });
    list = await admin.get(`/api/admin/tax/requests/${reg.id}`);
    assert.deepEqual(list.data.papers.map((p) => p.kind), ['pv', 'sd']);
    assert.ok((await client().page(`/quote/${reg.token}/papers/sd`)).includes('10,620.00'), 'their invoice total with GST');
    assert.ok((await client().page(`/quote/${reg.token}`)).includes('seller-invoice-form'));
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('%PDF-1.4 test')], { type: 'application/pdf' }), 'invoice.pdf');
    const up = await client().post(`/api/quote/${reg.token}/seller-invoice`, form);
    assert.equal(up.status, 201, up.data.error);
    const noUpload = new FormData();
    noUpload.append('file', new Blob([Buffer.from('%PDF-1.4 test')], { type: 'application/pdf' }), 'invoice.pdf');
    assert.equal((await client().post(`/api/quote/${r.token}/seller-invoice`, noUpload)).status, 409, 'only for registered sellers');

    // The month's register.
    const register = await admin.get('/api/admin/tax/register');
    assert.equal(register.status, 200);
    assert.ok(register.data.papers.some((p) => p.requestId === r.id && p.cancelled));
    assert.ok(register.data.totals.reverseChargeTax >= 0);
  } finally {
    await pool.query("DELETE FROM tax_documents WHERE request_id IN (SELECT id FROM pickup_requests WHERE company_name LIKE 'Test %')");
    if (before) await pool.query("UPDATE app_settings SET value = $1 WHERE key = 'legal'", [before.value]);
    else await pool.query("DELETE FROM app_settings WHERE key = 'legal'");
  }
});

test('sales invoices: checked, TCS added, drafts deletable', async () => {
  const admin = await adminLogin();
  const { rows: [before] } = await pool.query("SELECT value FROM app_settings WHERE key = 'legal'");
  try {
    await admin.put('/api/admin/legal', {
      entityName: '', gstin: '', officer: {}, recyclers: [],
    });
    const bad = await admin.post('/api/admin/tax/sales', { buyer: { name: 'Test Buyer', address: 'Bawana' }, items: [{ description: 'Iron', hsn: '72', qty: 1, rate: 1, gstRate: 18 }] });
    assert.equal(bad.status, 400);
    const made = await admin.post('/api/admin/tax/sales', {
      buyer: {
        name: 'Test Buyer Steels', address: 'Bawana Industrial Area, Delhi', gstin: '07AAACB1234C1Z1',
      },
      items: [{
        description: 'Iron scrap', hsn: '7204', qty: 1000, unit: 'kg', rate: 30, gstRate: 18,
      }],
    });
    assert.equal(made.status, 201, made.data.error);
    assert.equal(made.data.number, null, 'a draft without our GSTIN');
    const page = await admin.page(`/api/admin/tax/papers/${made.data.id}`);
    assert.ok(page.includes('TCS') && page.includes('35,754.00') && page.includes('CGST'));
    assert.equal((await admin.del(`/api/admin/tax/papers/${made.data.id}`)).status, 200);
  } finally {
    await pool.query("DELETE FROM tax_documents WHERE kind = 'inv' AND data->'party'->>'company' LIKE 'Test %'");
    if (before) await pool.query("UPDATE app_settings SET value = $1 WHERE key = 'legal'", [before.value]);
    else await pool.query("DELETE FROM app_settings WHERE key = 'legal'");
  }
});
