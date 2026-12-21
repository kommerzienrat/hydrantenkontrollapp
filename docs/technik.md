# Technical notes

Details behind the features listed in the [README](../README.md). Code paths are relative to the repository root.

## Capture and storage

- **Records:** IndexedDB (`src/lib/db.js`, stores `erfassungen`, `fotos`, `verzeichnis`), settings in `localStorage` (`src/lib/geraet.js`).
- **Photos:** downscaled in the browser to 1600 px on the long side, JPEG quality 80 %.
- **GPS:** captured automatically for new records (can be switched off under *Einstellungen*). Saving waits for a running request; "Ohne Position speichern" skips it. Overall limit 30 s, because Firefox never answers a dismissed permission prompt.
- **Damage checklist** (`src/lib/katalog.js`): the columns of the Wasserwerk form (Schild fehlt, Schild defekt, Hydr.-Kappe defekt, Entwässert nicht) plus the remarks most often handwritten into its "Sonstiges" column (Verdreckt, Klauendeckel fehlt, Schwer zu öffnen, Kein Zugang). Entries of the first catalogue draft stay in old records; the report maps "Hinweisschild fehlt/beschädigt" and "Straßenkappe beschädigt" to the matching columns.
- **Dark mode:** follows the system by default, can be forced under *Einstellungen → Darstellung* (`src/app.css`, applied before first paint by `index.html`).

## Hydrant register and areas

- Register entries (`src/lib/verzeichnis.js`): number, street, location, area, optional address position. Key is the normalised number.
- The list view shows every register hydrant with its state for the selected year (grey open, green OK, red damage, orange not found), a progress bar and area chips. Tapping an open hydrant starts a prefilled record. The form suggests numbers from the register and warns about unknown ones, with similar register numbers as buttons (`aehnlicheNummern`: same characters without separators, or one character different, missing, extra or two neighbours swapped).
- **Asking before a new number:** with a register on the device, saving a number that is not in it asks first (`src/components/Formular.svelte`): pick one of the similar or nearby register hydrants, correct the number, or confirm "Neuer Hydrant, ins Verzeichnis aufnehmen". This keeps typos and spelling variants out of the register. Not asked for placeholders ("?"), for an existing record that keeps its number, or without a register on the device (then the entry is created as before, so a group should import the register first).
- **Area proposal** (`src/lib/bereiche.js`): if at least 80 % of the hydrants have a position (GPS or address), the list is split geographically into parts of equal size (recursive bisection). Otherwise streets are kept together and cut in number order (alphabetical on the Wasserwerk form) into chunks of about equal size.

## Import from Excel or CSV

