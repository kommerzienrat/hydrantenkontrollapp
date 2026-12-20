<script>
  import { onDestroy, untrack } from 'svelte'
  import { strassenName, vorschlag } from '../lib/bereiche.js'
  import { speichereVerzeichnis } from '../lib/db.js'
  import { normNr } from '../lib/merge.js'
  import { pruefeZeilen } from '../lib/ocrZeilen.js'
  import { bereichsName, verzeichnisCsv, vorlageCsv } from '../lib/tabelle.js'
  import { dateiDatum, ladeHerunter } from '../lib/geraet.js'
  import {
    aktiveEintraege,
    bearbeiteEintrag,
    bereichsNamen,
    gleichePosition,
    positionenFuerVerzeichnis,
  } from '../lib/verzeichnis.js'

  let { verzeichnisRoh, erfassungen, einstellungen, ongeaendert, onzurueck, oneinstellungen } = $props()

  let verzeichnis = $derived(aktiveEintraege(verzeichnisRoh))
  // Tombstones included: re-adding a deleted number continues its history.
  let proNr = $derived(new Map(verzeichnisRoh.map((e) => [e.nr, e])))

  // --- Import (scan/photo via OCR, Excel/CSV via tabelle.js) --------------
  let laeuft = $state(false)
  let fortschritt = $state('')
  let fehler = $state('')
  let meldung = $state('')
  /** @type {{ nrAnzeige: string, strasse: string, standort: string, bereich: string, bild: string, seite: number }[]} */
  let zeilen = $state([])
  // 'ocr' | 'tabelle': OCR rows are always checked against the Wasserwerk format.
  let quelle = $state('ocr')
  let hinweise = $derived(pruefeZeilen(zeilen, { wasserwerk: quelle === 'ocr' }))
  let mitHinweis = $derived(hinweise.filter((h) => h.length).length)
  let nurHinweise = $state(false)
  // Show the area column only if the imported file had one.
  let mitBereichSpalte = $derived(zeilen.some((z) => z.bereich))

  function bilderFreigeben() {
    for (const z of zeilen) if (z.bild) URL.revokeObjectURL(z.bild)
  }
  onDestroy(bilderFreigeben)

  async function einlesen(event) {
    const datei = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!datei) return
    laeuft = true
    fehler = ''
    meldung = ''
    bilderFreigeben()
    zeilen = []
    try {
      const { istTabelle, liesTabelle } = await import('../lib/tabelle.js')
      if (istTabelle(datei) || /\.xls$/i.test(datei.name)) {
        fortschritt = 'Lese Tabelle …'
        const t = await liesTabelle(datei)
        quelle = 'tabelle'
        zeilen = t.zeilen.map((z) => ({ ...z, bild: '', seite: 0 }))
        if (!zeilen.length) {
          fehler =
            'Keine Hydranten gefunden. Die Tabelle braucht eine Kopfzeile mit „Hydranten-Nr.“ und „Straße“ oder „Standort“, oder Hydranten-Nummern in der ersten Spalte.'
          return
        }
        const namen = {
          nr: 'Nummer',
          strasse: 'Straße',
          hausnr: 'Hausnummer',
          standort: 'Standort',
          bereich: 'Bereich',
          lat: 'Breite',
          lon: 'Länge',
          ost: 'Rechtswert',
          nord: 'Hochwert',
          quelle: 'Quelle',
        }
        const mitKoordinaten = zeilen.filter((z) => z.position).length
        meldung = t.kopf
          ? `Spalten erkannt${t.blatt ? ` (Blatt „${t.blatt}“)` : ''}: ` +
            Object.keys(namen)
              .filter((rolle) => t.spalten[rolle] !== undefined)
              .map((rolle) => `${namen[rolle]} = „${t.kopf[t.spalten[rolle]]}“`)
              .join(', ') +
            (mitKoordinaten ? `. ${mitKoordinaten} Zeilen mit Koordinaten.` : '')
          : 'Keine Kopfzeile gefunden: Spalten 1 bis 3 als Nummer, Straße und Standort gelesen.'
        return
      }
      const { liesListe } = await import('../lib/ocr.js')
      quelle = 'ocr'
      const gelesen = await liesListe(datei, (t) => (fortschritt = t))
      zeilen = gelesen.map(({ nrAnzeige, strasse, standort, bild, seite }) => ({
        nrAnzeige,
        strasse,
        standort,
        bereich: '',
        bild,
        seite,
      }))
      if (!zeilen.length) {
        fehler =
          'Keine Hydranten-Nummern erkannt. Tipp: Scan mit mindestens 300 dpi oder ein scharfes, gerades Foto verwenden.'
      }
    } catch (err) {
      fehler = 'Einlesen fehlgeschlagen: ' + err.message
    } finally {
      laeuft = false
      fortschritt = ''
    }
  }

  function zeileHinzufuegen() {
    zeilen.push({ nrAnzeige: '', strasse: '', standort: '', bereich: '', bild: '', seite: 0 })
  }

  function zeileEntfernen(i) {
    if (zeilen[i].bild) URL.revokeObjectURL(zeilen[i].bild)
    zeilen.splice(i, 1)
  }

  async function uebernehmen() {
    const gueltig = zeilen.filter((z) => normNr(z.nrAnzeige))
    if (
      mitHinweis > 0 &&
      !confirm(`${mitHinweis} Zeilen haben noch Hinweise (gelb markiert). Trotzdem übernehmen?`)
    ) {
      return
    }
    // Rows update existing entries or create new ones; the area is only set
    // if the file has one, otherwise kept. Entries missing in the file stay untouched.
    const neu = new Map()
    for (const z of gueltig) {
      const nr = normNr(z.nrAnzeige)
      const alt = neu.get(nr) ?? proNr.get(nr)
      const aenderung = { nrAnzeige: z.nrAnzeige.trim(), strasse: z.strasse.trim(), standort: z.standort.trim() }
      const bereich = bereichsName(z.bereich ?? '')
      if (bereich) aenderung.bereich = bereich
      // Coordinates only if the file has them; otherwise the stored position
      // stays. The same place (own export read back) keeps its time stamp.
      const p = z.position
      const unveraendert = !p || gleichePosition(alt?.position, p)
      if (!unveraendert) aenderung.position = { lat: p.lat, lon: p.lon, quelle: p.quelle, zeit: new Date().toISOString() }
      if (
        alt &&
        !alt.geloescht &&
        unveraendert &&
        Object.entries(aenderung).every(([k, v]) => (alt[k] ?? '') === v)
      ) {
        continue
      }
      neu.set(nr, bearbeiteEintrag(alt, aenderung, einstellungen.erfasser))
    }
    try {
      await speichereVerzeichnis($state.snapshot([...neu.values()]))
      await ongeaendert()
      meldung = `${neu.size} Einträge übernommen (${gueltig.length - neu.size} unverändert).`
      bilderFreigeben()
      zeilen = []
    } catch (err) {
      fehler = 'Speichern fehlgeschlagen: ' + err.message
    }
  }

  // --- Register and areas ---------------------------------------------
  let anzahl = $state(4)
  let bereichMeldung = $state('')
  let positionen = $derived(positionenFuerVerzeichnis(verzeichnis, erfassungen))

  // --- Geocoding of addresses ---------------------------------------------
  let ort = $state(untrack(() => einstellungen.ort ?? ''))
  let plz = $state(untrack(() => einstellungen.plz ?? ''))
  let verortet = $derived(verzeichnis.filter((e) => e.position).length)
  // GPS and list positions are exact: the address lookup never replaces them.
  const genau = (e) => e.position && e.position.quelle !== 'adresse'
  let genauVerortet = $derived(verzeichnis.filter(genau).length)
  let geoLaeuft = $state(null)
  let geoFortschritt = $state('')
  let geoMeldung = $state(null)

  async function adressenVerorten(alle) {
    const auswahl = alle ? verzeichnis.filter((e) => !genau(e)) : verzeichnis.filter((e) => !e.position)
    if (!auswahl.length || !ort.trim()) return
    oneinstellungen({ ort: ort.trim(), plz: plz.trim() })
    geoLaeuft = new AbortController()
    geoMeldung = null
    try {
      const { verorte } = await import('../lib/geokodierung.js')
      let ergebnis
      let abbruch = null
      try {
        ergebnis = await verorte(
          auswahl,
          { ort: ort.trim(), plz: plz.trim() },
          (t) => (geoFortschritt = t),
          geoLaeuft.signal,
        )
      } catch (err) {
        // Keep what was found before the failure or the cancel.
        if (!err.teilergebnis) throw err
        ergebnis = err.teilergebnis
        abbruch = err
      }
      // Build on the current version: entries edited or deleted while the
      // lookup ran (it takes about a second per address) are left alone.
      const aktuell = (e) => {
        const jetzt = proNr.get(e.nr)
        return jetzt && !jetzt.geloescht && jetzt.geaendert === e.geaendert ? jetzt : null
      }
      await speichere(
        auswahl
          .filter((e) => ergebnis.positionen.has(e.nr) && aktuell(e))
          .map((e) => {
            const p = ergebnis.positionen.get(e.nr)
            return bearbeiteEintrag(aktuell(e), { position: { lat: p.lat, lon: p.lon, quelle: 'adresse', zeit: new Date().toISOString() } }, einstellungen.erfasser)
          }),
      )
      if (abbruch) {
        geoMeldung = {
          art: abbruch.name === 'AbortError' ? 'warnung' : 'fehler',
          text:
            (abbruch.name === 'AbortError' ? 'Abgebrochen. ' : `Unterbrochen: ${abbruch.message} `) +
            `${ergebnis.positionen.size} Positionen gespeichert; „Fehlende verorten“ setzt fort.`,
        }
        return
      }
      const name = (nr) => verzeichnis.find((e) => e.nr === nr)?.nrAnzeige ?? nr
      const fehlt = [...ergebnis.nichtGefunden, ...ergebnis.ausreisser]
      geoMeldung = {
        art: fehlt.length ? 'warnung' : 'erfolg',
        text:
          `${ergebnis.positionen.size} von ${auswahl.length} Adressen gefunden.` +
          (ergebnis.ausreisser.length ? ` ${ergebnis.ausreisser.length} Treffer lagen weit entfernt und wurden verworfen.` : '') +
          (fehlt.length ? ` Ohne Position: ${fehlt.map(name).join(', ')}.` : ''),
      }
    } catch (err) {
      geoMeldung =
        err.name === 'AbortError'
          ? { art: 'warnung', text: 'Abgebrochen, nichts gespeichert.' }
          : { art: 'fehler', text: 'Verorten fehlgeschlagen: ' + err.message }
    } finally {
      geoLaeuft = null
      geoFortschritt = ''
    }
  }
  onDestroy(() => geoLaeuft?.abort())
  let namen = $derived(
    [...new Set([...bereichsNamen(anzahl), ...verzeichnis.map((e) => e.bereich).filter(Boolean)])].sort(),
  )
  let proBereich = $derived.by(() => {
    const m = new Map()
    for (const e of verzeichnis) m.set(e.bereich || '–', (m.get(e.bereich || '–') ?? 0) + 1)
    return [...m].sort((a, b) => a[0].localeCompare(b[0]))
  })
  let strassen = $derived.by(() => {
    const m = new Map()
    for (const e of verzeichnis) {
      const key = strassenName(e.strasse) || '(ohne Straße)'
      if (!m.has(key)) m.set(key, { name: e.strasse.replace(/\s+\d+\s*[a-z]?$/i, '') || '(ohne Straße)', eintraege: [] })
      m.get(key).eintraege.push(e)
    }
    return [...m.values()]
  })

  async function speichere(eintraege) {
    if (!eintraege.length) return
    try {
      // Entries derive from reactive state; IndexedDB cannot clone proxies
      // (nested "position" objects would fail), so store plain copies.
      await speichereVerzeichnis($state.snapshot(eintraege))
      await ongeaendert()
    } catch (err) {
      fehler = 'Speichern fehlgeschlagen: ' + err.message
    }
  }

  async function vorschlagAnwenden() {
    if (
      verzeichnis.some((e) => e.bereich) &&
      !confirm('Die bisherige Aufteilung wird überschrieben. Fortfahren?')
    ) {
      return
    }
    const { zuordnung, art } = vorschlag(verzeichnis, positionen, anzahl)
    await speichere(
      verzeichnis
        .filter((e) => zuordnung.get(e.nr) !== e.bereich)
        .map((e) => bearbeiteEintrag(e, { bereich: zuordnung.get(e.nr) }, einstellungen.erfasser)),
    )
    bereichMeldung =
      art === 'geografisch'
        ? 'Räumlich aufgeteilt (GPS der letzten Prüfungen, sonst Adresse).'
        : 'Aufgeteilt nach Straßen in Reihenfolge der Nummern, weil zu wenige Positionen bekannt sind. Tipp: vorher „Adressen verorten“.'
  }

  function bereichFuer(eintraege, bereich) {
    return speichere(
      eintraege
        .filter((e) => e.bereich !== bereich)
        .map((e) => bearbeiteEintrag(e, { bereich }, einstellungen.erfasser)),
    )
  }

  function feldAendern(e, feld, wert) {
    if ((e[feld] ?? '') === wert.trim()) return
    return speichere([bearbeiteEintrag(e, { [feld]: wert.trim() }, einstellungen.erfasser)])
  }

  function eintragLoeschen(e) {
    if (!confirm(`Hydrant ${e.nrAnzeige} aus dem Verzeichnis löschen? Erfassungen bleiben erhalten.`)) return
    return speichere([bearbeiteEintrag(e, { geloescht: true }, einstellungen.erfasser)])
  }

  function alleLoeschen() {
    if (!confirm(`Alle ${verzeichnis.length} Einträge des Verzeichnisses löschen? Erfassungen bleiben erhalten.`)) return
    return speichere(verzeichnis.map((e) => bearbeiteEintrag(e, { geloescht: true }, einstellungen.erfasser)))
  }

  let neuNr = $state('')
  let neuStrasse = $state('')
  let neuStandort = $state('')

  async function neuHinzufuegen(event) {
    event.preventDefault()
    const nr = normNr(neuNr)
    if (!nr) return
    const alt = proNr.get(nr)
    if (alt && !alt.geloescht) {
      fehler = `Nummer ${neuNr.trim()} ist schon im Verzeichnis.`
      return
    }
    fehler = ''
    await speichere([
      bearbeiteEintrag(
        alt,
        { nrAnzeige: neuNr.trim(), strasse: neuStrasse.trim(), standort: neuStandort.trim(), bereich: '' },
        einstellungen.erfasser,
      ),
    ])
    neuNr = neuStrasse = neuStandort = ''
  }
