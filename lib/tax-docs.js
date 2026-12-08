// Bills and GST papers (worked out by lib/gst.js, drawn by views/tax-doc.ejs).
//
// For a pickup, once it's paid:
//   pv  Purchase voucher: every pickup.
//   si  Self-invoice under reverse charge: seller without a GSTIN, metal scrap.
//   rv  Payment voucher for that reverse-charge purchase.
//   sd  Details for the seller's own GST invoice (seller with a GSTIN). Not
//       numbered: the seller issues the real invoice and uploads it.
// For our own sales (Buy From Us lots to recyclers):
//   inv Tax invoice, with 1% TCS.
//
// Until our legal name and GSTIN are filled in (Admin → Team → Legal
// details) every paper is a DRAFT: worked out fresh each time, with no number,
// so no numbers are used up while testing. After that, a paper gets the next
// number of its series for the financial year the first time it's opened, and
// is kept exactly as issued.
const pool = require('../db/pool');
const gst = require('./gst');
const legal = require('./legal');
const { SHOP_ADDRESS } = require('../data/business');

const KINDS = {
  pv: { prefix: 'PV', title: 'Purchase Voucher' },
  si: { prefix: 'RCM', title: 'Tax Invoice (Self-invoice, Reverse Charge)' },
  rv: { prefix: 'RPV', title: 'Payment Voucher (Reverse Charge)' },
  inv: { prefix: 'INV', title: 'Tax Invoice' },
  sd: { prefix: '', title: 'Details for Your GST Tax Invoice' },
};
const PICKUP_KINDS = ['pv', 'si', 'rv', 'sd'];

const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

async function ours() {
  const v = await legal.get();
  const state = gst.stateFromGstin(v.gstin) || gst.OUR_DEFAULT_STATE;
  return {
    name: v.entityName,
    gstin: v.gstin,
    pan: gst.validGstin(v.gstin) ? v.gstin.slice(2, 12) : '',
    address: v.address || SHOP_ADDRESS.full,
    stateCode: state,
    stateName: gst.stateName(state),
    draft: !v.entityName || !gst.validGstin(v.gstin),
  };
}

// HSN code and GST rate of each material: from Admin → Rates, or worked out
// from the name.
async function materialTaxes() {
  const { rows } = await pool.query('SELECT name, hsn, gst_rate FROM scrap_categories');
  const byName = new Map(rows.map((r) => [r.name.trim().toLowerCase(), r]));
  return (material) => {
    const found = byName.get(String(material || '').trim().toLowerCase());
    const guess = gst.guessHsn(material);
    return {
      hsn: (found && found.hsn) || guess.hsn,
      gstRate: found && found.gst_rate != null ? Number(found.gst_rate) : guess.gstRate,
    };
  };
}

async function loadPickup(requestId) {
  const { rows: [p] } = await pool.query(
    `SELECT id, status, company_name, name, phone, address, pincode, gstin, seller_id_type, seller_id_last4,
            weighed_items, weighed_kg, amount_due, amount_paid, payment_method, payment_reference, bank_reference,
            paid_at, bank_paid_at, weighed_at, delivery_mode, quote_token
     FROM pickup_requests WHERE id = $1`,
    [requestId]
  );
  return p || null;
}

// Is the pickup finished, so its papers can be made?
function readiness(p) {
  if (!p) return { ready: false, reason: 'Request not found.' };
  if (!Array.isArray(p.weighed_items) || !p.weighed_items.length) return { ready: false, reason: 'Available once the scrap is weighed and paid for.' };
  if (p.status !== 'completed') return { ready: false, reason: 'Available once the pickup is paid for.' };
  return { ready: true };
}

function partyFromPickup(p) {
  const registered = gst.validGstin(p.gstin);
  return {
    company: p.company_name || '',
    name: p.name || '',
    address: [p.address, p.pincode].filter(Boolean).join(' '),
    phone: p.phone || '',
    gstin: registered ? p.gstin.toUpperCase() : '',
    idText: !registered && p.seller_id_last4 ? `${p.seller_id_type || 'ID'} ending ${p.seller_id_last4}` : '',
  };
}

const lineOf = (item, taxes) => {
  const t = taxes(item.material);
  return {
    description: item.material,
    hsn: t.hsn,
    gstRate: t.gstRate,
    qty: item.unit === 'lump sum' ? null : Number(item.qty),
    unit: item.unit === 'per tonne' || item.unit === 'per kg' ? 'kg' : item.unit === 'per piece' ? 'pcs' : '',
    rate: Number(item.rate),
    rateUnit: item.unit,
    amount: Number(item.amount),
  };
};

