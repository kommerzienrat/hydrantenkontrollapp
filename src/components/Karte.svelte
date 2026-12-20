<script module>
  // Last map view, kept across tab switches (e.g. map -> form -> map) for this
  // page session, so returning does not jump back to the overview.
  let letzteAnsicht = null
  // bereich: null = not chosen yet, then the device's own area is used.
  let letzteFilter = { jahr: String(new Date().getFullYear()), status: '', bereich: null }
</script>

<script>
  import 'leaflet/dist/leaflet.css'
  import { onDestroy, onMount, untrack } from 'svelte'
  import { holePosition, lokalesDatum } from '../lib/geraet.js'
  import { STATUS } from '../lib/katalog.js'
  import { jahrVon, normNr } from '../lib/merge.js'
  import { koordinaten } from '../lib/tabelle.js'
  import {
    GESCHUETZT,
    bearbeiteEintrag,
    erfassungenProNr,
    positionenFuerVerzeichnis,
    quellenText,
  } from '../lib/verzeichnis.js'
  import { istApple, navigationsLink } from '../lib/unterwegs.js'

  let {
    erfassungen,
    verzeichnis = [],
    einstellungen = {},
    doppelt,
    nahe,
    onbearbeiten,
    onpruefen,
    onverzeichnis,
  } = $props()

  // SVG attributes cannot use CSS variables, so the status colours are repeated
  // here (same values as --gruen, --rot, --orange in app.css).
  const FARBE = { OK: '#1e7d32', Schaden: '#c4161c', 'nicht auffindbar': '#b45309' }
  const FARBE_UNBEKANNT = '#6b7280'
  const FARBE_DOPPELT = '#facc15'
  // Edit mode: protected (survey / placed by hand) and approximate (address).
  const FARBE_FEST = '#1d4ed8'
  const FARBE_UNGEFAEHR = '#d1d5db'
  // Fallback view without any data: centre of Germany.
  const START = { lat: 51.16, lon: 10.45, zoom: 6 }

  let container
  let L
  let karte
  let ebene
  let standortEbene
  let bereit = $state(false)
  let ladeFehler = $state('')
  let kachelFehler = $state(false)
  let standortLaeuft = $state(false)
  let standortFehler = $state('')
  let zerstoert = false

  let filterJahr = $state(letzteFilter.jahr)
  let filterStatus = $state(letzteFilter.status)
  let bereiche = $derived([...new Set(verzeichnis.map((e) => e.bereich).filter(Boolean))].sort())
  let filterBereich = $state(
    untrack(() => {
      const b = letzteFilter.bereich ?? einstellungen.bereich ?? ''
      return verzeichnis.some((e) => e.bereich === b) ? b : ''
    }),
  )
  $effect(() => {
    letzteFilter = { jahr: filterJahr, status: filterStatus, bereich: filterBereich }
  })
  // A later import or re-split may remove the selected area.
  $effect(() => {
    if (filterBereich && !bereiche.includes(filterBereich)) filterBereich = ''
  })

  let jahre = $derived(
    [...new Set([String(new Date().getFullYear()), ...erfassungen.map(jahrVon)])].sort().reverse(),
  )
  let imJahr = $derived(
    filterJahr ? erfassungen.filter((e) => jahrVon(e) === filterJahr) : erfassungen,
  )
  let bereichVon = $derived(new Map(verzeichnis.map((e) => [e.nr, e.bereich])))
  let gefiltert = $derived(
    imJahr.filter(
      (e) =>
        (!filterStatus || e.status === filterStatus) &&
        (!filterBereich || bereichVon.get(normNr(e.hydrantNr ?? '')) === filterBereich),
    ),
  )
  // Register hydrants not yet inspected in the selected year (grey markers),
  // at the GPS position of an earlier inspection or else at the geocoded
  // address. Only with a year selected.
  let positionen = $derived(positionenFuerVerzeichnis(verzeichnis, erfassungen))
  let offene = $derived.by(() => {
    if (!filterJahr || (filterStatus && filterStatus !== 'offen')) return []
    const geprueft = erfassungenProNr(erfassungen, filterJahr)
    return verzeichnis
      .filter((e) => (!filterBereich || e.bereich === filterBereich) && !geprueft.has(e.nr) && positionen.has(e.nr))
      .map((e) => ({ eintrag: e, position: positionen.get(e.nr) }))
  })
  // --- Editing positions (coordinator at the PC) ----------------------------
  // Off by default, so nobody in the field moves a hydrant by accident.
  let bearbeiten = $state(false)
  let imBereich = $derived(verzeichnis.filter((e) => !filterBereich || e.bereich === filterBereich))
  let bearbeitbar = $derived(
    imBereich.filter((e) => positionen.has(e.nr)).map((e) => ({ eintrag: e, position: positionen.get(e.nr) })),
  )
  let ohneStandort = $derived(imBereich.filter((e) => !positionen.has(e.nr)))
  // Number of a hydrant without position waiting for a tap on the map.
  let platzieren = $state('')
  let auswahlOhne = $state('')
  // Last change, for undo: { nr, nrAnzeige, vorher }.
  let letzteAenderung = $state(null)
  let speicherFehler = $state('')
  $effect(() => {
    if (bearbeiten) return
    platzieren = ''
    letzteAenderung = null
  })

  let mitPosition = $derived(gefiltert.filter((e) => e.position))
  let ohnePosition = $derived(filterStatus === 'offen' ? 0 : gefiltert.length - mitPosition.length)

  onMount(async () => {
    try {
      // Loaded on demand: Leaflet is only needed when the map tab is opened.
      L = (await import('leaflet')).default
    } catch (err) {
      ladeFehler = 'Karte konnte nicht geladen werden: ' + err.message
      return
    }
    if (zerstoert) return
    karte = L.map(container, { zoomControl: true })
    if (letzteAnsicht) karte.setView(letzteAnsicht.mitte, letzteAnsicht.zoom)
    else karte.setView([START.lat, START.lon], START.zoom)
    karte.on('moveend', () => {
      letzteAnsicht = { mitte: karte.getCenter(), zoom: karte.getZoom() }
    })
    // OSM tile usage policy: single host, attribution required, no bulk download.
    // crossOrigin makes responses CORS (not opaque) so the service worker cache
    // stores them at their real size.
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      crossOrigin: true,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-Mitwirkende',
    })
      // Reset per load cycle, so a single loaded tile does not hide failures.
      .on('loading', () => (kachelFehler = false))
      .on('tileerror', () => (kachelFehler = true))
      .addTo(karte)
    ebene = L.layerGroup().addTo(karte)
    standortEbene = L.layerGroup().addTo(karte)
    karte.on('click', (ev) => {
      if (!bearbeiten || !platzieren) return
      const e = verzeichnis.find((x) => x.nr === platzieren)
      platzieren = ''
      auswahlOhne = ''
      if (e) setzePosition(e, ev.latlng.lat, ev.latlng.lng)
    })
    bereit = true
  })

  onDestroy(() => {
    zerstoert = true
    karte?.remove()
  })

  // Redraw markers whenever the filtered records change.
  $effect(() => {
    if (!bereit) return
    if (bearbeiten) zeichneBearbeiten(bearbeitbar)
    else zeichne(filterStatus === 'offen' ? [] : mitPosition, offene)
  })

  // Fit the view when the year filter changes, and on first draw unless a
  // previous view was restored.
  let ersterLauf = true
  $effect(() => {
    if (!bereit) return
    filterJahr
    filterBereich
    const wiederhergestellt = ersterLauf && letzteAnsicht
    ersterLauf = false
    if (!wiederhergestellt) untrack(alleZeigen)
  })

  function zeichne(liste, offen) {
    ebene.clearLayers()
    for (const o of offen) {
      L.circleMarker([o.position.lat, o.position.lon], {
        radius: 8,
        weight: 2,
        color: '#ffffff',
        fillColor: FARBE_UNBEKANNT,
        fillOpacity: 0.85,
      })
        .bindPopup(() => popupOffen(o.eintrag, o.position), { minWidth: 200 })
        .addTo(ebene)
    }
    for (const e of liste) {
      const markiert = doppelt.has(e.id) || nahe.has(e.id)
      L.circleMarker([e.position.lat, e.position.lon], {
        radius: 10,
        weight: markiert ? 4 : 2,
        color: markiert ? FARBE_DOPPELT : '#ffffff',
        fillColor: FARBE[e.status] ?? FARBE_UNBEKANNT,
        fillOpacity: 0.95,
      })
        .bindPopup(() => popup(e), { minWidth: 200 })
        .addTo(ebene)
    }
  }

  /** Register hydrants as draggable markers, coloured by position source. */
  function zeichneBearbeiten(liste) {
    ebene.clearLayers()
    for (const o of liste) {
      const q = o.position.quelle
      const art = GESCHUETZT.includes(q) ? 'fest' : q === 'adresse' ? 'ungefaehr' : 'gemessen'
      const marker = L.marker([o.position.lat, o.position.lon], {
        draggable: true,
        autoPan: true,
        title: `Nr. ${o.eintrag.nrAnzeige}`,
        icon: L.divIcon({ className: `hydrant-marker ${art}`, iconSize: [22, 22] }),
      })
      marker.on('dragend', () => {
        const ll = marker.getLatLng()
        setzePosition(o.eintrag, ll.lat, ll.lng)
      })
      marker.bindPopup(() => popupBearbeiten(o.eintrag, o.position), { minWidth: 220 }).addTo(ebene)
    }
  }

  /** Save a position placed by hand ('manuell': GPS fixes never replace it). */
  async function setzePosition(e, lat, lon) {
    const position = { lat, lon, quelle: 'manuell', zeit: new Date().toISOString() }
    if (await speichern(bearbeiteEintrag(e, { position }, einstellungen.erfasser))) {
      letzteAenderung = { nr: e.nr, nrAnzeige: e.nrAnzeige, vorher: e.position ?? null }
    }
  }

  async function rueckgaengig() {
    const a = letzteAenderung
    const e = a && verzeichnis.find((x) => x.nr === a.nr)
    letzteAenderung = null
    // The restored position gets a new time, so the undo also wins on devices
    // that already received the moved position (merge compares "zeit"). Undo
    // to "no position" or to a GPS or address position cannot beat the moved
    // position there; it only works fully before the next exchange.
    const vorher = a?.vorher ? { ...a.vorher, zeit: new Date().toISOString() } : null
    if (e) await speichern(bearbeiteEintrag(e, { position: vorher }, einstellungen.erfasser))
  }

  async function speichern(eintrag) {
    speicherFehler = ''
    try {
      await onverzeichnis([eintrag])
      return true
    } catch (err) {
      speicherFehler = 'Speichern fehlgeschlagen: ' + err.message
      // Redraw so a dragged marker jumps back to the stored position.
      zeichneBearbeiten(bearbeitbar)
      return false
    }
  }

  function ohneStandortSetzen() {
    platzieren = auswahlOhne
  }

  /** Popup in edit mode: source and coordinate fields (DOM nodes, no HTML strings). */
  function popupBearbeiten(e, position) {
    const box = document.createElement('div')
    box.className = 'popup'
    const zeile = (tag, text, cls) => {
      const n = document.createElement(tag)
      n.textContent = text
      if (cls) n.className = cls
      box.append(n)
      return n
    }
    zeile('strong', `Nr. ${e.nrAnzeige}`)
    if (e.strasse) zeile('div', e.strasse)
    zeile('div', `Position: ${quellenText(position.quelle)}`, 'leise')
    zeile('div', 'Punkt ziehen oder Koordinaten eingeben:', 'leise')
    const feld = (wert, label) => {
      const input = document.createElement('input')
      input.type = 'text'
      input.inputMode = 'decimal'
      input.value = wert.toFixed(6).replace('.', ',')
      input.setAttribute('aria-label', label)
      input.placeholder = label
      box.append(input)
      return input
    }
    const breite = feld(position.lat, 'Breite')
    const laenge = feld(position.lon, 'Länge')
    const fehlerText = zeile('div', '', 'warnung')
    const knopf = document.createElement('button')
    knopf.type = 'button'
    knopf.className = 'klein'
    knopf.textContent = 'Übernehmen'
    knopf.addEventListener('click', () => {
      const p = koordinaten(breite.value, laenge.value)
      if (!p) {
        fehlerText.textContent = 'Ungültige Koordinaten, z. B. 52,301234 und 9,600123'
        return
      }
      karte.closePopup()
      setzePosition(e, p.lat, p.lon)
    })
    box.append(knopf)
    return box
  }

  function alleZeigen() {
    const punkte = (bearbeiten ? bearbeitbar : [...mitPosition, ...offene]).map((e) => [
      e.position.lat,
      e.position.lon,
    ])
    if (punkte.length === 0) return
    karte.fitBounds(punkte, { padding: [30, 30], maxZoom: 17 })
  }

  /** Popup content as DOM nodes (no HTML strings, record text is user input). */
  function popup(e) {
    const el = (tag, text, cls) => {
      const n = document.createElement(tag)
      if (text) n.textContent = text
      if (cls) n.className = cls
      return n
    }
    const box = el('div', '', 'popup')
    box.append(el('strong', e.hydrantNr ? `Nr. ${e.hydrantNr}` : 'ohne Nummer'))
    box.append(el('div', e.status || 'ohne Befund'))
    const ort = [e.typ, e.strasse].filter(Boolean).join(' · ')
    if (ort) box.append(el('div', ort))
    if (e.schaeden?.length) box.append(el('div', e.schaeden.join(', '), 'schaeden'))
    box.append(
      el(
        'div',
        `${lokalesDatum(e.zeitpunkt)}${e.erfasser ? ` · ${e.erfasser}` : ''} · ± ${e.position.genauigkeit} m`,
        'leise',
      ),
    )
    if (doppelt.has(e.id)) box.append(el('div', '⚠ In diesem Jahr mehrfach erfasst', 'warnung'))
    else if (nahe.has(e.id)) {
      const n = nahe.get(e.id)
      box.append(
        el(
          'div',
          `⚠ Nur ${Math.round(n.meter)} m von ${n.nr ? `Nr. ${n.nr}` : 'einer Erfassung ohne Nummer'} entfernt`,
          'warnung',
        ),
      )
    }
    const knopf = el('button', 'Öffnen', 'klein')
    knopf.type = 'button'
    knopf.addEventListener('click', () => onbearbeiten(e))
    box.append(knopf)
    return box
  }

  function popupOffen(e, position) {
    const box = document.createElement('div')
    box.className = 'popup'
    const zeile = (tag, text, cls) => {
      const n = document.createElement(tag)
      n.textContent = text
      if (cls) n.className = cls
      box.append(n)
    }
    zeile('strong', `Nr. ${e.nrAnzeige}`)
    zeile('div', `Offen${e.bereich ? ` · Bereich ${e.bereich}` : ''}`)
    if (e.strasse) zeile('div', e.strasse)
    if (e.standort) zeile('div', e.standort, 'leise')
    zeile(
      'div',
      position.quelle === 'gps'
        ? 'Position: GPS einer früheren Prüfung'
        : position.quelle === 'adresse'
          ? 'Position: Adresse (ungefähr)'
          : `Position: ${quellenText(position.quelle)}`,
      'leise',
    )
    const knopf = document.createElement('button')
    knopf.type = 'button'
    knopf.className = 'klein'
    knopf.textContent = 'Prüfen'
    knopf.addEventListener('click', () => onpruefen(e))
    box.append(knopf)
    const navi = document.createElement('a')
    navi.href = navigationsLink(position, istApple())
    navi.target = '_blank'
    navi.rel = 'noopener'
    navi.textContent = 'Navigation starten'
    box.append(navi)
    return box
  }

  async function standortZeigen() {
    standortLaeuft = true
    standortFehler = ''
    try {
      const p = await holePosition()
      if (zerstoert) return
      standortEbene.clearLayers()
      L.circle([p.lat, p.lon], { radius: p.genauigkeit, weight: 1, color: '#2563eb', fillOpacity: 0.1 }).addTo(
        standortEbene,
      )
      L.circleMarker([p.lat, p.lon], {
        radius: 7,
        weight: 3,
        color: '#ffffff',
        fillColor: '#2563eb',
        fillOpacity: 1,
      }).addTo(standortEbene)
      karte.setView([p.lat, p.lon], Math.max(karte.getZoom(), 17))
    } catch (err) {
      standortFehler = err.message
    } finally {
      standortLaeuft = false
    }
  }
