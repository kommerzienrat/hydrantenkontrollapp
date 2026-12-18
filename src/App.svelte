<script>
  import { onMount } from 'svelte'
  import Austausch from './components/Austausch.svelte'
  import Einstellungen from './components/Einstellungen.svelte'
  import Formular from './components/Formular.svelte'
  import Karte from './components/Karte.svelte'
  import Liste from './components/Liste.svelte'
  import { istUnexportiert } from './lib/austausch.js'
  import { alleErfassungen } from './lib/db.js'
  import { ladeEinstellungen, speichereEinstellungen } from './lib/geraet.js'
  import { doppelpruefungen, naheDuplikate } from './lib/merge.js'

  let einstellungen = $state(ladeEinstellungen())
  let alle = $state([])
  let geladen = $state(false)
  let fehler = $state('')
  /** 'liste' | 'austausch' | 'einstellungen' | 'formular' */
  let ansicht = $state('liste')
  // Tab to return to when the form closes (list or map).
  let vorher = 'liste'
  let bearbeiten = $state(null)

  // Active records, newest first. Tombstones are only kept for syncing.
  let erfassungen = $derived(
    alle.filter((e) => !e.geloescht).sort((a, b) => b.zeitpunkt.localeCompare(a.zeitpunkt)),
  )
  let doppelt = $derived(doppelpruefungen(alle))
  let nahe = $derived(naheDuplikate(alle))
  let unexportiert = $derived(alle.filter(istUnexportiert).length)

  async function neuLaden() {
    try {
      alle = await alleErfassungen()
    } catch (err) {
      fehler = 'Lokaler Speicher nicht verfügbar: ' + err.message
    }
    geladen = true
  }

  // Forced theme via <html data-theme>; "system" removes it so CSS follows the OS.
  $effect(() => {
    const d = einstellungen.darstellung
    if (d === 'hell' || d === 'dunkel') document.documentElement.dataset.theme = d
    else delete document.documentElement.dataset.theme
  })

  function einstellungenAendern(neu) {
    einstellungen = { ...einstellungen, ...neu }
    speichereEinstellungen($state.snapshot(einstellungen))
  }

  // The form gets its own history entry so that the Android back button
  // closes the form instead of leaving the app.
  function oeffneFormular(erfassung) {
    if (ansicht !== 'formular') vorher = ansicht
    bearbeiten = erfassung
    ansicht = 'formular'
    history.pushState({ formular: true }, '')
    window.scrollTo(0, 0)
  }

  function schliesseFormular() {
    if (history.state?.formular) history.back()
    else ansicht = vorher
  }

  onMount(() => {
    neuLaden()
    const zurueck = () => {
      if (ansicht === 'formular') ansicht = vorher
    }
    window.addEventListener('popstate', zurueck)
    return () => window.removeEventListener('popstate', zurueck)
  })

  const TABS = [
    ['liste', 'Liste'],
    ['karte', 'Karte'],
    ['austausch', 'Austausch'],
    ['einstellungen', 'Einstellungen'],
  ]
</script>

<header>
  <div class="kopf">
    <img src="{import.meta.env.BASE_URL}icon.svg" alt="" width="40" height="40" />
    <h1>Hydrantenkontrolle</h1>
  </div>
  {#if ansicht !== 'formular'}
    <nav>
      {#each TABS as [id, label] (id)}
        <button class="tab" class:aktiv={ansicht === id} onclick={() => (ansicht = id)}>
          {label}
          {#if id === 'austausch' && unexportiert > 0}
            <span class="zaehler" aria-label="{unexportiert} nicht exportiert">{unexportiert}</span>
          {/if}
        </button>
      {/each}
    </nav>
  {/if}
</header>

<main>
  {#if fehler}
    <p class="meldung fehler">{fehler}</p>
  {:else if !geladen}
    <p>Lade …</p>
  {:else if ansicht === 'formular'}
    <Formular
      erfassung={bearbeiten}
      {erfassungen}
      {einstellungen}
      ongespeichert={async () => {
        await neuLaden()
        schliesseFormular()
      }}
      onabbrechen={schliesseFormular}
    />
  {:else if ansicht === 'liste'}
    <Liste
      {erfassungen}
      {doppelt}
      {nahe}
      {unexportiert}
      {einstellungen}
      onnamen={(erfasser) => einstellungenAendern({ erfasser })}
      onneu={() => oeffneFormular(null)}
      onbearbeiten={oeffneFormular}
      onaustausch={() => (ansicht = 'austausch')}
    />
  {:else if ansicht === 'karte'}
    <Karte {erfassungen} {doppelt} {nahe} onbearbeiten={oeffneFormular} />
  {:else if ansicht === 'austausch'}
    <Austausch
      {erfassungen}
      {doppelt}
      {unexportiert}
      {einstellungen}
      onexportiert={() => einstellungenAendern({ letzterExport: new Date().toISOString() })}
      ongeaendert={neuLaden}
    />
  {:else}
    <Einstellungen {einstellungen} onaendern={einstellungenAendern} />
  {/if}
</main>

<style>
  header {
    position: sticky;
    top: 0;
    z-index: 10;
    background: var(--rot);
    color: #fff;
    padding-top: env(safe-area-inset-top);
  }
  .kopf {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.6rem 1rem;
    max-width: var(--breite);
    margin: 0 auto;
  }
  .kopf img {
    border-radius: 8px;
    background: #fff;
  }
  h1 {
    margin: 0;
    font-size: 1.3rem;
  }
  nav {
    display: flex;
    max-width: var(--breite);
    margin: 0 auto;
  }
  .tab {
    flex: 1;
    min-height: 48px;
    padding: 0 0.5rem;
    border-radius: 0;
    background: transparent;
    color: #fff;
    font-weight: 600;
    font-size: 0.95rem;
    border-bottom: 4px solid transparent;
    opacity: 0.85;
  }
  .tab.aktiv {
    border-bottom-color: #fff;
    opacity: 1;
  }
  .zaehler {
    display: inline-block;
    min-width: 1.5em;
    margin-left: 0.25em;
    padding: 0 0.35em;
    border-radius: 1em;
    background: #fff;
    color: var(--rot);
    font-size: 0.8rem;
    line-height: 1.5em;
  }
  main {
    max-width: var(--breite);
    margin: 0 auto;
    padding: 1rem 1rem calc(2rem + env(safe-area-inset-bottom));
  }
</style>
