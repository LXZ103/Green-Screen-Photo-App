# imagine booth — roadmap to pro green-screen parity

_Written 2026-12-08, together with the keyer rebuild and the UI redesign on branch `redesign-and-pro-key`.
Companion to `PROJECT-STATE.md` (backlog) and `TEST-PLAN.md` (hardware checks)._

Benchmarks: the event green-screen tools photographers actually use — **Darkroom Booth**, **Breeze (Remote Pro)**,
**LumaBooth / dslrBooth** and **PictureMe**. Their feature lists come from vendor pages (links at the end), so treat
quality claims as marketing. None of them publishes how its keyer handles spill, hair, shadows or uneven light.

## Where we stand

| Feature | Pro tools that have it | imagine booth today |
|---|---|---|
| Green-screen replacement with your own backgrounds | all four | **yes** |
| Keyer that copes with real lighting (falloff, shadows, spill, dark clothes, hair) | claimed, not documented | **yes, as of this branch** (see "Keying" below) |
| Separate settings for flash vs continuous light | Breeze | no: one calibration |
| Blue (and red) backdrops | Breeze (blue), PictureMe (red) | green + blue; red no |
| AI background removal (no green screen) | Breeze, LumaBooth, PictureMe | **yes** (u2netp on device; "hybrid" mode cleans up chroma leftovers) |
| Live composite on screen while posing | Darkroom, Breeze | webcam only; **no DSLR live view** |
| Guest picks the background | Breeze, LumaBooth | **yes** (kiosk picker; staff scene strip; change after capture) |
| Event / exhibit profiles (switch the whole backdrop set) | Darkroom, Breeze | **yes** — exhibit packs: switch in admin or the staff console, folder import or drop-in folder, auto-trim of crop marks, landscape photos, `exhibit.json` placement (`EXHIBITS.md`) |
| Burst with keying | Darkroom | **yes** (burst of 3, pick the best) |
| PNG overlays / foreground layers | Breeze, PictureMe | whole-sheet frames only; **no per-scene foreground** |
| Auto placement/scale by face | PictureMe | manual per scene (feet position + size) |
| Transparent PNG export | Breeze | no |
| Print templates (visual editor, many sizes) | Darkroom, Breeze, LumaBooth | fixed layouts (4x6, 2x6 strip, 4-up) with options; no editor |
| Direct dye-sub printing | Darkroom, Breeze, LumaBooth | via the OS driver (DNP/Mitsubishi/HiTi); untested on real printers |
| Hot folder (any camera app drops JPEGs in) | Breeze (PictureMe is folder-based) | no |
| QR / email / gallery sharing | Darkroom, Breeze, LumaBooth | **built** (QR on print + screen, email, gallery); cloud backend not deployed |
| SMS | Darkroom, Breeze, LumaBooth | skipped on purpose (per-message cost; QR covers it) |
| Surveys / lead capture | Darkroom, Breeze, LumaBooth | email opt-in only |
| GIF / boomerang with keyed background | Darkroom, Breeze, LumaBooth | no |
| Payments / packages | LumaBooth (cashless), Breeze (add-on) | no |
| Staff queue with ticket numbers and a second guest screen | not mentioned on the pages read | **yes** — our edge for museums |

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

**P0 — needed for real events**
1. **Hardware test pass** (`TEST-PLAN.md`): owner's camera + printer + lights, and a dozen real guests. Everything below assumes it.
2. **DSLR live view.** The pro tools show the composite while people pose. Cheapest: an HDMI capture dongle (it appears as a webcam,
   so the existing webcam preview can show it while the DSLR still takes the photo; needs a small "preview source" setting). Native: gphoto2 `--capture-movie`/preview frames and digiCamControl live view behind
   `CameraDriver.liveFrame` (already in the contract).
3. **Hot folder input.** Watch a folder and treat each new JPEG as a capture. Lets any tethering app (EOS Utility, digiCamControl,
   Lightroom) or a photographer's own workflow feed the booth; the most robust DSLR path on Windows.
4. **Lighting profiles.** Save the calibration per setup (flash / continuous / venue A / venue B) and switch in one tap.
5. **Per-scene foreground layers + contact shadow + light wrap.** A dinosaur claw or a railing *in front of* the guest, a soft
   shadow under the feet and the scene's light bleeding onto the edges are what make a composite look real instead of pasted.

**P1 — sells more, saves staff time**
6. **One capture, several scenes** — guest picks two or three worlds, prints or buys each.
7. **Packages and payments at the counter** — price list, "paid" on the ticket, end-of-day sales report. (Card readers later.)
8. **Transparent PNG + original capture export** for retouching or other products.
9. **Visual print-template editor** — drag logo, QR, text, photo boxes; save per event.
10. **Animated GIF / boomerang** with the keyed background, delivered by QR.

**P2 — polish and edge cases**
11. **Better no-green-screen AI**: swap u2netp for a portrait matting model with finer hair (e.g. MODNet; confirm the weights'
   licence is permissive before shipping); keep it on device.
12. **Face-aware placement**: scale and place each guest consistently (kids vs adults) using a face box.
13. **Colour-match the subject to the scene** (white balance / grade toward the background).
14. **Clean-plate (difference) key** for the grey-screen request: shoot the empty backdrop once, key by difference, refine with AI.
15. **Surveys / lead capture** beyond the email opt-in.

## Sources (vendor pages; read 2026-12)
- Darkroom Booth: https://imagingspectrum.com/products/darkroom-booth-3-software and https://imagingspectrum.com/blogs/blog/not-all-green-screen-software-is-created-equal
- Breeze Remote Pro green screen: https://www.breezesoftware.com/help/remote-pro/r/en/topic/green-screen-shooting
- LumaBooth / dslrBooth: https://dslrbooth.com/green-screen-chroma-keying and https://dslrbooth.com/compare
- PictureMe: https://apps.apple.com/us/app/pictureme/id1072332820?mt=12
- DSLR Booth review (2013, dated): https://www.slrlounge.com/dslr-photobooth-software-review
- Test photos: PPM-100 portrait matting benchmark (photos stay out of this repo).
