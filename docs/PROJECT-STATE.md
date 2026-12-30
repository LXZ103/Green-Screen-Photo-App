# imagine booth — project state & handoff

_Last updated 2026-12-29. Read this first when resuming. Companion docs: `ROADMAP.md` (features vs pro tools, what to build next), `PLAN.md`, `HARDWARE.md`, `TEST-PLAN.md`, `STAFF-GUIDE.md`, `WEB-DEMO.md`, `PRIVACY.md`, `cloud/README.md`, and for the tickets app `ticketing/README.md` and `TICKETS-DECISIONS.md` (what was chosen without asking)._

## What this is
Green-screen photo software for museums, exhibits and events, themed for **Imagine** (theimagineteam.com: red `#B80021`,
near-black `#181818`, white, all-lowercase copy, very rounded corners, geometric font — Poppins fallback; Axiforma is paid, not bundled).
**Primary use = staff-operated:** an attendant lines a party up in front of a green screen and captures them; the app keys,
composites onto a scene, prints (dye-sub 4x6 etc.) and optionally gives a QR/gallery/email. **Self-serve kiosk** is the optional second mode.

## Imagination Station: two apps (since 2026-12-28)
The product is now called **Imagination Station** and holds two apps for exhibitions:
1. **The photo booth** (everything described in this document; the desktop app at the top of the repository).
2. **Tickets** (`ticketing/`, its own package with its own `README.md`): an online store, a box office, a door scanner, a
   self-serve kiosk and a back office, built in one night on 2026-12-27/28. Read `ticketing/README.md` for how it works.

The desktop app opens on a **home screen** with two tiles, photo booth and tickets. "Tickets" opens the venue's tickets site in
its own window (admin → settings: the site's address, the booth's key, and "start on: home screen / photo booth"). In the photo
booth, **K** opens the ticket panel: scan or type a ticket, see the order and the photo packages paid for with it, use one for
the photo on screen (and undo it). A self-serve booth never opens on the home screen.

**What the owner decided for tickets** (answers given on 2026-12-27; treat as requirements):
- Built and styled for Imagine first; every table carries the company's id so other operators can be added later.
- Sold in four places: online store, box office (iPad or tablet in a browser), self-serve kiosk, partner sellers (their ticket
  lists are imported so the tickets scan at the door). Door scanning included.
- Timed entry, day tickets and open tickets: each run picks its own and can mix them.
- **Payment company not chosen yet: everything runs in practice mode** (pretend payments). The payment part must stay swappable.
  Emails are a separate switch: they are kept in the back office until a sending service is set up (`EMAIL_PROVIDER`).
- No offline mode. Walk-up tickets are emailed to the guest's phone.
- Booth link: prepaid photo packages, photos sent to the order's email, photo packages sold at the box office.
- Promo codes, add-ons, group and school bookings, gift vouchers, all themed per exhibition.
- Guests move their own booking until a cut-off; refunds go through staff.
- Any country: each venue has its own currency, tax and language. English and Spanish for guests so far (Spanish is a
  machine translation, not checked by a native speaker). Staff screens are English.
- If time is short, the guest's path on a phone from exhibition page to paid ticket comes first.
- All 24 exhibitions have a themed page with **invented** venues, dates and prices, marked as examples. A show has one page and the
  guest chooses the city on it: Titanic has three example cities, Banksy and Mars two each.

**Where it runs:** a practice copy is online on Vercel (project `imagination-station-tickets`, team Goodsuits) with a Neon
Postgres database (project of the same name, organisation "Luke", free tier). **Its address is unlisted and is deliberately not
written anywhere in this public repository**; the owner has it, and so does the local memory of the Claude sessions that built
it. The project's own guessable address answers "nothing here". The owner password for that copy lives only in the git-ignored
`ticketing/.env.production.local` on the owner's Mac and in the Vercel project's settings. Redeploying is described in
`ticketing/README.md` ("On Vercel with a Postgres database"); always use the `vercel` command line with `--scope goodsuits-team`,
and run the database set-up first when `server/db/schema.ts` changed.

