# web demo (no electron, no backend)

Opening the renderer in a plain browser installs an in-memory `window.booth` (`src/renderer/mockBooth.ts`) and shows a small
"demo mode" badge. Webcam via `getUserMedia` when allowed, otherwise an animated drawn green-screen person; settings live in
`localStorage`; "printing" pops the finished sheet out of a virtual printer.

The demo shows the same exhibits and photo backdrops as a freshly installed booth. `src/renderer/vite.config.ts` reads them from
`resources/exhibits` (there is no second copy in git), shrinks each picture to 1800 px on its long side and puts them under
`exhibits/` with an `index.json`. The stand-in booth reads that list with the same shared code the desktop library uses, so the
exhibit picker, the order of the backdrops, guest placement and "bring back a removed exhibit" behave as they do on the desktop.
The pictures add about 24 MB to `dist-web/`; a visitor's browser only fetches the small previews and the backdrops they pick.
A build without `resources/exhibits` still works: it falls back to six scenes drawn on canvas.

## run locally
    cd src/renderer && npx vite          # dev server (config: src/renderer/vite.config.ts)

## build for hosting
    cd src/renderer && npx vite build    # writes ../../dist-web (relative base, any static host / sub-path works)
    npx vite preview --outDir ../../dist-web

Deploy `dist-web/` to any static host (Vercel, Netlify, GitHub Pages). `getUserMedia` needs https (or localhost).
The first screen asks how the booth is run (staff mode or self-serve); the small switch in the corner changes it later.
Admin: the **admin** button in staff mode, or in self-serve tap the top-left corner 5 times within 3s. PIN `1234` (demo default).

## no green screen needed (ai cutout in the browser)
Visitors usually have no green screen. In `auto` mode the demo detects that and cuts people out with `onnxruntime-web` + the bundled
u2netp model (MIT / Apache-2.0, self-hosted under `ort/` and `models/` in `dist-web/`, no CDN, no upload). It loads lazily the
first time it is needed (~16 MB, cached afterwards, works offline), runs in a Web Worker on one wasm thread (no special headers),
and takes ~2-4 s per photo. The files are added only by `src/renderer/vite.config.ts`; the Electron renderer build never contains them.
