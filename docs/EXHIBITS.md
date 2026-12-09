# Exhibits: one booth app, many exhibits

The booth runs in many exhibits around the world, and each exhibit has its own backdrops. An **exhibit** is
a named set of backdrops (for example *Banksy*). The booth shows one exhibit to guests at a time. Staff can
switch exhibits at any moment, and captures already taken keep their backdrop.

- **General** is the built-in set (the sample scenes). It always exists.
- Switch exhibits in **admin → scenes** (*show this exhibit to guests*) or in the **staff console**
  (the *exhibit* picker next to the scene strip). The choice is saved, so the kiosk and a restart follow it.
- Within an exhibit, the **shown to guests** toggle on each backdrop decides which backdrops are in use.
- If the live exhibit has no backdrops switched on, guests get the General set rather than an empty booth,
  and admin shows a warning.

## Installing an exhibit pack

An exhibit pack is a folder of images plus an optional `exhibit.json`:

```
Banksy/
  1.jpg
  2.jpg
  …
  exhibit.json      (optional: names, guest placement, framing)
```

There are two ways to install one:

1. **Admin → scenes → import folder.** Pick the folder. Each image is copied into the booth's library.
   This works on every platform and in the web demo.
2. **Drop it on the booth.** Copy the folder into `<userData>/exhibits/` (Windows `%APPDATA%\imagine booth\exhibits`,
   macOS `~/Library/Application Support/imagine booth/exhibits`, Linux `~/.config/imagine booth/exhibits`).
   The booth picks it up the next time the scenes list is opened. Images are used in place, not copied.
   Images added to the folder later are picked up too. Removing the exhibit in admin leaves the folder on disk
   and does not re-import it.

Exhibit artwork is usually licensed to the exhibit. Keep it out of this repository, which is public.
`docs/exhibits/<name>/` holds only the `exhibit.json` templates; `.gitignore` blocks images there.

## What happens to each image on import

- **Trim.** Print-ready files often have printer's crop marks, a bleed or a white margin. The booth finds
  the trim box and cuts it off: crop marks (including marks that run into a dark bleed), or a plain margin around a
  solid panel. Artwork that merely sits on a white page is left alone. Admin → *trim edges* shows the result,
  lets staff adjust each edge, and has *find border automatically*.
- **Photo shape.** Wide artwork becomes a **landscape** photo (3:2). Everything else is portrait (2:3).
  Landscape sheets are printed sideways on the same paper; photo strips stay upright.
- **Framing.** When the art is cropped to the photo's shape, *move art ↔ / ↕* picks which part stays in.
- **Guest placement.** Drag the silhouette to where the guest's feet should be. *guest size* sets how tall
  they appear. The preview in admin is the photo's exact framing.

## exhibit.json

Every field is optional. Anything missing gets a sensible default (trim and shape are detected).

```json
{
  "name": "Banksy",
  "location": "Chicago · spring 2027",
  "scenes": {
    "3.jpg": {
      "name": "flower thrower",
      "enabled": true,
      "orientation": "landscape",
      "anchor": { "x": 0.75, "y": 0.96, "scale": 0.88 },
      "focus": { "x": 0.5, "y": 0.5 },
      "crop": { "left": 0, "right": 0, "top": 0, "bottom": 0 }
    }
  }
}
```

| field | meaning |
|---|---|
| `anchor.x` | guest's horizontal centre, 0 = left edge, 1 = right edge |
| `anchor.y` | where the guest's feet are, 0 = top, 1 = bottom |
| `anchor.scale` | height of the camera picture as a share of the photo's height |
| `orientation` | `portrait` (2:3) or `landscape` (3:2) |
| `focus` | which part of the art stays in shot when it is cropped (0..1, default centre) |
| `crop` | share trimmed off each edge (0..0.45); leave out to auto-detect |

**Tune once, ship everywhere.** Set up the backdrops on one booth, then use **admin → scenes → export exhibit.json**.
Put that file in the exhibit folder with the images. Every booth that installs the folder gets the same placement.

## Example

`docs/exhibits/banksy/` contains the settings for the five Banksy backdrops, tested with real green-screen photos.
