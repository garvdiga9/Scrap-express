/* ---------- App navigation ---------- */
// The tabs are grouped into five sections (Today, Requests, Pickups, Money,
// More). Computers show them as a side menu; phones get a bottom menu, with
// the open section's tabs as a strip under the header. Each tab has its own
// address (#/money), so the phone's Back button goes to the previous tab and
// a reload stays on the same one. The tab buttons themselves still do the
// work (core.js shows the panel; each tab's script loads its data on click).
(() => {
  const nav = document.getElementById('adminNav');
  const bottom = document.getElementById('adminBottomNav');
  const title = document.getElementById('appTitle');
  const tiles = document.getElementById('homeTiles');
  const tabs = [...nav.querySelectorAll('.tab-btn')];
  const tabNamed = (name) => tabs.find((t) => t.dataset.tab === name);
  const groupOf = (tab) => tab.closest('.nav-group').dataset.group;
  // Managers don't have the owner's tabs (Team).
  const allowed = (tab) => tab && !(tab.classList.contains('owner-only') && document.body.dataset.role === 'manager');
  const lastInGroup = {};
  let routing = false; // true while following the address (Back, reload)
  let firstVisit = true;

  function setGroup(group) {
    nav.querySelectorAll('.nav-group').forEach((g) => g.classList.toggle('current', g.dataset.group === group));
    bottom.querySelectorAll('.group-btn').forEach((b) => {
      const on = b.dataset.group === group;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
  }

  tabs.forEach((tab) => tab.addEventListener('click', () => {
    const group = groupOf(tab);
    lastInGroup[group] = tab.dataset.tab;
    setGroup(group);
    title.textContent = tab.dataset.title || tab.textContent.trim();
    document.title = `${title.textContent} - Admin`;
    const address = `#/${tab.dataset.tab}`;
    if (!routing && window.location.hash !== address) {
      // The first tab shown replaces the address instead of adding a Back step.
      history[firstVisit ? 'replaceState' : 'pushState']({ tab: tab.dataset.tab }, '', address);
    }
    firstVisit = false;
    if (!routing) window.scrollTo(0, 0);
    // Keep the chosen tab in view in the phone's tab strip.
    tab.scrollIntoView({ block: 'nearest', inline: 'center' });
  }));

  // Bottom menu: opens the tab last used in that section. Tapping the section
  // that's already open goes back to its first tab.
  bottom.querySelectorAll('.group-btn').forEach((btn) => btn.addEventListener('click', () => {
    const group = btn.dataset.group;
    const first = [...nav.querySelectorAll(`.nav-group[data-group="${group}"] .tab-btn`)].find(allowed);
    const visible = (name) => allowed(tabNamed(name));
    const open = btn.classList.contains('active');
    const name = !open && lastInGroup[group] && visible(lastInGroup[group]) ? lastInGroup[group] : first.dataset.tab;
    tabNamed(name).click();
    if (open) window.scrollTo({ top: 0, behavior: 'smooth' });
  }));

  // Follow the address: #/money opens Money. Other links (#pickup-12 from a
  // notification) are handled by core.js.
  function followAddress() {
    const match = /^#\/([a-z]+)$/.exec(window.location.hash);
    const tab = match && tabNamed(match[1]);
    if (!allowed(tab)) return false;
    routing = true;
    tab.click();
    routing = false;
    return true;
  }
  window.addEventListener('popstate', () => {
    if (!followAddress()) {
      routing = true;
      tabNamed('home').click();
      routing = false;
    }
  });

  // Opening the dashboard (after login, or straight away when still signed in).
  const dashboard = document.getElementById('dashboard');
  const opened = () => { if (!dashboard.hidden) followAddress(); };
  new MutationObserver(opened).observe(dashboard, { attributes: true, attributeFilter: ['hidden'] });
  opened();

  /* ---------- Counts: badges on the bottom menu, tiles on Today ---------- */
  const countOf = (el) => (el && !el.hidden ? parseInt(el.textContent, 10) || 0 : 0);
  const TILES = [
    ['requests', 'pickupCount', 'New pickup requests'],
    ['demolition', 'demolitionCount', 'New full clearance requests'],
    ['callbacks', 'callbackCount', 'Call backs waiting'],
    ['grievances', 'grievanceCount', 'Open complaints'],
    ['board', 'unassignedCount', 'Pickups without staff'],
    ['money', 'bankToPayCount', 'Bank transfers to make'],
    ['approvals', 'approvalCount', 'Changes to approve'],
    ['lots', 'lotEnquiryCount', 'Buyer enquiries'],
  ];
  function refreshCounts() {
    bottom.querySelectorAll('.group-btn').forEach((btn) => {
      const total = [...nav.querySelectorAll(`.nav-group[data-group="${btn.dataset.group}"] .tab-count`)]
        .reduce((sum, el) => sum + countOf(el), 0);
      const badge = btn.querySelector('.group-badge');
      badge.textContent = total > 99 ? '99+' : String(total);
      badge.hidden = !total;
    });
    tiles.innerHTML = '';
    TILES.forEach(([tab, id, label]) => {
      const tabBtn = tabNamed(tab);
      if (!allowed(tabBtn)) return;
      const n = countOf(document.getElementById(id));
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = `home-tile${n ? ' has-count' : ''}`;
      const num = document.createElement('strong');
      num.textContent = String(n);
      const text = document.createElement('span');
      text.textContent = label;
      tile.append(num, text);
      tile.addEventListener('click', () => tabBtn.click());
      tiles.appendChild(tile);
    });
  }
  let pending = null;
  const later = () => { clearTimeout(pending); pending = setTimeout(refreshCounts, 50); };
  nav.querySelectorAll('.tab-count').forEach((el) => new MutationObserver(later)
    .observe(el, { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true }));
  new MutationObserver(later).observe(dashboard, { attributes: true, attributeFilter: ['hidden'] });
  refreshCounts();
})();
