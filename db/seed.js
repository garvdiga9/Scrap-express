require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('./pool');
const { ensureSlugs } = require('../lib/rates');
const { AREA_PAGES } = require('../data/areas');

// The rates and trade names collected on the field, December 2026.
const defaultRates = [
  // Paper
  ['Newspaper (Bundle)', 'kg', 26, 'newspaper', 1, null, 'paper'],
  ['Paper / Books (Raddi)', 'kg', 22, 'book', 2, 'Books and other paper.', 'paper'],
  ['Cardboard (Gatta)', 'kg', 14, 'box', 3, 'Cardboard, cartons, hardboard and duplex.', 'paper'],
  // Plastic: one rate
  ['Plastic', 'kg', 15, 'plastic', 4, 'All types: PVC pipe, crystal, sheet, PET bottles and mixed plastic.', 'plastic'],
  // Iron & steel
  ['Iron (Loha)', 'kg', 35, 'rebar', 5, 'Saria, angle, girder, channel, pipe, GI chadar (white loha), cast iron (CI), machine parts, almirahs, grills, and anything else made of iron.', 'iron-steel'],
  ['Steel', 'kg', 55, 'steel-plate', 6, 'Stainless steel (S.S.), grades 202 and 304.', 'iron-steel'],
  // Copper, brass & aluminium
  ['Copper (Tamba)', 'kg', 1150, 'copper-pipe', 7, 'Pure copper: pipe, bare wire, sheet and pati. Covered wire has its own rate.', 'non-ferrous'],
  ['Brass (Peetal)', 'kg', 740, 'brass-pot', 8, 'Utensils and parts.', 'non-ferrous'],
  ['Aluminium / Silver', 'kg', 250, 'aluminium-pot', 9, 'Utensils, sections (windows, doors, frames), motor parts, sheets, cans, and anything else made of aluminium. Silver wire has its own rate.', 'non-ferrous'],
  // Wire
  ['Copper Wire (Dori / Fitting)', 'kg', 600, 'wire', 10, 'Wire from TVs, machines, grinders and other electronics, and house and factory wiring.', 'wire'],
  ['Net Wire', 'kg', 450, 'wire', 11, 'Internet (LAN) cable.', 'wire'],
  ['AC Wire', 'kg', 330, 'thick-cable', 12, null, 'wire'],
  ['Silver Wire', 'kg', 45, 'wire', 13, 'Aluminium wire with its covering.', 'wire'],
  // Batteries & glass
  ['Inverter Battery (PP / White)', 'kg', 131, 'battery', 14, null, 'other'],
  ['Small Battery', 'kg', 115, 'battery', 15, null, 'other'],
  ['Glass Bottles', 'kg', 7, 'glass-bottle', 16, 'Whiskey, house and factory bottles.', 'other'],
  ['Glass Items (Sheesha)', 'kg', 5, 'glass-bottle', 17, null, 'other'],
  // Per piece: starting guesses, to be corrected in Admin → Scrap Rates.
  ['Window / Split AC (2 Ton)', 'piece', 6000, 'snowflake', 18, null, 'appliances'],
  ['Window / Split AC (1.5 Ton)', 'piece', 5000, 'snowflake', 19, null, 'appliances'],
  ['Inverter Window / Split AC (1.5 Ton)', 'piece', 5500, 'snowflake', 20, null, 'appliances'],
  ['Inverter Window / Split AC (1 Ton)', 'piece', 4500, 'snowflake', 21, null, 'appliances'],
  ['Window / Split AC (1 Ton)', 'piece', 4000, 'snowflake', 22, 'Indoor and outdoor unit together.', 'appliances'],
  ['Single Door Fridge', 'piece', 1000, 'fridge', 23, null, 'appliances'],
  ['Double Door Fridge', 'piece', 1800, 'fridge', 24, null, 'appliances'],
  ['Microwave', 'piece', 300, 'microwave', 25, null, 'appliances'],
  ['Automatic Washing Machine', 'piece', 1000, 'washing-machine', 26, 'Fully automatic: top load or front load.', 'appliances'],
  ['Semi-Automatic Washing Machine', 'piece', 700, 'washing-machine', 27, 'Double drum.', 'appliances'],
  ['Ceiling Fan or Motor', 'piece', 150, 'fan', 28, null, 'electrical'],
  ['Iron Cooler with Motor', 'piece', 500, 'fan', 29, null, 'electrical'],
  ['Geyser', 'piece', 500, 'geyser', 30, null, 'electrical'],
  ['UPS', 'piece', 200, 'battery', 31, null, 'electrical'],
  ['Inverter / Stabiliser', 'piece', 500, 'battery', 32, null, 'electrical'],
  ['Laptop', 'piece', 500, 'laptop', 33, null, 'computers'],
  ['Computer CPU', 'piece', 400, 'cpu', 34, null, 'computers'],
  ['Printer / Scanner / Fax / Monitor / TV / Tablet', 'piece', 250, 'ewaste', 35, null, 'computers'],
];

