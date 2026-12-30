import { sql, type Db } from './index'

// The whole database. Rules that keep the two engines (Postgres and the embedded one) answering alike:
// money is an integer in the currency's smallest unit, calendar dates and clock times are text ('2027-01-15', '14:30'),
// exact moments are timestamptz, ids are text. Every table that belongs to a company carries its org_id.

/**
 * Raise this number whenever TABLES below changes. A database that already carries the number is left alone on start;
 * one with an older number gets TABLES run again, which only ever adds what is missing (every statement is "if not exists").
 * A change that "if not exists" cannot express (a new column on a table that exists, a changed type) needs its own
 * "alter table … add column if not exists" line at the end of TABLES.
 * 2: indexes for partner sellers' imported tickets.
 * 3: extras that come with a ticket (ticket_types.includes).
 * 4: which orders were paid for, and which gift vouchers made, in practice mode (practice). Older ones do not say, so they take the mode the server is in at the update. What the pretend card paid for is practice in any case.
 * 4: the currency an amount off belongs to (promo_codes.currency), and which address an unpaid online order came from (orders.held_from).
 * 4: when an email is due and how often it was tried; the booth's own id for each press of "use" and "undo".
 * 4: open tickets on partner sellers' lists count against the open ticket limit. Those from before are counted once, during the update.
 * 5: marketing: links, where orders came from, fever's sales, news and waiting lists, places shared with fever.
 * 5: nothing about guests stays in the activity list: their addresses and the notes on their orders are taken out of the entries from before.
 */
export const SCHEMA_VERSION = 5

