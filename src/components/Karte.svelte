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
  import { erfassungenProNr, positionenFuerVerzeichnis } from '../lib/verzeichnis.js'
  import { istApple, navigationsLink } from '../lib/unterwegs.js'

  let { erfassungen, verzeichnis = [], einstellungen = {}, doppelt, nahe, onbearbeiten, onpruefen } = $props()

  // SVG attributes cannot use CSS variables, so the status colours are repeated
  // here (same values as --gruen, --rot, --orange in app.css).
  const FARBE = { OK: '#1e7d32', Schaden: '#c4161c', 'nicht auffindbar': '#b45309' }
  const FARBE_UNBEKANNT = '#6b7280'
  const FARBE_DOPPELT = '#facc15'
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
    bereit = true
  })

  onDestroy(() => {
    zerstoert = true
    karte?.remove()
  })

  // Redraw markers whenever the filtered records change.
  $effect(() => {
    if (!bereit) return
    zeichne(filterStatus === 'offen' ? [] : mitPosition, offene)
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

  function alleZeigen() {
    const punkte = [...mitPosition, ...offene].map((e) => [e.position.lat, e.position.lon])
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
        : position.quelle === 'liste'
          ? 'Position: aus importierter Liste'
          : 'Position: Adresse (ungefähr)',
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

<div class="karte" bind:this={container} aria-label="Karte der Erfassungen" role="region"></div>

<div class="knoepfe">
  <button class="sekundaer" onclick={standortZeigen} disabled={!bereit || standortLaeuft}>
    {standortLaeuft ? 'Suche Standort …' : 'Mein Standort'}
  </button>
  <button class="sekundaer" onclick={alleZeigen} disabled={!bereit || mitPosition.length + offene.length === 0}>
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

<ul class="legende">
  {#each STATUS as s (s.wert)}
    <li><span class="punkt" style:background={FARBE[s.wert]}></span>{s.label}</li>
  {/each}
  {#if verzeichnis.length}<li><span class="punkt" style:background={FARBE_UNBEKANNT}></span>Offen (Position aus GPS oder Adresse)</li>{/if}
  <li><span class="punkt doppelt"></span>Doppelt / in der Nähe</li>
</ul>

<p class="leise">
  {filterStatus === 'offen' ? 0 : mitPosition.length} von {filterStatus === 'offen' ? 0 : gefiltert.length} Erfassungen auf der Karte{#if ohnePosition > 0}
    , {ohnePosition} ohne GPS-Position (nur in der Liste){/if}.
  {#if offene.length}{offene.length} offene Hydranten mit bekannter Position.{/if}
</p>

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
