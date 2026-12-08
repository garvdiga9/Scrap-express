/* ---------- WhatsApp tab: what's set up, messages sent, delivery, replies ---------- */
(() => {
  const body = document.getElementById('waBody');
  const setupList = document.getElementById('waSetup');
  const steps = document.getElementById('waSteps');
  const testForm = document.getElementById('waTestForm');
  const testAlert = document.getElementById('waTestAlert');
  const badge = document.getElementById('waAlertCount');
  const tab = document.querySelector('.tab-btn[data-tab="whatsapp"]');

  // What each automatic message is, in plain words.
  const KINDS = {
    received: 'Request received',
    quoted: 'Quote ready',
    slots_sent: 'Choose a time',
    scheduled: 'Booked',
    drop_info: 'Yard address',
    slots_reminder: 'Reminder: choose a time',
    quote_reminder: 'Reminder: quote waiting',
    arrived: 'Reached the yard',
    on_way: 'On the way',
    weighed: 'Weighed',
    completed: 'Complete and paid',
    bank_paid: 'Bank transfer sent',
    no_scrap: 'Could not collect',
    cancelled: 'Cancelled',
    clearance_received: 'Full clearance: received',
    clearance_confirmed: 'Full clearance: confirmed',
    clearance_completed: 'Full clearance: complete',
    clearance_cancelled: 'Full clearance: cancelled',
    rates: 'Daily rates',
    news: 'News',
    test: 'Test message',
  };
  const STATUS = {
    sent: ['Sent', 'status-pending'],
    delivered: ['Delivered', 'status-completed'],
    read: ['Read', 'status-completed'],
    failed: ['Not delivered', 'status-cancelled'],
    received: ['Reply', 'wa-reply'],
  };
  const SEEN_KEY = 'se-wa-seen';
  const showPhone = (p) => `+91 ${String(p).slice(-10, -5)} ${String(p).slice(-5)}`;

  const when = (iso) => new Date(iso).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
  });

  function drawSetup(setup) {
    setupList.innerHTML = '';
    [
      [setup.account, 'WhatsApp account connected'],
      [setup.pickup, 'Customer updates template approved and set'],
      [setup.webhook, 'Delivery reports and replies (webhook)'],
      [setup.rates, 'Daily rates template (optional)'],
    ].forEach(([on, label]) => {
      const li = document.createElement('li');
      li.className = on ? 'on' : 'off';
      li.textContent = `${label}: ${on ? 'yes' : 'not yet'}`;
      setupList.append(li);
    });
    steps.hidden = setup.pickup && setup.webhook;
  }

  function draw(messages) {
    body.innerHTML = '';
    if (!messages.length) {
      body.innerHTML = '<tr><td colspan="4" class="table-empty">No WhatsApp messages yet.</td></tr>';
      return;
    }
    messages.forEach((m) => {
      const tr = document.createElement('tr');
      if (m.status === 'failed' || m.direction === 'in') tr.className = 'wa-attention';
      const whenTd = document.createElement('td');
      whenTd.textContent = when(m.created_at);
      const whoTd = document.createElement('td');
      const name = document.createElement('strong');
      name.textContent = m.who || showPhone(m.phone);
      const sub = document.createElement('small');
      sub.className = 'wa-sub';
      const req = m.request_id ? ` · ${m.request_type === 'demolition' ? 'clearance' : 'request'} #${m.request_id}` : '';
      sub.textContent = `${m.who ? showPhone(m.phone) : ''}${req}`.replace(/^ · /, '');
      const whoBox = document.createElement('div');
      whoBox.append(name, sub);
      whoTd.append(whoBox);
      const msgTd = document.createElement('td');
      const label = document.createElement('span');
      label.className = 'wa-kind';
      label.textContent = m.direction === 'in' ? 'Their reply' : (KINDS[m.kind] || m.kind || 'Message');
      const text = document.createElement('span');
      text.className = 'wa-text';
      text.textContent = m.body || '';
      const msgBox = document.createElement('div');
      msgBox.className = 'wa-msg';
      msgBox.append(label, text);
      msgTd.append(msgBox);
      if (m.error) {
        const err = document.createElement('small');
        err.className = 'wa-error';
        err.textContent = m.error;
        msgBox.append(err);
      }
      const statusTd = document.createElement('td');
      const [statusText, statusClass] = STATUS[m.status] || [m.status, ''];
      const s = document.createElement('span');
      s.className = statusClass;
      s.textContent = statusText;
      statusTd.append(s);
      if (m.direction === 'in' || m.status === 'failed') {
        const open = document.createElement('a');
        open.className = 'view-btn';
        open.href = `https://wa.me/${m.phone}`;
        open.target = '_blank';
        open.rel = 'noopener';
        open.textContent = m.direction === 'in' ? 'Reply' : 'Open chat';
        statusTd.append(' ', open);
      }
      tr.append(whenTd, whoTd, msgTd, statusTd);
      body.append(tr);
    });
  }

  // The badge counts replies and failures since this tab was last opened.
  function drawBadge(messages) {
    const seen = Number(localStorage.getItem(SEEN_KEY) || 0);
    const count = messages.filter((m) => (m.direction === 'in' || m.status === 'failed')
      && new Date(m.updated_at || m.created_at).getTime() > seen).length;
    badge.textContent = count;
    badge.hidden = !count;
  }

  const isOpen = () => document.getElementById('tab-whatsapp').classList.contains('active');

  async function load() {
    const res = await fetch('/api/admin/whatsapp');
    if (!res.ok) {
      body.innerHTML = '<tr><td colspan="4" class="table-empty">Could not load the WhatsApp messages.</td></tr>';
      return;
    }
    const data = await res.json();
    drawSetup(data.setup);
    draw(data.messages);
    if (isOpen()) localStorage.setItem(SEEN_KEY, String(Date.now()));
    drawBadge(data.messages);
  }

  testForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = testForm.querySelector('button');
    button.disabled = true;
    testAlert.hidden = true;
    try {
      const res = await fetch('/api/admin/whatsapp/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: document.getElementById('waTestPhone').value }),
      });
      const data = await res.json().catch(() => ({}));
      testAlert.textContent = res.ok ? data.message : (data.error || 'Could not send the test message.');
      testAlert.className = `form-alert ${res.ok ? 'success' : 'error'}`;
      testAlert.hidden = false;
      load();
    } finally {
      button.disabled = false;
    }
  });

  tab.addEventListener('click', load);
  window.SELive.on('whatsapp', load);
  load();
})();
