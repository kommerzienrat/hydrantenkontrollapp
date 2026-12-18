<script>
  import { lokalesDatum } from '../lib/geraet.js'
  import { STATUS } from '../lib/katalog.js'
  import { jahrVon } from '../lib/merge.js'

  let {
    erfassungen,
    doppelt,
    nahe,
    unexportiert,
    einstellungen,
    onnamen,
    onneu,
    onbearbeiten,
    onaustausch,
  } = $props()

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

<style>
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
