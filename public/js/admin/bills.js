/* ---------- Bills and GST tab: the register, the month's totals, sales invoices ---------- */
(() => {
  const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const monthInput = document.getElementById('billsMonth');
  const body = document.getElementById('billsBody');
  const tiles = document.getElementById('billsTiles');
  const form = document.getElementById('saleForm');
  const itemsBox = document.getElementById('saleItems');
  const alertBox = document.getElementById('saleAlert');
  const totalLine = document.getElementById('saleTotal');
  const KIND_NAMES = {
    pv: 'Purchase voucher', si: 'RCM self-invoice', rv: 'RCM payment voucher', inv: 'Sales invoice',
  };
  const STATES = [['07', 'Delhi'], ['06', 'Haryana'], ['09', 'Uttar Pradesh'], ['08', 'Rajasthan'], ['03', 'Punjab'], ['05', 'Uttarakhand'],
    ['02', 'Himachal Pradesh'], ['01', 'Jammu and Kashmir'], ['04', 'Chandigarh'], ['27', 'Maharashtra'], ['24', 'Gujarat'], ['29', 'Karnataka'], ['33', 'Tamil Nadu'], ['19', 'West Bengal']];
  // Starting HSN and GST for an item, from its name (as lib/gst.js does).
  const GUESS = [
    [/news|book|card ?board|carton|craft|duplex|paper|kraft|copy/i, '4707', 5],
    [/plastic|pet|crystal|pipe|poly|hdpe|ldpe|pvc/i, '3915', 18],
    [/glass/i, '7001', 18],
    [/batter/i, '8549', 18],
    [/copper|brass/i, '7404', 18],
    [/alumin/i, '7602', 18],
    [/iron|steel|loha|metal/i, '7204', 18],
    [/electronic|e-?waste|pcb/i, '8549', 18],
  ];

  form.elements.state.append(new Option('Choose the state', ''));
  STATES.forEach(([code, name]) => form.elements.state.append(new Option(`${name} (${code})`, code)));
  form.elements.state.value = '07';

  const now = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
  monthInput.value = now;
  monthInput.max = now;

  function openPaper(url) {
    window.open(url, '_blank', 'noopener');
  }

  async function load() {
    const res = await fetch(`/api/admin/tax/register?month=${encodeURIComponent(monthInput.value || now)}`);
    if (!res.ok) {
      body.innerHTML = '<tr><td colspan="6" class="table-empty">Could not load the bills.</td></tr>';
      return;
    }
    const data = await res.json();
    document.getElementById('billsDraft').hidden = !data.draft;
    const t = data.totals;
    tiles.innerHTML = '';
    [['Purchases', t.purchases], ['GST we pay (reverse charge)', t.reverseChargeTax], ['Sales', t.sales], ['GST on sales', t.salesGst], ['TCS collected', t.tcs]]
      .forEach(([label, value]) => {
        const div = document.createElement('div');
        div.className = 'stat-tile';
        const v = document.createElement('strong');
        v.textContent = inr(value);
        const l = document.createElement('span');
        l.textContent = label;
        div.append(v, l);
        tiles.append(div);
      });
    body.innerHTML = data.papers.length ? '' : '<tr><td colspan="6" class="table-empty">No bills this month.</td></tr>';
    data.papers.forEach((p) => {
      const tr = document.createElement('tr');
      if (p.cancelled) tr.className = 'row-cancelled';
      const cells = [
        formatDateTime(p.date),
        `${KIND_NAMES[p.kind] || p.title}${p.requestId ? ` · pickup #${p.requestId}` : ''}`,
        p.number ? `${p.number}${p.cancelled ? ' (cancelled)' : ''}` : 'Draft',
        p.party,
        inr(p.amount),
      ];
      cells.forEach((text) => {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      });
      const actions = document.createElement('td');
      actions.className = 'row-actions';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'btn btn-outline btn-sm';
      open.textContent = 'Open';
      open.addEventListener('click', () => openPaper(`/api/admin/tax/papers/${p.id}`));
      actions.append(open);
      if (!p.number && p.kind === 'inv' && document.body.dataset.role === 'owner') {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'icon-btn';
        del.setAttribute('aria-label', 'Delete this draft');
        del.innerHTML = '<svg class="icon"><use href="#icon-trash"/></svg>';
        del.addEventListener('click', async () => {
          if (!confirm('Delete this draft invoice?')) return;
          await fetch(`/api/admin/tax/papers/${p.id}`, { method: 'DELETE' });
          load();
        });
        actions.append(del);
      } else if (p.number && !p.cancelled && document.body.dataset.role === 'owner') {
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-outline btn-sm';
        cancel.textContent = 'Cancel';
        cancel.addEventListener('click', async () => {
          const reason = prompt(`Cancel ${p.number}? It stays in the list as cancelled; its number isn't used again. Reason:`);
          if (!reason) return;
          const r = await fetch(`/api/admin/tax/papers/${p.id}/cancel`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }),
          });
          if (!r.ok) alert((await r.json().catch(() => ({}))).error || 'Could not cancel.');
          load();
        });
        actions.append(cancel);
      }
      tr.append(actions);
      body.append(tr);
    });
  }

  // ---- sales invoice form ----
  function field(tag, attrs) {
    const el = document.createElement(tag);
    Object.assign(el, attrs);
    return el;
  }

  function addItem() {
    const row = document.createElement('div');
    row.className = 'sale-item';
    const description = field('input', { type: 'text', maxLength: 150, placeholder: 'Item, e.g. Iron scrap (HMS)' });
    description.setAttribute('aria-label', 'Item');
    const hsn = field('input', {
      type: 'text', maxLength: 8, placeholder: 'HSN', inputMode: 'numeric',
    });
    hsn.setAttribute('aria-label', 'HSN code');
    const qty = field('input', {
      type: 'number', min: '0', step: '0.01', placeholder: 'Qty',
    });
    qty.setAttribute('aria-label', 'Quantity');
    const unit = field('select', {});
    unit.setAttribute('aria-label', 'Unit');
    ['kg', 'tonne', 'pcs', 'lot'].forEach((u) => unit.append(new Option(u, u)));
    const rate = field('input', {
      type: 'number', min: '0', step: '0.01', placeholder: 'Rate ₹',
    });
    rate.setAttribute('aria-label', 'Rate in rupees per unit');
    const gstRate = field('select', {});
    gstRate.setAttribute('aria-label', 'GST rate');
    [0, 5, 12, 18, 28].forEach((n) => gstRate.append(new Option(`${n}%`, String(n))));
    gstRate.value = '18';
    const remove = field('button', { type: 'button', className: 'icon-btn' });
    remove.setAttribute('aria-label', 'Remove this item');
    remove.innerHTML = '<svg class="icon"><use href="#icon-trash"/></svg>';
    remove.addEventListener('click', () => {
      row.remove();
      if (!itemsBox.children.length) addItem();
      showTotal();
    });
    description.addEventListener('change', () => {
      const hit = GUESS.find(([re]) => re.test(description.value));
      if (hit && !hsn.value) {
        hsn.value = hit[1];
        gstRate.value = String(hit[2]);
        showTotal();
      }
    });
    row.append(description, hsn, qty, unit, rate, gstRate, remove);
    itemsBox.append(row);
  }

  function items() {
    return [...itemsBox.querySelectorAll('.sale-item')].map((row) => {
      const [description, hsn, qty, unit, rate, gstRate] = row.querySelectorAll('input, select');
      return {
        description: description.value.trim(), hsn: hsn.value.trim(), qty: qty.value, unit: unit.value, rate: rate.value, gstRate: gstRate.value,
      };
    }).filter((i) => i.description);
  }

  // A rough total while typing; the invoice works it out exactly.
  function showTotal() {
    const taxable = items().reduce((s, i) => s + (Number(i.qty) * Number(i.rate) || 0), 0);
    const tax = items().reduce((s, i) => s + ((Number(i.qty) * Number(i.rate) || 0) * Number(i.gstRate)) / 100, 0);
    const tcs = form.elements.tcs.checked ? (taxable + tax) / 100 : 0;
    totalLine.textContent = taxable ? `About ${inr(taxable)} + GST ${inr(tax)}${tcs ? ` + TCS ${inr(tcs)}` : ''} = ${inr(taxable + tax + tcs)}` : '';
  }

  itemsBox.addEventListener('input', showTotal);
  form.elements.tcs.addEventListener('change', showTotal);
  document.getElementById('addSaleItem').addEventListener('click', addItem);
  addItem();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    const f = form.elements;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const res = await fetch('/api/admin/tax/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyer: {
            name: f.name.value, address: f.address.value, gstin: f.gstin.value, state: f.state.value, phone: f.phone.value,
          },
          items: items(),
          tcs: f.tcs.checked,
          vehicle: f.vehicle.value,
          ewayBill: f.ewayBill.value,
          note: f.note.value,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save the invoice.');
      form.reset();
      f.state.value = '07';
      itemsBox.innerHTML = '';
      addItem();
      showTotal();
      openPaper(`/api/admin/tax/papers/${data.id}`);
      load();
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.className = 'form-alert error';
      alertBox.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  monthInput.addEventListener('change', load);
  document.querySelector('.tab-btn[data-tab="bills"]').addEventListener('click', load);
  window.SELive.on('tax', () => { if (document.getElementById('tab-bills').classList.contains('active')) load(); });
})();