// Everything the pickup's papers are drawn from (not yet a numbered paper).
async function pickupWorking(p) {
  const [us, taxes] = await Promise.all([ours(), materialTaxes()]);
  const items = p.weighed_items
    .filter((item) => item.unit === 'lump sum' || Number(item.qty) > 0)
    .map((item) => lineOf(item, taxes)).map((l) => ({ ...l, material: l.description }));
  const calc = gst.purchase(items, { gstin: p.gstin, pincode: p.pincode }, { gstin: us.gstin });
  const party = { ...partyFromPickup(p), stateCode: calc.sellerState, stateName: gst.stateName(calc.sellerState) };
  const method = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer' }[p.payment_method] || '';
  return {
    us,
    party,
    calc,
    pickup: {
      id: p.id,
      dropOff: p.delivery_mode === 'self',
      weighedAt: p.weighed_at,
      paidAt: p.bank_paid_at || p.paid_at,
      kg: Number(p.weighed_kg),
      amountDue: Number(p.amount_due),
      amountPaid: p.amount_paid == null ? null : Number(p.amount_paid),
      method,
      reference: p.bank_reference || p.payment_reference || '',
      bankPending: p.payment_method === 'bank' && !p.bank_paid_at,
    },
  };
}

// Which papers a pickup has: [{ kind, title }] in the order they're listed.
function kindsFor(calc) {
  const out = ['pv'];
  if (calc.rcm) out.push('si', 'rv');
  if (calc.registered) out.push('sd');
  return out;
}

// The paper's contents, as stored (and drawn by views/tax-doc.ejs).
function compose(kind, w) {
  const { us, party, calc, pickup } = w;
  const base = {
    kind, title: KINDS[kind].title, us, party, pickup, intraState: calc.intraState,
  };
  if (kind === 'pv') {
    return {
      ...base,
      lines: calc.lines.map((l) => ({ ...l, tax: null })),
      taxable: calc.taxable,
      total: calc.taxable,
      registered: calc.registered,
      rcmTax: calc.rcm ? calc.rcm.tax : null,
      sellerTax: calc.sellerInvoice ? calc.sellerInvoice.tax : null,
      gstTds: calc.gstTds,
    };
  }
  if (kind === 'si') {
    return {
      ...base,
      lines: calc.rcm.lines,
      taxable: calc.rcm.taxable,
      tax: calc.rcm.tax,
      total: gst.round2(calc.rcm.taxable + calc.rcm.tax.total),
      placeOfSupply: us.stateName,
    };
  }
  if (kind === 'rv') {
    return {
      ...base,
      lines: calc.rcm.lines,
      taxable: calc.rcm.taxable,
      tax: calc.rcm.tax,
      total: calc.rcm.taxable,
    };
  }
  // sd: what the seller writes on their GST invoice to us.
  return {
    ...base,
    lines: calc.lines,
    taxable: calc.taxable,
    tax: calc.sellerInvoice.tax,
    total: calc.sellerInvoice.total,
    gstTds: calc.gstTds,
    placeOfSupply: us.stateName,
  };
}

const numberOf = (kind, fy, seq) => `${KINDS[kind].prefix}/${fy}/${String(seq).padStart(4, '0')}`;

// Gives the next number in a series. Runs inside a transaction (client).
async function nextNumber(client, kind, fy) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`tax-doc:${kind}:${fy}`]);
  const { rows: [{ seq }] } = await client.query(
    'SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM tax_documents WHERE kind = $1 AND fy = $2',
    [kind, fy]
  );
  return { seq, number: numberOf(kind, fy, seq) };
}

const activeFor = async (requestId, kind) => {
  const { rows } = await pool.query(
    'SELECT * FROM tax_documents WHERE request_id = $1 AND kind = $2 AND cancelled_at IS NULL ORDER BY id DESC LIMIT 1',
    [requestId, kind]
  );
  return rows[0] || null;
};

const fromRow = (row) => ({
  ...row.data, id: row.id, number: row.number, date: row.created_at, cancelledAt: row.cancelled_at, cancelReason: row.cancel_reason,
});

