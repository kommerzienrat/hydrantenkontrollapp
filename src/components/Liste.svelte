<script>
  import { untrack } from 'svelte'
  import Fortschritt from './Fortschritt.svelte'
  import { holePosition, lokalesDatum } from '../lib/geraet.js'
  import { STATUS } from '../lib/katalog.js'
  import { jahrVon, normNr } from '../lib/merge.js'
  import {
    entfernungText,
    istApple,
    letzteMaengel,
    mangelText,
    nachEntfernung,
    navigationsLink,
  } from '../lib/unterwegs.js'
  import { erfassungenProNr, fortschritt, positionenFuerVerzeichnis } from '../lib/verzeichnis.js'

  let {
    erfassungen,
    verzeichnis,
    doppelt,
    nahe,
    unexportiert,
    einstellungen,
    onnamen,
    onneu,
    onbearbeiten,
    onaustausch,
    onpruefen,
  } = $props()

  // "hydranten": register with progress; "erfassungen": all inspection records.
  let modus = $state('hydranten')
  // Start with the device's own area, if it still exists in the register.
  let bereich = $state(
    untrack(() =>
      einstellungen.bereich && verzeichnis.some((e) => e.bereich === einstellungen.bereich)
        ? einstellungen.bereich
        : '',
    ),
  )
  let nurOffene = $state(false)
  // A later import or re-split may remove the selected area.
  $effect(() => {
    if (bereich && !verzeichnis.some((e) => e.bereich === bereich)) bereich = ''
  })
  let zeigeHydranten = $derived(verzeichnis.length > 0 && modus === 'hydranten')

  let suche = $state('')
  let filterStatus = $state('')
  let filterJahr = $state(String(new Date().getFullYear()))
  let name = $state('')

  let jahre = $derived(
    [...new Set([String(new Date().getFullYear()), ...erfassungen.map(jahrVon)])]
      .sort()
      .reverse(),
  )

  let imJahr = $derived(
    filterJahr ? erfassungen.filter((e) => jahrVon(e) === filterJahr) : erfassungen,
  )

  let gefiltert = $derived.by(() => {
    const q = suche.trim().toLowerCase()
    return imJahr.filter(
      (e) =>
        (!filterStatus || (filterStatus === 'doppelt'
          ? doppelt.has(e.id) || nahe.has(e.id)
          : e.status === filterStatus)) &&
        (!q ||
          [e.hydrantNr, e.strasse, e.bemerkung, e.erfasser, ...(e.schaeden ?? [])]
            .join(' ')
            .toLowerCase()
            .includes(q)),
    )
  })

  let zaehlung = $derived(
    Object.fromEntries(STATUS.map((s) => [s.wert, imJahr.filter((e) => e.status === s.wert).length])),
  )

  let tageSeitExport = $derived(
    einstellungen.letzterExport
      ? Math.floor((Date.now() - new Date(einstellungen.letzterExport)) / 86400000)
      : null,
  )

  const klasse = (wert) => STATUS.find((s) => s.wert === wert)?.klasse ?? ''

  // Register hydrants of the selected area with the result of the selected year.
  let proNr = $derived(erfassungenProNr(erfassungen, filterJahr))
  let hydranten = $derived.by(() => {
    const q = suche.trim().toLowerCase()
    return verzeichnis
      .filter((e) => !bereich || e.bereich === bereich)
      .map((e) => ({ e, erfassung: proNr.get(e.nr) }))
      .filter(({ erfassung }) => !nurOffene || !erfassung)
      .filter(({ e }) => !q || [e.nrAnzeige, e.strasse, e.standort].join(' ').toLowerCase().includes(q))
  })
  let bekannt = $derived(new Set(verzeichnis.map((e) => e.nr)))
  let ausserhalb = $derived(
    imJahr.filter((e) => !e.hydrantNr || !bekannt.has(normNr(e.hydrantNr))).length,
  )
  // "Nächste zuerst": sort by distance from the current GPS position.
  let positionen = $derived(positionenFuerVerzeichnis(verzeichnis, erfassungen))
  // Latest defect before the shown year per hydrant, computed once per change.
  let altMaengel = $derived(letzteMaengel(erfassungen, filterJahr || String(new Date().getFullYear())))
  let standort = $state(null)
  let standortZeit = $state(null)
  let standortLaeuft = $state(false)
  let standortFehler = $state('')
  let nachNaehe = $state(false)
  const apple = istApple()

  async function standortHolen() {
    standortLaeuft = true
    standortFehler = ''
    try {
      standort = await holePosition()
      standortZeit = new Date()
      nachNaehe = true
      nurOffene = true
    } catch (err) {
      standortFehler = err.message
    } finally {
      standortLaeuft = false
    }
  }

  let anzeige = $derived(
    nachNaehe && standort
      ? nachEntfernung(hydranten, (h) => positionen.get(h.e.nr), standort)
      : hydranten.map((item) => ({ item, meter: null, richtung: '' })),
  )
  let ohnePosition = $derived(anzeige.filter((a) => a.meter == null).length)

  const LABEL = { offen: 'offen', ok: 'OK', schaden: 'Schaden', fehlt: 'nicht auffindbar' }
  const wer = (e) => lokalesDatum(e.zeitpunkt) + (e.erfasser ? ' · ' + e.erfasser : '')
