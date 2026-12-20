<script>
  // Inspection report laid out like the water supplier's form, with photos.
  // Printed via the browser ("Als PDF speichern"), so no PDF library is needed.
  import { onDestroy, untrack } from 'svelte'
  import { holeFoto } from '../lib/db.js'
  import { kartenLink, lokalesDatum } from '../lib/geraet.js'
  import { berichtsSpalten } from '../lib/katalog.js'
  import { jahrVon, normNr } from '../lib/merge.js'
  import { istMangel, maengelText } from '../lib/meldung.js'
  import { erfassungenProNr, positionenFuerVerzeichnis } from '../lib/verzeichnis.js'

  let { erfassungen, verzeichnis, einstellungen, onzurueck } = $props()

  const jetzt = new Date()
  let jahre = $derived(
    [...new Set([String(jetzt.getFullYear()), ...erfassungen.map(jahrVon)])].sort().reverse(),
  )
  let jahr = $state(String(jetzt.getFullYear()))
  let bereiche = $derived([...new Set(verzeichnis.map((e) => e.bereich).filter(Boolean))].sort())
  let bereich = $state('')
  /** 'keine' | 'maengel' | 'alle' */
  let fotoArt = $state('maengel')
  /** Defect report for the water supplier: only damaged or missing hydrants. */
  let nurMaengel = $state(false)
  let titel = $derived(nurMaengel ? 'Mängelmeldung Hydranten' : 'Hydrantenkontrolle')

  let proNr = $derived(erfassungenProNr(erfassungen, jahr))
  let bekannt = $derived(new Set(verzeichnis.map((e) => e.nr)))

  /** Report rows grouped by area: register hydrants with their result. */
  let gruppen = $derived.by(() => {
    const auswahl = verzeichnis.filter((e) => !bereich || e.bereich === bereich)
    const m = new Map()
    for (const e of auswahl) {
      const key = e.bereich || ''
      if (!m.has(key)) m.set(key, [])
      const erfassung = proNr.get(e.nr) ?? null
      if (nurMaengel && !istMangel(erfassung)) continue
      m.get(key).push({
        key: e.nr,
        nr: e.nrAnzeige,
        strasse: e.strasse,
        standort: e.standort,
        erfassung,
      })
    }
    return [...m].filter(([, z]) => z.length).sort((a, b) => (a[0] || '~').localeCompare(b[0] || '~'))
  })

  /** Inspections of the year without a register entry (shown separately). */
  let weitere = $derived(
    bereich
      ? []
      : erfassungen
          .filter((e) => jahrVon(e) === jahr && (!e.hydrantNr || !bekannt.has(normNr(e.hydrantNr))))
          .filter((e) => !nurMaengel || istMangel(e))
          .sort((a, b) => (a.hydrantNr || '').localeCompare(b.hydrantNr || '', 'de', { numeric: true }))
          .map((e) => ({ nr: e.hydrantNr || 'ohne Nr.', strasse: e.strasse, standort: '', erfassung: e })),
  )

  let alleZeilen = $derived([...gruppen.flatMap(([, z]) => z), ...weitere])
  let summe = $derived.by(() => {
    const s = { gesamt: alleZeilen.length, offen: 0, ok: 0, maengel: 0 }
    for (const z of alleZeilen) {
      if (!z.erfassung) s.offen++
      else if (z.erfassung.status === 'OK') s.ok++
      else s.maengel++
    }
    return s
  })

  // Map position per row: GPS of the record, else register position (GPS of
  // earlier years or geocoded address).
  let positionen = $derived(positionenFuerVerzeichnis(verzeichnis, erfassungen))
  const positionVon = (z) => z.erfassung?.position ?? (z.key ? positionen.get(z.key) : undefined)

  let text = $derived(
    nurMaengel
      ? maengelText(alleZeilen, { jahr, titel, absender: einstellungen.erfasser }, positionVon)
      : '',
  )
  let kopiert = $state('')
  async function kopieren() {
    try {
      await navigator.clipboard.writeText(text)
      kopiert = 'Text kopiert.'
    } catch (err) {
      kopiert = 'Kopieren nicht möglich: ' + err.message
    }
  }
  let mailLink = $derived(
    `mailto:?subject=${encodeURIComponent(`${titel} ${jahr}${bereich ? ` Bereich ${bereich}` : ''}`)}` +
      `&body=${encodeURIComponent(text)}`,
  )

  let mitFotos = $derived(
    fotoArt === 'keine'
      ? []
      : alleZeilen.filter(
          (z) =>
            z.erfassung?.fotoIds?.length && (fotoArt === 'alle' || z.erfassung.status !== 'OK'),
        ),
  )

  // Photo object URLs by photo id. Loaded whenever the photo selection changes.
  let urls = $state({})
  let fotosLaden = $state(false)
  let lauf = 0
  $effect(() => {
    const ids = mitFotos.flatMap((z) => z.erfassung.fotoIds)
    // Only the photo selection is a dependency; reading "urls" here must not
    // re-run the effect after it has been updated.
    untrack(() => ladeFotos(ids, ++lauf))
  })

  let fotoFehler = $state('')

  async function ladeFotos(ids, meinLauf) {
    fotosLaden = true
    fotoFehler = ''
    const alt = urls
    const neu = {}
    const verwerfen = () => {
      for (const [i, u] of Object.entries(neu)) if (alt[i] !== u) URL.revokeObjectURL(u)
    }
    try {
      for (const id of ids) {
        if (alt[id]) {
          neu[id] = alt[id]
          continue
        }
        const f = await holeFoto(id)
        if (meinLauf !== lauf) {
          // A newer selection is loading: drop what this run created.
          verwerfen()
          return
        }
        if (f) neu[id] = URL.createObjectURL(f.blob)
      }
      for (const [id, u] of Object.entries(alt)) if (!neu[id]) URL.revokeObjectURL(u)
      urls = neu
    } catch (err) {
      verwerfen()
      if (meinLauf === lauf) fotoFehler = 'Fotos konnten nicht geladen werden: ' + err.message
    } finally {
      if (meinLauf === lauf) fotosLaden = false
    }
  }
  onDestroy(() => {
    lauf++
    Object.values(urls).forEach((u) => URL.revokeObjectURL(u))
  })

  let bericht
  async function drucken() {
    // Print only after all photos are decoded, otherwise pages may miss images.
    const bilder = [...bericht.querySelectorAll('img')]
    await Promise.all(bilder.map((b) => b.decode().catch(() => {})))
    window.print()
  }

  const datum = (e) => (e ? lokalesDatum(e.zeitpunkt, false) : '')
  const x = (b) => (b ? '✗' : '')
