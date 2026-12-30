# imagination station · tickets

The ticketing half of imagination station: everything an exhibition needs to sell tickets and let people in. The other half is the photo booth in the folder above this one; the two are linked (a ticket can carry a prepaid photo package that the booth hands over).

Everything here runs in **practice mode** for now: payments are pretend (no card details are ever asked for). Emails are kept in the back office instead of being sent, until a sending service is set up (`EMAIL_PROVIDER`, whatever the mode). The example exhibitions use invented venues, dates and prices, and are marked as examples.

## What is in it

| Part | Address | Who uses it | What it does |
|---|---|---|---|
| Online store | `/`, `/e/<exhibition>`, `/e/<exhibition>-<city>` | Guests, mostly on a phone | One page per exhibition, on which the guest chooses the city (`/e/titanic`; `/e/titanic-chicago` is the same page with Chicago chosen), choosing a date and entry time, tickets and extras, promo codes, gift vouchers, paying, the tickets with their QR codes, finding an order again, moving a booking, choosing what we may remember (`/privacy`). English and Spanish. |
| Box office | `/staff/sell`, `/staff/orders`, `/staff/day` | Staff on a tablet | Walk-up sales (cash, card machine, gift voucher, free of charge), tickets emailed to the guest, looking an order up, moving and refunding it, selling gift vouchers and photo packages, the day's totals. |
| Door | `/staff/door` | Staff on a phone or tablet | Scans tickets with the camera or a handheld scanner, or by typing the code. One clear answer each time (let in, already used, wrong day, early, not ours), with undo. |
| Kiosk | `/kiosk` | Guests at the venue | A self-serve screen that sells today's tickets for one exhibition. Set up once by a manager; it keeps its own key. |
| Back office | `/admin` | Managers and owners | Exhibitions, venues, runs, ticket types (and what each one comes with, like VIP with a photo), extras, promo codes, capacity, group and school bookings, partner sellers' ticket lists, gift vouchers, orders, refunds, all shows side by side, reports, staff accounts, devices, the emails that were sent, and a log of who changed what. Under **marketing**: links with QR codes, where sales came from, Fever's sales, news and waiting lists, ad trackers. |
| Booth link | `/api/booth/…` | The photo booth app | Looks a ticket up and uses or gives back a prepaid photo package. |

A **run** is one exhibition at one venue for a stretch of dates: it has its own opening hours, prices and booking fee. Currency, tax, time zone and language belong to the **venue**, so every run there shares them. Each run chooses how people visit: a timed entry, a ticket for a day, an open ticket for any day, or a mix.

## Run it

```bash
npm install
npm run dev
```

The store opens at http://localhost:5173, the staff screens at `/staff`, the back office at `/admin` and the kiosk at `/kiosk`. The first owner account comes from `.env` (or `.env.example` when there is no `.env`). The password in `.env.example` works at `localhost` on the computer the server runs on, and nowhere else.

The first start makes the store's pictures from the photo booth's backdrops (`npm run art`, about a minute) and fills the database with the example exhibitions and three weeks of invented sales.

Other commands:

| Command | What it does |
|---|---|
| `npm test` | The tests: the real API against a database in memory. |
| `npm run typecheck` | TypeScript, without building. |
| `npm run build` | Builds the web app into `dist/` and the server into `dist-server/`. |
| `npm start` | One server for everything on port 8787, from what `npm run build` made. |
| `npm run db:setup` | Prepares a database ahead of time: tables, the company, the first owner, the examples. It says first which database that is. Safe to run again; while a server has the built-in database open it refuses. |
| `npm run art` | Makes the exhibition pictures again, and the ones for shared links. |

Several copies can run side by side: `PORT=8801 WEB_PORT=5181 DATA_DIR=.data/mine npm run dev`.

## Settings

All of them are environment variables. The server and `npm run db:setup` read those that are not set from `.env`, or from a file named with `--env-file` instead. A value that cannot be right stops the start, and the message names the setting.

