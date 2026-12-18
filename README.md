# Hydrantenkontrolle

Progressive Web App für die jährliche Hydrantenkontrolle der Feuerwehr. Läuft offline im Browser (Android/iOS), ohne Server; Daten bleiben bis zum Export auf dem Gerät.

## Entwicklung

```bash
npm install
npm run dev
```

## Deployment

Jeder Push auf `main` baut die App und veröffentlicht sie über GitHub Actions auf GitHub Pages
(Einstellung: *Settings → Pages → Source: GitHub Actions*).

**Hinweis:** Hydrantenlisten (Standorte) gehören nicht ins Repository, sondern werden als Datei verteilt und in der App importiert.
