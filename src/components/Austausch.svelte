<script>
  import {
    erstelleCsv,
    erstelleExport,
    erstelleFotoZip,
    importiereZip,
  } from '../lib/austausch.js'
  import { markiereExportiert } from '../lib/db.js'
  import { dateiDatum, ladeHerunter, lokalesDatum, teileOderLade } from '../lib/geraet.js'

  let {
    erfassungen,
    doppelt,
    unexportiert,
    einstellungen,
    onexportiert,
    ongeaendert,
    verzeichnis,
    onverzeichnis,
    onbericht,
  } = $props()

  let mitBereich = $derived(verzeichnis.filter((e) => e.bereich).length)

  let laeuft = $state('')
  let exportMeldung = $state(null)
  let importErgebnisse = $state([])
  let ziehen = $state(false)

  let proErfasser = $derived.by(() => {
    const m = new Map()
    for (const e of erfassungen) m.set(e.erfasser || '?', (m.get(e.erfasser || '?') ?? 0) + 1)
    return [...m].sort((a, b) => b[1] - a[1])
  })

  async function exportieren(nurNeue) {
    laeuft = 'export'
    exportMeldung = null
    try {
      const ergebnis = await erstelleExport({
        nurNeue,
        erfasser: einstellungen.erfasser,
        geraet: einstellungen.geraet,
      })
      if (!ergebnis) {
        exportMeldung = { art: 'erfolg', text: 'Nichts Neues zu exportieren.' }
        return
      }
      const weg = await teileOderLade(ergebnis.datei)
      if (weg === 'abgebrochen') {
        exportMeldung = { art: 'warnung', text: 'Teilen abgebrochen, nichts als exportiert markiert.' }
        return
      }
      // A fallback download cannot report success (e.g. iOS after a failed
      // share), so let the user confirm before records count as exported.
      if (
        weg === 'heruntergeladen' &&
        !confirm(
          `Wurde die Datei "${ergebnis.datei.name}" gespeichert?\n\nOK: als exportiert markieren.\nAbbrechen: Erfassungen bleiben als "nicht exportiert" stehen.`,
        )
      ) {
        exportMeldung = { art: 'warnung', text: 'Nicht als exportiert markiert. Bitte erneut exportieren.' }
        return
      }
      await markiereExportiert(ergebnis.stand)
      onexportiert()
      await ongeaendert()
      const groesse = ergebnis.datei.size < 1e6 ? `${Math.ceil(ergebnis.datei.size / 1e3)} KB` : `${(ergebnis.datei.size / 1e6).toFixed(1)} MB`
      exportMeldung = {
        art: 'erfolg',
        text:
          weg === 'geteilt'
            ? `${ergebnis.anzahl} Erfassungen${ergebnis.verzeichnisAnzahl ? ` und ${ergebnis.verzeichnisAnzahl} Verzeichniseinträge` : ''} geteilt (${ergebnis.datei.name}, ${groesse}).`
            : `${ergebnis.datei.name} (${groesse}) wurde heruntergeladen. Datei jetzt weiterleiten.`,
      }
    } catch (err) {
      exportMeldung = { art: 'fehler', text: 'Export fehlgeschlagen: ' + err.message }
    } finally {
      laeuft = ''
    }
  }

  async function importieren(dateien) {
    const zips = [...dateien]
    if (!zips.length) return
    laeuft = 'import'
    importErgebnisse = []
    const ergebnisse = []
    for (const datei of zips) {
      try {
        ergebnisse.push({ ok: true, ...(await importiereZip(datei)) })
      } catch (err) {
        ergebnisse.push({ ok: false, datei: datei.name, text: err.message })
      }
    }
    importErgebnisse = ergebnisse
    await ongeaendert()
    laeuft = ''
  }

  function zusammenfassung(r) {
    return [
      `${r.neu} neu`,
      `${r.aktualisiert} aktualisiert`,
      r.geloescht && `${r.geloescht} gelöscht`,
      `${r.unveraendert} bereits vorhanden`,
      `${r.fotos} Fotos`,
      (r.verzeichnisNeu || r.verzeichnisAktualisiert) &&
        `Verzeichnis: ${r.verzeichnisNeu} neu, ${r.verzeichnisAktualisiert} geändert`,
    ]
      .filter(Boolean)
      .join(', ')
  }

  function csvLaden() {
    ladeHerunter(erstelleCsv(erfassungen, doppelt), `hydranten_${dateiDatum()}.csv`)
  }

  async function fotosLaden() {
    laeuft = 'fotos'
    try {
      const blob = await erstelleFotoZip(erfassungen)
      if (blob) ladeHerunter(blob, `hydranten_fotos_${dateiDatum()}.zip`)
      else exportMeldung = { art: 'warnung', text: 'Keine Fotos vorhanden.' }
    } catch (err) {
      exportMeldung = { art: 'fehler', text: 'Foto-ZIP fehlgeschlagen: ' + err.message }
    } finally {
      laeuft = ''
    }
  }
</script>