// A pickup paper, ready to draw: { paper } or { error }.
// The first time a numbered paper is opened (not a draft) it's issued.
async function pickupPaper(requestId, kind, { by = null } = {}) {
  if (!PICKUP_KINDS.includes(kind)) return { error: 'Unknown paper.' };
  const p = await loadPickup(requestId);
  const state = readiness(p);
  if (!state.ready) return { error: state.reason };
  if (kind !== 'sd') {
    const issued = await activeFor(requestId, kind);
    if (issued) return { paper: fromRow(issued) };
  }
  const w = await pickupWorking(p);
  if (!kindsFor(w.calc).includes(kind)) return { error: 'This paper is not needed for this pickup.' };
  const data = compose(kind, w);
  if (kind === 'sd' || w.us.draft) return { paper: { ...data, number: null, date: new Date(), draft: w.us.draft } };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Two people opening it at once still get one paper.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`tax-doc-request:${requestId}:${kind}`]);
    const { rows: [again] } = await client.query(
      'SELECT * FROM tax_documents WHERE request_id = $1 AND kind = $2 AND cancelled_at IS NULL LIMIT 1',
      [requestId, kind]
    );
    if (again) {
      await client.query('COMMIT');
      return { paper: fromRow(again) };
    }
    const fy = gst.financialYear(new Date());
    const { seq, number } = await nextNumber(client, kind, fy);
    const { rows: [row] } = await client.query(
      `INSERT INTO tax_documents (kind, fy, seq, number, request_id, data, issued_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [kind, fy, seq, number, requestId, JSON.stringify(data), by]
    );
    await client.query('COMMIT');
    return { paper: fromRow(row) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// The papers list for a pickup (admin and customer): what can be opened.
async function listForPickup(requestId) {
  const p = await loadPickup(requestId);
  const state = readiness(p);
  if (!state.ready) return { ready: false, reason: state.reason, papers: [] };
  const w = await pickupWorking(p);
  const { rows } = await pool.query(
    'SELECT id, kind, number, cancelled_at, created_at FROM tax_documents WHERE request_id = $1 ORDER BY id',
    [requestId]
  );
  const papers = kindsFor(w.calc).map((kind) => {
    const active = rows.find((r) => r.kind === kind && !r.cancelled_at);
    return {
      kind, title: KINDS[kind].title, number: active ? active.number : null, id: active ? active.id : null,
    };
  });
  return {
    ready: true,
    draft: w.us.draft,
    registered: w.calc.registered,
    reverseCharge: Boolean(w.calc.rcm),
    rcmTax: w.calc.rcm ? w.calc.rcm.tax.total : 0,
    gstTds: w.calc.gstTds ? w.calc.gstTds.tax.total : 0,
    papers,
    cancelled: rows.filter((r) => r.cancelled_at).map((r) => ({ id: r.id, kind: r.kind, number: r.number })),
  };
}

// Cancels an issued paper (owner only, in the route). Opening it again issues
// a new one with the next number.
async function cancel(id, reason) {
  const { rows } = await pool.query(
    `UPDATE tax_documents SET cancelled_at = NOW(), cancel_reason = $2
     WHERE id = $1 AND cancelled_at IS NULL RETURNING id, kind, number, request_id`,
    [id, str(reason, 300) || null]
  );
  return rows[0] || null;
}

// ---- our sales: tax invoices ----

const UNITS = ['kg', 'tonne', 'pcs', 'lot'];

function checkSale(input) {
  const b = input.buyer || {};
  const buyer = {
    name: str(b.name, 150),
    address: str(b.address, 300),
    gstin: str(b.gstin, 15).toUpperCase(),
    state: str(b.state, 2),
    phone: str(b.phone, 20),
  };
  if (!buyer.name) return { error: "Please enter the buyer's name." };
  if (!buyer.address) return { error: "Please enter the buyer's address." };
  if (buyer.gstin && !gst.validGstin(buyer.gstin)) return { error: "The buyer's GSTIN should be 15 characters, like 07ABCDE1234F1Z5." };
  if (!buyer.gstin && !/^\d{2}$/.test(buyer.state)) return { error: "Please choose the buyer's state." };
  const items = (Array.isArray(input.items) ? input.items : []).slice(0, 20).map((i) => ({
    description: str(i.description, 150),
    hsn: str(i.hsn, 8),
    qty: Number(i.qty),
    unit: UNITS.includes(i.unit) ? i.unit : 'kg',
    rate: Number(i.rate),
    gstRate: Number(i.gstRate),
  })).filter((i) => i.description);
  if (!items.length) return { error: 'Please add at least one item.' };
  const bad = items.find((i) => !(i.qty > 0) || !(i.rate >= 0) || ![0, 5, 12, 18, 28].includes(i.gstRate) || !/^\d{4,8}$/.test(i.hsn));
  if (bad) return { error: `Please check "${bad.description}": quantity, rate, a 4 to 8 digit HSN code and the GST rate.` };
  return {
    value: {
      buyer,
      items,
      tcs: input.tcs !== false,
      vehicle: str(input.vehicle, 20).toUpperCase(),
      ewayBill: str(input.ewayBill, 20),
      lotId: Number.isInteger(Number(input.lotId)) && Number(input.lotId) > 0 ? Number(input.lotId) : null,
      note: str(input.note, 300),
    },
  };
}

async function createSale(input, { by = null } = {}) {
  const checked = checkSale(input);
  if (checked.error) return checked;
  const v = checked.value;
  const us = await ours();
  const calc = gst.sale(v.items, v.buyer, { gstin: us.gstin }, { tcs: v.tcs });
  const data = {
    kind: 'inv',
    title: KINDS.inv.title,
    us,
    party: {
      company: v.buyer.name, address: v.buyer.address, gstin: v.buyer.gstin, phone: v.buyer.phone,
      stateCode: calc.buyerState, stateName: gst.stateName(calc.buyerState),
    },
    lines: calc.lines,
    taxable: calc.taxable,
    tax: calc.tax,
    invoiceValue: calc.invoiceValue,
    tcs: calc.tcs,
    total: calc.roundedTotal,
    roundOff: calc.roundOff,
    intraState: calc.intraState,
    placeOfSupply: gst.stateName(calc.buyerState),
    vehicle: v.vehicle,
    ewayBill: v.ewayBill,
    note: v.note,
    lotId: v.lotId,
  };
  const fy = gst.financialYear(new Date());
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Without our GSTIN it's kept as a draft (no number).
    const numbered = us.draft ? { seq: null, number: null } : await nextNumber(client, 'inv', fy);
    const { rows: [row] } = await client.query(
      `INSERT INTO tax_documents (kind, fy, seq, number, data, issued_by)
       VALUES ('inv', $1, $2, $3, $4, $5) RETURNING *`,
      [fy, numbered.seq, numbered.number, JSON.stringify({ ...data, draft: us.draft }), by]
    );
    await client.query('COMMIT');
    return { paper: fromRow(row) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function findPaper(id) {
  const { rows } = await pool.query('SELECT * FROM tax_documents WHERE id = $1', [id]);
  return rows[0] ? fromRow(rows[0]) : null;
}

// Drafts can be thrown away; issued invoices can only be cancelled.
async function deleteDraft(id) {
  const { rows } = await pool.query("DELETE FROM tax_documents WHERE id = $1 AND kind = 'inv' AND number IS NULL RETURNING id", [id]);
  return rows[0] || null;
}

// The register: every paper of a month, and the month's totals for the GST
// return (reverse-charge tax we owe, GST and TCS on our sales).
async function register(month) {
  const m = /^\d{4}-\d{2}$/.test(month || '') ? month : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
  const { rows } = await pool.query(
    `SELECT id, kind, number, request_id, data, cancelled_at, created_at FROM tax_documents
     WHERE to_char(created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $1
     ORDER BY created_at DESC`,
    [m]
  );
  const live = rows.filter((r) => !r.cancelled_at && r.number);
  const sum = (kind, pick) => gst.round2(live.filter((r) => r.kind === kind).reduce((s, r) => s + (Number(pick(r.data)) || 0), 0));
  return {
    month: m,
    totals: {
      purchases: sum('pv', (d) => d.taxable),
      reverseChargeTax: sum('si', (d) => d.tax && d.tax.total),
      sales: sum('inv', (d) => d.taxable),
      salesGst: sum('inv', (d) => d.tax && d.tax.total),
      tcs: sum('inv', (d) => d.tcs && d.tcs.amount),
    },
    papers: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: KINDS[r.kind].title,
      number: r.number,
      requestId: r.request_id,
      party: (r.data.party && (r.data.party.company || r.data.party.name)) || '',
      amount: r.data.total,
      cancelled: Boolean(r.cancelled_at),
      date: r.created_at,
    })),
  };
}

module.exports = {
  KINDS, PICKUP_KINDS, ours, pickupPaper, listForPickup, cancel, createSale, findPaper, deleteDraft, register, checkSale,
};