</script>

{#if !einstellungen.erfasser}
  <form
    class="willkommen"
    onsubmit={(e) => {
      e.preventDefault()
      if (name.trim()) onnamen(name.trim())
    }}
  >
    <h2>Willkommen</h2>
    <p>Bitte einmalig deinen Namen eintragen. Er wird bei jeder Erfassung mitgespeichert.</p>
    <label class="feld">
      Name
      <input type="text" bind:value={name} autocomplete="name" placeholder="Vorname Nachname" />
    </label>
    <button type="submit" class="voll" disabled={!name.trim()}>Weiter</button>
  </form>
{:else}
  <button class="neu voll" onclick={onneu}>+ Neuer Hydrant</button>

  {#if unexportiert > 0}
    <button class="meldung hinweis" class:warnung={tageSeitExport === null || tageSeitExport >= 1} onclick={onaustausch}>
      <strong>{unexportiert} {unexportiert === 1 ? 'Änderung' : 'Änderungen'} noch nicht exportiert.</strong>
      Bitte nach jedem Einsatztag exportieren. →
    </button>
  {/if}

  {#if verzeichnis.length}
    <div class="modus" role="tablist">
      <button
        role="tab"
        class:aktiv={modus === 'hydranten'}
        aria-selected={modus === 'hydranten'}
        onclick={() => (modus = 'hydranten')}>Hydranten ({verzeichnis.length})</button
      >
      <button
        role="tab"
        class:aktiv={modus === 'erfassungen'}
        aria-selected={modus === 'erfassungen'}
        onclick={() => (modus = 'erfassungen')}>Erfassungen ({imJahr.length})</button
      >
    </div>
  {/if}

  {#if zeigeHydranten}
    <Fortschritt {verzeichnis} {erfassungen} jahr={filterJahr} bind:bereich />
    <div class="filter">
      <input type="search" bind:value={suche} placeholder="Suche: Nummer, Straße, Standort …" />
      <select bind:value={filterJahr} aria-label="Jahr">
        {#each jahre as j (j)}<option value={j}>{j}</option>{/each}
      </select>
      <label class="nur-offen"><input type="checkbox" bind:checked={nurOffene} /> Nur offene</label>
    </div>
    <div class="naehe">
      {#if nachNaehe && standort}
        <button class="sekundaer" onclick={standortHolen} disabled={standortLaeuft}>
          {standortLaeuft ? 'Suche Standort …' : '📍 Standort aktualisieren'}
        </button>
        <button class="sekundaer" onclick={() => (nachNaehe = false)}>Nach Nummer sortieren</button>
      {:else}
        <button onclick={standortHolen} disabled={standortLaeuft}>
          {standortLaeuft ? 'Suche Standort …' : '📍 Nächste zuerst'}
        </button>
      {/if}
    </div>
    {#if standortFehler}<p class="meldung fehler">{standortFehler}</p>{/if}
    {#if nachNaehe && standort}
      <p class="leise">
        Sortiert nach Entfernung vom Standort um {standortZeit.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
        (± {standort.genauigkeit} m). Entfernungen zu Adress-Positionen sind ungefähr.
        {#if ohnePosition}{ohnePosition} ohne bekannte Position stehen am Ende.{/if}
      </p>
    {/if}
    {#if hydranten.length === 0}
      <p class="leer">{nurOffene ? 'In dieser Auswahl ist alles geprüft.' : 'Keine Treffer.'}</p>
    {:else}
      <ul class="liste">
        {#each anzeige as { item: { e, erfassung }, meter, richtung } (e.nr)}
          {@const f = fortschritt(erfassung)}
          {@const vorher = erfassung ? null : altMaengel.get(e.nr)}
          {@const ziel = positionen.get(e.nr)}
          <li class="mit-navi">
            <button class="eintrag {f}" onclick={() => (erfassung ? onbearbeiten(erfassung) : onpruefen(e))}>
              <span class="zeile1">
                <strong class="nr">{e.nrAnzeige}</strong>
                <span class="badge {f === 'offen' ? '' : f}">{LABEL[f]}</span>
              </span>
              {#if meter != null}
                <span class="zeile entfernung">{entfernungText(meter)} {richtung}</span>
              {/if}
              <span class="zeile">{e.strasse}{e.bereich ? ' · Bereich ' + e.bereich : ''}</span>
              {#if e.standort}<span class="zeile leise">{e.standort}</span>{/if}
              {#if erfassung?.schaeden?.length}
                <span class="zeile schaeden">{erfassung.schaeden.join(', ')}</span>
              {/if}
              {#if erfassung}<span class="zeile leise">{wer(erfassung)}</span>{/if}
              {#if vorher}
                <span class="zeile vorjahr">⚠ {vorher.jahr}: {mangelText(vorher.erfassung)}{vorher.seit !== vorher.jahr ? ` (seit ${vorher.seit})` : ''}</span>
              {/if}
            </button>
            {#if ziel && !erfassung}
              <a
                class="navi"
                href={navigationsLink(ziel, apple)}
                target="_blank"
                rel="noopener"
                aria-label="Navigation zu {e.nrAnzeige}">Navi</a
              >
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if ausserhalb > 0}
      <p class="leise">
        {ausserhalb}
        {ausserhalb === 1 ? 'Erfassung gehört' : 'Erfassungen gehören'} zu keinem Hydranten im Verzeichnis
        (Nummer fehlt oder weicht ab), siehe
        <button class="link" onclick={() => (modus = 'erfassungen')}>Erfassungen</button>.
      </p>
    {/if}
  {:else}
  <div class="zahlen">
    {#each STATUS as s (s.wert)}
      <button
        class="zahl {s.klasse}"
        class:aktiv={filterStatus === s.wert}
        onclick={() => (filterStatus = filterStatus === s.wert ? '' : s.wert)}
      >
        <strong>{zaehlung[s.wert]}</strong>
        <span>{s.label}</span>
      </button>
    {/each}
  </div>

  <div class="filter">
    <input type="search" bind:value={suche} placeholder="Suche: Nummer, Straße, Schaden …" />
    <select bind:value={filterJahr} aria-label="Jahr">
      <option value="">Alle Jahre</option>
      {#each jahre as j (j)}<option value={j}>{j}</option>{/each}
    </select>
    <select bind:value={filterStatus} aria-label="Befund">
      <option value="">Alle Befunde</option>
      {#each STATUS as s (s.wert)}<option value={s.wert}>{s.label}</option>{/each}
      <option value="doppelt">Doppelt / in der Nähe</option>
    </select>
  </div>

  {#if erfassungen.length === 0}
    <p class="leer">Noch keine Erfassungen. Mit „+ Neuer Hydrant“ geht es los.</p>
  {:else if gefiltert.length === 0}
    <p class="leer">Keine Treffer für diesen Filter.</p>
  {:else}
    <p class="leise">{gefiltert.length} von {imJahr.length} Erfassungen</p>
    <ul class="liste">
      {#each gefiltert as e (e.id)}
        <li>
          <button class="eintrag" onclick={() => onbearbeiten(e)}>
            <span class="zeile1">
              <strong class="nr">{e.hydrantNr || 'ohne Nummer'}</strong>
              <span class="badge {klasse(e.status)}">{e.status}</span>
            </span>
            {#if e.strasse || e.typ}
              <span class="zeile">{[e.typ, e.strasse].filter(Boolean).join(' · ')}</span>
            {/if}
            {#if e.schaeden?.length}
              <span class="zeile schaeden">{e.schaeden.join(', ')}</span>
            {/if}
            <span class="zeile leise">
              {lokalesDatum(e.zeitpunkt)}{e.erfasser ? ` · ${e.erfasser}` : ''}
              {#if e.fotoIds?.length} · 📷 {e.fotoIds.length}{/if}
              {#if e.position} · 📍{/if}
            </span>
            {#if doppelt.has(e.id)}
              <span class="zeile doppelt">⚠ Dieser Hydrant wurde in diesem Jahr mehrfach erfasst</span>
            {:else if nahe.has(e.id)}
              <span class="zeile doppelt">
                ⚠ Nur {Math.round(nahe.get(e.id).meter)} m von
                {nahe.get(e.id).nr ? `Nr. ${nahe.get(e.id).nr}` : 'einer Erfassung ohne Nummer'} entfernt:
                derselbe Hydrant?
              </span>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  {/if}
{/if}

<style>
  .naehe {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-bottom: 0.5rem;
  }
  .naehe button {
    flex: 1 1 12rem;
  }
  .mit-navi {
    display: flex;
    gap: 0.4rem;
    align-items: stretch;
  }
  .mit-navi .eintrag {
    flex: 1;
    min-width: 0;
  }
  .navi {
    display: grid;
    place-items: center;
    flex: none;
    width: 4rem;
    border: 2px solid var(--linie);
    border-radius: 10px;
    background: var(--karte);
    color: var(--fokus);
    font-weight: 700;
    text-decoration: none;
  }
  .entfernung {
    font-weight: 700;
  }
  .vorjahr {
    color: var(--orange-text);
    font-size: 0.9rem;
    font-weight: 600;
  }
  .modus {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }
  .modus button {
    background: var(--karte);
    color: var(--text);
    border: 2px solid var(--rand);
  }
  .modus button.aktiv {
    background: var(--gewaehlt-bg);
    color: var(--gewaehlt-text);
    border-color: var(--gewaehlt-bg);
  }
  .nur-offen {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-weight: 600;
  }
  .nur-offen input {
    width: 24px;
    height: 24px;
  }
  .eintrag.offen {
    border-left: 6px solid var(--rand);
  }
  .eintrag.ok {
    border-left: 6px solid var(--gruen);
  }
  .eintrag.schaden {
    border-left: 6px solid var(--rot);
  }
  .eintrag.fehlt {
    border-left: 6px solid var(--orange);
  }
  .link {
    display: inline;
    min-height: 0;
    padding: 0;
    background: none;
    color: var(--fokus);
    text-decoration: underline;
    font-weight: 400;
  }
  .willkommen {
    display: grid;
    gap: 1rem;
  }
  .willkommen h2 {
    margin: 0;
  }
  .willkommen p {
    margin: 0;
  }
  .neu {
    min-height: 72px;
    font-size: 1.25rem;
    margin-bottom: 1rem;
  }
  .hinweis {
    display: block;
    width: 100%;
    text-align: left;
    font: inherit;
    color: inherit;
    border-top: 0;
    border-right: 0;
    border-bottom: 0;
    cursor: pointer;
  }
  .zahlen {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }
  .zahl {
    display: grid;
    min-height: 64px;
    padding: 0.25rem;
    background: var(--karte);
    color: var(--text);
    border: 2px solid var(--rand);
    font-weight: 400;
    line-height: 1.2;
  }
  .zahl strong {
    font-size: 1.4rem;
  }
  .zahl span {
    font-size: 0.8rem;
  }
  .zahl.ok strong {
    color: var(--gruen-text);
  }
  .zahl.schaden strong {
    color: var(--rot-text);
  }
  .zahl.fehlt strong {
    color: var(--orange-text);
  }
  .zahl.aktiv {
    border-color: var(--text);
    box-shadow: inset 0 0 0 2px var(--text);
  }
  .filter {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    margin-bottom: 0.5rem;
  }
  .filter input {
    grid-column: 1 / -1;
  }
  .leer {
    padding: 2rem 0;
    text-align: center;
    color: var(--grau);
  }
  .liste {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  .eintrag {
    display: grid;
    gap: 0.2rem;
    width: 100%;
    padding: 0.75rem 1rem;
    text-align: left;
    background: var(--karte);
    color: var(--text);
    border: 2px solid var(--linie);
    font-weight: 400;
  }
  .zeile1 {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
  }
  .nr {
    font-size: 1.15rem;
  }
  .schaeden {
    color: var(--rot-text);
    font-size: 0.95rem;
  }
  .doppelt {
    color: var(--orange-text);
    font-size: 0.9rem;
    font-weight: 600;
  }
</style>
