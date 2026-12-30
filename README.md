# imagine booth

Green-screen photo software for museums, exhibits and events, themed for [Imagine](https://www.theimagineteam.com).
An attendant lines a group up in front of a green screen and presses one button. The booth cuts the group out, stands them in
a scene from the exhibition, prints the photo and can hand it over by QR code or email.

- **Staff mode** (the main one): live picture with the guests already in the scene, one-key capture, ticket numbers and a queue,
  change the scene or make a second one afterwards, packages and print-again at the counter, a guest screen on a second monitor,
  a start-of-day booth check, practice mode and an end-of-day summary.
- **Self-serve mode**: a touch-screen flow guests run themselves.
- **Exhibits**: comes with photo backdrops for 24 exhibition themes (Titanic, Banksy, dinosaurs, King Tut, Van Gogh, space and
  more) and a general set, 77 in all; add your own artwork by dropping a folder in.
- **Works offline.** Sharing (QR, gallery page, email) is optional and waits for wifi.

Windows 10/11 is the target; macOS and Linux builds exist. Runs on an ordinary laptop with a DSLR or mirrorless camera (or a
webcam), a dye-sub printer and a green or blue screen.

## Imagination Station

The photo booth is one of two apps for exhibitions that go under the name **imagination station**. The other is
**[tickets](ticketing/README.md)** in `ticketing/`: an online store, a box office, a door scanner, a self-serve kiosk and a
back office. It runs in practice mode for now (pretend payments, no real emails).

The desktop app opens on a home screen with both. The two are linked: a ticket can carry a prepaid photo package, and in the
photo booth **K** looks a ticket up and uses it for the photo on screen.

## Try it

```bash
npm install
```

```bash
npm run dev
```

No booth hardware is needed to try it: the app starts on the computer's webcam and saves prints as PDF until a printer is
chosen. **B** opens the booth check, where you choose the camera (there is a simulated one with a drawn guest on green) and the
printer; **space** takes a photo; **T** shows today's numbers. Admin PIN: `1234` until you change it.

```bash
npm test
```

```bash
npm run dist
```

`npm run dist` builds the installer for the system it runs on; GitHub Actions (`.github/workflows/build.yml`) builds all of them.
A browser demo with no install: see [docs/WEB-DEMO.md](docs/WEB-DEMO.md).

## Guides

| For | Read |
|---|---|
| Attendants at the booth | [docs/STAFF-GUIDE.md](docs/STAFF-GUIDE.md) |
| Setting up camera, printer, lights | [docs/HARDWARE.md](docs/HARDWARE.md), then [docs/TEST-PLAN.md](docs/TEST-PLAN.md) |
| Backdrops and exhibit folders | [docs/EXHIBITS.md](docs/EXHIBITS.md) |
| QR, gallery and email (optional server) | [cloud/README.md](cloud/README.md), [docs/PRIVACY.md](docs/PRIVACY.md) |
| Developers picking the project up | [docs/PROJECT-STATE.md](docs/PROJECT-STATE.md), [docs/ROADMAP.md](docs/ROADMAP.md) |

## Honest status

Tested here with a simulated camera, a fake webcam and print-to-PDF. **Not yet tried on real gear**: DSLR tethering and live
view, a dye-sub printer, the Windows installer of the current branch, the sharing server and real email. The hardware test plan
is the next step before a public event.

The backdrops in `resources/exhibits` were made with an AI image generator for this app. They are not photographs of the real
exhibitions and copy no artwork that is still protected (the Van Gogh set shows his paintings, which are in the public domain).
Check the generator's terms before selling prints, and swap in an exhibition's own artwork where you have it. Photos of guests never leave the booth computer unless sharing is switched on, and there is no face recognition.
