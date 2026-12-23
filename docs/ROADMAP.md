# imagine booth — roadmap to pro green-screen parity

_Written 2026-12-08, together with the keyer rebuild and the UI redesign on branch `redesign-and-pro-key`.
Brought up to date 2026-12-22 after the staff build-out on branch `staff-booth-build-out`.
Companion to `PROJECT-STATE.md` (backlog) and `TEST-PLAN.md` (hardware checks)._

Benchmarks: the event green-screen tools photographers actually use — **Darkroom Booth**, **Breeze (Remote Pro)**,
**LumaBooth / dslrBooth** and **PictureMe**. Their feature lists come from vendor pages (links at the end), so treat
quality claims as marketing. None of them publishes how its keyer handles spill, hair, shadows or uneven light.

## Where we stand

| Feature | Pro tools that have it | imagine booth today |
|---|---|---|
| Green-screen replacement with your own backgrounds | all four | **yes** |
| Keyer that copes with real lighting (falloff, shadows, spill, dark clothes, hair) | claimed, not documented | **yes, as of this branch** (see "Keying" below) |
| Separate settings for flash vs continuous light | Breeze | **yes** — saved green-screen settings ("morning", "evening event"), switched in the booth check |
| Blue (and red) backdrops | Breeze (blue), PictureMe (red) | green + blue; red no |
| AI background removal (no green screen) | Breeze, LumaBooth, PictureMe | **yes** (u2netp on device; "hybrid" mode cleans up chroma leftovers) |
| Live composite on screen while posing | Darkroom, Breeze | **yes** — guests are shown on the scene's floor at their finished size, on the staff screen and the guest screen. Webcam, or the DSLR's own live view (digiCamControl web server, gphoto2); DSLR live view not yet tried on a real camera |
| Guest picks the background | Breeze, LumaBooth | **yes** (kiosk picker; staff scene strip; change after capture) |
| Event / exhibit profiles (switch the whole backdrop set) | Darkroom, Breeze | **yes** — exhibit packs: switch in admin or the staff console, folder import or drop-in folder, zip export/import, auto-trim of crop marks, landscape photos, `exhibit.json` placement (`EXHIBITS.md`). **Comes with photo backdrops for 24 of Imagine's exhibitions and a general set (77 in all)** |
| Burst with keying | Darkroom | **yes** (burst of 3, pick the best) |
| PNG overlays / foreground layers | Breeze, PictureMe | **yes** — whole-sheet frames, and a per-scene layer in front of the guests (`wall.front.png` next to `wall.jpg`) |
| Auto placement/scale by face | PictureMe | **yes, without face recognition** — the cut-out's own outline sets size and position, so every group stands on the scene's floor at a similar size wherever they stood; a soft ground shadow, the scene's light on their edges and a colour match blend them in |
| Transparent PNG export | Breeze | no |
| Print templates (visual editor, many sizes) | Darkroom, Breeze, LumaBooth | fixed layouts (4x6, 2x6 strip, 4-up) with options, plus **designer-made artwork** (a sheet-sized PNG with see-through windows; the photo windows are found automatically); no visual editor |
| Direct dye-sub printing | Darkroom, Breeze, LumaBooth | via the OS driver (DNP/Mitsubishi/HiTi), with printer health in plain words, a test page and a paper counter; untested on real printers |
| Hot folder (any camera app drops JPEGs in) | Breeze (PictureMe is folder-based) | **yes** — untested with real tethering software |
| QR / email / gallery sharing | Darkroom, Breeze, LumaBooth | **built** (QR on print + screen, email, gallery); cloud backend not deployed |
| SMS | Darkroom, Breeze, LumaBooth | skipped on purpose (per-message cost; QR covers it) |
| Surveys / lead capture | Darkroom, Breeze, LumaBooth | email opt-in only |
| GIF / boomerang with keyed background | Darkroom, Breeze, LumaBooth | no |
| Payments / packages | LumaBooth (cashless), Breeze (add-on) | packages and prices at the counter, "sold" on the ticket, end-of-day totals and a spreadsheet; no card reader |
| Staff queue with ticket numbers and a second guest screen | not mentioned on the pages read | **yes** — our edge for museums. Plus a start-of-day booth check, practice mode, plain-words trouble messages that recover by themselves, and an end-of-day summary |

