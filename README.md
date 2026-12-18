# Hydrantenkontrolle

Progressive Web App für die jährliche Hydrantenkontrolle der Feuerwehr. Läuft offline im Browser (Android/iOS), ohne Server; Daten bleiben bis zum Export auf dem Gerät.

## Funktionen

- **Erfassen:** Hydranten-Nummer, Typ (Unterflur/Überflur), Straße, Befund (OK / Schaden / nicht auffindbar), Schadens-Checkliste, Freitext, mehrere Fotos (Kamera oder Galerie).
- **GPS:** Beim Anlegen eines neuen Hydranten wird die Position automatisch erfasst (abschaltbar unter *Einstellungen*), jederzeit neu erfassbar.
- **Fotos** werden im Browser auf 1600 px lange Kante und JPEG-Qualität 80 % verkleinert (`src/lib/geraet.js`).
- **Speicher:** IndexedDB im Browser (`src/lib/db.js`), Einstellungen in `localStorage`.
- **Austausch/Sync:** Export als ZIP über das Teilen-Menü (Fallback: Download). Jedes Gerät kann beliebig viele Export-Dateien einlesen.
- **Auswertung:** CSV für Excel (Semikolon, UTF-8 mit BOM), Foto-ZIP mit Dateinamen `<Nr>_<Datum>_<n>.jpg`, Markierung von Doppelprüfungen (gleiche Nummer im selben Jahr).

## Sync ohne Server

Export-Format (`src/lib/austausch.js`): ZIP mit `daten.json` (`format: "hydrantenkontrolle"`, `formatVersion: 1`) und `fotos/<fotoId>.jpg`.

Zusammenführen (`src/lib/merge.js`):

- Datensätze werden über ihre UUID erkannt; dieselbe Datei mehrfach einzulesen ist unschädlich.
- Bei zwei Versionen gewinnt die mit dem späteren Zeitstempel `geaendert` (Uhrzeit des Handys).
- Löschen erzeugt einen Lösch-Eintrag (`geloescht: true`), damit die Löschung auch auf anderen Geräten ankommt.
- „Neue Erfassungen exportieren“ enthält nur seit dem letzten Export geänderte Datensätze; „Alles exportieren“ den gesamten Stand des Geräts (z. B. die zusammengeführten Daten vom PC).

Typischer Ablauf: Jeder Kamerad exportiert nach dem Einsatztag und schickt die ZIP an die Sammelstelle; dort werden alle ZIPs unter *Austausch* eingelesen und als CSV/Foto-ZIP ausgewertet.

## Entwicklung

```bash
npm install
npm run dev
```

## Deployment

Jeder Push auf `main` baut die App und veröffentlicht sie über GitHub Actions auf GitHub Pages
(Einstellung: *Settings → Pages → Source: GitHub Actions*).

**Hinweis:** Hydrantenlisten (Standorte) gehören nicht ins Repository. Ein Import von Hydrantenlisten ist bewusst nicht umgesetzt; Hydranten werden direkt vor Ort angelegt.

## Offene Punkte

- Schadenskatalog (`src/lib/katalog.js`) ist ein Entwurf und mit der Wehr bzw. dem Wasserversorger abzustimmen.
- Kartenansicht der Erfassungen (bisher nur Link auf OpenStreetMap pro Erfassung).
