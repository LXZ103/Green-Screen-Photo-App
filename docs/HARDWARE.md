# imagine booth — hardware & install notes

## Cameras
Four ways to shoot, all behind the same screens. Choose one in the **booth check** (press **B** in staff mode) or in admin.
| Camera | How | Live picture for lining people up |
|---|---|---|
| Webcam | the window opens it itself | the webcam |
| DSLR / mirrorless (windows) | digiCamControl | the camera's own live view, when digiCamControl's web server is on; otherwise a webcam beside it |
| DSLR / mirrorless (mac, linux) | `gphoto2` command line tool | the camera's own live view, when the body supports it; otherwise a webcam beside it |
| Any camera, through a folder | the maker's own software (EOS Utility, NX Tether, Imaging Edge...) saves each photo into a folder and the booth picks it up | a webcam beside it |
| Simulated | built in | a drawn person on green; for demos and tests |

- The booth keeps the chosen camera connected all day. It notices when the camera is switched off, unplugged or asleep, says so in
  plain words on the staff screen, and picks the camera up again by itself. Nothing already taken is lost.
- A camera that gives its own live view gets warm. After ten minutes with nobody at the booth it is put to rest; the first press of
  capture wakes it, the second takes the photo.
- **Through a folder** works with every camera and needs no driver. Set the maker's software to save **JPEG** (or RAW + JPEG) into one
  folder and choose that folder in the booth check. The capture button runs the countdown and then waits for the photo, so someone
  presses the camera's shutter (or the maker's software fires it); a photo taken with the camera's own button is picked up as well.
  The original files are only read, never moved or deleted. If only RAW files arrive the booth says so.
- Not yet tried on a real camera: tethering and live view were written against the tools' documentation and source and tested with
  stand-ins. Check them with your body before an event (see `TEST-PLAN.md`).

### gphoto2
- **macOS:** `brew install gphoto2`. macOS grabs cameras for Photos/PTPCamera; kill it first: `killall PTPCamera` (or `pkill -f "Image Capture"`). Re-run if the camera "disappears".
- **Debian/Ubuntu:** `sudo apt install gphoto2`. Add your user to the `plugdev` group, or install udev rules (`libgphoto2-6` ships them). Unplug/replug after.
- **Fedora:** `sudo dnf install gphoto2`. **Arch:** `sudo pacman -S gphoto2`.
- **Windows:** not supported by us; use digiCamControl.
- Verify: `gphoto2 --auto-detect` lists your body; `gphoto2 --capture-image-and-download` writes a JPEG.
- Camera settings: set the body to **PTP / "PC connection"** mode (not mass storage), **JPEG (Large, Fine)**, manual exposure + manual white balance (green screen needs constant light), auto-power-off **off**, lens AF on or manual-focused. Fully charged battery or a dummy-battery AC adapter.
- Override binary location with env `GPHOTO2_PATH`.
- The app runs `gphoto2 [--port usb:001,004] --capture-image-and-download --stdout` and reads the JPEG from stdout. 3 attempts with backoff; on repeated failure the CameraManager disconnects/reconnects once.
- Live view: `gphoto2 --stdout --capture-movie` (a stream of JPEG frames). Bodies without live view over USB fall back to a webcam.

### digiCamControl (Windows)
Install from https://digicamcontrol.com (default path `C:\Program Files (x86)\digiCamControl\`). The booth can drive it two ways and
uses the first whenever it answers:
1. **Its web server, with the program open (recommended): photos and a live picture.** In digiCamControl open *settings → webserver*,
   tick *enable* and *allow interaction*, keep the port at 5513, and leave the program running (minimised is fine). The booth
   talks to `http://127.0.0.1:5513` on this computer only.
2. **`CameraControlCmd.exe`, with the program closed: photos, no live picture.** `CameraControlCmd.exe /filename <tmp.jpg> /capture`.
   Use a webcam beside the camera for lining people up.
- Custom install dir: env `DIGICAMCONTROL_PATH` = full path to `CameraControlCmd.exe`.
- Open the digiCamControl window once to confirm your model is supported and that it shows live view.
- Canon bodies: if EOS Utility is installed, quit it (it also holds the camera), unless you use *through a folder* above.

