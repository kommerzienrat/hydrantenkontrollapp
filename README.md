# Hydrantenkontrolle

Progressive web app for the fire brigade's annual hydrant inspection. Runs offline in the browser (Android/iOS) without a server; data stays on the device until it is exported. The user interface is German.

Live: https://kommerzienrat.github.io/hydrantenkontrollapp/

## Features

- **Capture:** hydrant number, type (Unterflur/Überflur), street, result (OK / damage / not found), damage checklist, free text, several photos (camera or gallery).
- **Damage checklist** (`src/lib/katalog.js`): the columns of the water supplier's form (Schild fehlt, Schild defekt, Hydr.-Kappe defekt, Entwässert nicht) plus the remarks most often handwritten into its "Sonstiges" column (Verdreckt, Klauendeckel fehlt, Schwer zu öffnen, Kein Zugang). Entries of the first catalogue draft stay in existing records; the report maps "Hinweisschild fehlt/beschädigt" and "Straßenkappe beschädigt" to the matching columns.
- **Hydrant register** (*Austausch → Verzeichnis*): the list of hydrants to inspect (number, street, location, area), read from the scanned Wasserwerk form, from Excel/CSV, or entered by hand. The list view then shows every register hydrant with its state for the year (grey open, green OK, red damage, orange not found), a progress bar and area chips; tapping an open hydrant starts a prefilled record. The form suggests numbers from the register and warns about unknown ones.
- **Areas for groups:** the register is split into areas (A, B, ...), so several groups can work in parallel without a server. Each device selects its own area under *Einstellungen → Mein Bereich*; list and map start with that area.
- **Report** (*Austausch → Bericht mit Fotos*): print view laid out like the Wasserwerk form, one table per area, open hydrants marked "offen", optional photo appendix (none / defects only / all). Saved as PDF through the browser's print dialog (A4 landscape); no PDF library.
- **GPS:** the position is captured automatically when a new hydrant is created (can be switched off under *Einstellungen*) and can be re-captured at any time. Saving waits for a running GPS request (button "Ohne Position speichern" to skip; overall limit 30 s, because Firefox never answers a dismissed permission prompt).
- **Photos** are downscaled in the browser to 1600 px on the long side, JPEG quality 80 % (`src/lib/geraet.js`).
- **Storage:** IndexedDB in the browser (`src/lib/db.js`), settings in `localStorage`.
- **Exchange/sync:** export as ZIP via the share sheet (fallback: download, which the user has to confirm before records count as exported). Every device can import any number of export files.
- **Evaluation:** CSV for Excel (semicolon, UTF-8 with BOM, formula-like cells escaped), photo ZIP named `<number>_<date>_<n>.jpg`.
- **Dark mode:** follows the system setting by default; *Einstellungen → Darstellung* can force light or dark (`src/app.css`, applied before first paint by `index.html`).
- **Map** (tab *Karte*): Leaflet 1.9 with OpenStreetMap tiles, markers coloured by result, yellow ring for duplicate or nearby records, popup with "Öffnen", filters by year, result and area, "Mein Standort". Open register hydrants are shown grey: at the GPS position of an earlier inspection, otherwise at the geocoded address (the popup says which). Leaflet is loaded only when the tab is opened. Viewed tiles are cached by the service worker (CacheFirst, max. 1000 tiles, 30 days, CORS responses only) so known areas also work offline; there is no prefetching (OSM tile usage policy). In dark mode the tiles are shown inverted.

## Duplicates

| Case | Detection | Action |
|---|---|---|
| Same record imported twice (same file, or via several devices) | record UUID | stored once |
| Same hydrant inspected twice in a year, same number | normalised number (case and spaces ignored) + local calendar year | marked in the list |
| Same hydrant, number missing or different | GPS positions within 20 m in the same year (`NAEHE_METER` in `src/lib/merge.js`) | marked in the list as "derselbe Hydrant?" |
| Creating a hydrant near an existing record | GPS within 20 m, any year | hint in the form, button to reuse number, type and street |

The 20 m radius is an assumption: phone GPS is typically off by 5 to 15 m, while hydrants in built-up areas are usually 80 to 150 m apart. Nothing is merged automatically.

## Importing the hydrant list from Excel or CSV

