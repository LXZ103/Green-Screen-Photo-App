# imagination station · tickets

The ticketing half of imagination station: everything an exhibition needs to sell tickets and let people in. The other half is the photo booth in the folder above this one; the two are linked (a ticket can carry a prepaid photo package that the booth hands over).

Everything here runs in **practice mode** for now: payments are pretend (no card details are ever asked for) and emails are kept in the back office instead of being sent. The example exhibitions use invented venues, dates and prices, and are marked as examples.

## What is in it

| Part | Address | Who uses it | What it does |
|---|---|---|---|
| Online store | `/`, `/e/<exhibition>` | Guests, mostly on a phone | An exhibition's page, choosing a date and entry time, tickets and extras, promo codes, gift vouchers, paying, the tickets with their QR codes, finding an order again, moving a booking. English and Spanish. |
| Box office | `/staff/sell`, `/staff/orders`, `/staff/day` | Staff on a tablet | Walk-up sales (cash, card machine, gift voucher, free of charge), tickets emailed to the guest, looking an order up, moving and refunding it, selling gift vouchers and photo packages, the day's totals. |
| Door | `/staff/door` | Staff on a phone or tablet | Scans tickets with the camera or a handheld scanner, or by typing the code. One clear answer each time (let in, already used, wrong day, early, not ours), with undo. |
| Kiosk | `/kiosk` | Guests at the venue | A self-serve screen that sells today's tickets for one exhibition. Set up once by a manager; it keeps its own key. |
| Back office | `/admin` | Managers and owners | Exhibitions, venues, runs, ticket types (and what each one comes with, like VIP with a photo), extras, promo codes, capacity, group and school bookings, partner sellers' ticket lists, gift vouchers, orders, refunds, reports, staff accounts, devices, the emails that were sent, and a log of who changed what. |
| Booth link | `/api/booth/…` | The photo booth app | Looks a ticket up and uses or gives back a prepaid photo package. |

A **run** is one exhibition at one venue for a stretch of dates: it has its own opening hours, prices, currency, tax and language. Each run chooses how people visit: a timed entry, a ticket for a day, an open ticket for any day, or a mix.

## Run it

```bash
npm install
npm run dev
```

The store opens at http://localhost:5173, the staff screens at `/staff`, the back office at `/admin` and the kiosk at `/kiosk`. The first owner account comes from `.env` (or `.env.example` when there is no `.env`): those values are for your own computer only.

The first start makes the store's pictures from the photo booth's backdrops (`npm run art`, about a minute) and fills the database with the example exhibitions and three weeks of invented sales.

Other commands:

| Command | What it does |
|---|---|
| `npm test` | The tests: the real API against a database in memory. |
| `npm run typecheck` | TypeScript, without building. |
| `npm run build` | Builds the web app into `dist/` and the server into `dist-server/`. |
| `npm start` | One server for everything on port 8787, from what `npm run build` made. |
| `npm run db:setup` | Prepares a database ahead of time: tables, the company, the first owner, the examples. Safe to run again. |
| `npm run art` | Makes the exhibition pictures again. |

Several copies can run side by side: `PORT=8801 WEB_PORT=5181 DATA_DIR=.data/mine npm run dev`.

## Settings

All of them are environment variables. On your own computer they are read from `.env`.

