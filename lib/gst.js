// GST working for the bills (lib/tax-docs.js). Pure functions, no database.
//
// The rules used (to be confirmed by our CA before the papers are used):
//  - Every purchase gets a purchase voucher.
//  - Seller WITHOUT a GSTIN selling metal scrap (HSN chapters 72 to 81):
//    we pay the GST ourselves under reverse charge (Notification 6/2024 –
//    Central Tax (Rate), from 10 Oct 2024), with a self-invoice and a
//    payment voucher. Paper, plastic and glass from such sellers: no GST.
//  - Seller WITH a GSTIN: they charge GST on their own tax invoice to us. On
//    metal scrap we deduct 2% GST TDS when the deal's value (before GST) is
//    over ₹2,50,000 (Notification 25/2024 – Central Tax).
//  - Same state as us: CGST + SGST, half each. Another state: IGST.
//  - When we sell scrap: our tax invoice, plus 1% TCS under section 206C(1)
//    of the Income-tax Act on the amount including GST.
// The HSN code and GST rate of each material come from Admin → Rates; the
// defaults below are only a starting point.

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const STATES = {
  '07': 'Delhi', '06': 'Haryana', '09': 'Uttar Pradesh', '08': 'Rajasthan', '03': 'Punjab', '05': 'Uttarakhand',
  '02': 'Himachal Pradesh', '01': 'Jammu and Kashmir', '04': 'Chandigarh', '27': 'Maharashtra', '24': 'Gujarat', '29': 'Karnataka', '33': 'Tamil Nadu', '19': 'West Bengal',
};
const OUR_DEFAULT_STATE = '07'; // the shop is in Delhi

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const validGstin = (g) => GSTIN_RE.test(String(g || '').trim().toUpperCase());
const stateFromGstin = (g) => (validGstin(g) ? String(g).trim().slice(0, 2) : null);

// Within reach of Delhi, the pincode tells the state.
function stateFromPincode(pin) {
  const p = String(pin || '').trim();
  if (!/^\d{6}$/.test(p)) return null;
  const n = Number(p.slice(0, 3));
  if (n === 110) return '07';
  if (n >= 121 && n <= 136) return '06';
  if (n >= 201 && n <= 285) return '09';
  if (n >= 301 && n <= 345) return '08';
  if (n >= 140 && n <= 160) return '03';
  return null;
}
const stateName = (code) => STATES[code] || (code ? `State code ${code}` : '');

// Starting HSN code and GST rate for a material, from its name.
const DEFAULTS = [
  [/news|book|card ?board|carton|craft|duplex|paper|kraft|copy/i, '4707', 5],
  [/glass/i, '7001', 18],
  [/plastic|pet|bottle(?!.*glass)|crystal|pipe|sheet|poly|hdpe|ldpe|pvc/i, '3915', 18],
  [/batter/i, '8549', 18],
  [/copper|brass|ac wire|net wire|armature|winding/i, '7404', 18],
  [/alumin|silver/i, '7602', 18],
  [/iron|steel|ms\b|gi\b|loha|chadar|cast|tin|scrap metal|metal/i, '7204', 18],
  [/electronic|e-?waste|pcb|cpu|ups|computer|laptop|motor parts/i, '8549', 18],
];
function guessHsn(material) {
  const name = String(material || '');
  const hit = DEFAULTS.find(([re]) => re.test(name));
  return hit ? { hsn: hit[1], gstRate: hit[2] } : { hsn: '', gstRate: 18 };
}

// Checks an HSN code / GST rate change from Admin → Rates (hsn, gst_rate).
const GST_RATES = [0, 5, 12, 18, 28];
function rateTaxError(body) {
  if (body.hsn != null && body.hsn !== '' && !/^\d{4,8}$/.test(String(body.hsn))) return 'The HSN code should be 4 to 8 digits.';
  if (body.gst_rate != null && body.gst_rate !== '' && !GST_RATES.includes(Number(body.gst_rate))) return 'The GST rate should be 0, 5, 12, 18 or 28%.';
  return null;
}

// Metal scrap: chapters 72 (iron and steel) to 81 (other base metals).
function isMetal(hsn) {
  const chapter = Number(String(hsn || '').slice(0, 2));
  return chapter >= 72 && chapter <= 81;
}

// Splits tax into CGST + SGST (same state) or IGST (another state).
function splitTax(taxable, rate, intraState) {
  const total = round2((taxable * rate) / 100);
  if (intraState) {
    const half = round2(total / 2);
    return { cgst: half, sgst: round2(total - half), igst: 0, total };
  }
  return { cgst: 0, sgst: 0, igst: total, total };
}
const addTax = (a, b) => ({
  cgst: round2(a.cgst + b.cgst), sgst: round2(a.sgst + b.sgst), igst: round2(a.igst + b.igst), total: round2(a.total + b.total),
});
const NO_TAX = {
  cgst: 0, sgst: 0, igst: 0, total: 0,
};

const GST_TDS_LIMIT = 250000;
const GST_TDS_RATE = 2;
const TCS_RATE = 1;