*Verzeichnis → Liste einlesen* also accepts `.xlsx` and `.csv` (`src/lib/tabelle.js`, Excel via [read-excel-file](https://gitlab.com/catamphetamine/read-excel-file), loaded on demand):

- The header row is searched in the first 15 rows of each sheet; the first sheet with a usable header wins. Recognised columns: hydrant number ("Hydranten-Nr.", "Hydrant Nr", or a plain "Nr."), street ("Straße", "Straße/Hausnummer", "Adresse"), separate house number ("Hausnummer", or a second "Nr."), location ("Standort", "Lage"), optional area ("Bereich", "Gruppe"). Without a header, columns 1 to 3 are used if column 1 holds numbers in the Wasserwerk format.
- CSV: delimiter `;`, `,` or tab (from the first line), quoted fields, UTF-8 or Windows-1252 (German Excel default). The app's own CSV export can be read back as a register.
- Users find a German guide with an example table and the rules above under *Verzeichnis → Liste einlesen → „So wird die Tabelle vorbereitet“*, plus an empty CSV template (`hydrantenverzeichnis_vorlage.csv`, header row only). Hydrant numbers should be formatted as text in Excel, otherwise leading zeros are lost.
- Rows end up in the same correction table as the OCR import; an area from the file is applied, otherwise existing areas are kept. The old `.xls` format is not supported (save as `.xlsx` or CSV).

## Reading the hydrant list without AI

The Wasserwerk form arrives as a scanned PDF (JPEG pages, rotated, no usable text layer). It is read entirely in the browser (`src/lib/ocr.js`, `src/lib/ocrZeilen.js`):

1. pdf.js renders each page at 300 dpi; photos of a list are accepted as well.
2. tesseract.js (WebAssembly, German LSTM model `best_int`) recognises the words with their positions. If fewer than 3 hydrant numbers are found, the page is retried rotated by 90, 270 and 180 degrees.
3. Every word matching the number pattern `08-6280-01-H100` starts a row (typical OCR confusions such as O/0 or l/1 are fixed in digit positions). The column borders Straße | Standort | check boxes are learned from where table-line characters (`| [ ]`) pile up across rows. Check boxes and handwriting are ignored.
4. A correction table shows each row's scan snippet above the editable fields and flags invalid numbers, duplicates, unusual prefixes and missing streets.

On the Gehrden scan (61 hydrants, 2 pages) all rows were found in about 50 s; one number needed a manual fix (`Ü080` read as `0080`). The OCR runtime (about 5 MB) and pdf.js (about 1.7 MB) are loaded only when a list is imported and are not precached by the service worker. `scripts/ocr-dateien.mjs` copies the runtime from `node_modules` to `public/ocr/` before `dev` and `build`, so nothing is loaded from a CDN.

## Positions: address first, GPS later

- **Address (first year):** *Verzeichnis → Adressen verorten* looks up "street + house number" with town and postcode at Nominatim (OpenStreetMap), one request per distinct address, at most one per second (usage policy), with up to two retries on temporary errors (5 s, 15 s). If the house number is unknown, the street alone is used. Hits more than 10 km from the median of all hits are discarded (same street name in another town). The result is stored in the register entry (`position`, `quelle: 'adresse'`) and synced with it, so the lookup is done once by the coordinator. On an interruption the positions found so far are kept; "Fehlende verorten" continues. Streets missing in OpenStreetMap stay without position (in Gehrden 4 of 61, all on "Auf'm Eickfeld") and are assigned by street or by hand.
- **Data sent:** street with house number, town and postcode go to nominatim.openstreetmap.org (the user starts it explicitly, the UI says so). No numbers, remarks or names.
- **GPS (on site):** the GPS position of an inspection with the same number replaces the address position for map and area split (`positionenFuerVerzeichnis` in `src/lib/verzeichnis.js`). With a GPS fix, the form suggests register hydrants within 60 m ("Laut Verzeichnis in etwa … m"), so the number can be found on site; for address positions it notes that they are approximate.

Area proposal (`src/lib/bereiche.js`): if at least 80 % of the register hydrants have a position (GPS or address), the area is split geographically into parts of equal size (recursive bisection); otherwise streets are kept together and cut in number order (alphabetical on the Wasserwerk form) into chunks of about equal size. The proposal can be changed per street or per hydrant.

## Sync without a server

Export format (`src/lib/austausch.js`): ZIP with `daten.json` (`format: "hydrantenkontrolle"`, `formatVersion: 1`) and `fotos/<fotoId>.jpg`. `daten.json` also carries the full register (`verzeichnis`, including tombstones); it is merged like records (key: normalised number, later `geaendert` wins). Older app versions ignore the field.

Merging (`src/lib/merge.js`):

- Records are matched by UUID; importing the same file again is harmless.
- Of two versions, the one with the later `geaendert` timestamp wins. Each edit gets a timestamp strictly later than the version it replaces, so a device whose clock is behind cannot lose its own edit.
- Deleting creates a tombstone (`geloescht: true`) so the deletion reaches other devices as well.
- Photos missing in one file are filled in when a later file contains them.
- "Neue Erfassungen exportieren" contains only records changed since the last export; "Alles exportieren" contains the whole state of the device (e.g. the merged data on the PC).

Typical flow:

1. Before the inspection, the coordinator reads the Wasserwerk list, splits it into areas and sends the result to all groups via *Alles exportieren*.
2. Each group imports the file, selects its area and inspects its hydrants.
3. Every group exports after an inspection day and sends the ZIP to the collecting person, who imports all ZIPs and creates the report, CSV or photo ZIP.

## Development

```bash
npm install
npm run dev
npm test     # node:test, pure modules only
```

## Deployment

Every push to `main` builds the app and publishes it to GitHub Pages via GitHub Actions
(setting: *Settings → Pages → Source: GitHub Actions*).

**Note:** hydrant lists (locations) do not belong in the repository. They are imported at runtime and stay on the devices (IndexedDB, export files). Tests use synthetic data only. (This replaces the earlier decision not to support hydrant list imports at all.)

## Open points

- The damage catalogue (`src/lib/katalog.js`) follows the Wasserwerk form; the extra entries should be confirmed by the fire brigade.
- Hydrant type (Unterflur/Überflur) is not derived from the number suffix (`H`/`U`/`Ü`); its meaning is not confirmed.
