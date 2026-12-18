<script>
  import { onMount } from 'svelte'

  const version = __APP_VERSION__
  let online = $state(navigator.onLine)
  let standalone = $state(false)
  let speicher = $state(null)

  onMount(() => {
    const update = () => (online = navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    standalone =
      window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
    navigator.storage?.persisted?.().then((p) => (speicher = p))
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  })

  async function dauerhaftSpeichern() {
    speicher = (await navigator.storage?.persist?.()) ?? false
  }
</script>

<header>
  <img src="{import.meta.env.BASE_URL}icon.svg" alt="" width="48" height="48" />
  <h1>Hydrantenkontrolle</h1>
</header>

<main>
  <p class="hinweis">Grundgerüst (Phase 1) – die Erfassung folgt in Phase 2.</p>

  <ul class="status">
    <li class:ok={online}>{online ? 'Online' : 'Offline – App läuft trotzdem'}</li>
    <li class:ok={standalone}>
      {standalone ? 'Als App installiert' : 'Im Browser geöffnet (noch nicht installiert)'}
    </li>
    <li class:ok={speicher}>
      {speicher ? 'Daten dauerhaft gespeichert' : 'Speicher kann vom System geleert werden'}
    </li>
  </ul>

  {#if !speicher}
    <button onclick={dauerhaftSpeichern}>Dauerhaften Speicher anfordern</button>
  {/if}

  {#if !standalone}
    <section class="install">
      <h2>Auf den Startbildschirm</h2>
      <p><strong>iPhone (Safari):</strong> Teilen-Symbol → „Zum Home-Bildschirm“</p>
      <p><strong>Android (Chrome):</strong> Menü ⋮ → „App installieren“</p>
    </section>
  {/if}
</main>

<footer>Version {version}</footer>

<style>
  header {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 1rem;
    background: var(--rot);
    color: #fff;
  }
  header img { border-radius: 10px; background: #fff; }
  h1 { margin: 0; font-size: 1.4rem; }
  main { padding: 1rem; display: grid; gap: 1rem; }
  .hinweis { margin: 0; }
  .status { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  .status li {
    padding: 0.75rem 1rem;
    border-radius: 10px;
    border: 2px solid var(--rot);
    font-weight: 600;
  }
  .status li.ok { border-color: var(--gruen); }
  .install { border: 1px solid var(--rand); border-radius: 12px; padding: 0 1rem; }
  footer { padding: 1rem; color: #555; font-size: 0.85rem; }
</style>