| Setting | Default | What it is |
|---|---|---|
| `DATABASE_URL` | empty | A Postgres address. Empty means the built-in database in `DATA_DIR`. |
| `DATA_DIR` | `.data/db` | Where the built-in database keeps its files. |
| `PUBLIC_URL` | empty | The site's own address, for links in emails and QR codes. Empty means it is taken from each request. |
| `PRACTICE_MODE` | `true` | Pretend payments, emails kept in the back office. See "Before taking real money". |
| `ORG_SLUG`, `ORG_NAME` | `imagine`, `Imagine` | The company this site belongs to. |
| `OWNER_EMAIL`, `OWNER_PASSWORD` | none | The first owner account, made only when the company has no staff yet. Use a long password and change nothing else: the account can add the other staff. |
| `SEED_EXAMPLES` | `true` | Load the example exhibitions into an empty database. |
| `SEED_SALES` | `true` | With them, three weeks of invented sales, so reports and the door have something to show. |
| `EMAIL_PROVIDER` | `outbox` | `resend` really sends (with `RESEND_API_KEY` and `EMAIL_FROM`); anything else keeps emails in the back office. |
| `HOLD_MINUTES` | `10` | How long places are held for an order that is not paid for yet. |
| `SESSION_DAYS` | `14` | How long a staff sign-in lasts. |
| `TRUST_PROXY` | off (on at Vercel) | Read the visitor's address from `x-forwarded-for`. Only behind a proxy that sets it. |
| `PORT`, `WEB_PORT` | `8787`, `5173` | The server's port, and the dev web server's. |

## Putting it online

### On one server

```bash
npm ci
npm run build
DATABASE_URL=postgres://… OWNER_EMAIL=… OWNER_PASSWORD=… npm start
```

