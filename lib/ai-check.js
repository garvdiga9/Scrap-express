// AI photo check: an AI model (Claude, by Anthropic) looks at the photos
// (and stills from the videos) a customer attached to a request and tells
// the owner what the scrap seems to be, roughly how much, and whether that
// matches what the customer wrote. For "Not sure" pickups it suggests the
// materials to quote; for Full Clearance requests it lists what sells.
//
// It is advice only: nothing is sent to the customer, and the owner marks
// each check right or wrong (the Accuracy line in the request shows how
// often it can be trusted). Off until ANTHROPIC_API_KEY is set on the server;
// AI_PHOTO_CHECK=off switches it off again without removing the key.
const fsp = require('fs/promises');
const { execFile } = require('child_process');
const pool = require('../db/pool');
const media = require('./media');
const live = require('./live');
const ai = require('./ai');

const { MODEL } = ai;
// Pictures are shrunk to this many pixels on the long side before sending:
// enough to see the scrap, and it keeps the cost per check low.
const MAX_SIDE = 1568;
const MAX_PHOTOS = 6;
// Videos: a few stills from each (the AI can't watch a video).
const MAX_VIDEOS = 2;
const FRAMES_PER_VIDEO = 3;
const MAX_PICTURES = 10;
// Formats the AI can read. HEIC photos (some iPhones) are skipped.
const READABLE = ['image/jpeg', 'image/png', 'image/webp'];
const TYPES = ['pickup', 'demolition'];

const enabled = ai.isOn('AI_PHOTO_CHECK');

// The video tool (ffmpeg, from the ffmpeg-static package). If it is missing
// on a server, videos are skipped and photos are still checked.
let ffmpegPath = null;
try {
  ffmpegPath = require('ffmpeg-static');
  if (ffmpegPath && !require('fs').existsSync(ffmpegPath)) ffmpegPath = null;
} catch (err) {
  ffmpegPath = null;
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
          evidence: { type: 'string', description: 'What in the pictures shows this, in a few words.' },
          share: { type: 'string', description: 'Rough share of the whole lot, e.g. "most of it", "about a quarter", "a few pieces".' },
        },
      },
    },
    matches_customer: {
      type: 'string',
      enum: ['yes', 'partly', 'no', 'cannot_tell', 'customer_not_sure', 'not_applicable'],
      description: 'Does what is seen match the scrap types the customer chose? customer_not_sure when they ticked Not sure; not_applicable for a Full Clearance.',
    },
    mismatch_note: { type: 'string', description: 'If partly or no: what differs, in one sentence. Otherwise empty.' },
    quantity_guess: { type: 'string', description: 'A rough weight range from the pictures, e.g. "about 300-600 kg", or "cannot tell from the photos".' },
    summary: { type: 'string', description: 'One or two plain sentences for the owner.' },
    check_on_site: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 4 short things to check in person (grade, hidden items, things not shown).',
    },
    photo_quality: { type: 'string', enum: ['good', 'poor'] },
  },
};

const SYSTEM = `You help a bulk scrap buying business in Delhi NCR check customers' scrap photos before the owner sends a price quote or visits a site.

Look at the pictures and say what scrap is in them, roughly how much, and whether it matches what the customer wrote. Some pictures may be stills taken from the customer's videos; the same things may appear in several of them, so don't count them twice. Your answer is advice for the owner only; the owner checks it and decides the quote.

Be honest about uncertainty:
- Use "high" confidence only when the material is clearly visible and unmistakable.
- Grades that look alike (stainless steel 202 vs 304, copper vs brass, aluminium alloys, plain vs coated wire) usually need a check in person: say so in check_on_site instead of guessing.
- Weight from pictures is a rough range at best. If there is nothing to judge size by, say "cannot tell from the photos".
- If the pictures are blurry, dark, or don't show scrap, say so and set photo_quality to "poor".
- Never invent things that are not visible.

Name materials with our rate list names when one fits (each rate lists what it covers). Write in short, plain English.`;

// The request and its media, ready to check.
async function load(requestType, requestId) {
  if (!TYPES.includes(requestType)) throw new Error('This kind of request can\'t be checked.');
  const { rows } = requestType === 'pickup'
    ? await pool.query(
      'SELECT id, scrap_type, approx_quantity, item_quantities, notes, business_type, scrap_location FROM pickup_requests WHERE id = $1',
      [requestId]
    )
    : await pool.query('SELECT id, building_type, approx_area, notes, area FROM demolition_requests WHERE id = $1', [requestId]);
  if (!rows[0]) return null;
  const files = await pool.query(
    'SELECT * FROM request_media WHERE request_type = $1 AND request_id = $2 ORDER BY id',
    [requestType, requestId]
  );
  return {
    request: rows[0],
    photos: files.rows.filter((f) => f.kind === 'photo'),
    videos: files.rows.filter((f) => f.kind === 'video'),
  };
}

// Any picture shrunk and turned into a JPEG for the AI.
const shrink = (input) => require('sharp')(input)
  .rotate() // follow the phone's orientation
  .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
  .jpeg({ quality: 80 })
  .toBuffer();

// A photo ready for the AI (base64 JPEG), or null if unreadable.
async function preparePhoto(row) {
  if (!READABLE.includes(row.mime_type)) return null;
  try {
    return (await shrink(await fsp.readFile(media.filePath(row)))).toString('base64');
  } catch (err) {
    console.error('AI check: could not read photo', row.id, err.message);
    return null;
  }
}

