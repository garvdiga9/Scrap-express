// The staff app's sections (Today, My pickups, Available, History, Me),
// chosen from the bottom menu. Each has its own address (#/mine), so the
// phone's Back button goes to the previous section and a reload stays put.
window.SEStaffNav = (() => {
  const nav = document.getElementById('staffNav');
  const title = document.getElementById('staffTitle');
  const panels = [...document.querySelectorAll('.staff-panel')];
  const names = panels.map((p) => p.id.replace('panel-', ''));
  let current = 'today';

  function show(name, { push = true } = {}) {
    if (!names.includes(name)) name = 'today';
    panels.forEach((p) => p.classList.toggle('active', p.id === `panel-${name}`));
    nav.querySelectorAll('.staff-nav-btn').forEach((b) => {
      const on = b.dataset.panel === name;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    const panel = document.getElementById(`panel-${name}`);
    title.textContent = panel.dataset.title;
    document.title = `${panel.dataset.title} - Staff`;
    const address = name === 'today' ? window.location.pathname : `#/${name}`;
    if (push && name !== current) history.pushState({ panel: name }, '', address);
    current = name;
    window.scrollTo(0, 0);
  }

  nav.addEventListener('click', (e) => {
    const btn = e.target.closest('.staff-nav-btn');
    if (!btn) return;
    if (btn.dataset.panel === current) window.scrollTo({ top: 0, behavior: 'smooth' });
    else show(btn.dataset.panel);
  });
  // Tiles and buttons elsewhere that open a section: data-go="mine".
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) show(go.dataset.go);
  });

  const fromAddress = () => {
    const match = /^#\/([a-z]+)$/.exec(window.location.hash);
    return match ? match[1] : 'today';
  };
  window.addEventListener('popstate', () => show(fromAddress(), { push: false }));
  show(fromAddress(), { push: false });

  return { show, current: () => current };
})();