## Keying (done on this branch)

The old keyer used a single colour distance and a fixed threshold. On real lighting it ate into dark clothes and hair,
shaded faces and anything near the screen's colour. The new one:

- **measures the screen across the frame** (a grid fitted to the backdrop, filled in behind the subject), so light
  falloff, a brighter side and cast shadows are keyed by what the screen looks like *there*, not by one global green;
- decides **solid vs background with a brightness-free colour difference**, so shadows on the screen key out while
  dark jackets and black hair stay solid;
- gives **soft edges real partial transparency** (hair, motion blur) and **unmixes** the green out of them, so they
  blend into a new scene without a fringe;
- **removes green spill** from rims, but **keeps green clothing** (a sage jumper is not spill);
- keys **blue screens** too; ~100–150 ms for a 1600–1920 px photo on one CPU core; the live preview shader uses the
  same thresholds.

Measured on 7 real portrait photos with known cut-outs (the public PPM-100 matting set), put onto a camera-realistic
green screen (light falloff, one-sided key light, wrinkles, a cast shadow, green spill, sensor noise, JPEG):

| | old keyer | new keyer |
|---|---|---|
| total cut-out error (SAD, thousands) | 129 | **6.4** |
| subject missing (holes) | 41.7 % | **0.06 %** |
| edge transparency error | 0.35 | **0.05** |
| edge colour error over a blue / cream scene | 20.8 / 52.3 | **4.2 / 8.8** |
| background left behind | 0 % | 0 % |

Still to prove: real camera files from the venue's camera and lights (the hardware test pass).

Known limits: a sheer, evenly see-through fabric (a veil) reads as solid; strong spill can make a rim slightly see-through.

## What to build next (priority order)

Built since this list was first written (2026-12-08): DSLR live view, hot folder input, lighting profiles, per-scene foreground
layers with ground shadow and light wrap, a second scene for the same photo, packages with an end-of-day report, placement by
the cut-out's outline, colour match to the scene, designer-made print artwork, and photo backdrops for Imagine's exhibitions.
None of the camera and printer paths has been tried on real gear yet.

**P0 — needed for real events**
1. **Hardware test pass** (`TEST-PLAN.md`): owner's camera + printer + lights, and a dozen real guests. Everything below assumes it.
   It is also the first real test of DSLR live view, the hot folder and the print path.
2. **The exhibitions' own artwork** where it exists (the five licensed Banksy backdrops, any key art Imagine supplies), dropped in
   beside or in place of the generated backdrops.
3. **Sharing switched on**: deploy `cloud/`, create a venue key, send one real email (needs the owner's Cloudflare and email accounts).

**P1 — sells more, saves staff time**
4. **Card payments** at the counter (today: prices and "sold", money handled elsewhere).
5. **Transparent PNG + original capture export** for retouching or other products.
6. **Visual print-template editor** — drag logo, QR, text, photo boxes; save per event.
7. **Animated GIF / boomerang** with the keyed background, delivered by QR.
8. **Kiosk pose screen at the finished placement** (it shows guests as a mirror today; the review and preview are exact).

**P2 — polish and edge cases**
9. **Better no-green-screen AI**: swap u2netp for a portrait matting model with finer hair (e.g. MODNet; confirm the weights'
   licence is permissive before shipping); keep it on device.
10. **Clean-plate (difference) key** for the grey-screen request: shoot the empty backdrop once, key by difference, refine with AI.
11. **Surveys / lead capture** beyond the email opt-in.
12. **Code signing** for the Windows and Mac installers (paid certificates).

## Sources (vendor pages; read 2026-12)
- Darkroom Booth: https://imagingspectrum.com/products/darkroom-booth-3-software and https://imagingspectrum.com/blogs/blog/not-all-green-screen-software-is-created-equal
- Breeze Remote Pro green screen: https://www.breezesoftware.com/help/remote-pro/r/en/topic/green-screen-shooting
- LumaBooth / dslrBooth: https://dslrbooth.com/green-screen-chroma-keying and https://dslrbooth.com/compare
- PictureMe: https://apps.apple.com/us/app/pictureme/id1072332820?mt=12
- DSLR Booth review (2013, dated): https://www.slrlounge.com/dslr-photobooth-software-review
- Test photos: PPM-100 portrait matting benchmark (photos stay out of this repo).