**Verified for tickets (2026-12-28 and 29, on a Mac, in headless Chrome and the real desktop app):** its tests and the type check;
the production build; a whole purchase on a phone-sized screen in English and Spanish (timed, day and open tickets, promo
code, gift voucher bought and spent, group request, finding and moving an order); the box office on a tablet-sized screen (cash
sale with change, voucher sale, lookup, move, part and full refund, day totals); the door with a pretend camera, a handheld
scanner and typed codes, every answer it can give; a kiosk sale in both languages and a kiosk switched off mid-sale; every back
office page at two sizes with nothing pressable under 44 px; the real desktop app against the real server (home screen →
tickets window → ticket lookup → package used → undone); a database from the version before opens in this one with every order in it.
**NOT verified for tickets:** real card payments (none exist), real email sending, a real iPad, phone, kiosk screen, camera or
handheld scanner, printing tickets on paper, Windows, many people buying at once on a hosted database, the once-a-day request on
Vercel, a native speaker's read of the Spanish, legal and tax wording.

**A review of the whole tickets app on 2026-12-29** (money, places, sign-in and devices, emails, going live, the pages guests and
staff see, and these documents) led to well over a hundred repairs. The rules that came with it are marked *(review)* in `TICKETS-DECISIONS.md`.
Database version 4: run the set-up before sending this version to a hosted copy. Two things now stop that build or start on purpose:
no `PUBLIC_URL`, and an owner password under ten characters.

