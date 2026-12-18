# Hydrantenkontrolle

Progressive web app for the fire brigade's annual hydrant inspection. Runs offline in the browser (Android/iOS) without a server; data stays on the device until it is exported. The user interface is German.

Live: https://kommerzienrat.github.io/hydrantenkontrollapp/

## Features

- **Capture:** hydrant number, type (Unterflur/Überflur), street, result (OK / damage / not found), damage checklist, free text, several photos (camera or gallery).
- **GPS:** the position is captured automatically when a new hydrant is created (can be switched off under *Einstellungen*) and can be re-captured at any time. Saving waits for a running GPS request (button "Ohne Position speichern" to skip; overall limit 30 s, because Firefox never answers a dismissed permission prompt).
- **Photos** are downscaled in the browser to 1600 px on the long side, JPEG quality 80 % (`src/lib/geraet.js`).
- **Storage:** IndexedDB in the browser (`src/lib/db.js`), settings in `localStorage`.
- **Exchange/sync:** export as ZIP via the share sheet (fallback: download, which the user has to confirm before records count as exported). Every device can import any number of export files.
- **Evaluation:** CSV for Excel (semicolon, UTF-8 with BOM, formula-like cells escaped), photo ZIP named `<number>_<date>_<n>.jpg`.
- **Dark mode:** follows the system setting by default; *Einstellungen → Darstellung* can force light or dark (`src/app.css`, applied before first paint by `index.html`).
- **Map** (tab *Karte*): Leaflet 1.9 with OpenStreetMap tiles, markers coloured by result, yellow ring for duplicate or nearby records, popup with "Öffnen", filters by year and result, "Mein Standort". Leaflet is loaded only when the tab is opened. Viewed tiles are cached by the service worker (CacheFirst, max. 1000 tiles, 30 days, CORS responses only) so known areas also work offline; there is no prefetching (OSM tile usage policy). In dark mode the tiles are shown inverted.

## Duplicates

| Case | Detection | Action |
|---|---|---|
| Same record imported twice (same file, or via several devices) | record UUID | stored once |
| Same hydrant inspected twice in a year, same number | normalised number (case and spaces ignored) + local calendar year | marked in the list |
| Same hydrant, number missing or different | GPS positions within 20 m in the same year (`NAEHE_METER` in `src/lib/merge.js`) | marked in the list as "derselbe Hydrant?" |
| Creating a hydrant near an existing record | GPS within 20 m, any year | hint in the form, button to reuse number, type and street |

The 20 m radius is an assumption: phone GPS is typically off by 5 to 15 m, while hydrants in built-up areas are usually 80 to 150 m apart. Nothing is merged automatically.

## Sync without a server

Export format (`src/lib/austausch.js`): ZIP with `daten.json` (`format: "hydrantenkontrolle"`, `formatVersion: 1`) and `fotos/<fotoId>.jpg`.

Merging (`src/lib/merge.js`):

- Records are matched by UUID; importing the same file again is harmless.
- Of two versions, the one with the later `geaendert` timestamp wins. Each edit gets a timestamp strictly later than the version it replaces, so a device whose clock is behind cannot lose its own edit.
- Deleting creates a tombstone (`geloescht: true`) so the deletion reaches other devices as well.
- Photos missing in one file are filled in when a later file contains them.
- "Neue Erfassungen exportieren" contains only records changed since the last export; "Alles exportieren" contains the whole state of the device (e.g. the merged data on the PC).

Typical flow: every member exports after an inspection day and sends the ZIP to the collecting person, who imports all ZIPs under *Austausch* and evaluates them as CSV/photo ZIP.

## Development

```bash
npm install
npm run dev
```

## Deployment

Every push to `main` builds the app and publishes it to GitHub Pages via GitHub Actions
(setting: *Settings → Pages → Source: GitHub Actions*).

**Note:** hydrant lists (locations) do not belong in the repository. Importing hydrant lists is deliberately not implemented; hydrants are created on site.

## Open points

- The damage catalogue (`src/lib/katalog.js`) is a draft and needs to be agreed with the fire brigade or the water supplier.