function runFfmpeg(args, { maxBuffer = 20 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    execFile(ffmpegPath, args, { encoding: 'buffer', maxBuffer, timeout: 30 * 1000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout, stderr: String(stderr || '') });
    });
  });
}

// A few stills spread through a video (base64 JPEGs); none if unreadable.
async function videoFrames(row) {
  if (!ffmpegPath) return [];
  const file = media.filePath(row);
  try {
    // ffmpeg prints the length while reading the file ("Duration: 00:00:12.34").
    const probe = await runFfmpeg(['-hide_banner', '-i', file]);
    const m = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(probe.stderr);
    const seconds = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
    const times = seconds > 1
      ? Array.from({ length: FRAMES_PER_VIDEO }, (v, i) => (seconds * (i + 1)) / (FRAMES_PER_VIDEO + 1))
      : [0];
    const frames = [];
    for (const t of times) {
      const out = await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(2), '-i', file,
        '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1']);
      if (out.ok && out.stdout.length) frames.push((await shrink(out.stdout)).toString('base64'));
    }
    return frames;
  } catch (err) {
    console.error('AI check: could not read video', row.id, err.message);
    return [];
  }
}

async function rateList() {
  const { rows } = await pool.query('SELECT name, details FROM scrap_categories ORDER BY sort_order, name');
  return rows.map((r) => `- ${r.name}${r.details ? `: ${r.details.replace(/\s+/g, ' ')}` : ''}`).join('\n');
}

function describeRequest(requestType, r) {
  if (requestType === 'demolition') {
    return [
      'This is a FULL CLEARANCE request: a place is closing down or replacing old things, and the customer wants us to take everything that sells as scrap. There are no scrap types to match, so set matches_customer to "not_applicable".',
      'List the sellable materials and items you see (machines, ACs, furniture, wiring, racks, etc.), a rough total weight, and in check_on_site things to look at during the visit (things fixed to walls or floors, items that may not be included, hidden wiring).',
      `Type of place: ${r.building_type}`,
      r.approx_area ? `Size of the place, as the customer wrote it: ${r.approx_area}` : null,
      r.area ? `Area: ${r.area}` : null,
      r.notes ? `Customer's notes: ${String(r.notes).slice(0, 500)}` : null,
    ].filter(Boolean).join('\n');
  }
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

const CLEARED_VERDICT = {
  verdict: null, verdict_note: null, verdict_by: null, verdict_at: null,
};

// Run the check and save the answer. Returns the saved row.
async function run(requestType, requestId) {
  if (!enabled) throw new Error('The AI photo check is off.');
  const loaded = await load(requestType, requestId);
  if (!loaded) throw new Error('Request not found.');
  const photos = (await Promise.all(loaded.photos.slice(0, MAX_PHOTOS * 2).map(preparePhoto)))
    .filter(Boolean).slice(0, MAX_PHOTOS);
  const stills = [];
  let videosUsed = 0;
  for (const video of loaded.videos.slice(0, MAX_VIDEOS)) {
    if (photos.length + stills.length >= MAX_PICTURES) break;
    const frames = await videoFrames(video);
    if (frames.length) videosUsed += 1;
    stills.push(...frames.slice(0, MAX_PICTURES - photos.length - stills.length));
  }
  const pictures = photos.length + stills.length;
  if (!pictures) {
    await save(requestType, requestId, {
      status: 'no_photos', result: null, error: null, photos_used: 0, videos_used: 0, model: null, ...CLEARED_VERDICT,
    });
    return get(requestType, requestId);
  }
  await save(requestType, requestId, {
    status: 'running', error: null, photos_used: pictures, videos_used: videosUsed, ...CLEARED_VERDICT,
  });

  try {
    const image = (data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } });
    const content = [];
    photos.forEach((data, i) => content.push({ type: 'text', text: `Photo ${i + 1}:` }, image(data)));
    stills.forEach((data, i) => content.push({ type: 'text', text: `Still ${i + 1} from the customer's video${videosUsed > 1 ? 's' : ''}:` }, image(data)));
    content.push({
      type: 'text',
      text: `Our rate list:\n${await rateList()}\n\nThe request:\n${describeRequest(requestType, loaded.request)}\n\nCheck the ${pictures === 1 ? 'picture' : `${pictures} pictures`} above and answer.`,
    });
    const answer = await ai.ask({ system: SYSTEM, messages: [{ role: 'user', content }], schema: SCHEMA });
    await save(requestType, requestId, {
      status: 'done',
      model: answer.model,
      result: JSON.stringify(answer.result),
      input_tokens: answer.usage.input_tokens,
      output_tokens: answer.usage.output_tokens,
    });
  } catch (err) {
    console.error('AI photo check failed', requestType, requestId, err.message);
    const message = err.refusal ? 'The AI declined to check these photos.' : String(err.message || err);
    await save(requestType, requestId, { status: 'failed', error: message.slice(0, 300) });
  }
  return get(requestType, requestId);
}

// Fire and forget, after a new request is saved. Tells the owner when a
// pickup's photos don't match what the customer wrote.
function runQuietly(requestType, requestId) {
  if (!enabled) return;
  run(requestType, requestId).then((row) => {
    if (requestType !== 'pickup' || !row || row.status !== 'done' || !['no', 'partly'].includes(row.result.matches_customer)) return;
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
  MODEL, TYPES, enabled, videosReadable: Boolean(ffmpegPath), run, runQuietly, get, setVerdict, accuracy, SCHEMA,
};