One Node process serves the pages and the API. Without `DATABASE_URL` it keeps its own database in `DATA_DIR`, which is fine for one venue on one machine as long as that folder is backed up. Put it behind HTTPS (the door's camera only works on HTTPS or on localhost) and set `TRUST_PROXY=true` if a proxy stands in front.

The built server reads `.env` but never `.env.example`. The password in `.env.example` is public, so while any account can still sign in with it the server answers on its own computer only, and says so when it starts; on Vercel it refuses to start. Give the owner a long password of your own before other devices need to reach it.

### On Vercel with a Postgres database (Neon and others)

The pages are plain files and the whole API is one function. It is built on your own computer, because the exhibition pictures are made here and are not kept in git.

1. Make a Postgres database and copy its **pooled** address.
2. In the Vercel project set `DATABASE_URL`, `OWNER_EMAIL`, `OWNER_PASSWORD`, `PUBLIC_URL` and `PRACTICE_MODE`. Put the same values in a file that git ignores, for example `.env.production.local`.
3. Prepare the database once, and again whenever `server/db/schema.ts` changes: `npx tsx --env-file=.env.production.local server/setup.ts`
4. Build and send it:

```bash
npm run art
npx vite build
node --env-file=.env.production.local scripts/build-vercel.mjs
vercel deploy --prebuilt --prod
```

Two settings are read while building: `VERCEL_FUNCTION_REGION` (default `iad1`; choose the region nearest the database) and `VERCEL_CLOSED_HOSTS`, a list of addresses that point at the project but must answer "nothing here" (for a practice site at an unlisted address, close the project's own guessable `name.vercel.app` this way).

What a serverless host needs that a server does not, all of it already in `server/vercel.ts` and `scripts/build-vercel.mjs`:

- The database pool is handed to `attachDatabasePool`, and idle connections close after five seconds. A paused copy of the function cannot notice that its connections went stale, and the next request would hang on a dead one.
- The function answers as soon as the answer is written (`supportsResponseStreaming`). Without it every request waits for the pool to go quiet.
- Emails are sent before the request answers, not after: nothing runs once the answer has gone.
- The built-in database cannot be used there, so `DATABASE_URL` is required.
- The site sends `x-robots-tag: noindex`, so a practice site stays out of search engines. Remove that line in `scripts/build-vercel.mjs` when the real store goes live.

## Before taking real money

Practice mode is the only mode that is finished. With `PRACTICE_MODE=false` the online store and the kiosks refuse to take payment at all (there is a test for that), while the box office keeps working, because cash and a card machine are real money that staff write down.

To go live:

1. **Choose a payment company** and write its adapter. The one place a card payment happens is `POST /api/orders/:token/pay` in `server/routes/public.ts`; refunds go back the way they were paid in `server/domain/orders.ts` (`refundOrder`). Card numbers must never reach this server: use the payment company's own hosted page or fields.
2. **Send real email**: `EMAIL_PROVIDER=resend`, a key, and a sender address on a domain you own.
3. **Replace the examples**: start with `SEED_EXAMPLES=false`, then add the real exhibitions, venues, runs and prices in the back office.
4. **Have the wording checked**: terms, refund policy, privacy notice, tax labels and rates per country, and the Spanish translation (it was not checked by a native speaker).
5. **Set a real owner password**, add staff with the lowest role that does their job, and switch off accounts and devices that are no longer used.
6. **Back the database up** and try a restore.

## Staff, devices and keys

Staff sign in with an email and password. Four roles, each including the ones before it: **door** (scan tickets), **box office** (sell, look up, move), **manager** (back office, refunds, devices), **owner** (staff accounts, company settings). Whether the box office may refund is a company setting.

Devices have a key of their own instead of a person's sign-in:

- **A photo booth.** In the back office under devices, "make a key for a photo booth" shows the key once. Type it into the booth app's settings together with this site's address. The key is stored hashed here; a lost key is replaced, not recovered.
- **A kiosk.** Open `/kiosk` on the screen itself and sign in as a manager once: choose the exhibition and give the kiosk a name. The key stays in that browser and is never shown. A kiosk sells its own exhibition and nothing else, today only, including the entry time that is already running.

Switching a device off in the back office stops its key at once.

### What the photo booth asks

| Call | What it answers |
|---|---|
| `GET /api/booth/ping` | The company and this booth's name: a check that the address and key are right. |
| `POST /api/booth/lookup { code }` | The order behind a ticket code, an order number or a scanned ticket link: the buyer's name and email, the visit, and the photo packages that are left. |
| `POST /api/booth/redeem { entitlementId, reference? }` | Uses one package. `reference` is the photo's number at the booth. Answers `none_left` when all are used and `order_refunded` when the order was refunded. |
| `POST /api/booth/unredeem { redemptionId }` | Gives it back (a photo taken by mistake). |

Every use and give-back is written to the activity log with the booth's name.

## How the code is laid out

| Folder | What is in it |
|---|---|
| `shared/` | What the server and the web app both use: the API's shapes (`api.ts`, `api-staff.ts`, `api-admin.ts`), money, pricing, dates, translations. No Node or browser code. |
| `server/db/` | The database layer (`index.ts`), every table (`schema.ts`), the example data (`seed/`). |
| `server/domain/` | The rules: availability, orders, payments, tickets, the door, the booth link. No HTTP in here. |
| `server/routes/` | The API. Each file is a list of routes; `app.ts` puts them together. |
| `server/lib/` | Small helpers: the request layer (`http.ts`), ids and codes, time zones, password hashing. |
| `web/` | One React app with four areas loaded on demand: `store/` (guests), `staff/` (box office and door), `admin/` (back office), `kiosk/`. `ui/` is the shared kit, `lib/` the router, API client and hooks. |
| `scripts/` | `dev.mjs` (server and web app together), `art.mjs` (the pictures), `build-server.mjs`, `build-vercel.mjs`. |
| `tests/` | Tests that run the real API against a database in memory: one file per area, plus `guards.test.ts`, which walks every address the API has and checks who may call it. |

### The database

One interface (`Db` in `server/db/index.ts`), two engines: Postgres over the network when `DATABASE_URL` is set (Neon in production), and an embedded Postgres (PGlite) in `.data/` otherwise, in memory for tests. Both speak the same SQL.

Rules that keep them answering alike, and keep the data safe:

- Write SQL with the `sql` tag: ``sql`select * from orders where id = ${id}` ``. Values become parameters; they are never pasted into the text. `sql.in(list)`, `sql.json(value)`, `sql.rows(rows)` and `sql.join(parts)` cover the rest. `sql.raw` is only for names picked from a fixed list in the code.
- Money is an integer in the currency's smallest unit (3290 = $32.90; 2800 = ¥2,800). Never a decimal.
- Calendar dates and clock times are text (`2027-01-15`, `14:30`) in the venue's own time zone. Exact moments are `timestamptz`.
- Cast what you count or add up: `count(*)::int`, `sum(x)::int`. Never return `bigint`, `numeric` or `date` columns.
- Every table that belongs to a company has `org_id`, and **every query filters by it** (`c.orgId`), also when looking something up by id.
- Anything that must happen together goes in `db.tx(async tx => …)`.
- Places are only ever taken with the conditional update in `takePlaces` (`server/domain/orders.ts`). Never read a count and then write it back.

### The API

A route is `route(method, path, access, handler, limit?)` (`server/lib/http.ts`). **Every route names who may call it**; there is no default:

- `public`: anyone
- `door`, `box_office`, `manager`, `owner`: signed-in staff with at least that role (door < box office < manager < owner)
- `booth`, `kiosk`: a device with its own key

The handler gets a `Ctx`: `c.db`, `c.orgId`, `c.staff`, `c.device`, `c.now` (use it instead of `new Date()` so tests can set the clock), `c.params`, `c.query(name)` and `c.body(schema)`, which checks the JSON against a zod shape and answers 400 with the wrong fields otherwise. Return a plain object and it is sent as JSON. To refuse, throw `bad(code, message)`, `notFound()`, `conflict(code, message)` or `forbidden()`: the message is shown to the person, so write it in plain words, lowercase, saying what to do next.

Everything staff change is written to the audit log with `audit(db, actorOf(c), 'thing.changed', 'entity', id, detail)`.

### The web app

- Use the kit in `web/ui/kit.tsx` (`Button`, `Field`, `TextInput`, `Select`, `Stepper`, `Segmented`, `Sheet`, `Badge`, `Note`, `Qr`, `Icon`, `Loading`, `Failed`, `useToast`) and the classes in `web/ui/base.css` (`.card`, `.row`, `.stack`, `.table`, `.eyebrow`, `.muted` …). Put an area's own styles in a CSS file in its folder, with class names that start with the area's name (`.staff-…`, `.admin-…`, `.kiosk-…`).
- Call the server with `api.get/post/put/patch/del` (`web/lib/api.ts`); load data with `useLoad`, run button presses with `useAction` (`web/lib/hooks.ts`). Both hand back the server's own message for the screen.
- Pages are addresses: `usePath`, `matchPath`, `navigate`, `Link` (`web/lib/router.tsx`).
- Show money with `formatMoney(amount, currency, 'en', country)`, dates with `shared/format.ts`.
- The store and the kiosk speak English and Spanish (`shared/i18n/`); staff screens and the back office are in English.

### How it should look

The imagine look, the same as the photo booth: near-black, white type, very rounded corners, lowercase copy (the page does the lowercasing: write normal sentences), Poppins. **Red is the one thing to press on a screen and nothing else**: one primary button per view, never red for decoration, errors or selection. What is selected is white. Green, amber and pink only ever appear as small dots and thin borders. Words are plain and short: say what happened and what to do.

Staff screens are used on tablets: nothing to press is smaller than 44 px, and everything works without a mouse or a keyboard.

## What is not built

- **Card payments** and automatic card refunds: see "Before taking real money". The box office writes down cash and card-machine payments; it does not talk to a card machine.
- **Working without a connection.** Every screen needs the server.
- **PDF tickets and wallet passes.** Tickets are web pages with a QR code that print cleanly.
- **Seat maps.** Tickets are for a time or a day, not a seat.
- **More languages.** Guests get English and Spanish; staff screens are in English.
- **Accounts for guests.** An order is opened with the link in its email; "find my tickets" sends the links again to the buyer's address.

## Licences

Everything this depends on is under a permissive licence: React and the build tools (MIT), zod (MIT), qrcode (MIT), pg (MIT), PGlite (Apache-2.0), jsQR (Apache-2.0, used only by the door's camera on browsers without a QR reader of their own), `@vercel/functions` (Apache-2.0), sharp (Apache-2.0, build time only). The font is Poppins (OFL). The exhibition pictures are made from the photo booth's backdrops, which are AI-generated: check that their terms allow commercial use before the store goes live.