## Printers
Dye-sub printers install as normal OS printers; the app prints silently through Electron at exact paper size (`@page` margin 0, 300 dpi: 4x6 = 1200x1800).
- **DNP (DS-RX1HS, DS620, DS820, QW410):** install the DNP driver. In *Printing Preferences* set the paper to the size you print most (4x6 / 5x7 / 6x8) and **disable "Print with borders / Fit to page"; set Quality to Fine; Matte/Glossy as desired**. The 2x6 strip is normally printed as a 4x6 sheet cut in half by the printer's "2-inch cut" option: select that media (`PC 4x6 (2 inch cut)`) when you use the `strip-2x6` layout.
- **Mitsubishi (CP-D70DW, CP-D80DW, CP-M1):** install the Mitsubishi driver; media: 4x6 / 5x7 / 6x8; set *Sharpness* to Standard, *Overcoat* matte or glossy.
- **HiTi (P525L, P510):** install the HiTi driver; set the same media size and remove any margins.
- Choose the printer in the **booth check** (press **B** in staff mode) or in admin. With no printer chosen, prints are saved as PNG + PDF
  files in `<userData>/prints/` and the staff screen says so. A printer that is off, unplugged or asking for attention is reported in
  plain words; the photo is kept and **print again** sends it once the printer is back.
  **On Windows** the app asks Windows itself how the printer is doing, about every ten seconds (one hidden PowerShell question; nothing
  is installed, and no window shows). Electron stopped passing the state on in version 36. If the PC does not allow that question, the
  printer line reads *…is chosen, but this computer does not say how it is doing. print a test page to be sure.* and a printer that is
  off or out of paper is not announced: when a print does not come out, look at the printer itself and at its queue in Windows.
  This was written on a Mac and has not yet run against a real printer on Windows: check it in the test plan (*hardware*).
- **Print a test page** in the booth check: a page with the paper's edges, colour bars and the date. Borders must be even and nothing
  cut off. On Windows some drivers ignore a paper size sent by a program: set the size you print (for example 4x6, borderless) as the
  driver's default in *Printing Preferences*, then print the test page again.
- **Paper counter** (optional, in the booth check): tell the booth how many prints a roll holds and it warns before the roll runs out.
  It counts what the booth sent, so press *a new roll is in* when you change the roll.
- The app images are always composed at the paper's aspect; the driver must not scale again. Do a test print and measure borders.
- Max prints per session is enforced in the main process; failed jobs retry 3 times, then a `failed` status event is sent to the UI.

## Ticket scanner (optional)
For using tickets at the booth, and at the door on a computer or tablet. Any handheld 2D scanner (it has to read QR codes, not only
barcodes) that works as a **keyboard** will do, by cable or Bluetooth; there is no driver to install in the app.
- Set it to **send Enter after each code** (the usual factory setting). Without it nothing happens after a scan.
- It has to type **faster than 0.12 seconds per character**, which every scanner does unless a delay was set. In the photo booth's
  staff screen that is how a scan is told from a person pressing single letters.
- Set its **keyboard layout** to the computer's own. If codes arrive with wrong characters, that setting is the reason.
- Not tried with a real scanner yet: check it in the test plan before the first day.

## Where data lives
`<userData>` (Windows `%APPDATA%\imagine booth`, macOS `~/Library/Application Support/imagine booth`, Linux `~/.config/imagine booth`): `settings.json`, `library.json`, `backgrounds/`, `frames/`, `exhibits/` (exhibit folders you add), `sessions/<id>/{raw,keyed,composite}`, `prints/`, `logs/`, `models/`.
The photo backdrops that come with the app are inside the app itself (`resources/exhibits`), not in this folder; see `EXHIBITS.md`.
`settings.json` also accepts `retentionDays` (default 30, `0` = keep forever): a daily job deletes session image files and the pdf printer's files in `prints/` older than that (session metadata/stats are kept).

## AI cutout model
Runs on `onnxruntime-node` with a permissive model, lazy-loaded on first use. A bundled **u2netp.onnx** is in `resources/models/`. To use a better model, drop one of these into `<userData>/models/` (or set `BOOTH_CUTOUT_MODEL=<path>`):
- `modnet.onnx` — MODNet photographic portrait matting (Apache-2.0), input 512x512, best for people. Example source: https://huggingface.co/Xenova/modnet (`onnx/model.onnx`).
- `u2net.onnx` — U-2-Net full (Apache-2.0), input 320x320: https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx
- `u2netp.onnx` — U-2-Net portable (Apache-2.0), already bundled.
Order tried: `modnet.onnx`, `u2net.onnx`, `u2netp.onnx`. If no model loads or inference errors, a sharp-based border-colour chroma matte is used (still works on a clean green screen).
**Never add `@imgly/background-removal-node` (AGPL-3.0).**