</script>

<div class="bedienung">
  <div class="titel">
    <button class="sekundaer klein" onclick={onzurueck}>← Zurück</button>
    <h2>Bericht</h2>
  </div>
  <div class="auswahl">
    <label>
      Jahr
      <select bind:value={jahr}>
        {#each jahre as j (j)}<option value={j}>{j}</option>{/each}
      </select>
    </label>
    {#if bereiche.length}
      <label>
        Bereich
        <select bind:value={bereich}>
          <option value="">Alle</option>
          {#each bereiche as b (b)}<option value={b}>{b}</option>{/each}
        </select>
      </label>
    {/if}
    <label>
      Inhalt
      <select bind:value={nurMaengel}>
        <option value={false}>alle Hydranten</option>
        <option value={true}>nur Mängel (Meldung ans Wasserwerk)</option>
      </select>
    </label>
    <label>
      Fotos
      <select bind:value={fotoArt}>
        <option value="keine">keine</option>
        <option value="maengel">nur bei Mängeln</option>
        <option value="alle">alle</option>
      </select>
    </label>
  </div>
  <button class="voll" onclick={drucken} disabled={fotosLaden || alleZeilen.length === 0}>
    {fotosLaden ? 'Fotos werden geladen …' : 'Drucken / als PDF speichern'}
  </button>
  {#if nurMaengel && alleZeilen.length}
    <div class="meldeknoepfe">
      <a class="maillink" href={mailLink}>E-Mail vorbereiten</a>
      <button class="sekundaer" onclick={kopieren}>Text kopieren</button>
    </div>
    {#if kopiert}<p class="leise">{kopiert}</p>{/if}
    <p class="leise">
      Die E-Mail enthält die Mängelliste mit Kartenlinks. Anhänge kann eine App so nicht
      mitgeben: das PDF erst speichern und dann selbst anhängen. Bei sehr langen Listen
      kürzen manche Mail-Apps den Text, dann besser „Text kopieren“.
    </p>
  {/if}
  {#if fotoFehler}<p class="meldung fehler">{fotoFehler}</p>{/if}
  <p class="leise">
    Im Druckdialog „Als PDF speichern“ wählen. Am iPhone: Teilen → Drucken, dann mit zwei
    Fingern in die Vorschau zoomen und erneut teilen.
  </p>
</div>

<article class="bericht" bind:this={bericht}>
  <header class="kopf">
    <h1>{titel} {jahr}{bereich ? ` · Bereich ${bereich}` : ''}</h1>
    <p>
      Stand {lokalesDatum(jetzt.toISOString())} ·
      {#if nurMaengel}
        {summe.maengel} {summe.maengel === 1 ? 'Hydrant' : 'Hydranten'} mit Mangel bzw. nicht auffindbar
      {:else}
        {summe.gesamt} Hydranten: {summe.ok} OK, {summe.maengel} mit Mangel bzw. nicht auffindbar,
        {summe.offen} offen
      {/if}
      {#if einstellungen.erfasser}· erstellt von {einstellungen.erfasser}{/if}
    </p>
  </header>

  {#if alleZeilen.length === 0}
    <p>
      {nurMaengel
        ? `Für ${jahr} sind keine Mängel erfasst.`
        : `Für ${jahr} gibt es weder ein Hydrantenverzeichnis noch Erfassungen.`}
    </p>
  {/if}

  {#snippet tabelle(titel, zeilen)}
    <h2>{titel}</h2>
    <table>
      <thead>
        <tr>
          <th class="nr">Hydranten-Nr.</th>
          <th class="strasse">Straße/Hausnummer</th>
          <th>Standort</th>
          <th class="haken">OK</th>
          <th class="haken">Schild fehlt</th>
          <th class="haken">Schild defekt</th>
          <th class="haken">Hydr.-Kappe defekt</th>
          <th class="haken">Entwässert nicht</th>
          <th class="sonstiges">Sonstiges</th>
          <th class="datum">Geprüft</th>
        </tr>
      </thead>
      <tbody>
        {#each zeilen as z, i (i)}
          {@const s = berichtsSpalten(z.erfassung)}
          <tr class:offen={s.offen}>
            <td class="nr">{z.nr}</td>
            <td>{z.strasse}</td>
            <td>{z.standort}</td>
            <td class="haken">{x(s.ok)}</td>
            <td class="haken">{x(s.schildFehlt)}</td>
            <td class="haken">{x(s.schildDefekt)}</td>
            <td class="haken">{x(s.kappeDefekt)}</td>
            <td class="haken">{x(s.entwaessertNicht)}</td>
            <td>
              {s.offen ? 'offen' : s.sonstiges}{z.erfassung?.fotoIds?.length ? ' 📷' : ''}
              {#if nurMaengel && positionVon(z)}
                <a href={kartenLink(positionVon(z))} target="_blank" rel="noopener">Karte</a>
              {/if}
            </td>
            <td class="datum">
              {datum(z.erfassung)}{#if z.erfassung?.erfasser}<br />{z.erfassung.erfasser}{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/snippet}

  {#each gruppen as [b, zeilen] (b)}
    {@render tabelle(b ? `Bereich ${b}` : bereiche.length ? 'Ohne Bereich' : 'Hydranten', zeilen)}
  {/each}
  {#if weitere.length}
    {@render tabelle('Weitere Erfassungen (nicht im Verzeichnis)', weitere)}
  {/if}

  {#if mitFotos.length}
    <h2 class="neue-seite">Fotos</h2>
    {#each mitFotos as z (z.erfassung.id)}
      <section class="foto-block">
        <h3>
          {z.nr} · {z.strasse}{z.standort ? `, ${z.standort}` : ''} ·
          {z.erfassung.status}{z.erfassung.schaeden?.length ? `: ${z.erfassung.schaeden.join(', ')}` : ''}
        </h3>
        {#if z.erfassung.bemerkung}<p>{z.erfassung.bemerkung}</p>{/if}
        <div class="fotos">
          {#each z.erfassung.fotoIds as id (id)}
            {#if urls[id]}
              <figure>
                <img src={urls[id]} alt="Foto Hydrant {z.nr}" />
                <figcaption>{z.nr} · {datum(z.erfassung)}</figcaption>
              </figure>
            {/if}
          {/each}
        </div>
      </section>
    {/each}
  {/if}
</article>

<style>
  .meldeknoepfe {
    display: flex;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .meldeknoepfe > * {
    flex: 1;
  }
  .maillink {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 52px;
    border: 2px solid var(--rand);
    border-radius: 12px;
    background: var(--karte);
    color: var(--text);
    font-weight: 700;
    text-decoration: none;
  }
  .maillink:focus-visible {
    outline: 3px solid var(--fokus);
    outline-offset: 2px;
  }
  .titel {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .titel h2 {
    margin: 0;
  }
  .bedienung {
    display: grid;
    gap: 0.75rem;
    margin-bottom: 1rem;
  }
  .bedienung p {
    margin: 0;
  }
  .auswahl {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
    gap: 0.5rem;
  }
  .auswahl label {
    display: grid;
    gap: 0.25rem;
    font-weight: 600;
  }
  /* The report always looks like paper, also in dark mode. */
  .bericht {
    background: #fff;
    color: #111;
    padding: 1rem;
    border: 1px solid var(--linie);
    border-radius: 8px;
    overflow-x: auto;
    font-size: 0.8rem;
  }
  .kopf h1 {
    margin: 0;
    font-size: 1.3rem;
  }
  .kopf p {
    margin: 0.2rem 0 0;
  }
  .bericht h2 {
    font-size: 1.05rem;
    margin: 1rem 0 0.4rem;
    color: #111;
  }
  table {
    width: 100%;
    /* On narrow screens the report scrolls sideways instead of squeezing
       columns to one letter. 64rem is about the A4 landscape print width,
       where the fixed columns leave room for "Standort". */
    min-width: 64rem;
    border-collapse: collapse;
    /* Same column widths in every area table. */
    table-layout: fixed;
  }
  th.nr {
    width: 8.5rem;
  }
  th.strasse {
    width: 20%;
  }
  th.sonstiges {
    width: 22%;
  }
  th,
  td {
    border: 1px solid #555;
    padding: 2px 4px;
    vertical-align: top;
    text-align: left;
  }
  thead {
    display: table-header-group;
  }
  tr {
    break-inside: avoid;
  }
  th {
    background: #eee;
  }
  th.haken {
    font-size: 0.7rem;
    width: 3.2rem;
  }
  td.haken {
    text-align: center;
    font-weight: 700;
  }
  td {
    overflow-wrap: anywhere;
  }
  td.nr {
    white-space: nowrap;
  }
  .datum {
    white-space: nowrap;
    width: 6rem;
  }
  tr.offen td {
    color: #666;
    background: #f6f6f6;
  }
  .foto-block {
    break-inside: avoid;
    margin-bottom: 0.75rem;
  }
  .foto-block h3 {
    margin: 0.5rem 0 0.25rem;
    font-size: 0.9rem;
  }
  .foto-block p {
    margin: 0 0 0.25rem;
  }
  .fotos {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.4rem;
  }
  figure {
    margin: 0;
    break-inside: avoid;
  }
  figure img {
    display: block;
    width: 100%;
    height: 6.5cm;
    object-fit: contain;
    background: #f3f3f3;
  }
  figcaption {
    font-size: 0.7rem;
  }

  @media print {
    :global(.app-kopf),
    .bedienung {
      display: none !important;
    }
    :global(main) {
      max-width: none !important;
      padding: 0 !important;
    }
    .bericht {
      border: 0;
      padding: 0;
      overflow: visible;
      font-size: 9pt;
    }
    table {
      min-width: 0;
    }
    .neue-seite {
      break-before: page;
    }
  }
  @page {
    size: A4 landscape;
    margin: 10mm;
  }
</style>