</script>

<div class="filter">
  <select bind:value={filterJahr} aria-label="Jahr">
    <option value="">Alle Jahre</option>
    {#each jahre as j (j)}<option value={j}>{j}</option>{/each}
  </select>
  <select bind:value={filterStatus} aria-label="Befund">
    <option value="">Alle Befunde</option>
    {#each STATUS as s (s.wert)}<option value={s.wert}>{s.label}</option>{/each}
    {#if verzeichnis.length}<option value="offen">Offen (noch nicht geprüft)</option>{/if}
  </select>
  {#if bereiche.length}
    <select bind:value={filterBereich} aria-label="Bereich">
      <option value="">Alle Bereiche</option>
      {#each bereiche as b (b)}<option value={b}>Bereich {b}</option>{/each}
    </select>
  {/if}
</div>

{#if ladeFehler}
  <p class="meldung fehler">{ladeFehler}</p>
{/if}

{#if verzeichnis.length && onverzeichnis}
  <label class="schalter">
    <input type="checkbox" bind:checked={bearbeiten} /> Positionen bearbeiten
  </label>
{/if}
{#if bearbeiten}
  <p class="leise">
    Hydranten an die richtige Stelle ziehen oder antippen und Koordinaten eingeben. So gesetzte
    Positionen werden nicht durch GPS vor Ort ersetzt.
  </p>
  {#if letzteAenderung}
    <p class="meldung erfolg">
      Nr. {letzteAenderung.nrAnzeige} verschoben.
      <button class="sekundaer klein" onclick={rueckgaengig}>Rückgängig</button>
    </p>
  {/if}
  {#if speicherFehler}<p class="meldung fehler" role="alert">{speicherFehler}</p>{/if}
  {#if platzieren}
    <p class="meldung warnung" aria-live="polite">
      Jetzt auf die Karte tippen, um die Position zu setzen.
      <button class="sekundaer klein" onclick={() => (platzieren = '')}>Abbrechen</button>
    </p>
  {/if}
{/if}

<div
  class="karte"
  class:platzieren={!!platzieren}
  bind:this={container}
  aria-label="Karte der Erfassungen"
  role="region"
></div>

{#if bearbeiten && ohneStandort.length}
  <div class="ohne">
    <select bind:value={auswahlOhne} aria-label="Hydrant ohne Position">
      <option value="">Ohne Position ({ohneStandort.length}) …</option>
      {#each ohneStandort as e (e.nr)}
        <option value={e.nr}>{e.nrAnzeige}{e.strasse ? ` · ${e.strasse}` : ''}</option>
      {/each}
    </select>
    <button class="sekundaer" onclick={ohneStandortSetzen} disabled={!auswahlOhne || !bereit}>
      Auf Karte setzen
    </button>
  </div>
{/if}

<div class="knoepfe">
  <button class="sekundaer" onclick={standortZeigen} disabled={!bereit || standortLaeuft}>
    {standortLaeuft ? 'Suche Standort …' : 'Mein Standort'}
  </button>
  <button
    class="sekundaer"
    onclick={alleZeigen}
    disabled={!bereit || (bearbeiten ? bearbeitbar.length : mitPosition.length + offene.length) === 0}
  >
    Alle zeigen
  </button>
</div>

{#if standortFehler}<p class="meldung fehler">{standortFehler}</p>{/if}
{#if kachelFehler}
  <p class="meldung warnung">
    Kartenhintergrund nicht vollständig geladen. Offline sind nur schon angesehene Bereiche
    verfügbar; die Punkte werden trotzdem angezeigt.
  </p>
{/if}

{#if bearbeiten}
  <ul class="legende">
    <li><span class="punkt" style:background={FARBE_FEST}></span>Vermessung / manuell (fest)</li>
    <li><span class="punkt" style:background={FARBE_UNBEKANNT}></span>GPS / Liste</li>
    <li><span class="punkt" style:background={FARBE_UNGEFAEHR}></span>Adresse (ungefähr)</li>
  </ul>
  <p class="leise">{bearbeitbar.length} Hydranten auf der Karte, {ohneStandort.length} ohne Position.</p>
{:else}
<ul class="legende">
  {#each STATUS as s (s.wert)}
    <li><span class="punkt" style:background={FARBE[s.wert]}></span>{s.label}</li>
  {/each}
  {#if verzeichnis.length}<li><span class="punkt" style:background={FARBE_UNBEKANNT}></span>Offen (Position bekannt)</li>{/if}
  <li><span class="punkt doppelt"></span>Doppelt / in der Nähe</li>
</ul>

<p class="leise">
  {filterStatus === 'offen' ? 0 : mitPosition.length} von {filterStatus === 'offen' ? 0 : gefiltert.length} Erfassungen auf der Karte{#if ohnePosition > 0}
    , {ohnePosition} ohne GPS-Position (nur in der Liste){/if}.
  {#if offene.length}{offene.length} offene Hydranten mit bekannter Position.{/if}
</p>
{/if}

<style>
  .filter {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }
  .karte {
    height: max(360px, calc(100dvh - 330px));
    border-radius: 12px;
    border: 2px solid var(--linie);
    background: var(--flaeche);
    /* Keep Leaflet panes below the sticky header (z-index 10). */
    z-index: 0;
    isolation: isolate;
  }
  .schalter {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 44px;
  }
  .ohne {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }
  .karte.platzieren {
    cursor: crosshair;
  }
  .karte :global(.hydrant-marker) {
    border-radius: 50%;
    border: 2px solid #fff;
    box-shadow: 0 0 0 1px #374151;
    background: #6b7280;
  }
  .karte :global(.hydrant-marker.fest) {
    background: #1d4ed8;
  }
  .karte :global(.hydrant-marker.ungefaehr) {
    background: #d1d5db;
  }
  .karte :global(.popup input) {
    width: 100%;
  }
  .knoepfe {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    margin: 0.75rem 0;
  }
  .legende {
    list-style: none;
    margin: 0 0 0.5rem;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    font-size: 0.9rem;
  }
  .legende li {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .punkt {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 2px solid #fff;
    box-shadow: 0 0 0 1px var(--rand);
  }
  .punkt.doppelt {
    background: var(--flaeche);
    border: 4px solid #facc15;
  }
  /* Popup content is created outside Svelte, so its styles are global. */
  .karte :global(.popup) {
    display: grid;
    gap: 0.2rem;
    font-size: 0.95rem;
  }
  .karte :global(.popup .schaeden) {
    color: #8f0f14;
  }
  .karte :global(.popup .warnung) {
    color: #92400e;
    font-weight: 600;
  }
  .karte :global(.popup .leise) {
    color: #4b5563;
    font-size: 0.85rem;
  }
  .karte :global(.popup button) {
    margin-top: 0.4rem;
  }
  /* Dark map in dark mode: invert the light OSM tiles, keep hues roughly right. */
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme='hell'])) .karte :global(.leaflet-tile-pane) {
      filter: invert(1) hue-rotate(180deg) brightness(0.9) contrast(0.9);
    }
  }
  :global(:root[data-theme='dunkel']) .karte :global(.leaflet-tile-pane) {
    filter: invert(1) hue-rotate(180deg) brightness(0.9) contrast(0.9);
  }
</style>
