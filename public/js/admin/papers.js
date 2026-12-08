/* ---------- Papers on a request: weighbridge slip, GST invoice ---------- */
window.SEDocs = (() => {
  const LABELS = {
    weight_slip: 'Weighbridge slip', invoice: 'GST invoice', seller_invoice: "Seller's GST invoice", other: 'Other document',
  };
  const UPLOAD_KINDS = ['weight_slip', 'seller_invoice', 'invoice', 'other'];

  async function render(box, requestType, requestId) {
    box.innerHTML = '';
    const title = document.createElement('h3');
    title.textContent = 'Papers for the customer';
    const hint = document.createElement('p');
    hint.className = 'quote-hint';
    hint.textContent = 'Upload the weighbridge slip and GST invoice (PDF or photo). The customer can download them from My Account or their quote link, and gets an alert.';
    const list = document.createElement('ul');
    list.className = 'docs-list';
    list.innerHTML = '<li class="table-empty">Loading…</li>';

    const form = document.createElement('form');
    form.className = 'docs-form';
    const kind = document.createElement('select');
    kind.setAttribute('aria-label', 'Kind of document');
    UPLOAD_KINDS.forEach((value) => kind.append(new Option(LABELS[value], value)));
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = 'application/pdf,image/jpeg,image/png,image/webp';
    file.setAttribute('aria-label', 'Document file');
    const button = document.createElement('button');
    button.type = 'submit';
    button.className = 'btn btn-accent btn-sm';
    button.textContent = 'Upload';
    const alertBox = document.createElement('p');
    alertBox.className = 'form-alert error';
    alertBox.hidden = true;
    form.append(kind, file, button);
    box.append(title, hint, list, form, alertBox);
    if (requestType === 'pickup') {
      const bills = document.createElement('div');
      bills.className = 'bills-box';
      box.append(bills);
      renderBills(bills, requestId);
    }

    async function refresh() {
      const res = await fetch(`/api/admin/documents?requestType=${requestType}&requestId=${requestId}`);
      const docs = res.ok ? await res.json() : [];
      list.innerHTML = docs.length ? '' : '<li class="table-empty">None yet.</li>';
      docs.forEach((doc) => {
        const li = document.createElement('li');
        const link = document.createElement('a');
        link.href = `/api/admin/documents/${doc.id}/file`;
        link.textContent = `${LABELS[doc.kind]} (${doc.original_name || 'file'})`;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'icon-btn';
        remove.setAttribute('aria-label', `Delete ${LABELS[doc.kind]}`);
        remove.innerHTML = '<svg class="icon"><use href="#icon-trash"/></svg>';
        remove.addEventListener('click', async () => {
          if (!confirm('Delete this document? The customer will no longer see it.')) return;
          await fetch(`/api/admin/documents/${doc.id}`, { method: 'DELETE' });
          refresh();
        });
        li.append(link, remove);
        list.appendChild(li);
      });
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      alertBox.hidden = true;
      if (!file.files[0]) {
        alertBox.textContent = 'Please choose the file.';
        alertBox.hidden = false;
        return;
      }
      const body = new FormData();
      body.append('requestType', requestType);
      body.append('requestId', requestId);
      body.append('kind', kind.value);
      body.append('file', file.files[0]);
      button.disabled = true;
      button.textContent = 'Uploading…';
      try {
        const res = await fetch('/api/admin/documents', { method: 'POST', body });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Upload failed.');
        form.reset();
        refresh();
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.hidden = false;
      } finally {
        button.disabled = false;
        button.textContent = 'Upload';
      }
    });
    refresh();
  }

  // Bills and GST papers made from the pickup (lib/tax-docs.js).
  const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  async function renderBills(box, requestId) {
    box.innerHTML = '<h3>Bills and GST papers</h3><p class="quote-hint">Loading…</p>';
    const res = await fetch(`/api/admin/tax/requests/${requestId}`);
    const data = res.ok ? await res.json() : { ready: false, reason: 'Could not load the papers.' };
    const hint = box.querySelector('.quote-hint');
    if (!data.ready) {
      hint.textContent = data.reason;
      return;
    }
    const notes = [];
    if (data.draft) notes.push('DRAFTS only: fill in our legal name and GSTIN in Team → Legal details to number them.');
    if (data.reverseCharge) notes.push(`Seller has no GSTIN: we pay ${money(data.rcmTax)} GST on the metal under reverse charge.`);
    if (data.registered) notes.push('Seller has a GSTIN: they issue their GST invoice to us (details paper below; they can upload it from their quote link).');
    if (data.gstTds) notes.push(`Deduct GST TDS of ${money(data.gstTds)} (2%) and deposit it.`);
    hint.textContent = notes.join(' ') || 'Opening a paper the first time gives it the next number.';
    const list = document.createElement('ul');
    list.className = 'docs-list';
    data.papers.forEach((paper) => {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = `/api/admin/tax/requests/${requestId}/${paper.kind}`;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = paper.number ? `${paper.title} (${paper.number})` : paper.title;
      link.addEventListener('click', () => setTimeout(() => renderBills(box, requestId), 1500));
      li.append(link);
      if (paper.id && document.body.dataset.role === 'owner') {
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-outline btn-sm';
        cancel.textContent = 'Cancel';
        cancel.addEventListener('click', async () => {
          const reason = prompt(`Cancel ${paper.number}? It stays in the register as cancelled, and the next time it's opened it gets a new number. Reason:`);
          if (!reason) return;
          const r = await fetch(`/api/admin/tax/papers/${paper.id}/cancel`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }),
          });
          if (!r.ok) alert((await r.json().catch(() => ({}))).error || 'Could not cancel.');
          renderBills(box, requestId);
        });
        li.append(cancel);
      }
      list.append(li);
    });
    box.append(list);
  }

  const docsDialog = document.getElementById('docsDialog');
  document.getElementById('docsDialogClose').addEventListener('click', () => docsDialog.close());
  docsDialog.addEventListener('click', (e) => { if (e.target === docsDialog) docsDialog.close(); });

  return {
    mount: render,
    openDialog(requestType, requestId, title) {
      document.getElementById('docsDialogTitle').textContent = title;
      render(document.getElementById('docsDialogBody'), requestType, requestId);
      docsDialog.showModal();
    },
  };
})();
