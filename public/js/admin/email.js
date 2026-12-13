/* ---------- Email tab: what's set up, alerts to us, emails sent and failed ---------- */
(() => {
  const body = document.getElementById('emailBody');
  const setupList = document.getElementById('emailSetup');
  const steps = document.getElementById('emailSteps');
  const alertForm = document.getElementById('emailAlertForm');
  const alertMsg = document.getElementById('emailAlertMsg');
  const testForm = document.getElementById('emailTestForm');
  const testAlert = document.getElementById('emailTestAlert');
  const badge = document.getElementById('emailFailCount');
  const tab = document.querySelector('.tab-btn[data-tab="email"]');

  // What each email is, in plain words.
  const KINDS = {
    alert: 'Alert to us',
    test: 'Test email',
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
    received: 'Request received',
    complaint: 'Complaint',
    clearance_received: 'Full clearance: received',
    clearance_confirmed: 'Full clearance: confirmed',
    clearance_completed: 'Full clearance: complete',
    clearance_cancelled: 'Full clearance: cancelled',
    subscribe_confirm: 'Confirm subscription',
    rates: 'Daily rates',
  };
  const SEEN_KEY = 'se-email-seen';

  const when = (iso) => new Date(iso).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
  });

  function drawSetup(setup) {
    setupList.innerHTML = '';
    [
      [setup.enabled, setup.enabled ? `Email is on, sending from ${setup.from}` : 'Email is off: not set up yet'],
    ].forEach(([on, label]) => {
      const li = document.createElement('li');
      li.className = on ? 'on' : 'off';
      li.textContent = label;
      setupList.append(li);
    });
    steps.hidden = setup.enabled;
  }

  function drawAlerts(alerts) {
    const to = document.getElementById('emailAlertTo');
    if (document.activeElement !== to) to.value = alerts.to || '';
    document.getElementById('emailAlertMode').value = alerts.mode;
    const testTo = document.getElementById('emailTestTo');
    if (!testTo.value) testTo.value = alerts.to || '';
  }

  function draw(emails) {
    body.innerHTML = '';
    if (!emails.length) {
      body.innerHTML = '<tr><td colspan="4" class="table-empty">No emails yet.</td></tr>';
      return;
    }
    emails.forEach((m) => {
      const tr = document.createElement('tr');
      if (m.status === 'failed') tr.className = 'wa-attention';
      const whenTd = document.createElement('td');
      whenTd.textContent = when(m.created_at);
      const toTd = document.createElement('td');
      const to = document.createElement('div');
      to.className = 'email-to';
      to.textContent = m.to_address;
      toTd.append(to);
      const msgTd = document.createElement('td');
      const box = document.createElement('div');
      box.className = 'wa-msg';
      const label = document.createElement('span');
      label.className = 'wa-kind';
      label.textContent = KINDS[m.kind] || m.kind || 'Email';
      const subject = document.createElement('span');
      subject.className = 'wa-text';
      subject.textContent = m.subject || '';
      box.append(label, subject);
      if (m.error) {
        const err = document.createElement('small');
        err.className = 'wa-error';
        err.textContent = m.error;
        box.append(err);
      }
      msgTd.append(box);
      const statusTd = document.createElement('td');
      const s = document.createElement('span');
      s.className = m.status === 'failed' ? 'status-cancelled' : 'status-completed';
      s.textContent = m.status === 'failed' ? 'Not sent' : 'Sent';
      statusTd.append(s);
      tr.append(whenTd, toTd, msgTd, statusTd);
      body.append(tr);
    });
  }

  // The badge counts failed emails since this tab was last opened.
  function drawBadge(emails) {
    const seen = Number(localStorage.getItem(SEEN_KEY) || 0);
    const count = emails.filter((m) => m.status === 'failed' && new Date(m.created_at).getTime() > seen).length;
    badge.textContent = count;
    badge.hidden = !count;
  }

  const isOpen = () => document.getElementById('tab-email').classList.contains('active');

  async function load() {
    const res = await fetch('/api/admin/email');
    if (!res.ok) {
      body.innerHTML = '<tr><td colspan="4" class="table-empty">Could not load the emails.</td></tr>';
      return;
    }
    const data = await res.json();
    drawSetup(data.setup);
    drawAlerts(data.alerts);
    draw(data.emails);
    if (isOpen()) localStorage.setItem(SEEN_KEY, String(Date.now()));
    drawBadge(data.emails);
  }

  async function submit(form, msgEl, method, url, payload, fallback) {
    const button = form.querySelector('button');
    button.disabled = true;
    msgEl.hidden = true;
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      msgEl.textContent = res.ok ? data.message : (data.error || fallback);
      msgEl.className = `form-alert ${res.ok ? 'success' : 'error'}`;
      msgEl.hidden = false;
      load();
    } finally {
      button.disabled = false;
    }
  }

  alertForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submit(alertForm, alertMsg, 'PUT', '/api/admin/email/settings', {
      to: document.getElementById('emailAlertTo').value,
      mode: document.getElementById('emailAlertMode').value,
    }, 'Could not save.');
  });

  testForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submit(testForm, testAlert, 'POST', '/api/admin/email/test', {
      to: document.getElementById('emailTestTo').value,
    }, 'Could not send the test email.');
  });

  tab.addEventListener('click', load);
  load();
})();
