# Hydrantenkontrolle

Progressive web app for the fire brigade's annual hydrant inspection. Runs offline in the browser (Android/iOS) without a server; data stays on the device until it is exported. The user interface is German.

Live: https://kommerzienrat.github.io/hydrantenkontrollapp/

## Workflow

1. **Prepare** (coordinator): import the hydrant list (Excel/CSV, scanned PDF or photo), locate the addresses, split the list into areas and send it to all groups via *Austausch → Alles exportieren*.
2. **Inspect** (groups): import the file, choose the own area under *Einstellungen → Mein Bereich*, inspect the open hydrants.
3. **Collect** (coordinator): every group exports after an inspection day; the coordinator imports all ZIP files and creates the report.

## Features

| Area | What it does |
|---|---|
| Capture | Number, type, street, result (OK / Schaden / nicht auffindbar), damage checklist following the Wasserwerk form, free text, photos, GPS |
| Hydrant register | List of hydrants to inspect with progress per year and area; import from Excel/CSV or, via in-browser OCR, from a scanned PDF or photo; adds inspected hydrants missing in the list; keeps the GPS position of each hydrant; export as CSV with coordinates |
| Areas | Proposal by position (address or GPS) or by street, adjustable per street or hydrant |
| In the field | Open hydrants sorted by distance from the current position with direction and a navigation link (Apple Maps / Google Maps); last year's defect shown in the form and marked "behoben" or "besteht weiter" |
| Map | OpenStreetMap with results, open hydrants and area filter; viewed tiles stay available offline |
| Sync | ZIP export/import between devices, no server; duplicates are detected |
| Evaluation | Report like the Wasserwerk form with photos (print to PDF), defect report for the Wasserwerk as PDF, e-mail draft or text, CSV for Excel, photo ZIP |

Details on import, geocoding, sync and duplicate detection: [docs/technik.md](docs/technik.md).

## Development

```bash
npm install
npm run dev
npm test     # node:test, pure modules only
```

`npm run dev` and `npm run build` first copy the OCR runtime to `public/ocr/` (`scripts/ocr-dateien.mjs`).

## Deployment

Every push to `main` builds the app and publishes it to GitHub Pages via GitHub Actions (*Settings → Pages → Source: GitHub Actions*).

## Data protection

- Hydrant lists (locations) do not belong in the repository. They are imported at runtime and stay on the devices (IndexedDB, export files). Tests use synthetic data only.
- External services: OpenStreetMap tiles (map) and Nominatim (address lookup, started explicitly; sends street, town and postcode). Navigation links open Apple Maps or Google Maps with the hydrant's coordinates only when tapped.

## Open points

- The extra entries of the damage catalogue (`src/lib/katalog.js`) should be confirmed by the fire brigade.
- Hydrant type (Unterflur/Überflur) is not derived from the number suffix (`H`/`U`/`Ü`); its meaning is not confirmed.
