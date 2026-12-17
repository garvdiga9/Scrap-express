const router = require('express').Router();
const spam = require('../lib/spam');
const pool = require('../db/pool');
const {
  PHONE_ERROR, EMAIL_ERROR, OWNERSHIP_ERROR, cleanPhone, cleanEmail, ticked,
} = require('../lib/validation');
const { RULES_VERSION, parseArea } = require('../data/business');
const { parseSite, outsideServiceArea } = require('../lib/location');
const media = require('../lib/media');
const push = require('../lib/push');
const live = require('../lib/live');
const analytics = require('../lib/analytics');
const notify = require('../lib/notify');
const aiCheck = require('../lib/ai-check');

// POST /api/demolition - public: ask for a Full Clearance (what the trade
// calls "demolition"): we take everything that sells as scrap from a
// business site. Photos or a video of the
// place are required. (The address and table keep the old name.)
router.post('/', spam.limit('demolition', { max: 10 }), media.acceptMedia, spam.honeypot(), async (req, res) => {
  const { name, approxArea, notes } = req.body;
  // "Other" type of place: keep what the customer typed, e.g. "Other: Gym".
  const otherPlace = String(req.body.otherPlace ?? '').trim().slice(0, 80);
  const buildingType = req.body.buildingType === 'Other' && otherPlace ? `Other: ${otherPlace}` : req.body.buildingType;

  if (!name || !req.body.phone || !buildingType) {
    return res.status(400).json({ error: 'Name, phone and type of place are required.' });
  }
  if (buildingType === 'Other') return res.status(400).json({ error: 'Please write what kind of place it is.' });
  if (!req.body.acceptTerms) {
    return res.status(400).json({ error: 'Please accept the Rules. If you don\'t see the tick-box, refresh this page.' });
  }
  if (!ticked(req.body.declareOwnership)) return res.status(400).json({ error: OWNERSHIP_ERROR });
  const site = parseSite(req.body);
  if (site.error) return res.status(400).json({ error: site.error });
  const { area, error: areaError } = parseArea(req.body.area, req.body.otherArea);
  if (areaError) return res.status(400).json({ error: areaError });
  const phone = cleanPhone(req.body.phone);
  if (!phone) return res.status(400).json({ error: PHONE_ERROR });
  // Email is optional, but has to be a real address if given.
  const typedEmail = String(req.body.email ?? '').trim();
  const email = typedEmail ? cleanEmail(typedEmail) : null;
  if (typedEmail && !email) return res.status(400).json({ error: EMAIL_ERROR });
  const mediaError = media.missingMediaError(req);
  if (mediaError) return res.status(400).json({ error: mediaError });
  const tooFar = await outsideServiceArea(site.pincode);
  if (tooFar) return res.status(400).json({ error: tooFar });

  const customerId = (req.session && req.session.customerId) || null;

  try {
    const { rows } = await pool.query(
      `INSERT INTO demolition_requests
        (name, phone, email, building_type, location, approx_area, notes, customer_id,
         pincode, latitude, longitude, terms_accepted_at, terms_version, area, ownership_declared_at, marketing_opt_in)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),$12,$13,NOW(),$14)
       RETURNING id`,
      [
        String(name).slice(0, 150), phone, email, String(buildingType).slice(0, 100), site.address,
        approxArea ? String(approxArea).slice(0, 1000) : null, notes || null, customerId,
        site.pincode, site.latitude, site.longitude, RULES_VERSION, area, ticked(req.body.marketingOptIn),
      ]
    );
    const files = await media.saveForRequest(req, 'demolition', rows[0].id)
      .catch((err) => { console.error('saving demolition media failed', err); return 0; });
    if (files) aiCheck.runQuietly('demolition', rows[0].id);
    live.requestChanged(customerId);
    analytics.record('demolition_request', analytics.pageFrom(req));
    notify.clearanceQuietly('received', rows[0].id);
    push.quietly(push.notifyAdmins({
      important: true, // also emailed to the owner (lib/admin-email.js)
      title: `New full clearance request #${rows[0].id} 🧹`,
      body: `${name} · ${buildingType} · ${area}`,
      url: `/admin.html#demolition-${rows[0].id}`,
      tag: `demolition-${rows[0].id}`,
    }));
    res.status(201).json({
      id: rows[0].id,
      message: 'Request received! Our team will call you shortly to fix a time to visit the site.',
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again or call us directly.' });
  }
});

module.exports = router;