const TABLES = /* sql */ `
create table if not exists meta (
  key text primary key,
  value jsonb not null
);

create table if not exists orgs (
  id text primary key,
  slug text not null unique,
  name text not null,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists staff (
  id text primary key,
  org_id text not null references orgs(id),
  email text not null unique,
  name text not null,
  role text not null check (role in ('owner','manager','box_office','door')),
  password_hash text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists sessions (
  token_hash text primary key,
  staff_id text not null references staff(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  user_agent text
);

-- a booth computer or a self-serve kiosk; signs in with a key that is stored only as a hash
create table if not exists devices (
  id text primary key,
  org_id text not null references orgs(id),
  kind text not null check (kind in ('booth','kiosk')),
  name text not null,
  token_hash text not null unique,
  token_hint text not null default '',
  run_id text,
  active boolean not null default true,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists exhibitions (
  id text primary key,
  org_id text not null references orgs(id),
  slug text not null,
  name text not null,
  short text not null,
  content jsonb not null,
  art jsonb not null,
  tint text not null default '#181818',
  duration_minutes int not null default 60,
  voucher jsonb,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  unique (org_id, slug)
);

create table if not exists venues (
  id text primary key,
  org_id text not null references orgs(id),
  name text not null,
  city text not null,
  region text,
  country text not null,
  address text not null default '',
  timezone text not null,
  currency text not null,
  locale text not null default 'en',
  tax jsonb not null,
  created_at timestamptz not null default now()
);

-- one exhibition at one venue for a stretch of dates: the thing tickets are sold for
create table if not exists runs (
  id text primary key,
  org_id text not null references orgs(id),
  exhibition_id text not null references exhibitions(id),
  venue_id text not null references venues(id),
  slug text not null,
  status text not null default 'on_sale' check (status in ('draft','on_sale','paused','ended')),
  starts_on text not null,
  ends_on text not null,
  weekly jsonb not null,
  closed_dates jsonb not null default '[]'::jsonb,
  peak_dates jsonb not null default '[]'::jsonb,
  slot_minutes int not null default 30,
  slot_capacity int not null default 60,
  last_entry_minutes int not null default 60,
  day_capacity int,
  open_capacity int,
  fee_per_ticket int not null default 0,
  fee_display text not null default 'included' check (fee_display in ('included','added')),
  reschedule_cutoff_hours int,
  early_minutes int not null default 15,
  late_minutes int not null default 30,
  is_example boolean not null default false,
  created_at timestamptz not null default now(),
  unique (org_id, slug)
);

-- places that can be sold. kind 'slot' = one entry time, 'day' = day tickets for a date, 'open' = open tickets for the run.
-- A row appears the first time it is needed; until then the run's own numbers apply.
create table if not exists slots (
  id text primary key,
  run_id text not null references runs(id),
  kind text not null check (kind in ('slot','day','open')),
  date text not null default '',
  time text not null default '',
  capacity_override int,
  sold int not null default 0 check (sold >= 0),
  held int not null default 0 check (held >= 0),
  closed boolean not null default false,
  unique (run_id, kind, date, time)
);

create table if not exists ticket_types (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text not null references runs(id),
  code text not null,
  name jsonb not null,
  description jsonb,
  access text not null check (access in ('timed','day','open')),
  price int not null check (price >= 0),
  weekend_price int,
  peak_price int,
  admits int not null default 1 check (admits >= 1),
  online boolean not null default true,
  active boolean not null default true,
  sort int not null default 0,
  -- extras that come with every ticket of this type, inside its price: a list of addons.id
  includes jsonb not null default '[]'::jsonb,
  unique (run_id, code)
);

create table if not exists addons (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text not null references runs(id),
  code text not null,
  kind text not null,
  name jsonb not null,
  description jsonb not null,
  price int not null check (price >= 0),
  photo jsonb,
  active boolean not null default true,
  sort int not null default 0,
  unique (run_id, code)
);

create table if not exists programmes (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text not null references runs(id),
  code text not null,
  kind text not null check (kind in ('school','group')),
  name jsonb not null,
  description jsonb not null,
  price_per_head int not null,
  min_size int not null default 10,
  active boolean not null default true,
  unique (run_id, code)
);

create table if not exists promo_codes (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text references runs(id),
  code text not null,
  label jsonb not null,
  kind text not null check (kind in ('percent','amount')),
  value int not null check (value > 0),
  -- an amount off is an amount in one currency, the one it was typed in, and works only on runs priced in it. Empty for a percentage;
  -- empty for an amount off on one run means that run's own
  currency text,
  max_uses int,
  used int not null default 0,
  starts_at timestamptz,
  ends_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, code)
);

create table if not exists orders (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text not null references runs(id),
  number text not null unique,
  token text not null unique,
  kind text not null default 'tickets' check (kind in ('tickets','photos','voucher')),
  status text not null check (status in ('pending','paid','cancelled','expired','refunded')),
  channel text not null check (channel in ('online','box_office','kiosk','group')),
  locale text not null default 'en',
  currency text not null,
  buyer_name text,
  buyer_email text,
  buyer_phone text,
  marketing boolean not null default false,
  access text check (access in ('timed','day','open')),
  slot_id text references slots(id),
  visit_date text,
  visit_time text,
  places int not null default 0,
  subtotal int not null,
  discount int not null default 0,
  fees int not null default 0,
  tax int not null default 0,
  total int not null,
  pricing jsonb not null,
  promo_code_id text,
  promo_code text,
  paid int not null default 0,
  refunded int not null default 0,
  hold_expires_at timestamptz,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  closed_at timestamptz,
  staff_id text,
  device_id text,
  group_booking_id text,
  moved int not null default 0,
  notes text,
  practice boolean not null default true,
  -- a guest's own order from the website: the address it was started from (only its hash), to count the places that address keeps without paying
  held_from text
);
create index if not exists orders_run_date on orders (run_id, visit_date);
create index if not exists orders_email on orders (lower(buyer_email));
create index if not exists orders_pending on orders (run_id, hold_expires_at) where status = 'pending';
create index if not exists orders_paid_at on orders (org_id, paid_at);

create table if not exists order_items (
  id text primary key,
  order_id text not null references orders(id) on delete cascade,
  kind text not null check (kind in ('ticket','addon','voucher')),
  ref_id text,
  code text,
  name jsonb not null,
  qty int not null check (qty > 0),
  unit_price int not null,
  total int not null,
  admits int not null default 1,
  meta jsonb
);
create index if not exists order_items_order on order_items (order_id);

-- money in and out. provider: practice, cash, card_terminal, comp, voucher, invoice
create table if not exists payments (
  id text primary key,
  org_id text not null references orgs(id),
  order_id text not null references orders(id),
  kind text not null check (kind in ('charge','refund')),
  provider text not null,
  amount int not null check (amount >= 0),
  currency text not null,
  status text not null default 'succeeded' check (status in ('succeeded','failed')),
  reference text,
  detail jsonb,
  staff_id text,
  created_at timestamptz not null default now()
);
create index if not exists payments_order on payments (order_id);
create index if not exists payments_created on payments (org_id, created_at);

create table if not exists tickets (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text not null references runs(id),
  order_id text references orders(id),
  order_item_id text,
  ticket_type_id text,
  code text not null unique,
  label jsonb not null,
  admits int not null default 1,
  access text not null check (access in ('timed','day','open')),
  slot_id text,
  visit_date text,
  visit_time text,
  status text not null default 'valid' check (status in ('valid','used','void')),
  source text not null default 'own' check (source in ('own','partner')),
  partner_id text,
  import_id text,
  holder_name text,
  used_at timestamptz,
  used_by text,
  created_at timestamptz not null default now()
);
create index if not exists tickets_order on tickets (order_id);
create index if not exists tickets_run_date on tickets (run_id, visit_date);
create index if not exists tickets_import on tickets (import_id) where import_id is not null;
create index if not exists tickets_partner on tickets (partner_id) where partner_id is not null;

-- every scan at the door, whether it let someone in or not
create table if not exists checkins (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text,
  ticket_id text,
  code text not null,
  result text not null,
  staff_id text,
  note text,
  at timestamptz not null default now()
);
create index if not exists checkins_run_at on checkins (run_id, at);

-- something already paid for that is collected later: photo packages at the booth
create table if not exists entitlements (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text not null,
  order_id text not null references orders(id),
  order_item_id text,
  addon_id text,
  kind text not null default 'photo_package',
  label jsonb not null,
  prints int not null default 1,
  digital boolean not null default true,
  qty int not null,
  used int not null default 0,
  status text not null default 'active' check (status in ('active','void')),
  created_at timestamptz not null default now()
);
create index if not exists entitlements_order on entitlements (order_id);

create table if not exists redemptions (
  id text primary key,
  entitlement_id text not null references entitlements(id),
  device_id text,
  staff_id text,
  reference text,
  undone_at timestamptz,
  created_at timestamptz not null default now(),
  -- the booth's own ids for the press that used the package and the press that gave it back: a press that is sent twice counts once
  request_id text,
  undo_request_id text
);

create table if not exists vouchers (
  id text primary key,
  org_id text not null references orgs(id),
  code text not null unique,
  currency text not null,
  initial int not null,
  balance int not null check (balance >= 0),
  status text not null default 'active' check (status in ('active','void')),
  design text,
  order_id text,
  purchaser_name text,
  purchaser_email text,
  recipient_name text,
  recipient_email text,
  message text,
  expires_on text,
  created_at timestamptz not null default now(),
  practice boolean not null default true
);

create table if not exists voucher_tx (
  id text primary key,
  voucher_id text not null references vouchers(id),
  order_id text,
  kind text not null check (kind in ('issue','spend','refund','adjust')),
  amount int not null,
  staff_id text,
  created_at timestamptz not null default now()
);

create table if not exists group_bookings (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text not null references runs(id),
  reference text not null unique,
  programme_id text,
  kind text not null check (kind in ('school','group')),
  status text not null default 'requested' check (status in ('requested','quoted','confirmed','declined','cancelled')),
  group_name text not null,
  contact_name text not null,
  contact_email text not null,
  contact_phone text,
  size int not null,
  locale text not null default 'en',
  preferred_date text,
  preferred_time text,
  notes text,
  price_per_head int,
  staff_notes text,
  order_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists partners (
  id text primary key,
  org_id text not null references orgs(id),
  name text not null,
  code text not null,
  commission_bps int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, code)
);

create table if not exists partner_imports (
  id text primary key,
  org_id text not null references orgs(id),
  partner_id text not null references partners(id),
  run_id text not null references runs(id),
  filename text,
  total int not null default 0,
  created int not null default 0,
  skipped int not null default 0,
  problems jsonb not null default '[]'::jsonb,
  staff_id text,
  created_at timestamptz not null default now()
);

-- every email the platform writes. Without a sending service (EMAIL_PROVIDER) nothing leaves: emails stay here to be read in the back office.
create table if not exists emails (
  id text primary key,
  org_id text not null references orgs(id),
  to_email text not null,
  subject text not null,
  html text not null,
  body_text text not null,
  kind text not null,
  order_id text,
  status text not null default 'outbox' check (status in ('outbox','sent','failed')),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  -- how often it was handed to the sending service, and when it may be handed over next. Empty: it is kept here and never sent.
  attempts int not null default 0,
  send_after timestamptz
);
create index if not exists emails_created on emails (org_id, created_at);
create index if not exists emails_order on emails (order_id) where order_id is not null;

create table if not exists audit_log (
  id text primary key,
  org_id text not null,
  actor text not null,
  staff_id text,
  action text not null,
  entity text,
  entity_id text,
  detail jsonb,
  at timestamptz not null default now()
);
create index if not exists audit_at on audit_log (org_id, at);

create table if not exists rate_limits (
  key text primary key,
  count int not null,
  window_start timestamptz not null
);

-- a named link made by the marketing people: one for the poster, one for the newsletter
create table if not exists links (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text references runs(id),
  name text not null,
  place text not null check (place in ('poster','newsletter','social','ad','partner','other')),
  detail text,
  source text not null,
  medium text not null,
  campaign text not null,
  content text,
  code text not null unique,
  own_page boolean not null default true,
  fever_url text,
  promo text,
  active boolean not null default true,
  is_example boolean not null default false,
  staff_id text references staff(id),
  created_at timestamptz not null default now(),
  unique (org_id, campaign),
  check (own_page or fever_url is not null)
);
create unique index if not exists links_promo on links (org_id, promo) where promo is not null;

-- how often a link was opened, one number for each day at the venue. Nothing about the person who opened it.
-- practice: opened towards our own page while the shop is in practice mode. Visits sent on to fever are always real ones
create table if not exists link_days (
  link_id text not null references links(id) on delete cascade,
  org_id text not null,
  page text not null check (page in ('own','fever')),
  day text not null,
  practice boolean not null default false,
  visits int not null default 0,
  primary key (link_id, page, day, practice)
);

-- where the buyer of an order came from. A table of its own, so that no guest page ever carries it
create table if not exists order_sources (
  order_id text primary key references orders(id) on delete cascade,
  org_id text not null references orgs(id),
  came boolean not null default false,
  source text,
  medium text,
  campaign text,
  content text,
  term text,
  ad text,
  ad_click text,
  site text,
  arrived_on text,
  heard text check (heard in ('poster','friends','social','search','newsletter','press','passing','fever','other')),
  heard_at timestamptz,
  tell text
);
create index if not exists order_sources_campaign on order_sources (org_id, campaign) where campaign is not null;

-- every text a guest answered to, word for word
create table if not exists guest_words (
  id text primary key,
  org_id text not null references orgs(id),
  kind text not null check (kind in ('ask','news','waiting')),
  locale text not null check (locale in ('en','es')),
  body text not null,
  created_at timestamptz not null default now()
);

-- each answer to the privacy question: what was answered and to which words. Nothing says who it was
create table if not exists privacy_answers (
  id text primary key,
  org_id text not null references orgs(id),
  words_id text not null references guest_words(id),
  link boolean not null,
  stats boolean not null,
  ads boolean not null,
  practice boolean not null default true,
  at timestamptz not null default now()
);
create index if not exists privacy_answers_at on privacy_answers (org_id, at);

-- one row for each time somebody asked for news
create table if not exists news (
  id text primary key,
  org_id text not null references orgs(id),
  email text not null,
  email_key text not null,
  locale text not null check (locale in ('en','es')),
  run_id text references runs(id),
  order_id text references orders(id),
  place text not null check (place in ('online','waiting')),
  words_id text not null references guest_words(id),
  token text not null unique,
  practice boolean not null default true,
  is_example boolean not null default false,
  asked_at timestamptz not null default now(),
  confirmed_at timestamptz,
  confirmed_by text check (confirmed_by in ('order','email')),
  stopped_at timestamptz,
  stopped_by text check (stopped_by in ('guest','staff'))
);
create index if not exists news_person on news (org_id, email_key);
create index if not exists news_order on news (order_id) where order_id is not null;

-- one row for each address waiting for the tickets of a show
create table if not exists waiting (
  id text primary key,
  org_id text not null references orgs(id),
  run_id text not null references runs(id),
  email text not null default '',
  email_key text not null,
  locale text not null check (locale in ('en','es')),
  words_id text not null references guest_words(id),
  token text not null unique,
  practice boolean not null default true,
  is_example boolean not null default false,
  created_at timestamptz not null default now(),
  told_at timestamptz,
  stopped_at timestamptz,
  unique (run_id, email_key, practice)
);

-- a show as fever knows it, and the exhibition of ours it is
create table if not exists fever_shows (
  id text primary key,
  org_id text not null references orgs(id),
  ref text not null,
  name text not null,
  city text,
  run_id text references runs(id),
  ignored boolean not null default false,
  people jsonb not null default '{}'::jsonb,
  timezone text,
  currency text,
  is_example boolean not null default false,
  created_at timestamptz not null default now(),
  unique (org_id, ref)
);
create index if not exists fever_shows_run on fever_shows (run_id) where run_id is not null;

create table if not exists fever_files (
  id text primary key,
  org_id text not null references orgs(id),
  filename text not null,
  rows int not null default 0,
  fresh int not null default 0,
  changed int not null default 0,
  left_out int not null default 0,
  problems jsonb not null default '[]'::jsonb,
  staff_id text references staff(id),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  is_example boolean not null default false
);

-- a sale fever made. No name, no email address and no phone number is kept
create table if not exists fever_orders (
  id text primary key,
  org_id text not null references orgs(id),
  show_id text not null references fever_shows(id),
  via text not null check (via in ('feed','file')),
  file_id text references fever_files(id),
  -- fever's order number, and the number of the order this one took the place of
  ref text not null,
  parent_ref text,
  sold_at timestamptz not null,
  currency text not null,
  source text,
  medium text,
  campaign text,
  content text,
  term text,
  site text,
  channel text,
  own_shop boolean not null default false,
  promo text,
  news boolean,
  -- as fever told it: what the payments add up to (empty: not told), and what went back
  paid int,
  paid_back jsonb not null default '[]'::jsonb,
  -- worked out by settleFever for the whole booking and written on its first order. On later orders 0, and first_id says which one is the first
  -- tickets: those that let people in, without free, moved and extra ones. lines: tickets and extras; 0 = nothing was sold, so it is no order
  first_id text,
  taken int not null default 0,
  fee int,
  back jsonb not null default '[]'::jsonb,
  tickets int not null default 0,
  lines int not null default 0,
  differs boolean not null default false,
  no_amount boolean not null default false,
  changed_at timestamptz,
  got timestamptz not null default now(),
  is_example boolean not null default false,
  unique (org_id, ref)
);
create index if not exists fever_orders_show on fever_orders (show_id, sold_at);
create index if not exists fever_orders_first on fever_orders (first_id) where first_id is not null;
create index if not exists fever_orders_parent on fever_orders (org_id, parent_ref) where parent_ref is not null;

create table if not exists fever_tickets (
  order_id text not null references fever_orders(id) on delete cascade,
  ref text not null,
  org_id text not null,
  name text not null,
  kind text not null default 'ticket' check (kind in ('ticket','extra','fee')),
  free boolean not null default false,
  qty int not null default 1 check (qty > 0),
  -- for one, in the smallest unit; empty: not told
  price int,
  discount int not null default 0,
  fee int,
  visit_date text,
  visit_time text,
  state text not null check (state in ('valid','used','cancelled','moved')),
  -- the code fever's own door reads, kept only as a hash
  door_code text,
  primary key (order_id, ref)
);
create index if not exists fever_tickets_visit on fever_tickets (org_id, visit_date);
create index if not exists fever_tickets_code on fever_tickets (org_id, door_code) where door_code is not null;

-- how far fever's official feed has been read
create table if not exists fever_feed (
  org_id text primary key references orgs(id),
  first_day text,
  loaded_to text,
  newest_at timestamptz,
  step jsonb,
  busy_until timestamptz,
  last_ok_at timestamptz,
  last_error text,
  without jsonb not null default '[]'::jsonb
);

-- columns that came after the first version
alter table ticket_types add column if not exists includes jsonb not null default '[]'::jsonb;
alter table orders add column if not exists practice boolean not null default true;
alter table vouchers add column if not exists practice boolean not null default true;
create index if not exists orders_practice on orders (id) where practice and slot_id is not null;
-- the pretend card never paid for anything real, whatever mode the server is in now: not for that order, not for the gift voucher in it, not for what that voucher bought
update orders o set practice = true where not o.practice and exists (select 1 from payments p where p.order_id = o.id and p.provider = 'practice');
update vouchers v set practice = true from orders o where o.id = v.order_id and o.practice and not v.practice;
update orders o set practice = true from payments p join vouchers v on v.org_id = p.org_id and v.code = p.reference where p.order_id = o.id and p.provider = 'voucher' and v.practice and not o.practice;
alter table promo_codes add column if not exists currency text;
alter table orders add column if not exists held_from text;
-- amounts off from before: that of one run is in its run's currency. One for every run could only be saved while all runs had the same currency, so the first run says which
update promo_codes p set currency = (select v.currency from runs r join venues v on v.id = r.venue_id where r.org_id = p.org_id and (p.run_id is null or r.id = p.run_id) order by r.created_at, r.id limit 1)
  where p.kind = 'amount' and p.currency is null;
alter table emails add column if not exists attempts int not null default 0;
alter table emails add column if not exists send_after timestamptz;
create index if not exists emails_waiting on emails (send_after) where status = 'outbox' and send_after is not null;
alter table redemptions add column if not exists request_id text;
alter table redemptions add column if not exists undo_request_id text;
create unique index if not exists redemptions_request on redemptions (entitlement_id, request_id) where request_id is not null;
-- marketing: where a group's request came from until its order is made, a show that is announced, its own ad trackers, and the places fever sells
alter table group_bookings add column if not exists came_from jsonb;
alter table runs add column if not exists announced boolean not null default false;
alter table runs add column if not exists trackers jsonb;
alter table runs add column if not exists kept_slot int not null default 0;
alter table runs add column if not exists kept_day int not null default 0;
alter table runs add column if not exists kept_open int not null default 0;
alter table slots add column if not exists hall int;
alter table slots add column if not exists kept int;
-- partner tickets without a date from before version 4 have no place yet: here they get one, even where that goes over the limit, because they are sold. The second time there are none left
insert into slots (id, run_id, kind) select 'slt_' || substr(md5(r.id || 'open'), 1, 20), r.id, 'open' from runs r
  where exists (select 1 from tickets t where t.run_id = r.id and t.source = 'partner' and t.access = 'open' and t.slot_id is null and t.status <> 'void')
  on conflict (run_id, kind, date, time) do nothing;
with old as (
  update tickets t set slot_id = s.id from slots s
  where s.run_id = t.run_id and s.kind = 'open' and t.source = 'partner' and t.access = 'open' and t.slot_id is null and t.status <> 'void'
  returning t.slot_id, t.admits
)
update slots s set sold = s.sold + n.places from (select slot_id, sum(admits)::int as places from old group by slot_id) n where s.id = n.slot_id;
-- the activity list is for what staff did. Where tickets were sent again, whom a gift voucher is for and what a note says stands on the order and on the voucher
update audit_log set detail = detail - 'to' where action = 'order.resent' and detail ? 'to';
update audit_log set detail = detail - 'recipient' where action = 'voucher.issued' and detail ? 'recipient';
update audit_log set detail = detail - 'note' where action = 'order.note_added' and detail ? 'note';
`