<section>
  <h2>1. Exportieren (am Handy)</h2>
  <p>
    Erstellt eine ZIP-Datei mit allen Daten und Fotos. Über das Teilen-Menü per Mail, Messenger
    oder Cloud an die Sammelstelle schicken.
  </p>
  <p class="leise">
    {unexportiert > 0 ? `${unexportiert} Änderungen noch nicht exportiert.` : 'Alles exportiert.'}
    {#if einstellungen.letzterExport}Letzter Export: {lokalesDatum(einstellungen.letzterExport)}.{/if}
  </p>
  <div class="knoepfe">
    <button onclick={() => exportieren(true)} disabled={!!laeuft || unexportiert === 0}>
      {laeuft === 'export' ? 'Erstelle …' : 'Neue Erfassungen exportieren'}
    </button>
    <button class="sekundaer" onclick={() => exportieren(false)} disabled={!!laeuft}>
      Alles exportieren
    </button>
  </div>
  {#if exportMeldung}<p class="meldung {exportMeldung.art}">{exportMeldung.text}</p>{/if}
</section>

<section>
  <h2>2. Zusammenführen (am PC oder Handy)</h2>
  <p>
    Export-Dateien von mehreren Handys hier einlesen. Doppelte Einträge werden erkannt; bei
    Änderungen gilt die neueste Version. Dateien können mehrfach und in beliebiger Reihenfolge
    eingelesen werden. Alles bleibt lokal in diesem Browser.
  </p>
  <label
    class="ablage"
    class:ziehen
    ondragover={(e) => {
      e.preventDefault()
      ziehen = true
    }}
    ondragleave={() => (ziehen = false)}
    ondrop={(e) => {
      e.preventDefault()
      ziehen = false
      if (laeuft) return
      importieren(e.dataTransfer.files)
    }}
  >
    <strong>{laeuft === 'import' ? 'Lese ein …' : 'ZIP-Dateien auswählen'}</strong>
    <span class="leise">oder hierher ziehen (mehrere möglich)</span>
    <input
      type="file"
      accept=".zip,application/zip"
      multiple
      disabled={!!laeuft}
      onchange={(e) => {
        importieren(e.currentTarget.files)
        e.currentTarget.value = ''
      }}
    />
  </label>
  {#each importErgebnisse as r, i (i)}
    {#if r.ok}
      <p class="meldung erfolg">
        <strong>{r.datei}</strong>{r.erfasser ? ` (${r.erfasser})` : ''}: {zusammenfassung(r)}.
        {#if r.fotosFehlen}<br />⚠ {r.fotosFehlen} Fotos fehlen in der Datei.{/if}
        {#if r.ungueltig}<br />⚠ {r.ungueltig} ungültige Einträge übersprungen.{/if}
      </p>
    {:else}
      <p class="meldung fehler">{r.text}</p>
    {/if}
  {/each}
</section>

<section>
  <h2>3. Hydrantenverzeichnis und Bereiche</h2>
  <p>
    Liste der zu prüfenden Hydranten, z. B. aus dem Formular des Wasserwerks eingelesen, und
    die Aufteilung in Bereiche für die Gruppen. Wird mit jedem Export weitergegeben.
  </p>
  <p class="leise">
    {verzeichnis.length
      ? `${verzeichnis.length} Hydranten im Verzeichnis, ${mitBereich} davon einem Bereich zugeordnet.`
      : 'Noch kein Verzeichnis auf diesem Gerät.'}
  </p>
  <div class="knoepfe">
    <button class="sekundaer" onclick={onverzeichnis}>Verzeichnis bearbeiten / einlesen</button>
  </div>
</section>

<section>
  <h2>4. Auswertung</h2>
  <p class="leise">
    {erfassungen.length} Erfassungen auf diesem Gerät{#if doppelt.size}, davon {doppelt.size} als
      Doppelprüfung markiert{/if}.
  </p>
  {#if proErfasser.length > 1}
    <ul class="erfasser">
      {#each proErfasser as [name, anzahl] (name)}<li>{name}: {anzahl}</li>{/each}
    </ul>
  {/if}
  <div class="knoepfe">
    <button onclick={onbericht} disabled={!erfassungen.length && !verzeichnis.length}>
      Bericht mit Fotos (PDF)
    </button>
    <button class="sekundaer" onclick={csvLaden} disabled={!erfassungen.length}>
      Tabelle für Excel (CSV)
    </button>
    <button class="sekundaer" onclick={fotosLaden} disabled={!!laeuft || !erfassungen.length}>
      {laeuft === 'fotos' ? 'Erstelle …' : 'Fotos nach Hydranten-Nr. (ZIP)'}
    </button>
  </div>
</section>

<style>
  section {
    padding-bottom: 1rem;
    border-bottom: 1px solid var(--linie);
  }
  section:first-child h2 {
    margin-top: 0;
  }
  p {
    margin: 0 0 0.75rem;
  }
  .knoepfe {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }
  .knoepfe button {
    flex: 1 1 14rem;
  }
  .ablage {
    position: relative;
    display: grid;
    place-items: center;
    gap: 0.25rem;
    min-height: 120px;
    margin-bottom: 0.75rem;
    padding: 1rem;
    border: 3px dashed var(--rand);
    border-radius: 12px;
    text-align: center;
    cursor: pointer;
  }
  .ablage.ziehen {
    border-color: var(--rot);
    background: var(--fehler-bg);
  }
  .ablage input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
  .erfasser {
    margin: 0 0 0.75rem;
    padding-left: 1.25rem;
  }
</style>