### When the ai cutout is used (key mode `auto`, the default)
1. The green key runs first, on the part of the picture that is really green screen (the *stage*, found automatically when `key.stage` is not set; set it by hand in *admin → green screen → part of the picture to use*).
2. **No green backdrop** in the picture (under ~15% of the stage border is green) or a **poor key** (almost nothing / almost everything removed, very ragged edges) -> the whole picture is cut out with the ai model instead.
3. **Leftovers at the edges** that margin-trimming can't remove (a wall patch in one corner, a dark box): the ai matte is used as a garbage matte (`final alpha = green-key alpha x dilated ai alpha`), so the clean green-key edges around the guest are kept.
4. A screen that fills the frame never runs the ai (fast path, no extra time). If the ai is missing, fails or takes more than 8 s the green-key result is used and the reason is shown (review screen / queue item).
`chroma` = never ai, `ai` = always ai. The live preview shows a hint when the camera sees past the screen or sees no green at all.

### Web demo
The public web demo runs the same u2netp model in the browser with `onnxruntime-web` (MIT, wasm, single thread), self-hosted: `ort/ort-wasm-simd-threaded.{wasm,mjs}` and `models/u2netp.onnx` are copied into `dist-web/` by `src/renderer/vite.config.ts` (not into the Electron build). It loads lazily the first time a visitor has no green screen (about 16 MB once, then cached for offline use); a cutout takes about 2-4 s on a laptop.

## Dependency licenses (project rule: free + permissive)
| Package | License |
|---|---|
| electron, electron-vite, vite, vitest, react, typescript | MIT / Apache-2.0 |
| sharp | Apache-2.0 (bundles libvips, LGPL-3.0, dynamically linked) |
| onnxruntime-node | MIT |
| U-2-Net / u2netp model | Apache-2.0 |
| MODNet model (optional) | Apache-2.0 |
| gphoto2 (external tool, not bundled) | GPL/LGPL (libgphoto2 LGPL-2.1) |
| digiCamControl (external tool, not bundled) | MIT |

## Common failures
| Symptom | Fix |
|---|---|
| "No camera found" (gphoto2) | camera off/asleep, not in PTP mode, cable is charge-only, another app owns it (PTPCamera, Photos, EOS Utility, digiCamControl GUI), missing udev rules |
| "Could not claim the USB device" / busy | same as above; `killall PTPCamera gvfsd-gphoto2 gvfs-gphoto2-volume-monitor`; unplug/replug |
| capture times out | camera in video mode, lens can't focus (set manual focus), low battery |
| `gphoto2 not installed` | install per OS above or set `GPHOTO2_PATH` |
| photos nearly black/white | set manual exposure on the body; auto modes drift and break keying |
| green halo / bad key | even lighting on the screen, subject 1.5 m+ from it; then *admin → green screen*: hold a picture, press *try it on this picture* and follow what the page suggests |
| prints scaled/with borders | driver is set to fit-to-page/borders; select the exact media size and disable borders |
| print goes to PDF folder | no printer is chosen: pick one in the booth check. A chosen printer that is unplugged is reported on screen instead (on Windows within about ten seconds: see *Printers* above) |
| "only raw files arrived in the folder" | the camera software saves RAW only: switch it to JPEG or RAW + JPEG |
| digiCamControl: photos work, no live picture | its web server is off (*settings → webserver → enable* and *allow interaction*), or the program is closed |
| the camera's live picture stops after a quiet spell | that is the rest that keeps the camera cool (ten minutes with nobody at the booth); the first press of capture wakes it |
| webcam black in kiosk | OS camera permission for the app (macOS: System Settings → Privacy → Camera) |
| AI cutout falls back to chroma | model missing/failed to load; see `logs/booth-*.log` |
Logs: `<userData>/logs/booth-YYYY-MM-DD.log`.
