-- ScrapYug database schema

CREATE TABLE IF NOT EXISTS admin_users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scrap_categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) UNIQUE NOT NULL,
  unit VARCHAR(20) NOT NULL DEFAULT 'kg',
  price NUMERIC(10,2) NOT NULL,
  icon VARCHAR(50) NOT NULL DEFAULT 'default',
  sort_order INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pickup_requests (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  email VARCHAR(150),
  address TEXT NOT NULL,
  area VARCHAR(100),
  pincode VARCHAR(10),
  scrap_type VARCHAR(150) NOT NULL,
  approx_quantity VARCHAR(50),
  preferred_date DATE,
  notes TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS testimonials (
  id SERIAL PRIMARY KEY,
  customer_name VARCHAR(150) NOT NULL,
  area VARCHAR(100),
  rating SMALLINT NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
  message TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS demolition_requests (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  email VARCHAR(150),
  building_type VARCHAR(100) NOT NULL,
  location TEXT NOT NULL,
  approx_area VARCHAR(50),
  notes TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- B2B fields, added after launch; ADD COLUMN IF NOT EXISTS keeps this safe to
-- re-run against databases that already have data.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS company_name VARCHAR(200);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS business_type VARCHAR(100);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS pickup_frequency VARCHAR(50);
-- Holds a comma-separated list now that several scrap types can be ticked.
ALTER TABLE pickup_requests ALTER COLUMN scrap_type TYPE TEXT;

-- Customer accounts. Firebase proves who someone is (Google or phone OTP);
-- everything else about the customer lives here.
CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  firebase_uid VARCHAR(128) UNIQUE NOT NULL,
  verified_phone VARCHAR(20),
  email VARCHAR(200),
  name VARCHAR(150),
  phone VARCHAR(20),
  company_name VARCHAR(200),
  business_type VARCHAR(100),
  gstin VARCHAR(15),
  address TEXT,
  area VARCHAR(100),
  pincode VARCHAR(10),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMP
);

ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS gstin VARCHAR(15);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS customer_id INT REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE demolition_requests ADD COLUMN IF NOT EXISTS customer_id INT REFERENCES customers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_pickup_requests_customer ON pickup_requests(customer_id);
CREATE INDEX IF NOT EXISTS idx_demolition_requests_customer ON demolition_requests(customer_id);

-- Quotes sent from the admin dashboard. quote_items is a list of
-- {material, rate, unit} lines; quote_response is the customer's answer
-- ('accepted' / 'declined'), kept even after the status moves on.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS quote_items JSONB;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS quote_note TEXT;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS quoted_at TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS quote_response VARCHAR(10);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS quote_responded_at TIMESTAMP;

-- Photos and videos customers attach to a request. The files themselves
-- live on disk (lib/media.js); one row per file.
CREATE TABLE IF NOT EXISTS request_media (
  id SERIAL PRIMARY KEY,
  request_type VARCHAR(20) NOT NULL CHECK (request_type IN ('pickup', 'demolition')),
  request_id INT NOT NULL,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('photo', 'video')),
  file_name VARCHAR(100) UNIQUE NOT NULL,
  original_name VARCHAR(255),
  mime_type VARCHAR(50) NOT NULL,
  size_bytes INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_request_media_request ON request_media(request_type, request_id);

-- When several scrap types are ticked, the quantity of each:
-- [{type, quantity, unit}]. approx_quantity then holds their total.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS item_quantities JSONB;

-- Small key/value store for app settings, e.g. the push notification keys
-- (generated on first start, so nothing has to be configured by hand).
CREATE TABLE IF NOT EXISTS app_settings (
  key VARCHAR(100) PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Phones/browsers that turned on notifications. One row per device; a device
-- can belong to a customer, to the admin, or both (the owner testing).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id SERIAL PRIMARY KEY,
  endpoint TEXT UNIQUE NOT NULL,
  p256dh VARCHAR(200) NOT NULL,
  auth VARCHAR(100) NOT NULL,
  customer_id INT REFERENCES customers(id) ON DELETE CASCADE,
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  last_sent_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_customer ON push_subscriptions(customer_id);

-- Daily rates & news subscribers (email and/or WhatsApp number). Email
-- addresses must be confirmed from a link before anything is sent to them.
CREATE TABLE IF NOT EXISTS subscribers (
  id SERIAL PRIMARY KEY,
  email VARCHAR(200) UNIQUE,
  phone VARCHAR(20) UNIQUE,
  token VARCHAR(64) UNIQUE NOT NULL,
  email_confirmed_at TIMESTAMP,
  confirmation_sent_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

-- Phones/browsers that tapped "Get price alerts" (no login needed).
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS wants_updates BOOLEAN NOT NULL DEFAULT FALSE;

-- Longer addresses are accepted now, as on customer accounts.
ALTER TABLE pickup_requests ALTER COLUMN email TYPE VARCHAR(200);
ALTER TABLE demolition_requests ALTER COLUMN email TYPE VARCHAR(200);

-- Site location: an optional exact pin for the driver; the address columns
-- hold the separate form fields joined into one line.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS latitude NUMERIC(9,6);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS longitude NUMERIC(9,6);
ALTER TABLE demolition_requests ADD COLUMN IF NOT EXISTS pincode VARCHAR(10);
ALTER TABLE demolition_requests ADD COLUMN IF NOT EXISTS latitude NUMERIC(9,6);
ALTER TABLE demolition_requests ADD COLUMN IF NOT EXISTS longitude NUMERIC(9,6);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS building VARCHAR(150);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS street VARCHAR(300);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS landmark VARCHAR(150);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS city VARCHAR(100);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS state VARCHAR(100);

-- When the customer accepted the pickup rules, and which version.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS terms_version VARCHAR(20);
ALTER TABLE demolition_requests ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMP;
ALTER TABLE demolition_requests ADD COLUMN IF NOT EXISTS terms_version VARCHAR(20);

-- Area from the same list as pickups, or "Other: <what the customer typed>".
ALTER TABLE demolition_requests ADD COLUMN IF NOT EXISTS area VARCHAR(100);

-- Step 1 of the pickup form, saved as soon as it's filled in, so the owner
-- can call a business that didn't finish step 2. When step 2 is sent, the
-- lead points at the full request it became.
CREATE TABLE IF NOT EXISTS pickup_leads (
  id SERIAL PRIMARY KEY,
  token VARCHAR(64) UNIQUE NOT NULL,
  company_name VARCHAR(200) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  scrap_type TEXT NOT NULL,
  approx_quantity VARCHAR(50) NOT NULL,
  item_quantities JSONB,
  customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
  request_id INT REFERENCES pickup_requests(id) ON DELETE SET NULL,
  completed_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pickup_leads_open ON pickup_leads(created_at DESC) WHERE completed_at IS NULL;

-- Every status a request goes through, with the time (the customer's
-- timeline in My Account). The database records them itself.
CREATE TABLE IF NOT EXISTS request_events (
  id SERIAL PRIMARY KEY,
  request_type VARCHAR(20) NOT NULL CHECK (request_type IN ('pickup', 'demolition')),
  request_id INT NOT NULL,
  status VARCHAR(20) NOT NULL,
  at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_request_events_request ON request_events(request_type, request_id, at);
CREATE OR REPLACE FUNCTION record_request_event() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO request_events (request_type, request_id, status) VALUES (TG_ARGV[0], NEW.id, NEW.status);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE TRIGGER pickup_requests_events
  AFTER INSERT OR UPDATE OF status ON pickup_requests
  FOR EACH ROW EXECUTE FUNCTION record_request_event('pickup');
CREATE OR REPLACE TRIGGER demolition_requests_events
  AFTER INSERT OR UPDATE OF status ON demolition_requests
  FOR EACH ROW EXECUTE FUNCTION record_request_event('demolition');
-- Columns the rebuild below reads (also added further down, where they were
-- first introduced); here so a brand-new database can be set up in one go.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS ready_at TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS ready_date DATE;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS dispatch_checked_at TIMESTAMP;
-- Requests from before the timeline: rebuild what's known from their dates.
INSERT INTO request_events (request_type, request_id, status, at)
  SELECT 'pickup', p.id, e.status, e.at FROM pickup_requests p
  CROSS JOIN LATERAL (VALUES
    ('pending', p.created_at), ('quoted', p.quoted_at), (p.quote_response, p.quote_responded_at),
    ('ready', p.ready_at), ('confirmed', p.dispatch_checked_at)
  ) AS e(status, at)
  WHERE e.status IS NOT NULL AND e.at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM request_events x WHERE x.request_type = 'pickup' AND x.request_id = p.id);
INSERT INTO request_events (request_type, request_id, status, at)
  SELECT 'demolition', d.id, 'pending', d.created_at FROM demolition_requests d
  WHERE NOT EXISTS (SELECT 1 FROM request_events x WHERE x.request_type = 'demolition' AND x.request_id = d.id);

-- Weighbridge slips, GST invoices and other papers the team adds to a
-- request; the customer downloads them from My Account or the quote link.
CREATE TABLE IF NOT EXISTS request_documents (
  id SERIAL PRIMARY KEY,
  request_type VARCHAR(20) NOT NULL CHECK (request_type IN ('pickup', 'demolition')),
  request_id INT NOT NULL,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('weight_slip', 'invoice', 'other')),
  file_name VARCHAR(100) UNIQUE NOT NULL,
  original_name VARCHAR(255),
  mime_type VARCHAR(50) NOT NULL,
  size_bytes INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_request_documents_request ON request_documents(request_type, request_id);

-- Repeat pickups a customer sets up from an earlier one. A new request is
-- created a couple of days before each date (lib/schedules.js).
CREATE TABLE IF NOT EXISTS pickup_schedules (
  id SERIAL PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  source_request_id INT REFERENCES pickup_requests(id) ON DELETE SET NULL,
  frequency VARCHAR(20) NOT NULL CHECK (frequency IN ('once', 'weekly', 'fortnightly', 'monthly')),
  next_date DATE NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_request_id INT REFERENCES pickup_requests(id) ON DELETE SET NULL,
  terms_version VARCHAR(20),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pickup_schedules_due ON pickup_schedules(next_date) WHERE active;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS schedule_id INT REFERENCES pickup_schedules(id) ON DELETE SET NULL;

-- Pickup scheduling and the staff who do the pickups (lib/dispatch.js).
-- After a quote is accepted the owner offers 2–3 slots with a deadline; the
-- customer picks one; a staff member claims the pickup and marks each step.
CREATE TABLE IF NOT EXISTS staff_users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(20),
  username VARCHAR(50) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMP
);
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS staff_id INT REFERENCES staff_users(id) ON DELETE CASCADE;
CREATE TABLE IF NOT EXISTS pickup_slots (
  id SERIAL PRIMARY KEY,
  request_id INT NOT NULL REFERENCES pickup_requests(id) ON DELETE CASCADE,
  slot_date DATE NOT NULL,
  time_from TIME NOT NULL,
  time_to TIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pickup_slots_request ON pickup_slots(request_id);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS slots_deadline TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS slots_expiry_notified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS slot_id INT REFERENCES pickup_slots(id) ON DELETE SET NULL;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS slot_chosen_at TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS staff_id INT REFERENCES staff_users(id) ON DELETE SET NULL;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS staff_claimed_at TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS weighed_kg NUMERIC(12,2);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS weighed_at TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20);
CREATE INDEX IF NOT EXISTS idx_pickup_requests_staff ON pickup_requests(staff_id);
-- The weighing machine photo staff upload is kept with the request's papers.
ALTER TABLE request_documents DROP CONSTRAINT IF EXISTS request_documents_kind_check;
ALTER TABLE request_documents ADD CONSTRAINT request_documents_kind_check
  CHECK (kind IN ('weight_slip', 'invoice', 'other', 'weigh_photo'));

-- What was actually weighed and paid: one line per quoted material
-- ({ material, unit, rate, qty, kg, amount }), the total due, and what was paid.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS weighed_items JSONB;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS amount_due NUMERIC(14,2);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS amount_paid NUMERIC(14,2);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS payment_note VARCHAR(300);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP;

-- The customer's rating of a finished pickup, and whether they allow us to
-- show it on the website (it becomes a review only when the owner publishes it).
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS rating SMALLINT CHECK (rating BETWEEN 1 AND 5);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS rating_comment VARCHAR(1000);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS rating_public BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS rated_at TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS review_id INT REFERENCES testimonials(id) ON DELETE SET NULL;

-- Why a customer cancelled (they can, until our team sets off).
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS cancel_reason VARCHAR(300);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(20);

-- When and where the weighing photo was taken (from the staff phone), and
-- any warnings worked out from it (lib/dispatch.js photoChecks).
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS weigh_photo_taken_at TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS weigh_latitude NUMERIC(9,6);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS weigh_longitude NUMERIC(9,6);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS weigh_distance_m INT;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS weigh_warnings JSONB;

-- Cash the owner hands staff, and each settle-up (lib/cash.js). Bank
-- transfers to customers are paid by the office and ticked off with a reference.
CREATE TABLE IF NOT EXISTS staff_cash (
  id SERIAL PRIMARY KEY,
  staff_id INT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('given', 'settled')),
  amount NUMERIC(14,2) NOT NULL,
  expected NUMERIC(14,2),
  difference NUMERIC(14,2),
  note VARCHAR(200),
  created_by VARCHAR(50),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_staff_cash_staff ON staff_cash(staff_id, created_at);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS bank_reference VARCHAR(100);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS bank_paid_at TIMESTAMP;

-- Visits and conversions, counted per day (lib/analytics.js). Totals only:
-- no names, numbers, addresses or cookies.
CREATE TABLE IF NOT EXISTS analytics_daily (
  day DATE NOT NULL,
  event VARCHAR(40) NOT NULL,
  path VARCHAR(200) NOT NULL DEFAULT '',
  count INT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event, path)
);

-- Lots of sorted scrap we sell to recyclers ("Buy from us"), and enquiries about them.
CREATE TABLE IF NOT EXISTS sale_lots (
  id SERIAL PRIMARY KEY,
  material VARCHAR(100) NOT NULL,
  title VARCHAR(150) NOT NULL,
  grade VARCHAR(150),
  quantity NUMERIC(12,2) NOT NULL,
  unit VARCHAR(20) NOT NULL DEFAULT 'kg',
  location VARCHAR(150),
  description TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'available',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS lot_enquiries (
  id SERIAL PRIMARY KEY,
  lot_id INT REFERENCES sale_lots(id) ON DELETE SET NULL,
  lot_title VARCHAR(150),
  name VARCHAR(150) NOT NULL,
  company VARCHAR(200),
  phone VARCHAR(20) NOT NULL,
  email VARCHAR(200),
  message TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'new',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lot_enquiries_created ON lot_enquiries(created_at DESC);

-- Photos for the public site (lib/site-images.js): the yard, weighbridge,
-- trucks and team; client logos (only with permission); and lot photos.
CREATE TABLE IF NOT EXISTS site_images (
  id SERIAL PRIMARY KEY,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('gallery', 'logo', 'lot')),
  category VARCHAR(30),
  alt_text VARCHAR(200) NOT NULL,
  caption VARCHAR(200),
  company_name VARCHAR(150),
  permission_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  lot_id INT REFERENCES sale_lots(id) ON DELETE CASCADE,
  file_name VARCHAR(100) UNIQUE NOT NULL,
  width INT NOT NULL,
  height INT NOT NULL,
  size_bytes INT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_site_images_kind ON site_images(kind, sort_order);

-- Each area's own page (/areas/<slug>). Filled from data/areas.js by db/seed.js.
CREATE TABLE IF NOT EXISTS service_areas (
  slug VARCHAR(100) PRIMARY KEY,
  name VARCHAR(100) UNIQUE NOT NULL,
  region VARCHAR(100) NOT NULL,
  intro TEXT NOT NULL,
  industries TEXT[] NOT NULL DEFAULT '{}',
  nearby TEXT[] NOT NULL DEFAULT '{}',
  sort_order INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Rates page: each rate belongs to a group (the tabs), has its own page at
-- /rates/<slug> (filled in by db/seed.js), and keeps a history of its price
-- for the 30-day trend.
ALTER TABLE scrap_categories ADD COLUMN IF NOT EXISTS category VARCHAR(30);
ALTER TABLE scrap_categories ADD COLUMN IF NOT EXISTS slug VARCHAR(140);
CREATE UNIQUE INDEX IF NOT EXISTS idx_scrap_categories_slug ON scrap_categories(slug);
UPDATE scrap_categories SET category = CASE
    WHEN icon IN ('newspaper', 'book', 'box', 'hardboard', 'paper') THEN 'paper'
    WHEN icon IN ('pipe', 'granules', 'plastic-roll', 'bottle', 'plastic-chunks', 'plastic') THEN 'plastic'
    WHEN icon IN ('rebar', 'corrugated', 'pipe-fitting', 'steel-plate', 'metal') THEN 'iron-steel'
    WHEN icon IN ('copper-pipe', 'brass-pot', 'aluminium-pot', 'beam', 'gear') THEN 'non-ferrous'
    WHEN icon IN ('wire', 'wire-appliance', 'mesh', 'thick-cable') THEN 'wire'
    ELSE 'other'
  END
  WHERE category IS NULL;

CREATE TABLE IF NOT EXISTS rate_history (
  id SERIAL PRIMARY KEY,
  category_id INT NOT NULL REFERENCES scrap_categories(id) ON DELETE CASCADE,
  price NUMERIC(10,2) NOT NULL,
  recorded_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rate_history_category ON rate_history(category_id, recorded_at);
-- Every rate's history starts with the price it has now.
INSERT INTO rate_history (category_id, price, recorded_at)
  SELECT c.id, c.price, c.updated_at FROM scrap_categories c
  WHERE c.price IS NOT NULL AND NOT EXISTS (SELECT 1 FROM rate_history h WHERE h.category_id = c.id);
-- From now on the database itself records every new price, however it's changed.
CREATE OR REPLACE FUNCTION record_rate_history() RETURNS trigger AS $$
BEGIN
  IF NEW.price IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.price IS DISTINCT FROM OLD.price) THEN
    INSERT INTO rate_history (category_id, price) VALUES (NEW.id, NEW.price);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE TRIGGER scrap_categories_history
  AFTER INSERT OR UPDATE OF price ON scrap_categories
  FOR EACH ROW EXECUTE FUNCTION record_rate_history();

-- Reviews come from business clients: the kind of business is shown with
-- each one. The four sample household reviews from the site's first version
-- are removed (matched exactly, so a real review is never touched).
ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS company_type VARCHAR(100);
DELETE FROM testimonials WHERE company_type IS NULL AND (customer_name, area, left(message, 30)) IN (
  ('Rohit Sharma', 'Dwarka', 'Booked a pickup in the morning'),
  ('Anita Verma', 'Rohini', 'Best rates I have found for ol'),
  ('Mohd. Irfan', 'Lajpat Nagar', 'Cleared out a whole room of ol'),
  ('Priya Nanda', 'Vasant Kunj', 'Loved how easy it was to book ')
);

-- Before a truck leaves: the customer (or the admin, after a call) says the
-- scrap is ready, and the admin confirms by phone.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS ready_at TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS ready_date DATE;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS dispatch_checked_at TIMESTAMP;

-- The secret in each quote's private link (lib/quotes.js).
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS quote_token VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pickup_requests_quote_token ON pickup_requests(quote_token);

-- "Request a call back": a name, a number and a question. Removed along with
-- the customer's account, if they have one.
CREATE TABLE IF NOT EXISTS callback_requests (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  query TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  customer_id INT REFERENCES customers(id) ON DELETE CASCADE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_callback_requests_created_at ON callback_requests(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pickup_requests_status ON pickup_requests(status);
CREATE INDEX IF NOT EXISTS idx_pickup_requests_created_at ON pickup_requests(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_demolition_requests_status ON demolition_requests(status);
CREATE INDEX IF NOT EXISTS idx_demolition_requests_created_at ON demolition_requests(created_at DESC);

-- Dashboard logins: the owner (from ADMIN_USERNAME, set by db/seed.js) and
-- managers added in the Team tab (lib/team.js).
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS name VARCHAR(150);
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'manager';
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP;

-- Who did what in the dashboard (lib/activity.js).
CREATE TABLE IF NOT EXISTS admin_activity (
  id SERIAL PRIMARY KEY,
  admin_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  admin_name VARCHAR(150) NOT NULL,
  action VARCHAR(200) NOT NULL,
  area VARCHAR(40),
  target_id INTEGER,
  detail TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS admin_activity_created_idx ON admin_activity (created_at DESC);

-- Outside trucks: when every staff member is busy the office books a truck
-- (Porter, Delhivery...) and does the pickup's steps from the admin itself.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS office_handled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS outside_provider VARCHAR(40);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS outside_driver VARCHAR(100);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS outside_phone VARCHAR(20);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS outside_vehicle VARCHAR(20);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS outside_fare NUMERIC(10,2);

-- How the scrap reaches us: 'pickup' (our truck) or 'self' (the customer
-- brings it, or books Porter / a delivery app, to our yard). Self drop-offs
-- are run by the office (office_handled). Where the scrap is kept, and
-- whether it must be taken down first, help the quote.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS delivery_mode VARCHAR(10) NOT NULL DEFAULT 'pickup';
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS scrap_location VARCHAR(80);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS needs_dismantling BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS sent_note VARCHAR(150);

-- Reminders already sent (lib/reminders.js), so each goes once.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS slots_reminded BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS quote_reminded BOOLEAN NOT NULL DEFAULT FALSE;

-- App alerts for customers who use their private quote link (no login).
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS quote_token VARCHAR(48);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_token ON push_subscriptions(quote_token);

-- Legal compliance (Nov 2026).
-- Booking declarations: the seller owns the scrap (or may sell it) and is 18+,
-- and a separate, never pre-ticked choice to get marketing messages.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS ownership_declared_at TIMESTAMP;
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE demolition_requests ADD COLUMN IF NOT EXISTS ownership_declared_at TIMESTAMP;
ALTER TABLE demolition_requests ADD COLUMN IF NOT EXISTS marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE;
-- Seller verification: GSTIN (already stored) or, without one, the ID type
-- and its last 4 digits only. A full Aadhaar or other ID is never stored.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS seller_id_type VARCHAR(30);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS seller_id_last4 VARCHAR(4);
-- Handover code: shown only to the customer; the crew asks for it at the
-- site, so a fake "agent" can't collect. NULL = not checked.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS handover_code VARCHAR(4);
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS handover_checked BOOLEAN;

-- Complaints to the Grievance Officer: acknowledged at once, to be resolved
-- within 7 days (the admin to-do list flags overdue ones).
CREATE TABLE IF NOT EXISTS grievances (
  id SERIAL PRIMARY KEY,
  ticket VARCHAR(20) UNIQUE NOT NULL,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  email VARCHAR(200),
  request_ref VARCHAR(50),
  category VARCHAR(40) NOT NULL,
  message TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  response TEXT,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMP,
  resolved_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS grievances_status_idx ON grievances (status, created_at);
ALTER TABLE pickup_requests ALTER COLUMN handover_code SET DEFAULT lpad(floor(random() * 10000)::int::text, 4, '0');
UPDATE pickup_requests SET handover_code = lpad(floor(random() * 10000)::int::text, 4, '0')
WHERE handover_code IS NULL AND status IN ('pending', 'quoted', 'accepted', 'ready', 'slots_sent', 'scheduled', 'on_way', 'arrived');

-- UPI payments at the site: the transaction ID (UTR) from the payment app.
ALTER TABLE pickup_requests ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(40);

-- Workers (everyone on the payroll, with or without a login), their daily
-- attendance, and the month-end pay worked out from it (lib/workers.js).
CREATE TABLE IF NOT EXISTS workers (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(20),
  department VARCHAR(40) NOT NULL,
  designation VARCHAR(100),
  wage_type VARCHAR(10) NOT NULL DEFAULT 'daily',
  wage NUMERIC(10,2) NOT NULL DEFAULT 0,
  joined_on DATE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  notes VARCHAR(300),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS attendance (
  worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  status VARCHAR(12) NOT NULL,
  marked_by VARCHAR(150),
  marked_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (worker_id, day)
);
CREATE INDEX IF NOT EXISTS attendance_day_idx ON attendance (day);

-- Pay adjustments for a worker: an advance already given (taken off the
-- month's pay), a deduction (taken off), or a bonus / extra (added). The
-- date decides which month's pay it belongs to.
CREATE TABLE IF NOT EXISTS worker_adjustments (
  id SERIAL PRIMARY KEY,
  worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  kind VARCHAR(12) NOT NULL,
  amount NUMERIC(10,2) NOT NULL,
  note VARCHAR(200),
  added_by VARCHAR(150),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS worker_adjustments_idx ON worker_adjustments (worker_id, day);

-- Which dashboard login an admin device belongs to, so alerts meant for the
-- owner (manager activity, approvals) go only to the owner's devices.
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS admin_id INT REFERENCES admin_users(id) ON DELETE SET NULL;

-- Important changes asked for by a manager (rates, staff logins, sale lots,
-- home page numbers, yard address) wait here until the owner approves them
-- (lib/approvals.js). The request is stored and run as is on approval.
CREATE TABLE IF NOT EXISTS pending_changes (
  id SERIAL PRIMARY KEY,
  kind VARCHAR(40) NOT NULL,
  params JSONB NOT NULL DEFAULT '{}',
  body JSONB NOT NULL DEFAULT '{}',
  summary VARCHAR(300) NOT NULL,
  details JSONB NOT NULL DEFAULT '[]',
  requested_by_id INT REFERENCES admin_users(id) ON DELETE SET NULL,
  requested_by_name VARCHAR(150),
  status VARCHAR(12) NOT NULL DEFAULT 'pending',
  decided_by_name VARCHAR(150),
  decided_at TIMESTAMP,
  decision_note VARCHAR(300),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS pending_changes_status_idx ON pending_changes (status, created_at);

-- Bills and GST papers (lib/tax-docs.js, lib/gst.js). Each material has an
-- HSN code and GST rate (Admin → Rates); blank means "work it out from the
-- name" (lib/gst.js guessHsn).
ALTER TABLE scrap_categories ADD COLUMN IF NOT EXISTS hsn VARCHAR(8);
ALTER TABLE scrap_categories ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(4,2);

-- Numbered papers: pv = purchase voucher, si = reverse-charge self-invoice,
-- rv = reverse-charge payment voucher, inv = our sales tax invoice. Numbers
-- run per financial year (PV/2026-27/0001) and are only given once our
-- GSTIN is filled in; until then sales invoices are kept as drafts (no
-- number). data is the paper exactly as issued, so later edits elsewhere
-- never change an issued paper. A mistake is fixed by cancelling and issuing
-- a new one (the number is never reused).
CREATE TABLE IF NOT EXISTS tax_documents (
  id SERIAL PRIMARY KEY,
  kind VARCHAR(4) NOT NULL CHECK (kind IN ('pv', 'si', 'rv', 'inv')),
  fy VARCHAR(7) NOT NULL,
  seq INT,
  number VARCHAR(30) UNIQUE,
  request_id INT REFERENCES pickup_requests(id) ON DELETE SET NULL,
  data JSONB NOT NULL,
  issued_by VARCHAR(150),
  cancelled_at TIMESTAMP,
  cancel_reason VARCHAR(300),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (kind, fy, seq)
);
CREATE INDEX IF NOT EXISTS tax_documents_request_idx ON tax_documents (request_id, kind);
CREATE INDEX IF NOT EXISTS tax_documents_kind_idx ON tax_documents (kind, created_at DESC);

-- The seller's own GST invoice (sellers with a GSTIN), uploaded from their
-- private quote link or by the office.
ALTER TABLE request_documents DROP CONSTRAINT IF EXISTS request_documents_kind_check;
ALTER TABLE request_documents ADD CONSTRAINT request_documents_kind_check
  CHECK (kind IN ('weight_slip', 'invoice', 'other', 'weigh_photo', 'seller_invoice'));

-- "Demolition" in our trade is a FULL CLEARANCE: taking everything that sells
-- as scrap from a place that is closing down or replacing its old things.
-- (The table keeps its old name.) building_type now holds the kind of place,
-- approx_area what's there.
ALTER TABLE demolition_requests ALTER COLUMN approx_area TYPE VARCHAR(1000);

-- Automatic WhatsApp messages (lib/whatsapp.js): every message we send, and
-- every reply a customer sends back to the WhatsApp Business number (which
-- nobody can open in the normal WhatsApp app). Meta reports delivery back
-- through /api/whatsapp/webhook, which updates the status.
CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id SERIAL PRIMARY KEY,
  direction VARCHAR(3) NOT NULL DEFAULT 'out' CHECK (direction IN ('out', 'in')),
  phone VARCHAR(20) NOT NULL,
  kind VARCHAR(30),
  request_type VARCHAR(20),
  request_id INTEGER,
  body TEXT,
  status VARCHAR(12) NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'delivered', 'read', 'failed', 'received')),
  error TEXT,
  wa_id VARCHAR(128),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_created ON whatsapp_messages(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_messages_wa_id ON whatsapp_messages(wa_id) WHERE wa_id IS NOT NULL;

-- Phone OTP login. A customer who logs in with Google can add their mobile
-- number (proven by OTP); its separate Firebase sign-in is kept here so
-- either way of logging in opens the same account. sign_in_provider is how
-- the main sign-in works ('google.com' or 'phone'), so the account page asks
-- for the right confirmation before deleting.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS phone_uid VARCHAR(128);
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_phone_uid ON customers(phone_uid) WHERE phone_uid IS NOT NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS sign_in_provider VARCHAR(20);

-- A short line under a rate saying what it covers (shown on the rates pages).
ALTER TABLE scrap_categories ADD COLUMN IF NOT EXISTS details VARCHAR(400);
-- Old /rates/<slug> addresses of rates that were joined into another one;
-- they forward to the rate that took them over.
CREATE TABLE IF NOT EXISTS rate_slug_redirects (
  old_slug VARCHAR(140) PRIMARY KEY,
  category_id INT NOT NULL REFERENCES scrap_categories(id) ON DELETE CASCADE
);

-- One-time change of 2026-12-08 (runs once; marked done in app_settings):
-- all iron is one rate, Iron (Loha) ₹32/kg, and all aluminium one rate,
-- Aluminium ₹260/kg, each listing what it covers; Newspaper ₹25/kg and
-- Cardboard / Cartons ₹15/kg. Joined rates' pages forward to the new one.
DO $$
DECLARE
  keep_id INT;
BEGIN
  IF EXISTS (SELECT 1 FROM app_settings WHERE key = 'rates_merged_2026_12_08') THEN
    RETURN;
  END IF;

  SELECT id INTO keep_id FROM scrap_categories
    WHERE icon IN ('rebar', 'corrugated', 'pipe-fitting')
    ORDER BY (icon = 'rebar') DESC, sort_order, id LIMIT 1;
  IF keep_id IS NOT NULL THEN
    INSERT INTO rate_slug_redirects (old_slug, category_id)
      SELECT slug, keep_id FROM scrap_categories
      WHERE icon IN ('rebar', 'corrugated', 'pipe-fitting') AND slug IS NOT NULL
      ON CONFLICT (old_slug) DO UPDATE SET category_id = EXCLUDED.category_id;
    DELETE FROM scrap_categories WHERE icon IN ('rebar', 'corrugated', 'pipe-fitting') AND id <> keep_id;
    UPDATE scrap_categories SET name = 'Iron (Loha)', icon = 'rebar', category = 'iron-steel', price = 32,
      details = 'Saria, angle, girder, channel, pipe, GI chadar (white loha), cast iron (CI), machine parts, almirahs, grills, and anything else made of iron.',
      slug = NULL, updated_at = NOW()
      WHERE id = keep_id;
  END IF;

  keep_id := NULL;
  SELECT id INTO keep_id FROM scrap_categories
    WHERE name ILIKE 'aluminium%' OR icon IN ('aluminium-pot', 'beam', 'gear')
    ORDER BY (icon = 'aluminium-pot') DESC, sort_order, id LIMIT 1;
  IF keep_id IS NOT NULL THEN
    INSERT INTO rate_slug_redirects (old_slug, category_id)
      SELECT slug, keep_id FROM scrap_categories
      WHERE (name ILIKE 'aluminium%' OR icon IN ('aluminium-pot', 'beam', 'gear')) AND slug IS NOT NULL
      ON CONFLICT (old_slug) DO UPDATE SET category_id = EXCLUDED.category_id;
    DELETE FROM scrap_categories WHERE (name ILIKE 'aluminium%' OR icon IN ('aluminium-pot', 'beam', 'gear')) AND id <> keep_id;
    UPDATE scrap_categories SET name = 'Aluminium', icon = 'aluminium-pot', category = 'non-ferrous', price = 260,
      details = 'Utensils, sections (windows, doors, frames), motor parts, wire, sheets, cans, and anything else made of aluminium.',
      slug = NULL, updated_at = NOW()
      WHERE id = keep_id;
  END IF;

  UPDATE scrap_categories SET price = 25, updated_at = NOW() WHERE name = 'Newspaper';
  UPDATE scrap_categories SET price = 15, updated_at = NOW() WHERE name ILIKE 'cardboard%';

  INSERT INTO app_settings (key, value) VALUES ('rates_merged_2026_12_08', NOW()::text)
    ON CONFLICT (key) DO NOTHING;
END $$;

-- One-time change of 2026-12-25 (runs once; marked done in app_settings): the
-- 17 rates and trade names collected on the field, all per kg. "old" lists the
-- rates each one replaces (their pages forward to it). "fresh" restarts the
-- 30-day trend where the old price meant something else (joined rates, or a
-- price per piece). A new database gets this list from db/seed.js instead.
DO $$
DECLARE
  r RECORD;
  keep_id INT;
BEGIN
  IF EXISTS (SELECT 1 FROM app_settings WHERE key = 'rates_field_2026_12_25') THEN
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM scrap_categories) THEN
    FOR r IN SELECT * FROM jsonb_to_recordset('[
    {"name":"Newspaper (Bundle)","price":26,"icon":"newspaper","category":"paper","sort":1,"details":null,"old":["Newspaper"],"fresh":false,"readdress":false},
    {"name":"Paper (Raddi)","price":22,"icon":"book","category":"paper","sort":2,"details":"Books and other paper.","old":["Books"],"fresh":true,"readdress":true},
    {"name":"Cartons / Crafts (Gatta)","price":14,"icon":"box","category":"paper","sort":3,"details":"Cardboard, cartons, hardboard and duplex.","old":["Cardboard / Cartons","Crafts (Hardboard / Duplex)"],"fresh":true,"readdress":true},
    {"name":"Plastic","price":15,"icon":"plastic","category":"plastic","sort":4,"details":"All types: PVC pipe, crystal, sheet, PET bottles and mixed plastic.","old":["Plastic Pipe (PVC)","Plastic Crystal","Plastic Sheet","Plastic Bottles (PET)","Colourful Mixed Plastic"],"fresh":true,"readdress":true},
    {"name":"Iron (Loha)","price":35,"icon":"rebar","category":"iron-steel","sort":5,"details":"Saria, angle, girder, channel, pipe, GI chadar (white loha), cast iron (CI), machine parts, almirahs, grills, and anything else made of iron.","old":["Iron (Loha)"],"fresh":false,"readdress":false},
    {"name":"Steel","price":55,"icon":"steel-plate","category":"iron-steel","sort":6,"details":"Stainless steel (S.S.), grades 202 and 304.","old":["S.S. Steel - 202","S.S. Steel - 304"],"fresh":true,"readdress":true},
    {"name":"Copper (Tamba)","price":1150,"icon":"copper-pipe","category":"non-ferrous","sort":7,"details":"Pure copper: pipe, bare wire, sheet and pati. Covered wire has its own rate.","old":["Copper (Pure - Pipe / Wire / Sheet / Pati)"],"fresh":false,"readdress":false},
    {"name":"Brass (Peetal)","price":740,"icon":"brass-pot","category":"non-ferrous","sort":8,"details":"Utensils and parts.","old":["Brass (Utensils / Parts)"],"fresh":false,"readdress":false},
    {"name":"Aluminium / Silver","price":250,"icon":"aluminium-pot","category":"non-ferrous","sort":9,"details":"Utensils, sections (windows, doors, frames), motor parts, sheets, cans, and anything else made of aluminium. Silver wire has its own rate.","old":["Aluminium"],"fresh":false,"readdress":false},
    {"name":"Copper Wire (Dori / Fitting)","price":600,"icon":"wire","category":"wire","sort":10,"details":"Wire from TVs, machines, grinders and other electronics, and house and factory wiring.","old":["Copper Wire (House / Factory PVC Fitting)","Copper Wire with Electronics (TV / Fridge / Washing Machine)"],"fresh":true,"readdress":false},
    {"name":"Net Wire","price":450,"icon":"mesh","category":"wire","sort":11,"details":null,"old":["Net Wire"],"fresh":false,"readdress":false},
    {"name":"AC Wire","price":330,"icon":"thick-cable","category":"wire","sort":12,"details":null,"old":["AC Wire"],"fresh":false,"readdress":false},
    {"name":"Silver Wire","price":45,"icon":"wire","category":"wire","sort":13,"details":"Aluminium wire with its covering.","old":[],"fresh":false,"readdress":false},
    {"name":"Inverter Battery (PP / White)","price":131,"icon":"battery","category":"other","sort":14,"details":null,"old":["Inverter Batteries"],"fresh":true,"readdress":false},
    {"name":"Small Battery","price":115,"icon":"battery","category":"other","sort":15,"details":null,"old":[],"fresh":false,"readdress":false},
    {"name":"Glass Bottles","price":7,"icon":"glass-bottle","category":"other","sort":16,"details":"Whiskey, house and factory bottles.","old":["Glass Bottles (Whiskey / House / Factory)"],"fresh":false,"readdress":false},
    {"name":"Glass Items (Sheesha)","price":5,"icon":"glass-bottle","category":"other","sort":17,"details":null,"old":[],"fresh":false,"readdress":false}
    ]'::jsonb) AS x(name TEXT, price NUMERIC, icon TEXT, category TEXT, sort INT, details TEXT, old JSONB, fresh BOOLEAN, readdress BOOLEAN)
    LOOP
      keep_id := NULL;
      SELECT id INTO keep_id FROM scrap_categories WHERE r.old ? name ORDER BY sort_order, id LIMIT 1;
      IF keep_id IS NULL THEN
        INSERT INTO scrap_categories (name, unit, price, icon, category, sort_order, details)
          VALUES (r.name, 'kg', r.price, r.icon, r.category, r.sort, r.details)
          ON CONFLICT (name) DO NOTHING;
        CONTINUE;
      END IF;

      UPDATE rate_slug_redirects SET category_id = keep_id
        WHERE category_id IN (SELECT id FROM scrap_categories WHERE r.old ? name);
      INSERT INTO rate_slug_redirects (old_slug, category_id)
        SELECT slug, keep_id FROM scrap_categories
        WHERE r.old ? name AND slug IS NOT NULL AND (id <> keep_id OR r.readdress)
        ON CONFLICT (old_slug) DO UPDATE SET category_id = EXCLUDED.category_id;
      DELETE FROM scrap_categories WHERE r.old ? name AND id <> keep_id;
      UPDATE scrap_categories SET name = r.name, unit = 'kg', price = r.price, icon = r.icon, category = r.category,
        sort_order = r.sort, details = r.details, slug = CASE WHEN r.readdress THEN NULL ELSE slug END, updated_at = NOW()
        WHERE id = keep_id;
      IF r.fresh THEN
        DELETE FROM rate_history WHERE category_id = keep_id
          AND id <> (SELECT MAX(id) FROM rate_history WHERE category_id = keep_id);
      END IF;
    END LOOP;
  END IF;

  INSERT INTO app_settings (key, value) VALUES ('rates_field_2026_12_25', NOW()::text)
    ON CONFLICT (key) DO NOTHING;
END $$;

-- Restart of every rate's 30-day trend, 2026-12-26 (runs once): the prices
-- before the field rates were corrected, not moved by the market. They are
-- kept but no longer counted; later changes show as usual.
ALTER TABLE rate_history ADD COLUMN IF NOT EXISTS before_restart BOOLEAN NOT NULL DEFAULT FALSE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM app_settings WHERE key = 'rates_trend_restart_2026_12_26') THEN
    RETURN;
  END IF;
  UPDATE rate_history h SET before_restart = TRUE
    WHERE id < (SELECT MAX(id) FROM rate_history n WHERE n.category_id = h.category_id);
  INSERT INTO app_settings (key, value) VALUES ('rates_trend_restart_2026_12_26', NOW()::text)
    ON CONFLICT (key) DO NOTHING;
END $$;

-- Net Wire is internet (LAN) cable, copper inside, not iron mesh (told
-- 2026-12-26). Only while it still has the old picture, so it runs once.
UPDATE scrap_categories SET icon = 'wire', details = COALESCE(details, 'Internet (LAN) cable.')
  WHERE name = 'Net Wire' AND icon = 'mesh';

-- Items bought per piece (ACs, appliances, electricals, computers), 2026-12-30.
-- The prices are only a starting guess, to be corrected in Admin → Scrap Rates,
-- so they are left out of the 30-day trend. Runs once, so a deleted item stays
-- deleted. (A rate may also have no price: the site then says "Ask for price".)
ALTER TABLE scrap_categories ALTER COLUMN price DROP NOT NULL;
DO $$
DECLARE
  last_sort INT;
BEGIN
  IF EXISTS (SELECT 1 FROM app_settings WHERE key = 'rates_per_piece_2026_12_30') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM scrap_categories) THEN
    UPDATE scrap_categories c SET name = r.new_name
      FROM (VALUES ('Paper (Raddi)', 'Paper / Books (Raddi)'), ('Cartons / Crafts (Gatta)', 'Cardboard (Gatta)')) AS r(old_name, new_name)
      WHERE c.name = r.old_name AND NOT EXISTS (SELECT 1 FROM scrap_categories x WHERE x.name = r.new_name);
    SELECT MAX(sort_order) INTO last_sort FROM scrap_categories;
    INSERT INTO scrap_categories (name, unit, price, icon, category, sort_order, details)
      SELECT name, 'piece', price, icon, category, last_sort + n, details FROM (VALUES
        (1, 'Window / Split AC (2 Ton)', 6000, 'snowflake', 'appliances', NULL),
        (2, 'Window / Split AC (1.5 Ton)', 5000, 'snowflake', 'appliances', NULL),
        (3, 'Inverter Window / Split AC (1.5 Ton)', 5500, 'snowflake', 'appliances', NULL),
        (4, 'Inverter Window / Split AC (1 Ton)', 4500, 'snowflake', 'appliances', NULL),
        (5, 'Window / Split AC (1 Ton)', 4000, 'snowflake', 'appliances', 'Indoor and outdoor unit together.'),
        (6, 'Single Door Fridge', 1000, 'fridge', 'appliances', NULL),
        (7, 'Double Door Fridge', 1800, 'fridge', 'appliances', NULL),
        (8, 'Microwave', 300, 'microwave', 'appliances', NULL),
        (9, 'Automatic Washing Machine', 1000, 'washing-machine', 'appliances', 'Fully automatic: top load or front load.'),
        (10, 'Semi-Automatic Washing Machine', 700, 'washing-machine', 'appliances', 'Double drum.'),
        (11, 'Ceiling Fan or Motor', 150, 'fan', 'electrical', NULL),
        (12, 'Iron Cooler with Motor', 500, 'fan', 'electrical', NULL),
        (13, 'Geyser', 500, 'geyser', 'electrical', NULL),
        (14, 'UPS', 200, 'battery', 'electrical', NULL),
        (15, 'Inverter / Stabiliser', 500, 'battery', 'electrical', NULL),
        (16, 'Laptop', 500, 'laptop', 'computers', NULL),
        (17, 'Computer CPU', 400, 'cpu', 'computers', NULL),
        (18, 'Printer / Scanner / Fax / Monitor / TV / Tablet', 250, 'ewaste', 'computers', NULL)
      ) AS v(n, name, price, icon, category, details)
      ON CONFLICT (name) DO NOTHING;
    UPDATE rate_history SET before_restart = TRUE
      WHERE category_id IN (SELECT id FROM scrap_categories WHERE unit = 'piece' AND sort_order > last_sort);
  END IF;
  INSERT INTO app_settings (key, value) VALUES ('rates_per_piece_2026_12_30', NOW()::text)
    ON CONFLICT (key) DO NOTHING;
END $$;

-- Every email the site sends (lib/mailer.js), so the admin's Email tab shows
-- what went out and what failed. Kept 180 days.
CREATE TABLE IF NOT EXISTS email_messages (
  id SERIAL PRIMARY KEY,
  to_address VARCHAR(200) NOT NULL,
  subject VARCHAR(300),
  kind VARCHAR(40),
  status VARCHAR(10) NOT NULL CHECK (status IN ('sent', 'failed')),
  error TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_messages_created ON email_messages(created_at DESC);

-- AI photo check (lib/ai-check.js): an AI looks at a request's photos and
-- says what the scrap seems to be and whether it matches what the customer
-- wrote. Advice only; the owner marks each check right or wrong, which shows
-- how often it can be trusted. One row per request (re-checking replaces it).
CREATE TABLE IF NOT EXISTS ai_checks (
  id SERIAL PRIMARY KEY,
  request_type VARCHAR(20) NOT NULL CHECK (request_type IN ('pickup', 'demolition')),
  request_id INT NOT NULL,
  status VARCHAR(10) NOT NULL CHECK (status IN ('running', 'done', 'failed', 'no_photos')),
  model VARCHAR(60),
  result JSONB,
  error TEXT,
  photos_used INT NOT NULL DEFAULT 0,
  input_tokens INT,
  output_tokens INT,
  verdict VARCHAR(10) CHECK (verdict IN ('right', 'partly', 'wrong')),
  verdict_note VARCHAR(300),
  verdict_by VARCHAR(150),
  verdict_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (request_type, request_id)
);
-- Pictures checked by the AI can include stills from videos.
ALTER TABLE ai_checks ADD COLUMN IF NOT EXISTS videos_used INT NOT NULL DEFAULT 0;

-- Website chat helper (lib/chat.js): an AI answers customers' questions and
-- collects their pickup details, then they finish on the booking form.
-- source: where a lead came from (the form's step 1, or the chat).
ALTER TABLE pickup_leads ADD COLUMN IF NOT EXISTS source VARCHAR(10) NOT NULL DEFAULT 'form';
CREATE TABLE IF NOT EXISTS chat_sessions (
  id SERIAL PRIMARY KEY,
  token VARCHAR(64) UNIQUE NOT NULL,
  customer_id INT REFERENCES customers(id) ON DELETE SET NULL,
  lang VARCHAR(5),
  first_page VARCHAR(200),
  messages JSONB NOT NULL DEFAULT '[]',
  details JSONB NOT NULL DEFAULT '{}',
  outcome VARCHAR(20),
  lead_token VARCHAR(64),
  callback_id INT REFERENCES callback_requests(id) ON DELETE SET NULL,
  customer_messages INT NOT NULL DEFAULT 0,
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated ON chat_sessions(updated_at DESC);