`src/lib/tabelle.js`, Excel via [read-excel-file](https://gitlab.com/catamphetamine/read-excel-file) (loaded on demand). The old `.xls` format is not supported.

- The header row is searched in the first 15 rows of each sheet; the first sheet with a usable header wins.
- Recognised columns: number ("Hydranten-Nr.", "Hydrant Nr", plain "Nr."), street ("Straße", "Straße/Hausnummer", "Adresse"), house number ("Hausnummer", "Haus-Nr.", a second "Nr."), location ("Standort", "Lage"), area ("Bereich", "Gruppe"; "Bereich a" becomes "A"). Optional coordinates ("Breite"/"Länge", "Breitengrad"/"Längengrad", "lat"/"lon"; decimal comma or point) and "Quelle". Rows with coordinates set the position of the entry; without them the stored position stays.
- Without a header, columns 1 to 3 are used, and only rows whose first cell matches the Wasserwerk number format.
- CSV: delimiter `;`, `,` or tab (guessed from the first lines), quoted fields, UTF-8 or Windows-1252. The app's own CSV export can be read back.
- Rows go to the same correction table as the OCR import. An area from the file is applied, otherwise existing areas are kept.
- Users find a German guide and an empty template (`hydrantenverzeichnis_vorlage.csv`) under *Verzeichnis → Liste einlesen → „So wird die Tabelle vorbereitet“*.

## Import from a scanned PDF (OCR, no AI)

The Wasserwerk form arrives as a scanned PDF (JPEG pages, rotated, no usable text layer). It is read in the browser (`src/lib/ocr.js`, `src/lib/ocrZeilen.js`):

1. pdf.js renders each page at 300 dpi; photos of a list work as well.
2. tesseract.js (WebAssembly, German LSTM model `best_int`) recognises the words with their positions. If fewer than 3 hydrant numbers are found, the page is retried rotated by 90, 270 and 180 degrees.
3. Every word matching the number pattern (`08-6280-01-H100`) starts a row; typical confusions such as O/0 or l/1 are fixed in digit positions. Column borders are learned from where table-line characters (`| [ ]`) pile up across rows. Check boxes and handwriting are ignored.
4. The correction table shows each row's scan snippet and flags invalid numbers, duplicates, unusual prefixes and missing streets.

On the Gehrden scan (61 hydrants, 2 pages) all rows were found in about 50 s; one number needed a manual fix. The OCR runtime (about 5 MB) and pdf.js (about 1.7 MB) are loaded only when needed and are not precached. `scripts/ocr-dateien.mjs` copies the runtime to `public/ocr/`, so nothing is loaded from a CDN.

## Positions: address first, GPS later

- **Address:** *Verzeichnis → Adressen verorten* looks up street with house number, town and postcode at Nominatim (`src/lib/geokodierung.js`). One request per distinct address, at most one per second (usage policy), up to two retries on temporary errors (5 s, 15 s). Unknown house numbers fall back to the street. Hits more than 10 km from the median of all hits are discarded.
- The position is stored in the register entry and synced, so the lookup is done once. After an interruption the positions found so far are kept. Streets missing in OpenStreetMap stay without position (in Gehrden 4 of 61) and are assigned by hand.
- Data sent: street with house number, town and postcode; nothing else. The user starts the lookup explicitly.
- **GPS:** the position of an inspection with the same number replaces the address position (`positionenFuerVerzeichnis`). With a GPS fix, the form suggests register hydrants within 60 m.
- **Unknown numbers:** an inspection whose number is not in the register creates an entry (`fehlendeEintraege`, run in `src/App.svelte` after every load, save or import) with the street of the record. The entry depends only on synced data, so all devices create the same one: `geaendert` is the time of the inspection, the area is taken from other entries of the same street if they agree, otherwise it stays empty. Placeholders without two digits ("?", "0", "unbekannt") and records without a number are skipped. Typos that got past the question in the form (or come from a device without register or an older app version) show up as extra entries; deleting one is respected, only an inspection after the deletion adds the number again.
- **GPS kept in the register:** after every load, save or import, `gpsInsVerzeichnis` (`src/lib/verzeichnis.js`) copies the GPS fix of the latest inspection into the register entry (`position.quelle = 'gps'`, `zeit` = time of that inspection). Fixes less accurate than 50 m are ignored. A GPS fix replaces an address position always, a list or GPS position only if the inspection is newer than that position's `zeit`; moves under 3 m are ignored. The copy does not create a new `geaendert` version: the register merge takes the newer GPS position separately (`neuereGps`), so edits made on another device in the meantime are not overwritten. Editing the street keeps GPS and list positions; "Alle neu verorten" skips them. Limitation: a fix saved under a wrong number stays with that number until a newer inspection or a list import corrects it.
- **Export with coordinates** (*Verzeichnis → Verzeichnis mit Koordinaten exportieren*): CSV with Hydranten-Nr., Straße, Standort, Bereich, Breite, Länge (6 decimals, decimal comma) and Quelle (GPS / Liste / Adresse). The import reads it back; coordinates from a file without a "Quelle" column count as `liste`. It is a CSV file, not .xlsx; Excel opens it directly.
- Changing a street in the register drops its address position.

### Exact positions: survey and map

- **Sources** (`position.quelle`): `gps`, `liste`, `vermessung` (surveyed ETRS coordinates from a list), `manuell` (moved on the map or typed in), `adresse`. `vermessung` and `manuell` are protected (`GESCHUETZT` in `src/lib/verzeichnis.js`): `gpsInsVerzeichnis`, `positionenFuerVerzeichnis` and the register merge never replace them with a GPS fix, because phone GPS is 5 to 15 m off. In the register merge the position is resolved apart from the other fields: positions are compared by when they were set (`zeit`), not by the entry version. A protected position survives a newer entry version from another device (e.g. area changed there before the move arrived, still carrying the old survey or address position). It gives way only to a list or hand-placed position set later, never to a GPS fix or an address lookup. A list import replaces protected positions on purpose. "Rückgängig" restores the previous position with a new time, so it also wins on devices that already received the move, except when the previous state was no position, GPS or an address: then undo is only complete before the next exchange. Only moving the point again, an explicit list import or undo changes a protected position.
- **ETRS import** (`src/lib/utm.js`, `src/lib/tabelle.js`): columns "Rechtswert"/"Hochwert" (also "Ostwert"/"Nordwert", "Ost"/"Nord", "East"/"North", "E"/"N"; short names only as the whole cell; "X"/"Y" follow the German survey convention X = Hochwert, and swapped columns are detected by the number of digits) are converted from UTM to latitude/longitude (inverse transverse Mercator, Krüger series on GRS80, checked against pyproj within millimetres). An 8-digit easting carries the zone ("32535000"), a 6-digit one is read as zone 32 (Annahme for Lower Saxony). ETRS89 is taken as WGS84 (difference under 1 m). A 7-digit easting is the old Gauß-Krüger system: not converted, the row gets a hint. Rows outside Germany's bounding box (swapped columns) get a hint as well. "Breite"/"Länge" win if a file has both.
- **Map editing** (*Karte → Positionen bearbeiten*, off by default): all register hydrants of the selected area as draggable markers (blue = protected, grey = GPS/list, light = address). Dropping a marker, the coordinate fields in its popup or "Ohne Position → Auf Karte setzen" plus a tap store `quelle: 'manuell'` as a new entry version (synced like any edit). "Rückgängig" restores the previous position of the last change.

## In the field

- **Nearest first** (*Liste → Nächste zuerst*, `src/lib/unterwegs.js`): one GPS fix (no tracking), open register hydrants sorted by straight-line distance, with direction in 8 sectors. Hydrants without position come last. The position is refreshed only on request.
- **Navigation link:** Apple Maps on iPhone/iPad/Mac (`maps.apple.com/?daddr=…&dirflg=w`), otherwise Google Maps (`google.com/maps/dir/?api=1&destination=…&travelmode=walking`). Both open the installed app or the website; only the target coordinates are passed.
- **Defects from earlier years** (`letzterMangel`): the form shows the latest earlier record of the same number with "Schaden" or "nicht auffindbar". The answer is stored in the record as `vorjahr: {jahr, seit, ergebnis: 'behoben'|'besteht', mangel}` and synced like any other field. `seit` keeps the first year of a defect that persists over several years. The report adds "Mangel aus 2026 behoben" or "besteht weiter (seit …)" to "Sonstiges".

## Map

Leaflet 1.9 with OpenStreetMap tiles (`src/components/Karte.svelte`), loaded only when the tab is opened. Markers are coloured by result, a yellow ring marks duplicates or nearby records, open register hydrants are grey (the popup says whether the position comes from GPS or the address). Filters: year, result, area.

Viewed tiles are cached by the service worker (CacheFirst, max. 1000 tiles, 30 days, CORS responses only); there is no prefetching (OSM tile usage policy). In dark mode the tiles are shown inverted.

## Sync without a server

Export format (`src/lib/austausch.js`): ZIP with `daten.json` (`format: "hydrantenkontrolle"`, `formatVersion: 1`) and `fotos/<fotoId>.jpg`. `daten.json` also carries the full register (`verzeichnis`, including tombstones). Export goes through the share sheet; the fallback download has to be confirmed before records count as exported.

Merging (`src/lib/merge.js`, `src/lib/verzeichnis.js`):

- Records are matched by UUID, register entries by normalised number; importing the same file again is harmless.
- The version with the later `geaendert` timestamp wins. Each edit gets a timestamp strictly later than the version it replaces, so a device whose clock is behind cannot lose its own edit.
- Deleting creates a tombstone (`geloescht: true`) so the deletion reaches other devices.
- Photos missing in one file are filled in when a later file contains them.
- "Neue Erfassungen exportieren" contains only changed records; "Alles exportieren" contains the whole state, including the register (also on a device without records).

## Duplicates

| Case | Detection | Action |
|---|---|---|
| Same record imported twice | record UUID | stored once |
| Same hydrant twice in a year, same number | normalised number + local calendar year | marked in the list |
| Same hydrant, number missing or different | GPS within 20 m in the same year (`NAEHE_METER` in `src/lib/merge.js`) | marked as "derselbe Hydrant?" |
| New record near an existing one | GPS within 20 m, any year | hint in the form, button to reuse number, type and street |

The 20 m radius is an assumption: phone GPS is typically off by 5 to 15 m, while hydrants in built-up areas are usually 80 to 150 m apart. Nothing is merged automatically.

## Evaluation

- **Report** (*Austausch → Bericht mit Fotos*, `src/components/Bericht.svelte`): print view like the Wasserwerk form, one table per area, open hydrants marked "offen", optional photo appendix (none / defects only / all). Saved as PDF through the browser's print dialog (A4 landscape).
- **Defect report** (*Bericht → Inhalt: nur Mängel*, `src/lib/meldung.js`): only hydrants with "Schaden" or "nicht auffindbar", with an OpenStreetMap link per hydrant (GPS of the record, else the register position). "E-Mail vorbereiten" opens a `mailto:` draft with subject and text and no recipient; attachments cannot be added this way, so the PDF is attached by hand. Some mail apps cut very long `mailto:` bodies, hence "Text kopieren".
- **CSV** for Excel: semicolon, UTF-8 with BOM, formula-like cells escaped.
- **Photo ZIP:** files named `<number>_<date>_<n>.jpg`.