// Testimonials are deliberately not seeded: only real client reviews, added
// from the admin dashboard, should ever appear on the site.

async function seed() {
  const client = await pool.connect();
  try {
    const adminUsername = process.env.ADMIN_USERNAME || 'admin';
    // On the live site the owner's password must be set on the server: never
    // fall back to the example password there.
    const unsafe = process.env.NODE_ENV === 'production' && (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === 'changeme123');
    const adminPassword = process.env.ADMIN_PASSWORD || 'changeme123';
    const passwordHash = await bcrypt.hash(adminPassword, 10);

    if (unsafe) {
      console.warn('WARNING: ADMIN_PASSWORD is missing or still the example on the server. The owner login was left as it was. Set it in Render → Environment.');
    } else await client.query(
      // The environment's admin is always the owner (and always switched on).
      `INSERT INTO admin_users (username, password_hash, role, active)
       VALUES ($1, $2, 'owner', TRUE)
       ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'owner', active = TRUE`,
      [adminUsername, passwordHash]
    );
    console.log(`Admin user "${adminUsername}" is ready.`);

    const { rows: rateRows } = await client.query('SELECT COUNT(*)::int AS count FROM scrap_categories');
    if (rateRows[0].count === 0) {
      for (const [name, unit, price, icon, sort, details, category] of defaultRates) {
        await client.query(
          `INSERT INTO scrap_categories (name, unit, price, icon, sort_order, details, category)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (name) DO NOTHING`,
          [name, unit, price, icon, sort, details, category]
        );
      }
      // Starting guesses are not market prices: leave them out of the trend.
      await client.query("UPDATE rate_history SET before_restart = TRUE WHERE category_id IN (SELECT id FROM scrap_categories WHERE unit = 'piece')");
      console.log('Default scrap rates inserted.');
    } else {
      console.log('Scrap categories already exist, skipping.');
    }
    // Each rate's own page address (/rates/<slug>), for any that lack one.
    await ensureSlugs(client);

    // Area pages: data/areas.js is the source; this keeps the table in step.
    for (const [i, area] of AREA_PAGES.entries()) {
      await client.query(
        `INSERT INTO service_areas (slug, name, region, intro, industries, nearby, sort_order, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
         ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, region = EXCLUDED.region, intro = EXCLUDED.intro,
           industries = EXCLUDED.industries, nearby = EXCLUDED.nearby, sort_order = EXCLUDED.sort_order, updated_at = NOW()
         WHERE (service_areas.name, service_areas.region, service_areas.intro, service_areas.industries, service_areas.nearby, service_areas.sort_order)
           IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.region, EXCLUDED.intro, EXCLUDED.industries, EXCLUDED.nearby, EXCLUDED.sort_order)`,
        [area.slug, area.name, area.region, area.intro, area.industries, area.nearby, i + 1]
      );
    }
    await client.query('DELETE FROM service_areas WHERE NOT (slug = ANY($1))', [AREA_PAGES.map((a) => a.slug)]);
    console.log(`Area pages ready (${AREA_PAGES.length}).`);
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('Seeding failed:', err.message);
  process.exit(1);
});
