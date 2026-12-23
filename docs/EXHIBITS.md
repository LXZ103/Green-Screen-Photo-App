# Exhibits: one booth app, many exhibits

The booth runs in many exhibits around the world, and each exhibit has its own backdrops. An **exhibit** is
a named set of backdrops (for example *Banksy*). The booth shows one exhibit to guests at a time. Staff can
switch exhibits at any moment, and captures already taken keep their backdrop.

- **General** always exists. It holds backdrops that fit any venue (a museum hall, a red carpet, a beach, a forest...).
- The app comes with a photo backdrop set for most of Imagine's travelling exhibitions. See *Built-in exhibits* below.
- Switch exhibits in **admin → scenes** (*show this exhibit on the booth*) or in the **staff console**
  (the *exhibit* picker next to the scene strip). The choice is saved, so the kiosk and a restart follow it.
- Within an exhibit, the switch on each backdrop decides which backdrops are in use.
- If the live exhibit has no backdrops switched on, guests get the General set rather than an empty booth,
  and admin shows a warning.

## Built-in exhibits

The installer carries 24 exhibits and the General set: 77 photo backdrops in all. A new booth has them from the first start. A booth that
was already in use gets them when it is updated: its own exhibits, backdrops and settings are left exactly as they were, and
the six drawn sample scenes from earlier versions are switched off (they stay in admin and can be switched back on).

| exhibit | made for | backdrops |
|---|---|---|
| Titanic | titanic the exhibition | grand staircase · bow at sunset · southampton dock · dining saloon · café parisien · the bridge · promenade deck · first-class suite · staircase, tall · bow, tall · the wreck (off) |
| Banksy | the banksy exhibition | balloon wall · graffiti tunnel · east london · you are the art · the fairground · skate undercroft · rooftop at dusk · the lock-up · balloon, tall · tunnel, tall |
| Dinosaurs | dino safari · dinosaur explorer · dinosaurs around the world · dinosaurs in motion | t. rex clearing · sauropod valley · triceratops · fossil dig · t. rex, tall |
| King Tut | discovering king tut's tomb | the antechamber · burial chamber · valley of kings |
| Van Gogh | imagine van gogh | starry night · sunflower fields · café terrace |
| Mars | destination mars | surface base · the habitat |
| Oceans | oceans: the world beneath the waves | coral reef · research vessel · antarctic sea ice |
| Ice Dinosaurs | ice dinosaurs: the lost world of the alaskan arctic | northern lights · frozen river |
| Astronaut | the exhibition of the same name | launch pad · space station · on the moon |
| De-Extinction | the exhibition of the same name | mammoth steppe · dodo shore |
| Da Vinci | davinci the exhibition | the workshop · flying machine |
| Steampunk | discover steampunk: a fantastical hands-on adventure | steam workshop · airship dock |
| Top Secret | top secret: license to spy | operations room · rooftop helipad |
| Science Fiction | science fiction, science future | future city · starship bridge |
| Super Human | super human: power of technology | bionics lab |
| Real Bodies | the exhibition of the same name | anatomy theatre |
| Rescue | the exhibition of the same name | fire station · rescue helicopter |
| Explore Your World | the exhibition of the same name | shipwreck survey · under the stars |
| Earth Matters | the exhibition of the same name | rainforest · wildflowers |
| Food | food: science, culture, and cuisine | the grand kitchen · market hall |
| Gardening | the exhibition of the same name | the glasshouse · walled garden |
| Going Places | the exhibition of the same name | 1930s airfield · railway station |
| Backyard Adventures | the exhibition of the same name | treehouse garden · bug's-eye view |
| Cats & Dogs | the exhibition of the same name | living room · dog park |
| General | any venue | museum great hall · red carpet · tropical beach · mountain lake · city rooftop · forest clearing · savanna at sunset |

- **They are pictures made for this app** with an AI image generator, at print size. They are not photographs of the real
  exhibitions. Every one was checked close up for licensed artwork, brand logos and recognisable people, and nine were retouched
  by hand where the check found something (a face in a helmet visor, a wordmark on a laptop). A few tiny, blurred figures
  remain far in the distance, such as the crew of the airship. Before a venue sells prints, check that the plan they were
  generated under allows commercial use, and replace any backdrop with the exhibition's own artwork when you have it.
- **The Banksy set copies none of the artist's works.** It is street scenes, walls and a studio in that spirit. The five
  backdrops supplied by the exhibition (see *Example* below) are licensed artwork and are not in this repository.