**Marketing, next to Fever (since 2026-12-29).** The owner wants to see which marketing sold which ticket, while Fever goes on selling
too. This part has named links with QR codes for our own pages and for pages at Fever, one report over both sellers, the question
whether a visitor's link may be remembered, "how did you hear about us", a news list, waiting lists for shows that are only coming,
Fever's sales (from a file, or directly once Fever gives access), places that two sellers share, and ad trackers for Google, Meta and
TikTok. `ticketing/README.md` ("Marketing") says how it works, `TICKETS-DECISIONS.md` what was chosen for it. Database version 5: run
the set-up before sending this version to a hosted copy.
**Not switched on yet:** ad trackers (`AD_TRACKERS` is empty, so no page lets a script from outside in, and nobody has typed in an id);
Fever's direct figures (no name and password from Fever yet); and, outside practice mode, news and waiting lists too, until an owner has filled in the
postal address, a support email and the address of a privacy page. Nothing has been sent to or asked from Fever, Google, Meta or TikTok:
everything was built and tried with invented answers.
**Only the company can do this:** fill in those three facts; get one real list of orders out of Fever (without names and emails), because its
columns are not public; ask Fever for its sales figures and whether another desk may sell part of the places; try one link and one real
purchase on a Fever page before anything is printed; have a lawyer read the texts guests say yes to; decide on a paid host before real
guests come (Vercel's free plan is for non-commercial use).

**Verified for the marketing part (2026-12-29, on a Mac, in headless Chrome):** all 1,426 tests of the tickets app and the type check; `scripts/check-trackers.mjs`,
58 of 58 (nothing is kept and no outside script loads before a yes); the same money in four reports over about 2,400 random orders in five
time zones; about 25,500 random steps on places that two sellers share, none sold twice; the same Fever list loaded twice counts once;
19,000 rows load; the update from version 2 and from 4 keeps every old row, also when it is stopped halfway and when three servers start at
once, and it was tried on the hosted Postgres in a transaction that was undone. What five checkers found (71 points) is repaired, apart from
a few small ones, and three reviewers then tried to break the repairs.
**NOT verified for the marketing part:** a real list or an answer from Fever (all rules about lists were tried with invented ones; a list
without ticket codes that is cut by visit day can still replace part of an order), the ad companies' own scripts, a real email service,
Firefox, Safari and real phones, a screen reader, the Spanish by a native speaker, and
the privacy wording by a lawyer.

**One page per show, links that look like the show, all shows (since 2026-12-30).** A show can be in several cities. It has one page
(`/e/<show>`) where the guest chooses the city; only a city that is on sale can be bought, a coming one shows its day and a waiting list. A
link to a show that is sent in a chat brings its picture, name and dates (`server/domain/preview.ts`). `/admin/shows` puts all shows next to
each other. Four example cities are invented to show it: Titanic in Seattle and Boston, Banksy in Paris, Destination Mars in Denver. The
database version stays 5.
**Verified (2026-12-30):** 1,622 tests of the tickets app and 574 of the booth on a Mac; two checkers followed the owner's list of pages
(1 to 52, without the booth) in the running app, a third tried the places where the pieces meet, and what they found is repaired apart from
a few small things; on the hosted Postgres 27 buyers at the same moment wanted two places each where 30 were free, with and without places
that Fever sells: 30 were given out, none twice; link cards were asked for under the names WhatsApp and Messages use.
**NOT verified:** link cards in the real chat apps.
**For the owner to decide:** a named link leads to one city or to the front page, not to a whole show; when our own places are gone, the
page does not send guests on to Fever.

Everything that was chosen without asking the owner is listed in `TICKETS-DECISIONS.md`, for the owner to confirm or change.

**Next for tickets, in order:** choose a payment company and write its adapter; real email; replace the examples with real
venues, dates and prices; legal check of terms, refunds, privacy and tax; a native Spanish check; a trial at one venue on real
devices. "Imagination Station" is a name others use: check trade marks before it goes on anything public.

## Hard requirements from the owner
- **Free or as cheap as possible without hurting quality.** Every dependency permissive (MIT/Apache/BSD/LGPL-as-subprocess). No paid APIs, no per-use fees.
  Rejected: `@imgly/background-removal-node` (AGPL). Fonts: no paid fonts.
- Owner already owns the camera (DSLR/mirrorless) and a dye-sub printer; media cost is known/accepted.
- Digital delivery wanted: QR on print/screen, branded guest gallery page, email (opt-in list), social share buttons. SMS skipped (costs money; QR covers it).
- Only email sending costs money; free tier first (Resend), swappable provider.

## Architecture (Electron + Vite + React + TypeScript)
| Path | What |
|---|---|
| `src/shared/types.ts` | **The contract.** KeyParams (incl. `stage`), VenueSettings (`mode` staff/kiosk, `staff`, `share`), BoothAPI (IPC surface), Session. Change deliberately. |
| `src/core/` | Pure image logic: `chromaKey` (measures the screen across the frame, brightness-free colour-difference matte, soft-edge unmixing, spill removal that keeps green clothing; green or blue; drops stray leftovers that are not part of a person), `stage` garbage matte, GLSL live preview (same thresholds), `compose/fit.ts` (where and how big the guests stand: one rule for the live picture and the finished photo), `composeScene` (ground shadow, light wrap, colour match, foreground layer), `layoutSheet` (300dpi sizes, designer artwork with photo windows), own QR generator. |
| `src/main/` | Electron main: camera drivers (gphoto2 / digiCamControl by web server or command line / photos from a folder / simulated) behind a `CameraManager` that stays connected, reconnects and serves live view; printing (Electron silent print, PDF when no printer is chosen, retry queue, printer health, test page); JSON store (settings/sessions/library, built-in exhibit packs read in place from `resources/exhibits`); AI cutout (onnxruntime-node + bundled u2netp); ShareService/ShareQueue (offline-first upload, and take-down when a photo is deleted); second-screen window. |
| `src/preload/` | `window.booth` bridge. |
| `src/renderer/staff/` | **Staff console** (live picture with the guests already on the scene, capture, queue/tickets A001…, exhibit picker and scene strip, burst-of-3, detail panel with change scene / make another / package / print again / delete, **booth check** (B), **today** (T) with spreadsheet, practice mode, `#/display` guest screen via BroadcastChannel). Keying runs in a Web Worker. `useBoothHealth` turns camera, printer, paper and sharing state into one plain-words status. |
| `src/renderer/kiosk/` | Self-serve guest flow incl. share step (QR + on-screen-keyboard email). |
| `src/renderer/admin/` | PIN-gated (default PIN `1234`): dashboard, green screen (+stage handles, lighting setups), hardware, scenes, layouts, sharing, settings, test lab. Pages with a save bar keep a draft and save only what changed (hardware choices are saved at once); `helpers.ts` holds the logic (unit-tested in `tests/admin/`), `preview.ts` draws the real print for the layouts page. |
| `src/renderer/theme/` | Design system: tokens + shared pieces in `imagine.css`, line icons in `Icon.tsx`, bundled Poppins (OFL) in `fonts/`. Rules: red = the one thing to press (and the wordmark dot), selection = white, status colours = small dots only; a venue `brand.accent` replaces `--im-red` and hover/pressed shades derive from it. |
| `src/renderer/keying/` | `autoKey` decision logic (chroma / ai / hybrid), `autoStage`, matte post-processing, web-demo AI engine (onnxruntime-web). |
| `src/renderer/mockBooth.ts` | In-browser `window.booth` for the public web demo; loads the same built-in exhibits (see `WEB-DEMO.md`). |
| `src/shared/` | `types.ts` (the contract), `exhibits.ts` (pack rules shared by desktop and web demo), `friendly.ts` (errors and printer state in plain words), `lighting.ts` (comparing and switching saved green-screen setups), `report.ts` (day totals, spreadsheet). |
| `resources/exhibits/` | The photo backdrops that ship with the app: 24 exhibitions + General, 77 pictures (`EXHIBITS.md`). AI-generated; ~47 MB. |
| `cloud/` | Cloudflare Worker (R2+D1) gallery/email/opt-ins backend + node dev server; free-tier friendly; **never deployed yet**. |

**Keying decision (auto mode):** every photo first finds its own screen colour (`detectScreen`: green or blue, votes on the frame
border, then takes the median screen pixel), so no calibration is needed and a dull/dim/warm-lit screen still keys. Green backdrop present →
green key, then the **ai safety net** (`aiAssist`, one u2netp run per photo, time-boxed; ~0.3 s desktop): the key stays in charge of every
edge and the ai only ADDS back what the key wrongly removed (clothing in a screen-like colour, a head reaching past the stage trim); it never
removes anything, and a real gap that shows the screen stays see-through. Edges not green → `autoStage` trims (never the bottom edge).
Leftover clutter touching the frame edge → **hybrid** = those leftover blobs only × dilated AI alpha (the person is never multiplied, so a
jacket the ai misses can't be erased; a big blob on the bottom edge is cleared only when the ai says all of it is background, so a second
person stays). No green, or ~everything keyed away → **AI** (≈5–6 s web demo). AI engine: desktop = main-process
onnxruntime-node; web demo = onnxruntime-web in a worker (16 MB lazy download, web build only — must stay out of the installers).

**Key quality, measured** (synthetic ground-truth benchmark: 22 real people cut from photos × 16 lighting/screen conditions, scored per pixel;
harness kept outside the repo because it uses photos of people). Mean share of the person wrongly removed: even light 0.24%, warm light 0.2%,
camera sees the wall 0.25%, dim 0.32%, dull/faded screen 0.67%, shadows 0.42%, hot spot 0.2%, sensor noise 0.27%, heavy spill 0.34%, motion
blur 0.09%, teal or olive-tinted screens 0.19–0.29%, blue screen 3.4%, lime clothing 4.0%, hi-vis vest 2.9%. Background left behind ≈0 in
every condition. Edge fringe 0.03–0.07 (0.13–0.4 on tinted screens). Before this round: warm light worst-case 17%, wall 1.8%, dull and blue
screens failed completely, lime clothing 20.6%.
**Known limits (physics, not bugs):** clothing that is the screen's own colour (a green-screen-green top; blue jeans/navy on a BLUE screen) —
the ai brings it back only where it differs from the screen in hue; a top in exactly the screen's hue, only darker, looks like a shadow on the
screen and stays keyed. A lime item the ai also misses stays a hole. Fix at the venue: guests avoid screen-coloured clothes (sign), or switch
the screen colour (green ↔ blue) for that exhibit.

## Live deployments / accounts
- **Repo:** https://github.com/LXZ103/Green-Screen-Photo-App (public). Default branch `main`. Branches `staff-mode`, `ai-cutout-stage` are already merged (safe to delete).
  PR 1 (keyer rebuild and redesign) and PR 2 (staff build-out, exhibit backdrops) are merged. PR 3 (`update-dependencies`:
  Electron 45, vite 7, vitest 5, sharp 0.35) is open. Branch `imagination-station` sits on top of it: the home screen, the
  booth's ticket link and all of `ticketing/`. Nothing after PR 2 is merged; the owner reviews and merges.
- **Checks:** `.github/workflows/checks.yml` runs the type check and tests of both apps (and the tickets build) on every pull
  request and on pushes to `main`.
- **Sent to Imagine:** on 2026-12-10 the Windows installer built from `redesign-and-pro-key` and a field-test setup guide went to
  Imagine's operations lead. Their plan: test with the artists' five backdrops, then go to site with camera and printers.
- **Web demo:** https://imagine-booth-demo.vercel.app — Vercel project `imagine-booth-demo`, team **Goodsuits** (`goodsuits-team`). The team also owns unrelated projects (`goodsuits`, `goodsuits-dashboard`) — **never touch them.**
- **Installers:** GitHub Actions `build.yml` (tests → Windows x64, mac arm64 on `macos-15`, mac x64 on `macos-15-intel`, Linux AppImage). Unsigned.
  Latest green run on `main` commit `4c3c1f2` (all four builds). Draft release `v0.1.0` exists but its tag/title has a stray trailing period (`v0.1.0.`) — owner to fix in the GitHub UI or delete. **`v0.1.1` not cut yet** (owner runs the workflow, types `v0.1.1` in the release box, no trailing period).

## How to redeploy the web demo
1. `cd src/renderer && npx vite build` → `dist-web/` (delete it afterwards; it's git-ignored). About 40 MB now: it carries the exhibit backdrops.
2. Copy `dist-web/*` into a **fresh folder named `imagine-booth-demo`** with a `vercel.json` (`cleanUrls`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self)`); keep its `.vercel/` link (project `imagine-booth-demo`, team `goodsuits-team`).
3. `npx vercel deploy --prod --yes --scope goodsuits-team`. Login is a device flow the **owner must approve** with the Vercel account that owns the Goodsuits team; run `vercel login` in the **background** (a foreground process dies and the code expires). The Vercel MCP connector can't practically upload a 16 MB bundle.
4. Verify: `/ort/*.wasm` served as `application/wasm`, `/models/u2netp.onnx` 200, `/exhibits/index.json` 200, run a smoke test.
   The live demo still shows the old drawn scenes until it is redeployed.

## Rules learned the hard way
- **Repo is public:** scan for secrets before every push; never commit photos of people (testers' screenshots live only outside the repo); commits are authored as the GitHub noreply identity, not a personal email.
- Claude sessions here **can push branches but not tags, and cannot create/edit releases** (HTTP 403) and `gh` GraphQL is blocked. Releases are made by the owner via the workflow's `release_tag` input.
- Don't dismiss/interrupt while sub-sessions run — an interrupt cancelled four of them once. Ask sub-sessions to write files incrementally; always re-run tests/builds yourself, don't trust reports.
- Verify claims visually (playwright screenshots) — an early misreading assumed testers had no green screen; they did, but the screen didn't fill the camera view.
- macOS runners: the dmg step can fail with `hdiutil … resource busy` (CI kills XProtect + retries); build each mac arch on its own runner (native `sharp`/`onnxruntime` binaries are per-arch).

## Verified vs not verified
**Verified here (2026-12-22, on a Mac):** 434 unit/integration tests, typecheck, `electron-vite build`; the staff flow in real
Electron with a fake webcam (capture → cut-out → scene → sheet → print saved as PDF → queue), at 1024, 1366 and 1920 px wide;
trouble cases (camera unplugged, printer missing, paper low); the guest screen in a second window; the self-serve flow start to
finish; a data folder written by the previous version opened by this one (nothing lost, new backdrops added); the web demo build
in a browser; an unpacked macOS build started from its own resources (exhibits and AI model load from inside the app).
The admin pages, all eight at 1366 and 1024 px wide with nothing cut off, and by clicking through in the real app: exhibit on the
booth, a backdrop off and on, a built-in exhibit and a venue's own folder removed and brought back, a new exhibit with pictures
added by hand and placed with the keyboard, a print layout switched, green-screen values saved (incl. "no green screen"), the
booth test in the test lab, a test page saved as PDF, a package added and sold on the staff screen, the PIN changed (old one
refused), unsaved-changes questions. Not clicked, because they open a system file window: saving and loading a zip or a
settings file, choosing the photo folder, uploading a logo or layout artwork (their logic is covered by unit tests).
**NOT verified (no hardware / no accounts):** real DSLR tethering and live view (digiCamControl, gphoto2, hot folder with real
tethering software), real dye-sub printing, the Windows installer of this branch, the guest screen on a physical second screen,
cloud Worker on real Cloudflare, real email send, ONNX model speed on real laptops.

## Known gaps / backlog (priority order)
What to build next is ranked in `ROADMAP.md`.
1. **Hardware test pass** by the owner or Imagine (see `TEST-PLAN.md`); feed results back. It is the first real test of DSLR live
   view, the hot folder and the print path, and of the keyer on the venue's own camera files.
2. **Merge.** PR 1 is still a draft; `staff-booth-build-out` sits on top of it. Decide, merge, cut `v0.1.1` (owner runs the workflow).
3. **Backdrops are AI-generated** (`resources/exhibits`). Confirm the generator's plan allows commercial use before prints are sold;
   swap in the exhibitions' own artwork where it exists. The licensed Banksy artwork stays out of this public repository.
4. **Grey screen request** (reason not yet known — ask why: spill? green clothing? aesthetics?). The chroma keyer ignores brightness,
   so grey (zero chroma) would key out any neutral colour. Today grey works only via AI mode (soft hair edges, ~6 s). Proper fix =
   **clean-plate difference key** (capture empty backdrop, key by difference, refine with AI); needs fixed camera + stable light.
5. Legal review of `PRIVACY.md` / consent wording (COPPA/GDPR; kids at museums); deploy `cloud/` + create a venue key when digital
   delivery goes live.
6. Code signing (optional, paid): Windows cert / Apple developer account.
7. Polish: the self-serve pose screen shows guests as a mirror, not at the finished placement; `electron-builder` icons are a
   placeholder; Windows drivers may ignore a custom paper size (set 4x6 borderless as the driver default, `HARDWARE.md`).
8. Perf target: capture→ready <1.5 s (re-measure on a real laptop).

## Open questions for the owner
- Why a grey screen? (decides clean-plate vs blue screen vs AI-only)
- Results of re-testing the demo with the same testers/setup (leftover wall/ceiling gone? hints shown? AI latency on phones?)
- Does the plan the backdrops were generated under allow commercial use (prints sold at venues)?
- Should ~47 MB of backdrop pictures live in this public repository, or in Git LFS / a release asset?
- Has Imagine replied about the 2026-12-10 installer and their site test?
