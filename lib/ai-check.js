// AI photo check: an AI model (Claude, by Anthropic) looks at the photos a
// customer attached to a request and tells the owner what the scrap seems
// to be, roughly how much, and whether that matches what the customer wrote.
// For "Not sure" requests it suggests the materials to quote.
//
// It is advice only: nothing is sent to the customer, and the owner marks
// each check right or wrong (the Accuracy line in the request shows how
// often it can be trusted). Off until ANTHROPIC_API_KEY is set on the server;
// AI_PHOTO_CHECK=off switches it off again without removing the key.
const fsp = require('fs/promises');
const pool = require('../db/pool');
const media = require('./media');
const live = require('./live');

const MODEL = 'claude-opus-5-5';
// Photos are shrunk to this many pixels on the long side before sending:
// enough to see the scrap, and it keeps the cost per check low.
const MAX_SIDE = 1568;
const MAX_PHOTOS = 6;
// Formats the AI can read. HEIC photos (some iPhones) are skipped.
const READABLE = ['image/jpeg', 'image/png', 'image/webp'];

const enabled = Boolean(process.env.ANTHROPIC_API_KEY) && process.env.AI_PHOTO_CHECK !== 'off';

let client = null;
function getClient() {
  if (!client) {
    const Anthropic = require('@anthropic-ai/sdk');
    client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
      // The tests point this at a stand-in (tests/run.js); never in production.
      ...(process.env.NODE_ENV === 'test' && process.env.AI_API_BASE ? { baseURL: process.env.AI_API_BASE } : {}),
      timeout: 120 * 1000,
      maxRetries: 2,
    });
  }
  return client;
}

// What the AI must answer with (checked by the API, so it is always valid).
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['materials', 'matches_customer', 'mismatch_note', 'quantity_guess', 'summary', 'check_on_site', 'photo_quality'],
  properties: {
    materials: {
      type: 'array',
      description: 'Each kind of scrap seen, the biggest share first.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'confidence', 'evidence', 'share'],
        properties: {
          name: { type: 'string', description: 'A name from our rate list when one fits, otherwise a short plain name.' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          evidence: { type: 'string', description: 'What in the photos shows this, in a few words.' },
          share: { type: 'string', description: 'Rough share of the whole lot, e.g. "most of it", "about a quarter", "a few pieces".' },
        },
      },
    },
    matches_customer: {
      type: 'string',
      enum: ['yes', 'partly', 'no', 'cannot_tell', 'customer_not_sure'],
      description: 'Does what is seen match the scrap types the customer chose? customer_not_sure when they ticked Not sure.',
    },
    mismatch_note: { type: 'string', description: 'If partly or no: what differs, in one sentence. Otherwise empty.' },
    quantity_guess: { type: 'string', description: 'A rough weight range from the photos, e.g. "about 300-600 kg", or "cannot tell from the photos".' },
    summary: { type: 'string', description: 'One or two plain sentences for the owner.' },
    check_on_site: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 4 short things to check in person (grade, hidden items, things not shown).',
    },
    photo_quality: { type: 'string', enum: ['good', 'poor'] },
  },
};

const SYSTEM = `You help a bulk scrap buying business in Delhi NCR check customers' scrap photos before the owner sends a price quote.

Look at the photos and say what scrap is in them, roughly how much, and whether it matches what the customer wrote. Your answer is advice for the owner only; the owner checks it and decides the quote.

Be honest about uncertainty:
- Use "high" confidence only when the material is clearly visible and unmistakable.
- Grades that look alike (stainless steel 202 vs 304, copper vs brass, aluminium alloys, plain vs coated wire) usually need a check in person: say so in check_on_site instead of guessing.
- Weight from photos is a rough range at best. If there is nothing to judge size by, say "cannot tell from the photos".
- If the photos are blurry, dark, or don't show scrap, say so and set photo_quality to "poor".
- Never invent things that are not visible.

Name materials with our rate list names when one fits (each rate lists what it covers). Write in short, plain English.`;

// The request and its photos, ready to check.
async function load(requestType, requestId) {
  if (requestType !== 'pickup') throw new Error('Only pickup requests can be checked for now.');
  const { rows } = await pool.query(
    'SELECT id, scrap_type, approx_quantity, item_quantities, notes, business_type, scrap_location FROM pickup_requests WHERE id = $1',
    [requestId]
  );
  if (!rows[0]) return null;
  const photos = await pool.query(
    "SELECT * FROM request_media WHERE request_type = $1 AND request_id = $2 AND kind = 'photo' ORDER BY id",
    [requestType, requestId]
  );
  return { request: rows[0], photos: photos.rows };
}

// A photo shrunk and turned into a JPEG for the AI, or null if unreadable.
async function preparePhoto(row) {
  if (!READABLE.includes(row.mime_type)) return null;
  try {
    const sharp = require('sharp');
    const buf = await sharp(await fsp.readFile(media.filePath(row)))
      .rotate() // follow the phone's orientation
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
    return buf.toString('base64');
  } catch (err) {
    console.error('AI check: could not read photo', row.id, err.message);
    return null;
  }
}

async function rateList() {
  const { rows } = await pool.query('SELECT name, details FROM scrap_categories ORDER BY sort_order, name');
  return rows.map((r) => `- ${r.name}${r.details ? `: ${r.details.replace(/\s+/g, ' ')}` : ''}`).join('\n');
}

