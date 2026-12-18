<img src="assets/logo.svg" alt="TuneShare logo" height="96">

# TuneShare
Web app to create and share simple, short melodies through URLs.

**▶ Try it now: [bofstein.github.io/TuneShare](https://bofstein.github.io/TuneShare/)**

Write up to 120 measures on a staff, play them back, and share the whole tune
as a link. The link *is* the document: everything is encoded in the URL
fragment, and there is no server.

## Using it

- Type `A`–`G` to add notes, `1`–`5` to pick a length (whole … 16th), `.` for a
  dot, `R` for a rest. `↑`/`↓` move the selected note a half step (`Ctrl`+`↑`/`↓` along the key's
  scale, `Shift` an octave); `←`/`→` move the selection.
- `Shift`+`A`–`G` stacks a note onto the selected one to make a chord (up to
  5 notes); `Tab` moves between a chord's notes.
- `T` ties the selected note to the next one of the same pitch (adding one if
  needed), so it is held as one long note; press it again to extend the chain.
- Or click the staff, or drag a note from the toolbar onto it.
- **Staves: 2** in the settings adds a second staff (bass clef by default) that
  plays along with the first. Click either staff, or press `Alt`+`↑`/`↓`, to
  write on it.
- **Copy link** shares the tune. Press `?` in the app for every shortcut.

## Development

Plain HTML, CSS and ES modules: no build step and no dependencies.

```sh
python3 -m http.server     # then open http://localhost:8000
npm test                   # unit tests
npm run icons              # regenerate favicon.ico and the touch icon
```

`assets/logo.svg` is the master logo. The favicon and touch icon are generated
from it by `scripts/build-icons.mjs`; a test fails if they drift out of sync.

See [DESIGN.md](DESIGN.md) for the design principles, the URL format, the
code layout and the development guide.

Music glyphs: a subset of [Bravura](https://github.com/steinbergmedia/bravura)
(SIL Open Font License 1.1), renamed "TuneShare Glyphs" as the licence
requires. See `assets/fonts/OFL-Bravura.txt`.
