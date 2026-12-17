/* ---------- Chat helper (lib/chat.js) ----------
   The "Ask us a question" button opens a small chat window. An AI helper
   answers and collects the pickup details; when they're ready, "Open the
   Booking Form" fills in the form (public/js/main.js) for the customer to
   check, add photos and send. The conversation carries on across pages of
   the site in the same tab. */
(() => {
  const panel = document.getElementById('chatPanel');
  const openBtn = document.getElementById('chatOpen');
  if (!panel || !openBtn) return;
  const log = document.getElementById('chatLog');
  const form = document.getElementById('chatForm');
  const input = document.getElementById('chatInput');
  const sendBtn = document.getElementById('chatSend');
  const starters = document.getElementById('chatStarters');
  const TOKEN_KEY = 'se-chat';
  const OPEN_KEY = 'se-chat-open';
  const PREFILL_KEY = 'se-chat-prefill';
  const t = (text) => (window.SETranslate ? window.SETranslate(text) : text);
  const lang = document.documentElement.lang === 'hi-IN' ? 'hi' : 'en';
  const store = {
    get: (key) => { try { return sessionStorage.getItem(key); } catch (err) { return null; } },
    set: (key, value) => { try { sessionStorage.setItem(key, value); } catch (err) { /* private mode */ } },
    remove: (key) => { try { sessionStorage.removeItem(key); } catch (err) { /* private mode */ } },
  };
  // A textarea isn't translated with the page (the translator loads later).
  document.addEventListener('DOMContentLoaded', () => { input.placeholder = t(input.placeholder); });
  let token = store.get(TOKEN_KEY) || '';
  let busy = false;

  const scrollDown = () => { log.scrollTop = log.scrollHeight; };

  function bubble(role, text, extraClass = '') {
    const p = document.createElement('p');
    p.className = `chat-msg chat-${role === 'user' ? 'user' : 'bot'}${extraClass ? ` ${extraClass}` : ''}`;
    // What people and the helper write is shown as it is, never translated.
    p.setAttribute('data-no-translate', '');
    p.textContent = text;
    log.appendChild(p);
    scrollDown();
    return p;
  }

  // Booking form link: on the booking page it fills the form in place.
  function bookingCard(booking) {
    const old = log.querySelector('.chat-action');
    if (old) old.remove();
    const box = document.createElement('div');
    box.className = 'chat-action';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-accent';
    btn.textContent = t('Open the Booking Form');
    btn.addEventListener('click', () => {
      store.set(PREFILL_KEY, JSON.stringify(booking));
      if (typeof window.SEFillPickupForm === 'function') {
        window.SEFillPickupForm();
        close();
        return;
      }
      store.remove(OPEN_KEY); // the form needs the screen
      window.location.href = `/book-pickup${lang === 'hi' ? '?lang=hi' : ''}#pickupForm`;
    });
    const hint = document.createElement('small');
    hint.textContent = t('Your details are filled in. Check them, add a few photos and send.');
    box.append(btn, hint);
    log.appendChild(box);
    scrollDown();
  }

  function linkCard(link) {
    const box = document.createElement('div');
    box.className = 'chat-action';
    const a = document.createElement('a');
    a.className = 'btn btn-outline';
    a.href = `${link.href}${lang === 'hi' ? '?lang=hi' : ''}`;
    a.textContent = t(link.label);
    box.appendChild(a);
    log.appendChild(box);
    scrollDown();
  }

  function open() {
    panel.hidden = false;
    openBtn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('chat-open');
    store.set(OPEN_KEY, '1');
    scrollDown();
    input.focus();
  }
  function close() {
    panel.hidden = true;
    openBtn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('chat-open');
    store.remove(OPEN_KEY);
    openBtn.focus();
  }

  async function send(text) {
    const message = text.trim();
    if (!message || busy) return;
    busy = true;
    sendBtn.disabled = true;
    starters.hidden = true;
    bubble('user', message);
    input.value = '';
    input.style.height = '';
    const typing = bubble('bot', '…', 'chat-typing');
    typing.setAttribute('aria-label', t('Typing…'));
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token, message, lang, page: window.location.pathname,
        }),
      });
      const data = await res.json().catch(() => ({}));
      typing.remove();
      if (data.token) {
        token = data.token;
        store.set(TOKEN_KEY, token);
      }
      if (!res.ok) {
        bubble('bot', t(data.error || 'Sorry, something went wrong. Please WhatsApp or call us.'), 'chat-error');
        return;
      }
      bubble('bot', data.reply);
      if (data.booking) bookingCard(data.booking);
      if (data.callbackSaved) bubble('bot', t('Call back request saved. We will call you during working hours.'), 'chat-done');
      if (data.link) linkCard(data.link);
    } catch (err) {
      typing.remove();
      bubble('bot', t('No internet connection. Please try again, or WhatsApp or call us.'), 'chat-error');
    } finally {
      busy = false;
      sendBtn.disabled = false;
      input.focus();
    }
  }

  // The conversation so far, after moving to another page.
  async function restore() {
    if (!token) return;
    try {
      const res = await fetch(`/api/chat/${encodeURIComponent(token)}`);
      if (!res.ok) {
        token = '';
        store.remove(TOKEN_KEY);
        return;
      }
      const data = await res.json();
      if (data.messages.length) starters.hidden = true;
      data.messages.forEach((m) => bubble(m.role, m.text));
      if (data.booking) bookingCard(data.booking);
    } catch (err) { /* offline: start fresh */ }
  }

  openBtn.addEventListener('click', () => (panel.hidden ? open() : close()));
  document.getElementById('chatClose').addEventListener('click', close);
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    send(input.value);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send(input.value);
    }
  });
  // The box grows with the message, up to a few lines.
  input.addEventListener('input', () => {
    input.style.height = '';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  });
  starters.querySelectorAll('[data-starter]').forEach((b) => b.addEventListener('click', () => send(b.textContent)));

  restore().then(() => { if (store.get(OPEN_KEY)) open(); });
})();
