<script>
  import { onMount, untrack } from 'svelte'
  import { dauerhaftSpeichern } from '../lib/geraet.js'

  let { einstellungen, verzeichnis = [], onaendern } = $props()

  let bereiche = $derived([...new Set(verzeichnis.map((e) => e.bereich).filter(Boolean))].sort())

  let name = $state(untrack(() => einstellungen.erfasser))
  let standalone = $state(false)
  let dauerhaft = $state(null)
  let belegt = $state(null)

  const DARSTELLUNGEN = [
    ['system', 'System'],
    ['hell', 'Hell'],
    ['dunkel', 'Dunkel'],
  ]

  onMount(async () => {
    standalone =
      window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
    dauerhaft = (await navigator.storage?.persisted?.()) ?? null
    const s = await navigator.storage?.estimate?.()
    if (s?.usage != null) belegt = s.usage
  })
</script>

<h2 class="erste">Name</h2>
<form
  class="zeile"
  onsubmit={(e) => {
    e.preventDefault()
    if (name.trim()) onaendern({ erfasser: name.trim() })
  }}
>
  <input type="text" bind:value={name} autocomplete="name" aria-label="Name" />
  <button type="submit" disabled={!name.trim() || name.trim() === einstellungen.erfasser}>
    Speichern
  </button>
</form>

{#if bereiche.length}
  <h2>Mein Bereich</h2>
  <select
    value={einstellungen.bereich}
    aria-label="Mein Bereich"
    onchange={(e) => onaendern({ bereich: e.currentTarget.value })}
  >
    <option value="">Alle Bereiche</option>
    {#each bereiche as b (b)}<option value={b}>Bereich {b}</option>{/each}
  </select>
  <p class="leise">Liste und Karte zeigen zuerst die Hydranten dieses Bereichs.</p>
{/if}

<h2>Darstellung</h2>
<div class="segmente" role="radiogroup" aria-label="Darstellung">
  {#each DARSTELLUNGEN as [wert, label] (wert)}
    <button
      class="sekundaer"
      class:gewaehlt={einstellungen.darstellung === wert}
      role="radio"
      aria-checked={einstellungen.darstellung === wert}
      onclick={() => onaendern({ darstellung: wert })}>{label}</button
    >
  {/each}
</div>
<p class="leise">„System“ folgt der Einstellung des Handys bzw. PCs.</p>

<h2>GPS</h2>
<label class="schalter">
  <input
    type="checkbox"
    checked={einstellungen.gpsAuto}
    onchange={(e) => onaendern({ gpsAuto: e.currentTarget.checked })}
  />
  Position automatisch erfassen, wenn ein neuer Hydrant angelegt wird
</label>
<p class="leise">
  Beim ersten Mal fragt der Browser nach der Standort-Erlaubnis. Die Position kann im Formular
  jederzeit neu erfasst werden.
</p>

<h2>Speicher</h2>
<ul class="status">
  <li>
    {#if dauerhaft === true}
      ✅ Daten sind vor automatischem Löschen geschützt.
    {:else}
      ⚠ Der Browser darf die Daten bei Platzmangel oder längerer Nichtnutzung löschen. Daher
      regelmäßig exportieren und die App auf dem Startbildschirm installieren.
    {/if}
  </li>
  {#if belegt != null}<li>Belegt: {(belegt / 1e6).toFixed(1)} MB</li>{/if}
</ul>
{#if dauerhaft === false}
  <button class="sekundaer" onclick={async () => (dauerhaft = await dauerhaftSpeichern())}>
    Dauerhaften Speicher anfordern
  </button>
{/if}

{#if !standalone}
  <h2>Auf den Startbildschirm</h2>
  <p><strong>iPhone (Safari):</strong> Teilen-Symbol → „Zum Home-Bildschirm“</p>
  <p><strong>Android (Chrome):</strong> Menü ⋮ → „App installieren“</p>
  <p class="leise">Danach startet die App wie eine normale App und funktioniert offline.</p>
{/if}

<p class="leise version">Version {__APP_VERSION__} · Gerät {einstellungen.geraet.slice(0, 8)}</p>

<style>
  .segmente {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.5rem;
  }
  .gewaehlt {
    border-color: var(--gewaehlt-bg);
    background: var(--gewaehlt-bg);
    color: var(--gewaehlt-text);
  }
  .erste {
    margin-top: 0;
  }
  .zeile {
    display: flex;
    gap: 0.5rem;
  }
  .schalter {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 52px;
    font-weight: 600;
    cursor: pointer;
  }
  .schalter input {
    width: 28px;
    height: 28px;
    flex: none;
    accent-color: var(--rot);
  }
  .status {
    padding-left: 1.25rem;
  }
  .version {
    margin-top: 2rem;
  }
</style>