</script>

<div class="titel">
  <button class="sekundaer klein" onclick={onzurueck}>← Zurück</button>
  <h2>Hydrantenverzeichnis</h2>
</div>

{#if fehler}<p class="meldung fehler" role="alert">{fehler}</p>{/if}

<section>
  <h3>Liste einlesen</h3>
  <p>
    <strong>Excel (.xlsx) oder CSV:</strong> Tabelle mit Kopfzeile, z. B. „Hydranten-Nr.“,
    „Straße/Hausnummer“ (oder „Straße“ und „Hausnummer“), „Standort“, optional „Bereich“ sowie
    „Breite“ und „Länge“ oder „Rechtswert“ und „Hochwert“ (ETRS89/UTM32).
  </p>
  <details class="anleitung">
    <summary>So wird die Tabelle vorbereitet</summary>
    <ul>
      <li>Eine Zeile pro Hydrant. Die erste Zeile der Tabelle enthält die Spaltenüberschriften (Titelzeilen darüber sind erlaubt).</li>
      <li>Die Überschriften müssen nicht exakt stimmen, erkannt werden auch die Varianten in der rechten Spalte.</li>
    </ul>
    <table>
      <thead>
        <tr><th>Überschrift</th><th>Pflicht</th><th>Beispiel</th><th>Auch erkannt</th></tr>
      </thead>
      <tbody>
        <tr><td>Hydranten-Nr.</td><td>ja</td><td>08-6280-01-H100</td><td>Hydrant Nr, Nr.</td></tr>
        <tr><td>Straße</td><td>ja¹</td><td>Alter Graben</td><td>Straße/Hausnummer, Adresse</td></tr>
        <tr><td>Hausnummer</td><td>nein</td><td>3</td><td>Haus-Nr., zweite Spalte „Nr.“ (wird an die Straße angehängt)</td></tr>
        <tr><td>Standort</td><td>nein¹</td><td>vor dem Haus, links</td><td>Lage, Beschreibung</td></tr>
        <tr><td>Bereich</td><td>nein</td><td>A</td><td>Gruppe, Bezirk („Bereich A“ wird zu „A“)</td></tr>
        <tr><td>Breite, Länge</td><td>nein</td><td>52,301234 und 9,600123</td><td>Breitengrad/Längengrad, lat/lon; Komma oder Punkt</td></tr>
        <tr><td>Rechtswert, Hochwert</td><td>nein²</td><td>32535000,12 und 5794000,34</td><td>Ostwert/Nordwert, East/North; ETRS89/UTM Zone 32 in Metern, mit oder ohne „32“ vorne</td></tr>
      </tbody>
    </table>
    <p class="leise">
      ¹ Straße oder Standort muss vorhanden sein. ² Koordinaten aus der Vermessung (z. B. ETRS89/UTM32,
      EPSG:25832) gelten als genau und werden nicht durch GPS vor Ort ersetzt. Das alte Gauß-Krüger-Format
      wird nicht umgerechnet.
    </p>
    <ul>
      <li>Weitere Spalten (z. B. OK, Sonstiges) stören nicht und werden ignoriert.</li>
      <li>Hydranten-Nummern in Excel als <strong>Text</strong> formatieren, sonst gehen führende Nullen verloren (0815 wird zu 815).</li>
      <li>Excel: als <strong>.xlsx</strong> speichern, nicht im alten .xls-Format. Bei mehreren Blättern wird das erste mit passender Kopfzeile genommen.</li>
      <li>CSV: Trennzeichen Semikolon, Komma oder Tabulator; „CSV UTF-8“ und normales Excel-CSV gehen beide.</li>
      <li>Erneutes Einlesen aktualisiert Hydranten mit gleicher Nummer. Hydranten, die in der Datei fehlen, bleiben im Verzeichnis. Ohne Bereich-Spalte bleibt die bisherige Aufteilung.</li>
    </ul>
    <button class="sekundaer" onclick={() => ladeHerunter(vorlageCsv(), 'hydrantenverzeichnis_vorlage.csv')}>
      Leere Vorlage herunterladen (CSV)
    </button>
  </details>
  <p>
    <strong>Scan (PDF) oder Foto:</strong> z. B. das Wasserwerk-Formular. Die Texterkennung lädt
    beim ersten Mal ca. 7 MB und braucht etwa 10 bis 30 Sekunden pro Seite.
  </p>
  <p class="leise">
    Alles läuft nur in diesem Browser, nichts wird hochgeladen. Danach die Zeilen prüfen und
    korrigieren.
  </p>
  <label class="dateiknopf" class:gesperrt={laeuft}>
    {laeuft ? 'Lese ein …' : 'Excel, CSV, PDF oder Bild auswählen'}
    <input
      type="file"
      accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/pdf,.pdf,image/*"
      disabled={laeuft}
      onchange={einlesen}
    />
  </label>
  {#if fortschritt}<p class="meldung" aria-live="polite">{fortschritt}</p>{/if}
  {#if meldung}<p class="meldung erfolg">{meldung}</p>{/if}

  {#if zeilen.length}
    <p>
      <strong>{zeilen.length} Zeilen erkannt</strong>{#if mitHinweis}, davon {mitHinweis} mit Hinweis (gelb){/if}.
      {#if zeilen.some((z) => z.bild)}Ausschnitt oben, erkannter Text darunter.{/if}
    </p>
    {#if mitHinweis}
      <label class="schalter">
        <input type="checkbox" bind:checked={nurHinweise} /> Nur Zeilen mit Hinweis zeigen
      </label>
    {/if}
    <ol class="korrektur">
      {#each zeilen as z, i (z)}
        {#if !nurHinweise || hinweise[i].length}
          <li class:hinweis={hinweise[i].length}>
            {#if z.bild}<img src={z.bild} alt="Ausschnitt Seite {z.seite}" />{/if}
            <div class="felder" class:mit-bereich={mitBereichSpalte}>
              <input
                type="text"
                bind:value={z.nrAnzeige}
                aria-label="Hydranten-Nummer"
                class="nr"
                class:ungueltig={hinweise[i].some((h) => h.startsWith('Nummer'))}
              />
              <input type="text" bind:value={z.strasse} aria-label="Straße" placeholder="Straße" />
              <input type="text" bind:value={z.standort} aria-label="Standort" placeholder="Standort" />
              {#if mitBereichSpalte}
                <input type="text" bind:value={z.bereich} aria-label="Bereich" placeholder="Ber." class="bereich" />
              {/if}
              <button class="sekundaer klein" aria-label="Zeile entfernen" onclick={() => zeileEntfernen(i)}>✕</button>
            </div>
            {#if hinweise[i].length}<p class="leise">⚠ {hinweise[i].join(' · ')}</p>{/if}
          </li>
        {/if}
      {/each}
    </ol>
    <div class="knoepfe">
      <button class="sekundaer" onclick={zeileHinzufuegen}>+ Zeile</button>
      <button onclick={uebernehmen}>In Verzeichnis übernehmen</button>
    </div>
  {/if}
</section>

<section>
  <h3>Adressen verorten</h3>
  {#if verzeichnis.length === 0}
    <p class="leise">Erst eine Liste einlesen oder Hydranten unten hinzufügen.</p>
  {:else}
    <p>
      Sucht die Adressen auf OpenStreetMap, damit die Bereiche schon im ersten Jahr räumlich
      aufgeteilt werden und offene Hydranten auf der Karte erscheinen. Die Position ist nur
      ungefähr (Haus bzw. Straße); das GPS einer Prüfung vor Ort ersetzt sie später.
    </p>
    <p class="leise">
      Dabei werden Straße mit Hausnummer, Ort und PLZ an nominatim.openstreetmap.org gesendet,
      sonst nichts. Etwa 1 Sekunde pro Adresse. Daten © OpenStreetMap-Mitwirkende (ODbL).
    </p>
    <div class="reihe">
      <label class="feld">Ort <input type="text" bind:value={ort} placeholder="z. B. Gehrden" /></label>
      <label class="feld">PLZ <input type="text" bind:value={plz} inputmode="numeric" placeholder="z. B. 33034" /></label>
    </div>
    <p class="leise">
      {verortet} von {verzeichnis.length} Einträgen haben eine Position{#if genauVerortet}, davon
        {genauVerortet} genau (GPS oder Liste); diese werden nicht neu verortet{/if}.
    </p>
    <div class="knoepfe">
      {#if geoLaeuft}
        <button class="sekundaer" onclick={() => geoLaeuft.abort()}>Abbrechen</button>
      {:else}
        <button onclick={() => adressenVerorten(false)} disabled={!ort.trim() || verortet === verzeichnis.length}>
          Fehlende verorten ({verzeichnis.length - verortet})
        </button>
        {#if verortet > genauVerortet}
          <button class="sekundaer" onclick={() => adressenVerorten(true)} disabled={!ort.trim()}>Alle neu verorten</button>
        {/if}
      {/if}
    </div>
    {#if geoFortschritt}<p class="meldung" aria-live="polite">{geoFortschritt}</p>{/if}
    {#if geoMeldung}<p class="meldung {geoMeldung.art}">{geoMeldung.text}</p>{/if}
  {/if}
</section>

<section>
  <h3>Bereiche für die Gruppen</h3>
  {#if verzeichnis.length === 0}
    <p class="leise">Erst eine Liste einlesen oder Hydranten unten hinzufügen.</p>
  {:else}
    <p>
      Jede Gruppe prüft ihren Bereich. Die Aufteilung kommt mit dem Export auf alle Geräte; dort
      unter <em>Einstellungen → Mein Bereich</em> den eigenen Bereich wählen.
    </p>
    <div class="reihe">
      <label class="feld">
        Anzahl Gruppen
        <select bind:value={anzahl}>
          {#each [2, 3, 4, 5, 6, 8] as n (n)}<option value={n}>{n}</option>{/each}
        </select>
      </label>
      <button onclick={vorschlagAnwenden}>Aufteilung vorschlagen</button>
    </div>
    {#if bereichMeldung}<p class="meldung">{bereichMeldung}</p>{/if}
    <p class="leise">
      {#each proBereich as [b, n], i (b)}{i ? ' · ' : ''}{b === '–' ? 'ohne Bereich' : `Bereich ${b}`}: {n}{/each}
    </p>

    <details>
      <summary>Nach Straßen umverteilen ({strassen.length} Straßen)</summary>
      <ul class="strassen">
        {#each strassen as s (s.name)}
          {@const bereiche = [...new Set(s.eintraege.map((e) => e.bereich))]}
          <li>
            <span>{s.name} <span class="leise">({s.eintraege.length})</span></span>
            <select
              value={bereiche.length === 1 ? bereiche[0] : '*'}
              aria-label="Bereich für {s.name}"
              onchange={(e) => bereichFuer(s.eintraege, e.currentTarget.value)}
            >
              {#if bereiche.length > 1}<option value="*" disabled>gemischt</option>{/if}
              <option value="">–</option>
              {#each namen as b (b)}<option value={b}>{b}</option>{/each}
            </select>
          </li>
        {/each}
      </ul>
    </details>
    <p class="meldung warnung">
      Nach dem Aufteilen unter <em>Austausch → Alles exportieren</em> die Datei an alle Gruppen
      schicken. Diese lesen sie unter <em>Zusammenführen</em> ein.
    </p>
  {/if}
</section>

<section>
  <h3>Einträge ({verzeichnis.length})</h3>
  {#if verzeichnis.length}
    <p class="leise">
      Die GPS-Position jeder Prüfung wird automatisch im Verzeichnis gespeichert und mit ihm
      synchronisiert, außer die Position wurde auf der Karte gesetzt oder stammt aus der Vermessung.
      Positionen korrigieren: <em>Karte → Positionen bearbeiten</em>. Der Export enthält alle Hydranten
      mit Breite, Länge und Quelle, z. B. für das Wasserwerk, und lässt sich hier wieder einlesen.
    </p>
    <button
      class="sekundaer"
      onclick={() => ladeHerunter(verzeichnisCsv(verzeichnis, positionen), `hydrantenverzeichnis_${dateiDatum()}.csv`)}
    >
      Verzeichnis mit Koordinaten exportieren (CSV)
    </button>
    <details>
      <summary>Alle Einträge bearbeiten</summary>
      <ul class="eintraege">
        {#each verzeichnis as e (e.nr)}
          <li>
            <strong>{e.nrAnzeige}</strong>
            <input
              type="text"
              value={e.strasse}
              aria-label="Straße {e.nrAnzeige}"
              onchange={(ev) => feldAendern(e, 'strasse', ev.currentTarget.value)}
            />
            <input
              type="text"
              value={e.standort}
              aria-label="Standort {e.nrAnzeige}"
              onchange={(ev) => feldAendern(e, 'standort', ev.currentTarget.value)}
            />
            <select
              value={e.bereich}
              aria-label="Bereich {e.nrAnzeige}"
              onchange={(ev) => bereichFuer([e], ev.currentTarget.value)}
            >
              <option value="">–</option>
              {#each namen as b (b)}<option value={b}>{b}</option>{/each}
            </select>
            <button class="sekundaer klein" aria-label="{e.nrAnzeige} löschen" onclick={() => eintragLoeschen(e)}>✕</button>
          </li>
        {/each}
      </ul>
      <button class="sekundaer loeschen" onclick={alleLoeschen}>Ganzes Verzeichnis löschen</button>
    </details>
  {/if}

  <form class="neu" onsubmit={neuHinzufuegen}>
    <strong>Hydrant hinzufügen</strong>
    <input type="text" bind:value={neuNr} placeholder="Nummer, z. B. 08-6280-01-H100" aria-label="Nummer" />
    <input type="text" bind:value={neuStrasse} placeholder="Straße / Hausnummer" aria-label="Straße" />
    <input type="text" bind:value={neuStandort} placeholder="Standort" aria-label="Standort" />
    <button type="submit" class="sekundaer" disabled={!neuNr.trim()}>Hinzufügen</button>
  </form>
</section>

<style>
  .titel {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .titel h2 {
    margin: 0;
  }
  section {
    display: grid;
    gap: 0.6rem;
    padding: 1rem 0;
    border-bottom: 1px solid var(--linie);
  }
  h3,
  p {
    margin: 0;
  }
  .anleitung {
    padding: 0.5rem 0.75rem;
    border: 2px solid var(--linie);
    border-radius: 10px;
  }
  .anleitung ul {
    margin: 0.5rem 0;
    padding-left: 1.25rem;
  }
  .anleitung table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9rem;
    margin: 0.5rem 0;
  }
  .anleitung th,
  .anleitung td {
    border: 1px solid var(--linie);
    padding: 0.25rem 0.4rem;
    text-align: left;
    vertical-align: top;
  }
  .gesperrt {
    opacity: 0.6;
    pointer-events: none;
  }
  .korrektur {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.6rem;
  }
  .korrektur li {
    display: grid;
    gap: 0.3rem;
    padding: 0.5rem;
    border: 2px solid var(--linie);
    border-radius: 10px;
  }
  .korrektur li.hinweis {
    border-color: var(--orange);
    background: var(--warnung-bg);
  }
  .korrektur img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: 4px;
    background: #fff;
  }
  .felder {
    display: grid;
    grid-template-columns: 11rem 1.3fr 2fr auto;
    gap: 0.4rem;
  }
  .felder.mit-bereich {
    grid-template-columns: 11rem 1.3fr 2fr 4rem auto;
  }
  @media (max-width: 640px) {
    .felder,
    .felder.mit-bereich {
      grid-template-columns: 1fr auto;
    }
    .felder input:not(.nr, .bereich) {
      grid-column: 1 / -1;
    }
  }
  .nr.ungueltig {
    border-color: var(--orange);
    outline: 2px solid var(--orange);
  }
  .knoepfe,
  .reihe {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: end;
  }
  .knoepfe > *,
  .reihe > * {
    flex: 1 1 12rem;
  }
  .feld {
    display: grid;
    gap: 0.3rem;
    font-weight: 600;
  }
  .schalter {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
    min-height: 44px;
    display: flex;
    align-items: center;
  }
  .strassen,
  .eintraege {
    list-style: none;
    margin: 0 0 0.75rem;
    padding: 0;
    display: grid;
    gap: 0.3rem;
  }
  .strassen li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
  }
  .strassen select {
    width: 6rem;
  }
  .eintraege li {
    display: grid;
    grid-template-columns: 10rem 1fr 1.5fr 4.5rem auto;
    gap: 0.3rem;
    align-items: center;
  }
  @media (max-width: 640px) {
    .eintraege li {
      grid-template-columns: 1fr 4.5rem auto;
      padding-bottom: 0.5rem;
      border-bottom: 1px solid var(--linie);
    }
    .eintraege li input {
      grid-column: 1 / -1;
      grid-row: 2;
    }
    .eintraege li input + input {
      grid-row: 3;
    }
  }
  .neu {
    display: grid;
    gap: 0.4rem;
  }
  .loeschen {
    color: var(--rot-text);
    border-color: var(--rot-text);
  }
</style>
