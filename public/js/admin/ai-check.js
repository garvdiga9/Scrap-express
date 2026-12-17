/* ---------- AI photo check of a request (lib/ai-check.js) ----------
   Shows what the AI thinks the scrap is, whether it matches what the customer
   wrote, and asks us to mark it right or wrong.
   window.SEAiCheck.mount(el, r, type): type is 'pickup' (inside the request)
   or 'demolition' (Full Clearance, under its photos). */
(() => {
  const MATCH = {
    yes: ['Matches what the customer wrote', 'ai-ok'],
    partly: ['Partly matches what the customer wrote', 'ai-warn'],
    no: ['Does not match what the customer wrote', 'ai-bad'],
    cannot_tell: ['Can\'t tell from the photos', 'ai-warn'],
    customer_not_sure: ['Customer was not sure: AI suggestion below', 'ai-info'],
    not_applicable: ['Full Clearance: what the AI sees', 'ai-info'],
  };
  const CONFIDENCE = { high: 'sure', medium: 'fairly sure', low: 'not sure' };
  const VERDICT = { right: 'Right', partly: 'Partly right', wrong: 'Wrong' };

  let current = { el: null, r: null, type: 'pickup' };

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  async function call(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  }

  function accuracyLine(a) {
    const marked = a.right + a.partly + a.wrong;
    if (!marked) return 'Mark each check below. After a few, this shows how often the AI is right.';
    return `So far the AI was right ${a.right} of ${marked} times you marked${a.partly ? ` (partly right ${a.partly})` : ''}.`;
  }

  function draw(el, r, data, type) {
    const base = `/api/admin/ai-check/${type}/${r.id}`;
    el.innerHTML = '';
    el.hidden = false;
    const head = make('div', 'ai-head');
    head.append(make('h3', null, 'AI photo check'));
    el.append(head);

    if (!data.enabled) {
      el.append(make('p', 'admin-card-hint', 'Off. When it is switched on, an AI looks at the customer\'s photos and videos and tells you what the scrap seems to be and whether it matches what they wrote. To switch it on, add ANTHROPIC_API_KEY on the server (see the To do list).'));
      return;
    }
    const c = data.check;
    const runBtn = make('button', 'btn btn-outline btn-sm', c ? 'Check Again' : 'Check Photos');
    runBtn.type = 'button';
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      runBtn.textContent = 'Checking… (up to a minute)';
      try {
        const fresh = await call('POST', `${base}/run`);
        draw(el, r, { ...data, ...fresh }, type);
      } catch (err) {
        runBtn.disabled = false;
        runBtn.textContent = 'Check Again';
        el.append(make('p', 'form-alert error', err.message));
      }
    });
    const media = r.media || [];
    if (!media.some((m) => m.kind === 'photo' || (data.videos && m.kind === 'video'))) {
      el.append(make('p', 'admin-card-hint', 'No photos on this request, so there is nothing to check. Ask the customer to send some on WhatsApp.'));
      return;
    }
    head.append(runBtn);

    if (!c) {
      el.append(make('p', 'admin-card-hint', 'Not checked yet.'));
      return;
    }
    if (c.status === 'running') {
      el.append(make('p', 'admin-card-hint', 'Checking the photos now…'));
      return;
    }
    if (c.status === 'no_photos') {
      el.append(make('p', 'admin-card-hint', 'None of the photos or videos could be read (iPhone HEIC photos are skipped). Ask for JPG photos on WhatsApp.'));
      return;
    }
    if (c.status === 'failed') {
      el.append(make('p', 'form-alert error', `The check didn't work: ${c.error || 'unknown problem'}. Try again.`));
      return;
    }

    const res = c.result || {};
    const [matchText, matchClass] = MATCH[res.matches_customer] || [res.matches_customer, 'ai-warn'];
    el.append(make('p', `ai-match ${matchClass}`, matchText));
    if (res.mismatch_note) el.append(make('p', 'ai-note', res.mismatch_note));
    if (res.summary) el.append(make('p', 'ai-summary', res.summary));
    if (c.videos_used) el.append(make('p', 'admin-card-hint', `Looked at ${c.photos_used} pictures, including stills from ${c.videos_used === 1 ? 'the video' : `${c.videos_used} videos`}.`));

    const list = make('ul', 'ai-materials');
    (res.materials || []).forEach((m) => {
      const li = make('li');
      li.append(make('strong', null, m.name));
      li.append(` · ${m.share} · ${CONFIDENCE[m.confidence] || m.confidence}`);
      if (m.evidence) li.append(make('small', null, m.evidence));
      list.append(li);
    });
    if (list.children.length) el.append(list);
    el.append(make('p', 'ai-line', `Rough quantity: ${res.quantity_guess || 'not given'}`));
    if (res.photo_quality === 'poor') el.append(make('p', 'ai-line ai-warn-text', 'The photos are not clear. Ask for better ones before quoting.'));
    if (res.check_on_site && res.check_on_site.length) {
      el.append(make('p', 'ai-line', 'Check in person:'));
      const checks = make('ul', 'ai-checks');
      res.check_on_site.forEach((t) => checks.append(make('li', null, t)));
      el.append(checks);
    }

    // Put the AI's materials into the quote (handy for "Not sure" requests).
    if (type === 'pickup' && (res.materials || []).length && window.SEQuote) {
      const use = make('button', 'btn btn-outline btn-sm', 'Use These Materials in the Quote');
      use.type = 'button';
      use.addEventListener('click', () => {
        window.SEQuote.fillMaterials(res.materials.map((m) => m.name));
        use.textContent = 'Added below. Enter your rates.';
        use.disabled = true;
      });
      el.append(use);
    }

    // Our mark: was it right?
    const verdictBox = make('div', 'ai-verdict');
    if (c.verdict) {
      verdictBox.append(make('p', 'ai-line', `You marked this: ${VERDICT[c.verdict]}${c.verdict_note ? `. “${c.verdict_note}”` : ''}${c.verdict_by ? ` (${c.verdict_by})` : ''}`));
    }
    verdictBox.append(make('p', 'ai-line', c.verdict ? 'Change your mark:' : 'Was the AI right? (After weighing is best.)'));
    const note = make('input');
    note.type = 'text';
    note.maxLength = 300;
    note.placeholder = 'What was it really? (optional)';
    note.value = c.verdict_note || '';
    const buttons = make('div', 'ai-verdict-buttons');
    Object.entries(VERDICT).forEach(([key, label]) => {
      const b = make('button', `btn btn-sm ${c.verdict === key ? 'btn-accent' : 'btn-outline'}`, label);
      b.type = 'button';
      b.addEventListener('click', async () => {
        try {
          const fresh = await call('PUT', `${base}/verdict`, { verdict: key, note: note.value });
          draw(el, r, { ...data, ...fresh }, type);
        } catch (err) {
          verdictBox.append(make('p', 'form-alert error', err.message));
        }
      });
      buttons.append(b);
    });
    verdictBox.append(note, buttons, make('p', 'admin-card-hint', accuracyLine(data.accuracy)));
    el.append(verdictBox);
    el.append(make('p', 'admin-card-hint', 'Advice only. The customer never sees it. Weighing and your own check decide the quote.'));
  }

  async function mount(el, r, type = 'pickup') {
    current = { el, r, type };
    try {
      const data = await call('GET', `/api/admin/ai-check/${type}/${r.id}`);
      if (current.r !== r) return; // another request was opened meanwhile
      draw(el, r, data, type);
    } catch (err) {
      el.hidden = false;
      el.textContent = `Could not load the AI photo check: ${err.message}`;
    }
  }

  // Refresh after a live update, unless a note is being typed.
  function refresh(r) {
    if (!current.el || !current.r || current.type !== 'pickup' || current.r.id !== r.id || current.el.contains(document.activeElement)) return;
    mount(current.el, r);
  }

  window.SEAiCheck = { mount, refresh };
})();
