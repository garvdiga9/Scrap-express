// Admin: the AI photo check of a request (lib/ai-check.js). Mounted at /api/admin.
// :type is pickup or demolition (Full Clearance).
//   GET  /ai-check/:type/:id          the latest check, whether it is on, accuracy so far
//   POST /ai-check/:type/:id/run      check (again) now
//   PUT  /ai-check/:type/:id/verdict  { verdict: right|partly|wrong, note } was the AI right?
const router = require('express').Router();
const { requireAdmin } = require('../middleware/auth');
const aiCheck = require('../lib/ai-check');

const TYPES = aiCheck.TYPES;
const VERDICTS = ['right', 'partly', 'wrong'];

function parse(req, res) {
  const id = Number(req.params.id);
  if (!TYPES.includes(req.params.type) || !Number.isInteger(id) || id <= 0) {
    res.status(404).json({ error: 'Request not found.' });
    return null;
  }
  return { type: req.params.type, id };
}

router.get('/ai-check/:type/:id', requireAdmin, async (req, res) => {
  const p = parse(req, res);
  if (!p) return;
  try {
    res.json({ enabled: aiCheck.enabled, videos: aiCheck.videosReadable, check: await aiCheck.get(p.type, p.id), accuracy: await aiCheck.accuracy() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the AI check.' });
  }
});

router.post('/ai-check/:type/:id/run', requireAdmin, async (req, res) => {
  const p = parse(req, res);
  if (!p) return;
  if (!aiCheck.enabled) return res.status(400).json({ error: 'The AI photo check is off. Add ANTHROPIC_API_KEY on the server to switch it on.' });
  try {
    const check = await aiCheck.run(p.type, p.id);
    res.json({ check, accuracy: await aiCheck.accuracy() });
  } catch (err) {
    res.status(err.message === 'Request not found.' ? 404 : 500).json({ error: err.message });
  }
});

router.put('/ai-check/:type/:id/verdict', requireAdmin, async (req, res) => {
  const p = parse(req, res);
  if (!p) return;
  const { verdict, note } = req.body || {};
  if (!VERDICTS.includes(verdict)) return res.status(400).json({ error: 'Choose right, partly right or wrong.' });
  try {
    const saved = await aiCheck.setVerdict(p.type, p.id, verdict, String(note || '').trim(), req.session.adminName || req.session.username);
    if (!saved) return res.status(404).json({ error: 'There is no finished AI check to mark.' });
    res.json({ check: await aiCheck.get(p.type, p.id), accuracy: await aiCheck.accuracy() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save.' });
  }
});

module.exports = router;
