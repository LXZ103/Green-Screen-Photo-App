# What you need to test this

## Shopping list
- **Green screen:** chroma-green fabric/paper ~6x8ft, wrinkle-free (muslin or pop-up). Matte, not shiny.
- **Lighting:** 2 soft lights on the screen (even, no shadows) + 1 key light on the subject, ~6ft from screen to subject (reduces green spill).
- **Camera:** your DSLR/mirrorless + USB cable (data, not charge-only), AC dummy battery recommended, set to Manual, JPEG, fixed WB, fixed focus.
  Canon/Nikon/Sony supported by gphoto2 (mac/linux). On Windows install digiCamControl and switch on its web server
  (*settings → webserver → enable* and *allow interaction*), or let the maker's own software save photos into a folder (`HARDWARE.md`).
- **A USB webcam** (or an HDMI capture dongle from the camera) as a fallback for the live picture, in case the camera gives none.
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
4. **DSLR live picture: built, never tried on a real camera.** With digiCamControl's web server on (Windows) or gphoto2 (mac/linux)
   the staff screen shows the camera's own live view. If your body gives none, plug in a webcam beside it and choose it in the
   booth check as *webcam for the live picture*. The photo itself always comes from the DSLR. Tell us which of the two you got.
5. *How people are cut out* stays on **automatic** (admin → green screen). Automatic = green key + ai safety net + clutter clean-up + ai fallback with no screen.

## Test levels
1. **No hardware (now):** `npm test`, `npm run dev` with the simulated camera and no printer (prints are saved as PDF).
2. **Webcam + green sheet:** open the **booth check** (press **B**) and go down the list: green screen, then *take a test photo*.
   Check edges on hair, glasses, green clothing. Try **practice** mode: no ticket numbers, no paper.
3. **DSLR:** choose it in the booth check, then *take a test photo*. Time capture→ready (target < 3 s). Note whether the live picture
   comes from the camera or needs the webcam. Leave the booth alone for ten minutes: the camera rests; the first press of capture
   must wake it and the second must take the photo.
4. **Printer:** choose it in the booth check, then *print a test page*. Verify size, even borders, colour, nothing cut off
   (4x6 = 1200x1800). Switch on the paper counter and check the warning near the end of a roll.
5. **Soak:** 100 groups back-to-back; unplug the camera and the printer mid-line; run out of paper; power-cycle. The staff screen must
   say what is wrong in plain words, recover by itself when the device is back, and never lose a photo.
6. **Pilot:** one real exhibit day with a staff observer. At closing, press **T** and save the day as a spreadsheet.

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
- [ ] DSLR capture works after USB replug, without restarting the app
- [ ] The camera's own live picture shows on the staff screen (or the webcam fallback does), and the guests stand on the scene's
      floor at a believable size wherever they stood (two steps back, close up, off-centre, feet cut off by the camera)
- [ ] Every exhibit in the picker shows its backdrops; one photo from at least Titanic and Banksy looks right in print
- [ ] An already-used booth, after updating: its own exhibits, backdrops, settings and today's photos are all still there
- [ ] Guest screen on a real second screen: countdown, "got it!", the finished photo and the ticket number; nothing private
- [ ] Deleting a shared photo at the booth takes it off the internet (open its link afterwards: gone), also with wifi off at the
      moment of deleting (it goes once wifi is back)
- [ ] Print matches preview, correct size, copy limit enforced
- [ ] Works offline (wifi off)
- [ ] Admin PIN blocks guests; settings persist across restart
- [ ] Stats count matches actual prints

### Admin (the person who sets the booth up)
- [ ] **test lab → run the booth test**: all six steps finish, no paper is used, and the test photo is gone afterwards
- [ ] **hardware → print a test page…** on the real printer: it asks first, one sheet comes out, borders and colours are whole,
      and the paper counter goes down by one
- [ ] **hardware**: with the real printer chosen, the printer line tells the truth in each state (ready, printing, lid open or
      out of paper, switched off). If it says "this computer does not say how it is doing", write down the printer and driver.
      On Windows give it about fifteen seconds after each change: the state is asked from Windows every ten seconds
      (see HARDWARE.md, *Printers*). This has never run against a real printer on Windows, so check every state, and that
      **print anyway** still prints when the line wrongly says the printer is off
- [ ] **green screen**: save two lighting setups (one with a fixed part of the picture, one without); switch between them in the
      booth check under *lighting*, and the picker shows the one in use each time
- [ ] **scenes**: make an exhibit with your own pictures (*new exhibit*, *add pictures…*), move where guests stand, put it on the
      booth and take a photo; remove a backdrop that came with the app and bring it back under *removed scenes*
- [ ] **scenes → save as a zip…** on one booth and **add from a zip…** on another: same pictures, names and placement
- [ ] **settings**: add something to sell and see its button on the staff screen; change the PIN (the old one must stop working);
      save the settings file and load it on a second booth (the PIN, the sharing key, camera and printer stay as they were there)

### No green screen / ai cutout (key mode `auto`)
- [ ] Stand in a normal room with NO green screen: live view shows the plain camera plus "no green screen detected — we'll cut you out with ai after the photo"; after the photo the review says "cutting you out…" then "cut out with ai", and the guest is cleanly separated (hair, glasses, shoulders)
- [ ] Two people side by side (selfie distance) and a phone-portrait frame are both cut out without holes in dark clothes
- [ ] Real green screen that fills the frame: green key + a silent ai check (staff queue never shows "cutting you out…"); capture -> ready stays under 3 s
- [ ] Camera sees past the screen (wall in a corner, ceiling band, dark box): live view says "your green screen doesn't fill the picture on the top/left…"; the finished picture has no rectangular leftovers (stage trim and/or ai garbage matte); admin *detect stage* + drag handles keep the margins after restart
- [ ] Rename `resources/models/u2netp.onnx` temporarily: photos still finish (green key fallback) and the review/queue says the ai was unavailable
- [ ] Web demo (phone, no green screen): first cutout shows "getting ready (first time only)…", later ones are faster, and the demo works offline after the first load
- [ ] Demo badge never covers retake / buttons at 390x844 and 1080x1920 (kiosk) or 1024x768 / 1440x900 (staff)
