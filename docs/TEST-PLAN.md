# What you need to test this

## Shopping list
- **Green screen:** chroma-green fabric/paper ~6x8ft, wrinkle-free (muslin or pop-up). Matte, not shiny.
- **Lighting:** 2 soft lights on the screen (even, no shadows) + 1 key light on the subject, ~6ft from screen to subject (reduces green spill).
- **Camera:** your DSLR/mirrorless + USB cable (data, not charge-only), AC dummy battery recommended, set to Manual, JPEG, fixed WB, fixed focus.
  Canon/Nikon/Sony supported by gphoto2 (mac/linux). On Windows install digiCamControl.
- **Printer:** DNP DS620/DS-RX1HS, Mitsubishi CP-D70, or HiTi — install the vendor driver, load 4x6 media, print the vendor test page first.
- **Computer:** Win10/11 or macOS, 16GB RAM, USB 3 ports. Touchscreen optional (mouse works).
- Optional: stand/tripod, 24" touchscreen monitor.

## Before the first hardware test (do these first)
1. **Screen setup decides 90% of the key.** Light the screen evenly (2 soft lights, no hot spot), subject 6 ft+ in front, screen fills the
   camera view at the sides and top. The app copes with dim, dull, warm-lit and partly-visible screens, but even light is still best.
2. **Clothing sign:** "please avoid green tops" (or blue, if the exhibit uses a blue screen). The ai safety net rescues most green clothing,
   but a top in the screen's exact colour can't be told from the screen by any keyer.
3. **Camera:** Manual exposure, fixed white balance, JPEG. Landscape 6000×4000 is keyed at 1600 px long side then upscaled onto the backdrop
   (fine for 4x6 prints; tell us if large-format prints look soft).
4. **DSLR live preview is not built yet:** the staff lineup view needs a webcam (or an HDMI capture dongle from the camera) beside the
   DSLR. Capture itself goes through the DSLR.
5. Key mode stays on **auto** (Admin → Green screen). Auto = green key + ai safety net + clutter clean-up + ai fallback with no screen.

## Test levels
1. **No hardware (now):** `npm test` (keying/compose/layout unit tests), `npm run dev` with Simulated camera + PDF virtual printer.
2. **Webcam + green sheet:** calibrate in Admin → Green screen. Check edges on hair, glasses, green clothing.
3. **DSLR:** Admin → Hardware → Test capture. Time capture→preview (target < 3 s).
4. **Printer:** Admin → Hardware → Test print. Verify size, borders, color, no crop. 4x6 = 1200x1800.
5. **Soak:** 100 sessions back-to-back, unplug camera/printer mid-session, out-of-paper, power-cycle. App must recover and never lose a session.
6. **Pilot:** one real exhibit day with staff observer.

## Acceptance checklist
- [ ] Guest completes flow untouched in < 60 s
- [ ] Idle timeout returns to start, no previous guest's photo visible
- [ ] Key quality OK on 5 varied people (hair, glasses, dark skin, white shirt, green-ish shirt)
- [ ] Green clothing: a dark green top, a lime lanyard/vest, a sage shirt — the photo comes out whole and the staff detail panel says
      "kept clothing that matched the screen" when the safety net helped
- [ ] Head or raised hand above the top of the screen (stage trim on): it is kept, the wall beside it is not
- [ ] A child alone, full length (small in the frame): green key used (no "cutting you out…"), clean edges
- [ ] Blue screen (if available): keys with no calibration; navy/denim clothing is the known weak spot
- [ ] Capture → ready time with the safety net on (target < 3 s on the venue laptop; the ai step is time-boxed and skipped if slow)
- [ ] DSLR capture works after USB replug
- [ ] Print matches preview, correct size, copy limit enforced
- [ ] Works offline (wifi off)
- [ ] Admin PIN blocks guests; settings persist across restart
- [ ] Stats count matches actual prints

### No green screen / ai cutout (key mode `auto`)
- [ ] Stand in a normal room with NO green screen: live view shows the plain camera plus "no green screen detected — we'll cut you out with ai after the photo"; after the photo the review says "cutting you out…" then "cut out with ai", and the guest is cleanly separated (hair, glasses, shoulders)
- [ ] Two people side by side (selfie distance) and a phone-portrait frame are both cut out without holes in dark clothes
- [ ] Real green screen that fills the frame: green key + a silent ai check (staff queue never shows "cutting you out…"); capture -> ready stays under 3 s
- [ ] Camera sees past the screen (wall in a corner, ceiling band, dark box): live view says "your green screen doesn't fill the picture on the top/left…"; the finished picture has no rectangular leftovers (stage trim and/or ai garbage matte); admin *detect stage* + drag handles keep the margins after restart
- [ ] Rename `resources/models/u2netp.onnx` temporarily: photos still finish (green key fallback) and the review/queue says the ai was unavailable
- [ ] Web demo (phone, no green screen): first cutout shows "getting ready (first time only)…", later ones are faster, and the demo works offline after the first load
- [ ] Demo badge never covers retake / buttons at 390x844 and 1080x1920 (kiosk) or 1024x768 / 1440x900 (staff)
