// Admin: bills and GST papers (lib/tax-docs.js). Mounted at /api/admin; every
// route needs the admin login. The papers themselves open as printable pages.
const router = require('express').Router();
const { requireAdmin, requireOwner } = require('../middleware/auth');
const taxDocs = require('../lib/tax-docs');
const gst = require('../lib/gst');
const live = require('../lib/live');

router.use(requireAdmin);

const who = (req) => (req.session && (req.session.adminName || req.session.username)) || null;

const draw = (res, paper) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.render('tax-doc', { d: paper, inWords: gst.inWords });
};

// GET /api/admin/tax/requests/:id — which papers a pickup has.
router.get('/tax/requests/:id', async (req, res) => {
  try {
    res.json(await taxDocs.listForPickup(Number(req.params.id)));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the papers.' });
  }
});

// GET /api/admin/tax/requests/:id/:kind — open (and the first time, issue) a
// pickup's paper.
router.get('/tax/requests/:id/:kind', async (req, res) => {
  try {
    const out = await taxDocs.pickupPaper(Number(req.params.id), req.params.kind, { by: who(req) });
    if (out.error) return res.status(404).type('text').send(out.error);
    if (out.paper.number) live.publish('tax');
    draw(res, out.paper);
  } catch (err) {
    console.error(err);
    res.status(500).type('text').send('Could not make this paper. Please try again.');
  }
});

// GET /api/admin/tax/papers/:id — any paper by its id (from the register).
router.get('/tax/papers/:id', async (req, res) => {
  try {
    const paper = await taxDocs.findPaper(Number(req.params.id));
    if (!paper) return res.status(404).type('text').send('Not found.');
    draw(res, paper);
  } catch (err) {
    console.error(err);
    res.status(500).type('text').send('Could not open this paper.');
  }
});

// GET /api/admin/tax/register?month=YYYY-MM — every paper of a month with the
// month's totals.
router.get('/tax/register', async (req, res) => {
  try {
    const [register, us] = await Promise.all([taxDocs.register(req.query.month), taxDocs.ours()]);
    res.json({ ...register, draft: us.draft, ours: { name: us.name, gstin: us.gstin, stateCode: us.stateCode } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the register.' });
  }
});

// POST /api/admin/tax/sales — a tax invoice for scrap we sell.
router.post('/tax/sales', async (req, res) => {
  try {
    const out = await taxDocs.createSale(req.body || {}, { by: who(req) });
    if (out.error) return res.status(400).json({ error: out.error });
    res.status(201).json({ id: out.paper.id, number: out.paper.number, draft: Boolean(out.paper.draft) });
    live.publish('tax');
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save the invoice.' });
  }
});

// POST /api/admin/tax/papers/:id/cancel { reason } — owner only. Numbered
// papers are never deleted, only cancelled, so the series has no gaps.
router.post('/tax/papers/:id/cancel', requireOwner, async (req, res) => {
  const reason = String((req.body && req.body.reason) || '').trim();
  if (!reason) return res.status(400).json({ error: 'Please give a reason for cancelling.' });
  try {
    const done = await taxDocs.cancel(Number(req.params.id), reason);
    if (!done) return res.status(404).json({ error: 'This paper is already cancelled or does not exist.' });
    res.json({ ok: true });
    live.publish('tax');
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not cancel.' });
  }
});

// DELETE /api/admin/tax/papers/:id — throw away a draft invoice (no number).
router.delete('/tax/papers/:id', async (req, res) => {
  try {
    const done = await taxDocs.deleteDraft(Number(req.params.id));
    if (!done) return res.status(400).json({ error: 'Only draft invoices can be deleted. Numbered ones can be cancelled by the owner.' });
    res.json({ ok: true });
    live.publish('tax');
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not delete.' });
  }
});

module.exports = router;