function describeRequest(r) {
  const notSure = /^Not sure/i.test(r.scrap_type || '');
  const items = Array.isArray(r.item_quantities) && r.item_quantities.length
    ? r.item_quantities.map((i) => `${i.type}: ${i.quantity} ${i.unit}`).join('; ')
    : null;
  return [
    notSure
      ? `The customer ticked "Not sure": they don't know what the scrap is or how much. Their words: ${r.scrap_type.replace(/^Not sure:?\s*/i, '') || '(none)'}. Suggest what it is and how much.`
      : `Scrap types the customer chose: ${r.scrap_type}`,
    notSure ? null : `Quantity the customer wrote: ${items || r.approx_quantity || 'not given'}`,
    r.business_type ? `Business type: ${r.business_type}` : null,
    r.scrap_location ? `Where it is kept: ${r.scrap_location}` : null,
    r.notes ? `Customer's notes: ${String(r.notes).slice(0, 500)}` : null,
  ].filter(Boolean).join('\n');
}

async function save(requestType, requestId, fields) {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 3}`).join(', ');
  await pool.query(
    `INSERT INTO ai_checks (request_type, request_id, ${keys.join(', ')}) VALUES ($1, $2, ${keys.map((k, i) => `$${i + 3}`).join(', ')})
     ON CONFLICT (request_type, request_id) DO UPDATE SET ${sets}, updated_at = NOW()`,
    [requestType, requestId, ...keys.map((k) => fields[k])]
  );
  live.publish('requests');
}

// Run the check and save the answer. Returns the saved row.
async function run(requestType, requestId) {
  if (!enabled) throw new Error('The AI photo check is off.');
  const loaded = await load(requestType, requestId);
  if (!loaded) throw new Error('Request not found.');
  const prepared = (await Promise.all(loaded.photos.slice(0, MAX_PHOTOS * 2).map(preparePhoto)))
    .filter(Boolean).slice(0, MAX_PHOTOS);
  if (!prepared.length) {
    await save(requestType, requestId, {
      status: 'no_photos', result: null, error: null, photos_used: 0, model: null, verdict: null, verdict_note: null, verdict_by: null, verdict_at: null,
    });
    return get(requestType, requestId);
  }
  await save(requestType, requestId, {
    status: 'running', error: null, photos_used: prepared.length, verdict: null, verdict_note: null, verdict_by: null, verdict_at: null,
  });

  try {
    const content = [
      ...prepared.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
      {
        type: 'text',
        text: `Our rate list:\n${await rateList()}\n\nThe request:\n${describeRequest(loaded.request)}\n\nThere ${prepared.length === 1 ? 'is 1 photo' : `are ${prepared.length} photos`} above. Check them and answer.`,
      },
    ];
    const response = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{ role: 'user', content }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      // If the model declines, the API retries on a fallback model by itself.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    if (response.stop_reason === 'refusal') throw new Error('The AI declined to check these photos.');
    if (response.stop_reason === 'max_tokens') throw new Error('The AI answer was cut short. Try again.');
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const result = JSON.parse(text);
    await save(requestType, requestId, {
      status: 'done',
      model: response.model || MODEL,
      result: JSON.stringify(result),
      input_tokens: response.usage && response.usage.input_tokens,
      output_tokens: response.usage && response.usage.output_tokens,
    });
  } catch (err) {
    console.error('AI photo check failed', requestType, requestId, err.message);
    await save(requestType, requestId, { status: 'failed', error: String(err.message || err).slice(0, 300) });
  }
  return get(requestType, requestId);
}

// Fire and forget, after a new request is saved. Tells the owner when the
// photos don't match what the customer wrote.
function runQuietly(requestType, requestId) {
  if (!enabled) return;
  run(requestType, requestId).then((row) => {
    if (!row || row.status !== 'done' || !['no', 'partly'].includes(row.result.matches_customer)) return;
    const push = require('./push');
    return push.notifyAdmins({
      title: `Check the photos for #${requestId} 🔍`,
      body: `AI check: ${row.result.mismatch_note || 'the photos don\'t fully match what the customer wrote.'}`,
      url: `/admin.html#pickup-${requestId}`,
      tag: `ai-${requestId}`,
    });
  }).catch((err) => console.error('AI photo check failed', err.message));
}

async function get(requestType, requestId) {
  const { rows } = await pool.query('SELECT * FROM ai_checks WHERE request_type = $1 AND request_id = $2', [requestType, requestId]);
  return rows[0] || null;
}

// The owner's mark: was the AI right?
async function setVerdict(requestType, requestId, verdict, note, by) {
  const { rowCount } = await pool.query(
    `UPDATE ai_checks SET verdict = $3, verdict_note = $4, verdict_by = $5, verdict_at = NOW(), updated_at = NOW()
     WHERE request_type = $1 AND request_id = $2 AND status = 'done'`,
    [requestType, requestId, verdict, note ? String(note).slice(0, 300) : null, by || null]
  );
  if (rowCount) live.publish('requests');
  return rowCount > 0;
}

// How often the AI was right, from the owner's marks.
async function accuracy() {
  const { rows } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE verdict = 'right')::int AS right, COUNT(*) FILTER (WHERE verdict = 'partly')::int AS partly,
            COUNT(*) FILTER (WHERE verdict = 'wrong')::int AS wrong, COUNT(*) FILTER (WHERE status = 'done')::int AS checks
     FROM ai_checks`
  );
  return rows[0];
}

module.exports = {
  MODEL, enabled, run, runQuietly, get, setVerdict, accuracy, SCHEMA,
};
