# imagine booth — project state & handoff

_Last updated 2026-12-08. Read this first when resuming. Companion docs: `ROADMAP.md` (features vs pro tools, what to build next), `PLAN.md`, `HARDWARE.md`, `TEST-PLAN.md`, `STAFF-GUIDE.md`, `WEB-DEMO.md`, `PRIVACY.md`, `cloud/README.md`._

## What this is
Green-screen photo software for museums, exhibits and events, themed for **Imagine** (theimagineteam.com: red `#B80021`,
near-black `#181818`, white, all-lowercase copy, very rounded corners, geometric font — Poppins fallback; Axiforma is paid, not bundled).
**Primary use = staff-operated:** an attendant lines a party up in front of a green screen and captures them; the app keys,
composites onto a scene, prints (dye-sub 4x6 etc.) and optionally gives a QR/gallery/email. **Self-serve kiosk** is the optional second mode.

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
| `src/core/` | Pure image logic: `chromaKey` (measures the screen across the frame, brightness-free colour-difference matte, soft-edge unmixing, spill removal that keeps green clothing; green or blue), `stage` garbage matte, GLSL live preview (same thresholds), `composeScene`, `layoutSheet` (300dpi sizes), own QR generator. |
| `src/main/` | Electron main: camera drivers (gphoto2 / digiCamControl / simulated), printing (Electron silent print + `virtual-pdf` fallback, retry queue), JSON store (settings/sessions/library), AI cutout (onnxruntime-node + bundled u2netp), ShareService/ShareQueue (offline-first upload), second-screen window. |
| `src/preload/` | `window.booth` bridge. |
| `src/renderer/staff/` | **Staff console** (lineup, capture, queue/tickets A001…, scene strip, burst-of-3, detail panel, `#/display` guest screen via BroadcastChannel). Keying runs in a Web Worker. |
| `src/renderer/kiosk/` | Self-serve guest flow incl. share step (QR + on-screen-keyboard email). |
| `src/renderer/admin/` | PIN-gated (default PIN `1234`): dashboard, green screen (+stage handles), hardware, scenes, layouts, sharing, settings, test lab. |
| `src/renderer/theme/` | Design system: tokens + shared pieces in `imagine.css`, line icons in `Icon.tsx`, bundled Poppins (OFL) in `fonts/`. Rules: red = the one thing to press (and the wordmark dot), selection = white, status colours = small dots only; a venue `brand.accent` replaces `--im-red` and hover/pressed shades derive from it. |
| `src/renderer/keying/` | `autoKey` decision logic (chroma / ai / hybrid), `autoStage`, matte post-processing, web-demo AI engine (onnxruntime-web). |
| `src/renderer/mockBooth.ts` | In-browser `window.booth` for the public web demo. |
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
- **Web demo:** https://imagine-booth-demo.vercel.app — Vercel project `imagine-booth-demo`, team **Goodsuits** (`goodsuits-team`). The team also owns unrelated projects (`goodsuits`, `goodsuits-dashboard`) — **never touch them.**
- **Installers:** GitHub Actions `build.yml` (tests → Windows x64, mac arm64 on `macos-15`, mac x64 on `macos-15-intel`, Linux AppImage). Unsigned.
  Latest green run on `main` commit `4c3c1f2` (all four builds). Draft release `v0.1.0` exists but its tag/title has a stray trailing period (`v0.1.0.`) — owner to fix in the GitHub UI or delete. **`v0.1.1` not cut yet** (owner runs the workflow, types `v0.1.1` in the release box, no trailing period).