- **Titanic, the wreck** is included but switched off. The wreck is a grave site; whether guests should pose there is the
  exhibition team's call. Switch it on in admin if they want it.
- **No set was made** for exhibitions built on someone else's protected designs: the five LEGO® brick shows, Harry Potter: The
  Exhibition, GO WILD, the two Trolls shows and the stick sculptures. The General forest and savanna backdrops suit those venues.
- **Order.** A built-in exhibit shows its backdrops in the order its `exhibit.json` lists them, strongest first and tall
  (portrait) versions last. An exhibit you install yourself shows them in file-name order (`01_…`, `02_…`).
- **Removing and bringing back.** Remove a built-in exhibit or a single backdrop in admin and it stays away, also after an update.
  Admin offers to bring it back under *removed scenes*, as it shipped. The same goes for backdrops from a venue's own exhibit
  folder: the files stay on the computer and come back as the folder has them. Only a picture that was added by hand in admin
  (*add pictures…*) is deleted for good when its scene is removed; admin says so before it does it.
- **Where they live.** In the repository: `resources/exhibits/<folder>/` (the pictures, `thumbs/`, `exhibit.json`). In an
  installed booth: the app's `resources/exhibits` folder. They are used in place, never copied, so they cost disk space once.
  To change one for every booth, edit the folder and build a new installer. Changes made in admin on one booth are kept on that booth.

## Installing an exhibit pack

An exhibit pack is a folder of images plus an optional `exhibit.json`:

```
Banksy/
  1.jpg
  2.jpg
  …
  exhibit.json      (optional: names, guest placement, framing)
```

There are three ways to install one:

1. **Admin → scenes → new exhibit, then add pictures….** Name the exhibit and pick all its images at once. Each image is
   copied into the booth's library. This works on every platform and in the web demo. It does not read an `exhibit.json`:
   placement is set by hand afterwards (click a picture).
2. **Admin → scenes → add from a zip….** Pick a zip of the folder above, or a zip another booth made with *save as a zip…*.
   Names, placement and framing in its `exhibit.json` are used. The booth unpacks it into its own exhibits folder.
3. **Drop it on the booth.** Copy the folder into `<userData>/exhibits/` (Windows `%APPDATA%\imagine booth\exhibits`,
   macOS `~/Library/Application Support/imagine booth/exhibits`, Linux `~/.config/imagine booth/exhibits`).
   The booth picks it up the next time the scenes list is opened. Images are used in place, not copied.
   Images added to the folder later are picked up too. Removing the exhibit in admin leaves the folder on disk
   and does not re-import it by itself; *removed scenes* in admin brings it back.

Exhibit artwork is usually licensed to the exhibit. Keep it out of this repository, which is public.
`docs/exhibits/<name>/` holds only the `exhibit.json` templates; `.gitignore` blocks images there.

## What happens to each image on import

- **Trim.** Print-ready files often have printer's crop marks, a bleed or a white margin. The booth finds
  the trim box and cuts it off: crop marks (including marks that run into a dark bleed), or a plain margin around a
  solid panel. Artwork that merely sits on a white page is left alone. In admin, click the picture and open
  *which part of the picture shows*: it shows the result, lets staff adjust each edge, and has *find the border by itself*.
- **Photo shape.** Wide artwork becomes a **landscape** photo (3:2). Everything else is portrait (2:3).
  Landscape sheets are printed sideways on the same paper; photo strips stay upright.
- **Framing.** When the art is cropped to the photo's shape, *move the picture ↔ / ↕* picks which part stays in.
- **Guest placement.** Drag the drawn group to where the guests' feet should be, or move it with the arrow keys.
  *how big they are* sets how tall they appear. The preview in admin is the photo's exact framing.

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
| `look` | how the guest is blended in, each 0..1: `shadow` (soft shadow under the feet), `wall` (shadow thrown on a wall right behind them, for flat artwork), `wrap` (the scene's light around their edges), `match` (their colour and brightness pulled towards the scene). Leave out for the defaults |
| `location` (top level) | free text shown next to the exhibit's name: a city and season, or the exhibition it was made for |

**Tune once, ship everywhere.** Set up the backdrops on one booth, then use **admin → scenes → save as a zip…**.
The zip holds the pictures and an `exhibit.json` with the names, placement and framing as that booth has them. On every
other booth use **add from a zip…** (or unpack it into the exhibits folder), and it gets the same placement.

## Example

`docs/exhibits/banksy/` contains the settings for the five Banksy backdrops, tested with real green-screen photos.