// A purchase, worked out for the papers.
// items: [{ material, hsn, gstRate, qty, unit, rate, amount }]
// seller: { gstin, pincode }   ours: { gstin }
function purchase(items, seller, ours) {
  const ourState = stateFromGstin(ours.gstin) || OUR_DEFAULT_STATE;
  const registered = validGstin(seller.gstin);
  const sellerState = (registered ? stateFromGstin(seller.gstin) : stateFromPincode(seller.pincode)) || ourState;
  const intraState = sellerState === ourState;
  const lines = items.map((item) => {
    const taxable = round2(item.amount);
    const metal = isMetal(item.hsn);
    const gstRate = Number(item.gstRate);
    // Registered seller: GST on every line. Unregistered: only metal, by us.
    const taxed = registered || metal;
    const tax = taxed ? splitTax(taxable, gstRate, intraState) : NO_TAX;
    return {
      ...item, taxable, metal, gstRate, tax, reverseCharge: !registered && metal,
    };
  });
  const taxable = round2(lines.reduce((s, l) => s + l.taxable, 0));
  const metalTaxable = round2(lines.filter((l) => l.metal).reduce((s, l) => s + l.taxable, 0));
  const rcmLines = registered ? [] : lines.filter((l) => l.reverseCharge);
  const rcmTax = rcmLines.reduce((t, l) => addTax(t, l.tax), NO_TAX);
  const sellerTax = registered ? lines.reduce((t, l) => addTax(t, l.tax), NO_TAX) : NO_TAX;
  const ourRegistered = validGstin(ours.gstin);
  const tdsApplies = registered && ourRegistered && metalTaxable > GST_TDS_LIMIT;
  const gstTds = tdsApplies ? splitTax(metalTaxable, GST_TDS_RATE, intraState) : NO_TAX;
  return {
    registered,
    sellerState,
    ourState,
    intraState,
    lines,
    taxable,
    metalTaxable,
    rcm: rcmLines.length ? { lines: rcmLines, taxable: round2(rcmLines.reduce((s, l) => s + l.taxable, 0)), tax: rcmTax } : null,
    sellerInvoice: registered ? { tax: sellerTax, total: round2(taxable + sellerTax.total) } : null,
    gstTds: tdsApplies ? { rate: GST_TDS_RATE, base: metalTaxable, tax: gstTds } : null,
  };
}

// A sale of ours (Buy From Us lots to recyclers).
// items: [{ description, hsn, qty, unit, rate, gstRate }]
function sale(items, buyer, ours, { tcs = true } = {}) {
  const ourState = stateFromGstin(ours.gstin) || OUR_DEFAULT_STATE;
  const buyerState = stateFromGstin(buyer.gstin) || buyer.state || ourState;
  const intraState = buyerState === ourState;
  const lines = items.map((item) => {
    const taxable = round2(Number(item.qty) * Number(item.rate));
    return { ...item, taxable, tax: splitTax(taxable, Number(item.gstRate), intraState) };
  });
  const taxable = round2(lines.reduce((s, l) => s + l.taxable, 0));
  const tax = lines.reduce((t, l) => addTax(t, l.tax), NO_TAX);
  const invoiceValue = round2(taxable + tax.total);
  const tcsAmount = tcs ? round2((invoiceValue * TCS_RATE) / 100) : 0;
  const total = round2(invoiceValue + tcsAmount);
  return {
    buyerState, ourState, intraState, lines, taxable, tax, invoiceValue,
    tcs: tcs ? { rate: TCS_RATE, amount: tcsAmount } : null,
    total,
    roundedTotal: Math.round(total),
    roundOff: round2(Math.round(total) - total),
  };
}

// ₹ in words, Indian style: "Rupees One Lakh Twenty Thousand and Fifty Paise Only".
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function twoDigits(n) {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}
function threeDigits(n) {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', rest ? twoDigits(rest) : ''].filter(Boolean).join(' ');
}
function inWords(amount) {
  const value = round2(Math.abs(Number(amount) || 0));
  let rupees = Math.floor(value);
  const paise = Math.round((value - rupees) * 100);
  const parts = [];
  const crore = Math.floor(rupees / 10000000); rupees %= 10000000;
  const lakh = Math.floor(rupees / 100000); rupees %= 100000;
  const thousand = Math.floor(rupees / 1000); rupees %= 1000;
  if (crore) parts.push(`${threeDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rupees) parts.push(threeDigits(rupees));
  const words = parts.join(' ') || 'Zero';
  return `Rupees ${words}${paise ? ` and ${twoDigits(paise)} Paise` : ''} Only`;
}

// Financial year of a date in India (April to March), e.g. "2026-27".
function financialYear(date = new Date()) {
  const d = new Date(new Date(date).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const start = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

module.exports = {
  round2, validGstin, stateFromGstin, stateFromPincode, stateName, guessHsn, isMetal, splitTax,
  purchase, sale, inWords, financialYear, rateTaxError, GST_RATES, OUR_DEFAULT_STATE, GST_TDS_LIMIT, TCS_RATE,
};
