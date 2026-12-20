<script>
  // Progress of the register for one year: area chips, bar and counts.
  // Grey = open, green = OK, red = defect, orange = not found.
  import { erfassungenProNr, fortschritt } from '../lib/verzeichnis.js'

  let { verzeichnis, erfassungen, jahr, bereich = $bindable('') } = $props()

  const ARTEN = [
    ['ok', 'OK'],
    ['schaden', 'Schaden'],
    ['fehlt', 'Nicht auffindbar'],
    ['offen', 'Offen'],
  ]

  let proNr = $derived(erfassungenProNr(erfassungen, jahr))
  let bereiche = $derived([...new Set(verzeichnis.map((e) => e.bereich).filter(Boolean))].sort())

  function zaehle(liste) {
    const z = { ok: 0, schaden: 0, fehlt: 0, offen: 0, gesamt: liste.length }
    for (const e of liste) z[fortschritt(proNr.get(e.nr))]++
    return z
  }

  let proBereich = $derived(
    new Map([['', zaehle(verzeichnis)], ...bereiche.map((b) => [b, zaehle(verzeichnis.filter((e) => e.bereich === b))])]),
  )
  let z = $derived(proBereich.get(bereich) ?? zaehle([]))
  let erledigt = $derived(z.gesamt - z.offen)
</script>

{#if bereiche.length}
  <div class="chips" role="radiogroup" aria-label="Bereich">
    {#each ['', ...bereiche] as b (b)}
      {@const n = proBereich.get(b)}
      <button
        role="radio"
        aria-checked={bereich === b}
        class:aktiv={bereich === b}
        onclick={() => (bereich = b)}
      >
        {b ? `Bereich ${b}` : 'Alle'}
        <small>{n.gesamt - n.offen}/{n.gesamt}</small>
      </button>
    {/each}
  </div>
{/if}

<div class="balken" role="img" aria-label="{erledigt} von {z.gesamt} geprüft">
  {#each ARTEN as [art] (art)}
    {#if z[art]}<i class={art} style:width="{(z[art] / z.gesamt) * 100}%"></i>{/if}
  {/each}
</div>
<p class="zahlen">
  <strong>{erledigt} von {z.gesamt} geprüft</strong>{#if jahr}&nbsp;({jahr}){/if}:
  {#each ARTEN as [art, label], i (art)}{i ? ' · ' : ' '}<span class={art}>{z[art]} {label}</span>{/each}
</p>

<style>
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-bottom: 0.6rem;
  }
  .chips button {
    min-height: 44px;
    padding: 0 0.8rem;
    border-radius: 22px;
    background: var(--karte);
    color: var(--text);
    border: 2px solid var(--rand);
    font-weight: 600;
  }
  .chips button.aktiv {
    background: var(--gewaehlt-bg);
    color: var(--gewaehlt-text);
    border-color: var(--gewaehlt-bg);
  }
  .chips small {
    font-weight: 400;
    margin-left: 0.3rem;
  }
  .balken {
    display: flex;
    height: 14px;
    border-radius: 7px;
    overflow: hidden;
    background: var(--flaeche);
    border: 1px solid var(--linie);
  }
  .balken i {
    display: block;
    height: 100%;
  }
  .balken .ok {
    background: var(--gruen);
  }
  .balken .schaden {
    background: var(--rot);
  }
  .balken .fehlt {
    background: var(--orange);
  }
  .balken .offen {
    background: var(--rand);
  }
  .zahlen {
    margin: 0.4rem 0 0.75rem;
    font-size: 0.95rem;
  }
  .zahlen .ok {
    color: var(--gruen-text);
  }
  .zahlen .schaden {
    color: var(--rot-text);
  }
  .zahlen .fehlt {
    color: var(--orange-text);
  }
  .zahlen .offen {
    color: var(--grau);
  }
</style>