## How to redeploy the web demo
1. `cd src/renderer && npx vite build` → `dist-web/` (delete it afterwards; it's git-ignored).
2. Copy `dist-web/*` into a **fresh folder named `imagine-booth-demo`** with a `vercel.json` (`cleanUrls`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self)`); keep its `.vercel/` link (project `imagine-booth-demo`, team `goodsuits-team`).
3. `npx vercel deploy --prod --yes --scope goodsuits-team`. Login is a device flow the **owner must approve** with the Vercel account that owns the Goodsuits team; run `vercel login` in the **background** (a foreground process dies and the code expires). The Vercel MCP connector can't practically upload a 16 MB bundle.
4. Verify: `/ort/*.wasm` served as `application/wasm`, `/models/u2netp.onnx` 200, run a playwright smoke test.

## Rules learned the hard way
- **Repo is public:** scan for secrets before every push; never commit photos of people (testers' screenshots live only outside the repo); commits are authored as the GitHub noreply identity, not a personal email.
- Claude sessions here **can push branches but not tags, and cannot create/edit releases** (HTTP 403) and `gh` GraphQL is blocked. Releases are made by the owner via the workflow's `release_tag` input.
- Don't dismiss/interrupt while sub-sessions run — an interrupt cancelled four of them once. Ask sub-sessions to write files incrementally; always re-run tests/builds yourself, don't trust reports.
- Verify claims visually (playwright screenshots) — an early misreading assumed testers had no green screen; they did, but the screen didn't fill the camera view.
- macOS runners: the dmg step can fail with `hdiutil … resource busy` (CI kills XProtect + retries); build each mac arch on its own runner (native `sharp`/`onnxruntime` binaries are per-arch).

## Verified vs not verified
**Verified here:** 266 unit/integration tests, the keying benchmark above, typecheck, builds on all 4 platforms, packaged Linux app launched under xvfb with real IPC (session → composite → virtual print), staff capture flow in real Electron, live web demo incl. in-browser AI cutout.
**NOT verified (no hardware / no OS access):** real DSLR tethering, real dye-sub printing, Windows/macOS installers launching, second-screen `#/display` window inside Electron (BroadcastChannel across `file://` windows), cloud Worker on real Cloudflare, real email send, ONNX model speed on real laptops.

## Known gaps / backlog (priority order)
Feature work vs Darkroom / Breeze / LumaBooth / PictureMe is ranked in `ROADMAP.md` (hot folder, lighting profiles, foreground layers, multi-scene, payments, GIF…).
1. **Hardware test pass** by the owner (see `TEST-PLAN.md`); feed results back. Includes checking the new keyer on the venue's own camera files.
2. **DSLR live preview missing** — only webcam/simulated give live lineup. Options: webcam beside the lens, HDMI capture dongle (appears as a webcam), or implement gphoto2 `--capture-preview` (`CameraDriver.liveFrame?` already exists in the contract; unverifiable without a camera).
3. **Grey screen request** (reason not yet known — ask why: spill? green clothing? aesthetics?). The chroma keyer ignores brightness, so grey (zero chroma) would key out any neutral colour. Today grey works only via AI mode (soft hair edges, ~6 s). Proper fix = **clean-plate difference key** (capture empty backdrop, key by difference, refine with AI); moderate effort, needs fixed camera + stable light.
4. No real `session.delete` (retake/delete only hides + marks `test`).
5. ~~Scenes are generated placeholders~~ → **exhibit packs** (`docs/EXHIBITS.md`): per-exhibit backdrops, switchable in admin and the staff console, folder import or drop-in `<userData>/exhibits/<name>/`, auto-trim of crop marks/bleed/margins, landscape photos, `exhibit.json` placement. Banksy pack settings in `docs/exhibits/banksy/` (artwork is NOT in the repo). Next: export a whole pack (images + json) as one zip; per-exhibit frames/branding.
6. Legal review of `PRIVACY.md` / consent wording (COPPA/GDPR; kids at museums); deploy `cloud/` + create a venue key when digital delivery goes live.
7. Code signing (optional, paid): Windows cert / Apple developer account.
8. Polish: action versions (Node 20 deprecation warnings), admin keyed preview doesn't show hybrid/AI result, `electron-builder` icons are a placeholder.
9. Perf target: capture→ready <1.5 s (measured 1.3–1.9 s on a slow VM; re-measure on real laptop).

## Open questions for the owner
- Why a grey screen? (decides clean-plate vs blue screen vs AI-only)
- Results of re-testing the demo with the same testers/setup (leftover wall/ceiling gone? hints shown? AI latency on phones?)
- Build DSLR live view and/or clean-plate mode now, or wait for the hardware test?
