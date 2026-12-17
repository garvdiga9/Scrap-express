/* ---------- Chats tab: conversations with the website chat helper ----------
   (lib/chat.js, routes/admin-chats.js). Click a row to read the chat. */
(() => {
  const body = document.getElementById('chatsBody');
  const intro = document.getElementById('chatsIntro');
  const badge = document.getElementById('chatCount');
  const tab = document.querySelector('.tab-btn[data-tab="chats"]');
  const dialog = document.getElementById('chatDialog');
  const dialogBody = document.getElementById('chatDialogBody');
  const SEEN_KEY = 'se-chats-seen';
  let chats = [];

  const when = (d) => new Date(d).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit',
  });
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  function result(c) {
    if (c.request_id) return ['Booked', `#${c.request_id}`];
    if (c.lead_id) return ['Details given', 'unfinished request'];
    if (c.callback_id) return ['Call back', 'request saved'];
    if (c.outcome === 'booking') return ['Details given', 'not enough for a request'];
    return ['Questions only', ''];
  }
  const who = (c) => [c.details.company_name, c.details.contact_name, c.details.phone].filter(Boolean).join(' · ') || 'Not given';
  const firstQuestion = (c) => ((c.messages.find((m) => m.role === 'user') || {}).text || '').slice(0, 90);
  // Rough cost at Claude Opus 5.5 prices ($4 in / $20 out per million tokens, ~₹88 to the $).
  const rupees = (c) => Math.max(1, Math.round(((c.input_tokens * 4 + c.output_tokens * 20) / 1e6) * 88));

  function render() {
    if (!chats.length) {
      body.innerHTML = '<tr><td colspan="6" class="table-empty">No chats yet.</td></tr>';
      return;
    }
    body.innerHTML = '';
    chats.forEach((c) => {
      const tr = document.createElement('tr');
      tr.dataset.id = c.id;
      const [res, detail] = result(c);
      const cells = [when(c.updated_at), who(c), firstQuestion(c), String(c.customer_messages), detail ? `${res} (${detail})` : res];
      cells.forEach((text) => tr.appendChild(make('td', null, text)));
      if (c.lang === 'hi') tr.children[2].append(' ', make('span', 'lead-source', 'Hindi page'));
      const actions = make('td');
      const view = make('button', 'view-btn', 'Read');
      view.type = 'button';
      view.addEventListener('click', () => show(c));
      actions.append(view);
      const del = make('button', 'icon-btn owner-only');
      del.type = 'button';
      del.title = 'Delete this chat';
      del.setAttribute('aria-label', 'Delete this chat');
      del.innerHTML = '<svg class="icon"><use href="#icon-trash"/></svg>';
      del.addEventListener('click', async () => {
        if (!confirm('Delete this chat? It cannot be brought back.')) return;
        await fetch(`/api/admin/chats/${c.id}`, { method: 'DELETE' });
        load();
      });
      actions.append(' ', del);
      tr.appendChild(actions);
      body.appendChild(tr);
    });
  }

  function show(c) {
    document.getElementById('chatDialogTitle').textContent = `Chat · ${who(c)}`;
    dialogBody.innerHTML = '';
    const meta = make('p', 'admin-card-hint', `Started ${when(c.created_at)} on ${c.first_page || 'the website'}${c.lang === 'hi' ? ' (Hindi page)' : ''} · ${c.customer_messages} messages · about ₹${rupees(c)}`);
    dialogBody.appendChild(meta);
    const log = make('div', 'admin-chat-log');
    c.messages.forEach((m) => {
      const p = make('p', `admin-chat-msg ${m.role === 'user' ? 'from-customer' : 'from-helper'}`);
      p.append(make('strong', null, m.role === 'user' ? 'Customer' : 'Helper'), make('span', null, m.text));
      log.appendChild(p);
    });
    dialogBody.appendChild(log);
    const d = c.details || {};
    const items = (d.items || []).map((i) => `${i.type === 'Other' ? i.other_text || 'Other' : i.type}${i.quantity ? `: ${i.quantity} ${i.unit}` : ''}`).join(', ');
    const facts = [
      ['Company', d.company_name], ['Contact', d.contact_name], ['Phone', d.phone], ['Email', d.email],
      ['Scrap', d.not_sure ? `Not sure${d.not_sure_text ? `: ${d.not_sure_text}` : ''}` : items],
      ['Address', [d.building, d.street, d.landmark, d.area, d.city, d.pincode].filter(Boolean).join(', ')],
      ['Notes', d.notes],
    ].filter(([, v]) => v);
    if (facts.length) {
      const dl = make('dl', 'admin-chat-facts');
      facts.forEach(([k, v]) => dl.append(make('dt', null, k), make('dd', null, v)));
      dialogBody.append(make('h3', null, 'Details the helper collected'), dl);
    }
    if (c.request_id) {
      const a = make('a', 'btn btn-outline btn-sm', `Open request #${c.request_id}`);
      a.href = `#pickup-${c.request_id}`;
      a.addEventListener('click', () => dialog.close());
      dialogBody.appendChild(a);
    }
    dialog.showModal();
  }

  async function load() {
    try {
      const res = await fetch('/api/admin/chats');
      if (!res.ok) return;
      const data = await res.json();
      chats = data.chats;
      intro.textContent = data.enabled
        ? 'Conversations with the chat helper on the website. When a customer gives their details, they also appear as an unfinished request (marked "from the chat") until they send the booking form.'
        : 'The chat helper is off. It switches on with the AI photo check, once ANTHROPIC_API_KEY is set on the server (see the To do list). Old chats stay here.';
      render();
      // New chats since this tab was last opened.
      const seen = Number(localStorage.getItem(SEEN_KEY) || 0);
      const fresh = chats.filter((c) => c.id > seen).length;
      badge.textContent = fresh ? `${fresh} new` : '';
      badge.hidden = !fresh || tab.classList.contains('active');
    } catch (err) {
      // Shown again on the next refresh.
    }
  }

  tab.addEventListener('click', () => {
    load().then(() => {
      if (chats.length) localStorage.setItem(SEEN_KEY, String(Math.max(...chats.map((c) => c.id))));
      badge.hidden = true;
    });
  });
  document.getElementById('chatDialogClose').addEventListener('click', () => dialog.close());
  window.SELive.on('chats', load);
  load();
})();