/** makes sure every table exists. Safe to run on every start. practice: whether practice mode is on, for orders and gift vouchers from before version 4 */
export async function migrate(db: Db, practice = true): Promise<void> {
  if (await upToDate(db)) return
  // All or nothing: an update that is cut off leaves the tables as they were. Two copies that start in the same moment come one after the other, and the second has nothing left to do.
  await db.tx(async tx => {
    await tx.run(sql`select pg_advisory_xact_lock(hashtext('schema'))`)
    if (await upToDate(tx)) return
    for (const table of ['orders', 'vouchers']) {
      await tx.exec(`alter table if exists ${table} add column if not exists practice boolean not null default ${practice}; alter table if exists ${table} alter column practice set default true`)
    }
    await tx.exec(TABLES)
    // the day we began to ask where buyers come from: orders from before cannot know
    await tx.run(sql`insert into meta (key, value) values ('sources_since', to_jsonb(now())) on conflict (key) do nothing`)
    await tx.run(sql`insert into meta (key, value) values ('schema', ${JSON.stringify(SCHEMA_VERSION)}::jsonb)
                     on conflict (key) do update set value = excluded.value`)
  })
}

async function upToDate(db: Db): Promise<boolean> {
  const known = await db.one<{ ok: boolean }>(sql`select to_regclass('meta') is not null as ok`)
  if (!known?.ok) return false
  const v = await db.one<{ value: number }>(sql`select value from meta where key = 'schema'`)
  return !!v && Number(v.value) === SCHEMA_VERSION
}