| Setting | Default | What it is |
|---|---|---|
| `DATABASE_URL` | empty | A Postgres address. Empty means the built-in database in `DATA_DIR`. |
| `DATA_DIR` | `.data/db` | Where the built-in database keeps its files. One process at a time can have it open; a second one does not start. |
| `PUBLIC_URL` | empty | The site's own address, for links in emails, QR codes and the pictures of shared links, like `https://tickets.example.com`. A server that other devices can reach, or that really sends emails, does not start without it, and the build for Vercel stops without it. |
| `PRACTICE_MODE` | `true` | Pretend payments. See "Before taking real money". Whether emails are sent is up to `EMAIL_PROVIDER` alone. |
| `ORG_SLUG`, `ORG_NAME` | `imagine`, `Imagine` | The company this site belongs to. |
| `OWNER_EMAIL`, `OWNER_PASSWORD` | none | The first owner account, made only when the company has no staff yet. Use a long password (at least 10 characters) and change nothing else: the account can add the other staff. |
| `SEED_EXAMPLES` | `true` | Load the example exhibitions into an empty database. In practice mode Titanic then gets two more cities and Banksy one, once, also in a database that has the examples already (`server/db/seed/cities.ts`). |
| `SEED_SALES` | `true` | With them, three weeks of invented sales and invented marketing (links, Fever's sales, waiting lists), and some advance sales for the added cities, so reports and the door have something to show. |
| `EMAIL_PROVIDER` | `outbox` | `resend` really sends, in practice mode too (it needs `RESEND_API_KEY`, `EMAIL_FROM` and `PUBLIC_URL`); `outbox` keeps emails in the back office, and what was kept is never sent later by itself. See "Emails". |
| `EMAIL_BULK_A_DAY` | `60` | How many emails to people on waiting lists go out in a day, 0 to 10000. A long list must not use up what the sending service allows: tickets go first and are not counted here. On Vercel 60 at most: one call a day sends them, and it has 20 seconds. |
| `AD_TRACKERS` | empty | The ad companies whose scripts the store may load after a visitor's yes: `google`, `meta`, `tiktok`, with commas between them. Empty lets no script from outside in, anywhere. See "Ad trackers". |
| `FEVER_USERNAME`, `FEVER_PASSWORD` | none | The sign-in for Fever's sales figures (Fever calls it the Reporting API), which Fever gives an organiser who asks for it. Both or neither. With them the figures are fetched every hour (on Vercel once a day), and when somebody opens a page that shows them, as soon as a manager has said on the page "fever" from which day on. Without them they come in as a file. They stand here only, never in the database, on a page or in a log. |
| `HOLD_MINUTES` | `10` | How long places are held for an order that is not paid for yet. |
| `SESSION_DAYS` | `14` | How long a staff sign-in lasts. |
| `TRUST_PROXY` | off (on at Vercel) | Read the visitor's address from `x-forwarded-for`, and whether they came by HTTPS from `x-forwarded-proto`. Only behind a proxy that sets them. |
| `TRUSTED_PROXIES` | `1` | How many proxies stand in front, one behind the other. The visitor's address is counted from the end of `x-forwarded-for`: what comes before it was typed by the visitor. |
| `PORT`, `WEB_PORT` | `8787`, `5173` | The server's port, and the dev web server's. |

## Putting it online

### On one server

```bash
npm ci
npm run build
DATABASE_URL=postgres://… PUBLIC_URL=https://tickets.example.com OWNER_EMAIL=… OWNER_PASSWORD=… npm start
```

One Node process serves the pages and the API. Without `DATABASE_URL` it keeps its own database in `DATA_DIR`, which is fine for one venue on one machine as long as that folder is backed up. Put it behind HTTPS: the door's camera only works on HTTPS or on localhost.

With a proxy in front, set `TRUST_PROXY=true` and keep the server's own port closed to everyone else. The proxy has to pass on the name the visitor asked for, that they came by HTTPS, and their address. Caddy does so by itself (`reverse_proxy 127.0.0.1:8787`); nginx has to be told:

```nginx
location / {
  proxy_pass http://127.0.0.1:8787;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header X-Forwarded-For $remote_addr;
}
```

With a second proxy in front of nginx, use `$proxy_add_x_forwarded_for` in the last line and set `TRUSTED_PROXIES=2`.

To update a running server: `npm ci`, `npm run build`, restart it. While the pages are being built they answer "try again in a moment" (503). A server that is told to stop first answers everyone who is waiting, for at most eight seconds. Where several copies share a database, update all of them before anybody types in how many places Fever sells: an older one knows nothing of them.

The built server reads `.env` but never `.env.example`. The password in `.env.example` is public, so it only works at `localhost` on the server's own computer, and nobody can be given it. While an account still has it the server listens on its own computer only, and says so when it starts; on Vercel it refuses to start. Do not put a proxy or a tunnel in front of a server like that: whoever comes through one that says so is refused, but a bare one (`ssh -R`) looks just like you. Give the owner a long password of your own before other devices need to reach it.

### On Vercel with a Postgres database (Neon and others)

The pages are plain files and the whole API is one function. The function also sends the pages of a show, because a link to one that somebody shares looks like the show. It is built on your own computer, because the exhibition pictures are made here and are not kept in git.

1. Make a Postgres database and copy its **pooled** address.
2. In the Vercel project set `DATABASE_URL`, `OWNER_EMAIL`, `OWNER_PASSWORD` (at least 10 characters), `PUBLIC_URL` and `PRACTICE_MODE`. Put the same values in a file that git ignores, for example `.env.production.local`.
3. Prepare the database once, and again **before** sending a version in which `server/db/schema.ts` changed: `npx tsx --env-file=.env.production.local server/setup.ts`
4. Build and send it:

```bash
npm run art
npx vite build
node --env-file=.env.production.local scripts/build-vercel.mjs
vercel deploy --prebuilt --prod
```

Three settings are read while building: `AD_TRACKERS` (see "Ad trackers"), `VERCEL_FUNCTION_REGION` (default `iad1`; choose the region nearest the database) and `VERCEL_CLOSED_HOSTS`, a list of addresses that point at the project but must answer "nothing here" (for a practice site at an unlisted address, close the project's own guessable `name.vercel.app` this way, and set `PUBLIC_URL`: links must not lead to the closed one).

What a serverless host needs that a server does not, all of it already in `server/vercel.ts` and `scripts/build-vercel.mjs`:

- The database pool is handed to `attachDatabasePool`, and idle connections close after five seconds. A paused copy of the function cannot notice that its connections went stale, and the next request would hang on a dead one.
- The function answers as soon as the answer is written (`supportsResponseStreaming`). Without it every request waits for the pool to go quiet.
- Emails are sent before the request answers, not after: nothing runs once the answer has gone. Those that were refused are tried again with the next email somebody causes, and by a request Vercel makes once a day at 13:00 UTC (`/api/cron/emails`).
- A second request, at 6:00 UTC (`/api/cron/fever`), brings Fever's newest sales and deletes what need not be kept any longer. The free plan allows each of the two once a day. Anybody may call them: they do only what is due, and say nothing about sales.
- The built-in database cannot be used there, so `DATABASE_URL` is required.
- Vercel keeps a show's page for five minutes, so a new name or date can take a quarter of an hour to reach a shared link. When the database is away, or takes longer than a second and a half (six seconds for a program that has come for the card), the page goes out with the shop's own card in it and is not kept.
- The site sends `x-robots-tag: noindex`, one of the three things that keep a practice site out of search engines (step 7 of "To go live").

Vercel's free plan is for personal, non-commercial use. A practice copy may stay there; real guests, a news list or Fever's real sales need a paid plan or a server of your own.

## Emails

Every email is written down first and sent after that, so a sale never waits for a sending service and never fails because of one. The back office lists them all and says what became of each: sent, kept, waiting with the time of the next try, or failed with the reason.

- An email the service refuses is tried again after 30 seconds, 5 minutes, 30 minutes and 2 hours, then given up. When the service says it can never go out, it is given up at once.
- When the service says that its number of emails for the day or the month is used up, no email loses a try: all of them wait until five minutes after midnight UTC, or until the first of the next month, and the list says why.
- Emails to a waiting list go out last, after all others, and at most `EMAIL_BULK_A_DAY` of them in a day (UTC). Each goes out once and forgets its address and its text when it is sent, so there is nothing left to send again.
- A server looks for waiting emails once a minute. On Vercel see above.
- In practice mode with a sending service set up, emails to the buyer really go out. A gift voucher meant for somebody else is kept instead.
- Guests can only cause so many: ten different people a day from one internet connection, and a daily number per address and per order (`server/routes/public.ts`). A limit never stops a sale; the email is kept, and the order's page shows everything that was in it. Waiting lists are counted differently: 30 addresses in ten minutes from one connection, and each gets one email when you tell the list.

## Marketing

The store sells next to Fever, the marketplace that sells tickets for the same shows. This part shows which poster, newsletter or ad sold which ticket, for both sellers, and keeps them from selling the same place twice. Everything in it is for managers and owners.

- **Links.** Every place where you advertise gets a link of its own, with a QR code: `/go/K7QM2X` leads to the exhibition's page here, `/go/K7QM2X/fever` to its page at Fever. It counts how often it was opened, not by whom. Its words and its code never change, so what is printed keeps working. An ad's mark goes along to the page; everything else a mail tool hung onto the address stays behind.
- **Shared links look like the show.** Sent in a chat or posted, a link to an exhibition shows its name and city, its short line, its dates and its picture. Every other address, an order's above all, shows only the shop's name and a picture of ours, and so does a show guests may not know of yet. The words come from the back office. The picture is `share.jpg` beside the show's wide picture (`npm run art` makes it); without one it is the wide picture itself. A link's page and an exhibition's page in the back office show the same card. The programs that make these cards run no scripts, so all of it stands in the page the server sends (`server/domain/preview.ts`, `server/lib/head.ts`).
- **Where a buyer came from** is written down with the order, once, under the best answer there is: a link, its promo code, an ad, a website, or what the buyer says when we ask. "Straight to us" and "we don't know" are two different answers.
- **Guests are asked first**, in every country. An owner can switch on, for shows in the United States, Australia and Mexico, that a link is remembered until somebody says no. A browser that asks not to be tracked counts as a no. Anyone can change the answer at the bottom of every page.
- **Fever's sales** stand in tables of their own, so nothing here can refund, move or email them. They come from Fever itself or from a file of its partner site, and each sale counts once: what Fever sends takes the place of what a file brought. Names, email addresses and phone numbers are not kept. When Fever does not show us its desk (its field `onsite`), refunds made there are missing, and the page says so.
- **Places.** For each run you say how many of its places Fever sells, and that many are taken off everywhere here. The same number has to be set at Fever by hand, each time it changes.
- **News and waiting lists.** A yes is kept with the exact words that stood next to it, and one press takes it back. A waiting list is told by a press that tickets are on sale, never by itself.

News, waiting lists and ad trackers stay off until an owner has filled in the postal address, a support email and the address of a privacy page (back office, settings). In practice mode guests see an example address instead. The texts guests say yes or no to are drafts: a lawyer has to read them before they are used for real.

Once a day what need not be kept goes: a request for news that was never confirmed after 30 days, and one that was stopped after 3 years, each with the email that asked for the yes; answers about privacy after 2 years; an ad's mark after 90 days; the address of somebody on a waiting list after a year.

### Ad trackers

Google, Meta and TikTok can be told which ad sold a ticket. Four things have to be true before one of their scripts runs: this server lets the company in, an owner has typed in the id, practice mode is off, and the visitor has said yes. It never runs in a browser where staff are signed in, and it only ever stands on the front page, an exhibition's own page and the page after paying. A sale is told once, without the order's address and without anything about the buyer.

To let a company in, add it to `AD_TRACKERS` (`google,meta`) and start the server again. On Vercel the headers of the pages are written while the site is built, and the function reads the setting too: so put the same value into the file you build with and into the project's settings, then build and send it again. The same goes for taking a company out.

Before the first real use:

1. Compare the starters in `web/store/trackers.ts` with the companies' own pages. TikTok's waiting line was compared with TikTok's own page on 29 December 2026 and completed (`setAndDefer`, `instance`, `load`). Compare again on the day of building.
2. Run `node scripts/check-trackers.mjs`. It buys a ticket in a real Chrome, answers every request to the companies itself, and fails when anything goes out that should not.
3. Try it with test accounts of the companies, once with a yes and once with a no, and check the switches in the accounts that the page "ad trackers" lists. The app cannot see those.

## Before taking real money

Practice mode is the only mode that is finished. With `PRACTICE_MODE=false` and no payment company the online store and the kiosks refuse every order that costs something, before any places are kept (there is a test for that). An order that costs nothing goes through, and the box office keeps working, because cash and a card machine are real money that staff write down.

To go live:

1. **Choose a payment company** and write its adapter. The one place a card payment happens is `POST /api/orders/:token/pay` in `server/routes/public.ts`; refunds go back the way they were paid in `server/domain/orders.ts` (`refundOrder`). Card numbers must never reach this server: use the payment company's own hosted page or fields.
2. **Send real email**: `EMAIL_PROVIDER=resend`, a key, a sender address on a domain you own, and the store's address in `PUBLIC_URL`.
3. **Replace the examples**: start with `SEED_EXAMPLES=false`, then add the real exhibitions, venues, runs and prices in the back office.
4. **Have the wording checked**: terms, refund policy, privacy notice, the texts guests say yes to (`shared/guest-words.ts`), tax labels and rates per country, and the Spanish translation (it was not checked by a native speaker).
5. **Set a real owner password**, add staff with the lowest role that does their job, and switch off accounts and devices that are no longer used. No account may still have the example password.
6. **Back the database up** and try a restore.
7. **Let search engines in.** Three places keep them out, and each one alone is enough to: the `x-robots-tag` line in `scripts/build-vercel.mjs`, the `robots` tag in `web/index.html` and the last two lines of `public/robots.txt`. The lines before those let in the programs that make the card of a shared link; they can stay.
8. **Switch practice mode off as a step of its own.** First start the version you are going live with once while practice mode is still on, and only then set `PRACTICE_MODE=false` and start it again.

Why step 8 is two starts: orders and gift vouchers remember whether they were made in practice mode. Those from before that was written down take the mode the server is in when it first starts with the new version, so with practice mode already off they would count as real. (What the pretend card paid for is practice either way.)

What happens to practice sales once the mode is off: their tickets let nobody in and their photo packages and gift vouchers are worth nothing, and every page and the door say why. They give back their places and their uses of promo codes, and they leave the reports. Nothing is deleted. The cleanest start is still an empty database. Going back to practice mode afterwards does not bring the places back: those practice bookings then count nowhere as booked. Use a copy of the database from before, or an empty one with new examples.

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
| `POST /api/booth/redeem { entitlementId, reference?, requestId? }` | Uses one package. `reference` is the photo's number at the booth. Answers `none_left` when all are used, `order_refunded` when the order was refunded and `practice_order` when it was only practice and practice mode is off. |
| `POST /api/booth/unredeem { redemptionId, requestId? }` | Gives it back (a photo taken by mistake). |

`requestId` is made up by the booth for each press. When the answer gets lost on the way, the booth sends the same one again and the package is used, or given back, only once.

Every use and give-back is written to the activity log with the booth's name.

## How the code is laid out

| Folder | What is in it |
|---|---|
| `shared/` | What the server and the web app both use: the API's shapes (`api.ts`, `api-staff.ts`, `api-admin.ts`, `api-ops.ts`, `api-marketing.ts`), money, pricing, dates, translations, the texts guests say yes to (`guest-words.ts`), which pages an ad tracker may run on (`pages.ts`), what may be kept of a link's words (`link-words.ts`). No Node or browser code. |
| `server/db/` | The database layer (`index.ts`), every table (`schema.ts`), the example data (`seed/`). |
| `server/domain/` | The rules: availability, orders, payments, tickets, the door, the booth link, where a buyer came from (`source.ts`), links, how a shared link looks (`preview.ts`), Fever's sales. |
| `server/routes/` | The API. Each file is a list of routes; `app.ts` puts them together. |
| `server/lib/` | Small helpers: the request layer (`http.ts`), the headers of every page (`headers.ts`) and what stands in its head (`head.ts`), ids and codes, time zones, password hashing. |
| `web/` | One React app with four areas loaded on demand: `store/` (guests), `staff/` (box office and door), `admin/` (back office), `kiosk/`. `ui/` is the shared kit, `lib/` the router, API client and hooks. |
| `scripts/` | `dev.mjs` (server and web app together), `art.mjs` (the pictures), `build-server.mjs`, `build-vercel.mjs`. |
| `tests/` | Tests that run the real API against a database in memory: one file per area, plus `guards.test.ts`, which walks every address the API has and checks who may call it, `running-server.test.ts`, which starts, stops and kills the built server for real, and `update-5.test.ts`, which brings a database of the version before up to date. A test that needs a server of its own starts it with `startServer` (`tests/server-process.ts`), which finds it a port. |

### The database

One interface (`Db` in `server/db/index.ts`), two engines: Postgres over the network when `DATABASE_URL` is set (Neon in production), and an embedded Postgres (PGlite) in `.data/` otherwise, in memory for tests. Both speak the same SQL.

Rules that keep them answering alike, and keep the data safe:

- Write SQL with the `sql` tag: ``sql`select * from orders where id = ${id}` ``. Values become parameters; they are never pasted into the text. `sql.in(list)`, `sql.json(value)`, `sql.rows(rows)` and `sql.join(parts)` cover the rest. `sql.raw` is only for names picked from a fixed list in the code.
- Money is an integer in the currency's smallest unit (3290 = $32.90; 2800 = ¥2,800). Never a decimal.
- Calendar dates and clock times are text (`2027-01-15`, `14:30`) in the venue's own time zone. Exact moments are `timestamptz`.
- Cast what you count or add up: `count(*)::int`, `sum(qty)::int`, and `::float8` for money added up over orders (a year of sales in yen or pesos does not fit an `int`). Never return `bigint`, `numeric` or `date` columns.
- Every table that belongs to a company has `org_id`, and **every query filters by it** (`c.orgId`), also when looking something up by id.
- Anything that must happen together goes in `db.tx(async tx => …)`. When two of them wait for each other Postgres stops one, and it is run again from its start: so nothing in there may touch anything but the database (emails, for one, are only written down in it).
- What counts as a sale is decided in one place: `countedOrders` and `countedTickets` (`server/domain/orders.ts`). Every report uses them, so practice orders are in or out everywhere alike.
- "Where sales came from" and "all shows" add up the same parts, `sourceParts` (`server/domain/sources.ts`), so they agree to the cent. Change what is counted there, not in one of the pages.
- A new column goes at the end of `TABLES` as `alter table … add column if not exists`, and `SCHEMA_VERSION` goes up by one: databases that are already in use are brought up to date by the same text.
- Places are only ever taken with the conditional update in `takePlaces` (`server/domain/orders.ts`). Never read a count and then write it back.
- How many places there are to sell is `capacityOf` (`server/domain/catalog.ts`): the hall's number less the ones Fever sells. `hallOf` is the hall's own. `slots.capacity_override` is always what **we** sell at that time.
- Where an order came from stands in `order_sources` and nowhere else, so that no page, no email and no log can carry it by accident.

### The API

A route is `route(method, path, access, handler, limit?)` (`server/lib/http.ts`). **Every route names who may call it**; there is no default:

- `public`: anyone
- `door`, `box_office`, `manager`, `owner`: signed-in staff with at least that role (door < box office < manager < owner)
- `booth`, `kiosk`: a device with its own key

The handler gets a `Ctx`: `c.db`, `c.orgId`, `c.staff`, `c.device`, `c.now` (use it instead of `new Date()` so tests can set the clock), `c.params`, `c.query(name)` and `c.body(schema)`, which checks the JSON against a zod shape and answers 400 with the wrong fields otherwise. Return a plain object and it is sent as JSON. To refuse, throw `bad(code, message)`, `notFound()`, `conflict(code, message)` or `forbidden()`: the message is shown to the person, so write it in plain words, lowercase, saying what to do next.

Everything staff change is written to the audit log with `audit(db, actorOf(c), 'thing.changed', 'entity', id, detail)`.

A sale or a refund carries a key made up by the screen (`web/lib/once.ts`): sent twice, for example because the answer got lost, it happens once. The store also sends the total it showed; when the price has changed since, the server refuses, keeps no places, and the page shows the new total first.

### The web app

- Use the kit in `web/ui/kit.tsx` (`Button`, `Field`, `TextInput`, `Select`, `Stepper`, `Segmented`, `Sheet`, `Badge`, `Note`, `Qr`, `Icon`, `Loading`, `Failed`, `useToast`) and the classes in `web/ui/base.css` (`.card`, `.row`, `.stack`, `.table`, `.eyebrow`, `.muted` …). Put an area's own styles in a CSS file in its folder, with class names that start with the area's name (`.staff-…`, `.admin-…`, `.kiosk-…`).
- Call the server with `api.get/post/put/patch/del` (`web/lib/api.ts`); load data with `useLoad`, run button presses with `useAction` (`web/lib/hooks.ts`). Both hand back the server's own message for the screen.
- Pages are addresses: `usePath`, `matchPath`, `navigate`, `Link` (`web/lib/router.tsx`).
- Show money with `formatMoney(amount, currency, 'en', country)`, dates with `shared/format.ts`.
- The store and the kiosk speak English and Spanish (`shared/i18n/`); staff screens and the back office are in English.

### Visitors, their answers and the pages trackers may run on

- Two cookies hold what a visitor answered and how they came: `is_ok` and `is_from`. Only the server writes and reads them (`server/domain/source.ts`); no script can, and they are sent to `/api` alone. Put neither into an answer, a page or a log.
- How a visit began is known to the page alone until the server has it (`web/store/arrival.ts`). It hands it over after a yes, tries again when that failed, and every order, gift order and group request made before takes it along (`visit()`), because without it the order of somebody who said yes would claim "straight to us". What may be kept of it is decided on the server and nowhere else (`mayKeepSource`).
- An order's or a ticket's address is as good as the ticket, so no script from outside may ever see one. `shared/pages.ts` names the pages that may let one in. The headers of all others forbid it (`server/lib/headers.ts`, for our own server and for Vercel alike), and while trackers are set up every step between the two kinds is a whole page load (`web/store/arrival.ts`): inside one page a script could read where the visitor goes next.
- What guests say yes or no to is written in `shared/guest-words.ts` and nowhere else. The server keeps each finished text before it is first shown (`keepWords`), and a yes names the text it belongs to. Change the text and there is a new one by itself. Never call `keepWords` inside a transaction: it remembers what it has kept, also when the transaction is undone.
- No guest's email address, name or phone number in the activity log, in the server's log or in an address, and in a counter only as `blurred` writes it (`server/domain/ratelimit.ts`). Links bring some along, because mail tools hang the reader's onto them: ask `holdsAddress` (`shared/link-words.ts`) before anything out of an address is kept or passed on. What staff look for goes in the body of the request and beside the page in the browser's history (`useSearch` and `findIn`, `web/admin/parts/parts.tsx`), and an error is printed with `forLog` (`server/lib/http.ts`), which leaves out what the database was asked.
- An exhibition that is still a draft is a secret, unless it is shown as coming soon. Whatever a guest can ask about one goes through `publicRun`, `showAt` or `guestsMayKnow` (`server/domain/catalog.ts`), so that a hidden one is answered exactly like one that is not there.
- Tickets are only sold for a city that is on sale, is not over and has tickets for guests. The pages ask `can_buy`, and whatever sells to guests or takes a request asks `mustSell` (also there) by itself, because a page can be older than that decision.

### How it should look

The imagine look, the same as the photo booth: near-black, white type, very rounded corners, lowercase copy (the page does the lowercasing: write normal sentences), Poppins. **Red is the one thing to press on a screen and nothing else**: one primary button per view, never red for decoration, errors or selection. What is selected is white. Green, amber and pink only ever appear as small dots and thin borders. Words are plain and short: say what happened and what to do.

Staff screens are used on tablets: nothing to press is smaller than 44 px, and everything works without a mouse or a keyboard.

## What is not built

- **Card payments** and automatic card refunds: see "Before taking real money". The box office writes down cash and card-machine payments; it does not talk to a card machine.
- **Working without a connection.** Every screen needs the server.
- **PDF tickets and wallet passes.** Tickets are web pages with a QR code that print cleanly.
- **Seat maps.** Tickets are for a time or a day, not a seat.
- **More languages.** Guests get English and Spanish; staff screens are in English.
- **Accounts for guests.** An order is opened with the link in its email; "find my tickets" sends the links again to the buyer's address. There is no page either where guests see and delete everything we hold about them; some countries ask for one.
- **Sending newsletters.** The news list is a file for the tool you send them with.
- **Google Tag Manager, and reporting sales to ad companies from the server.** Whoever can edit a tag manager could change the page where guests pay.

## Licences

What the site runs on is under permissive licences: React (MIT), zod (MIT), qrcode (MIT), pg (MIT), PGlite (Apache-2.0), jsQR (Apache-2.0, used only by the door's camera on browsers without a QR reader of their own), `@vercel/functions` (Apache-2.0). The tools it is built with are mostly MIT; TypeScript and sharp are Apache-2.0, and sharp, which makes the pictures, brings libvips along (LGPL-3.0-or-later). None of them is part of the site itself. The font is Poppins (OFL). The exhibition pictures are made from the photo booth's backdrops, which are AI-generated: check that their terms allow commercial use before the store goes live.
