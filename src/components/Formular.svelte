<script>
  import { onDestroy, onMount, untrack } from 'svelte'
  import { holeFoto, speichereErfassung } from '../lib/db.js'
  import {
    dauerhaftSpeichern,
    holePosition,
    kartenLink,
    lokalesDatum,
    verkleinereFoto,
  } from '../lib/geraet.js'
  import { SCHAEDEN, STATUS, TYPEN, schadensGruppen } from '../lib/katalog.js'
  import { inDerNaehe, jahrVon, naechsterZeitstempel, normNr } from '../lib/merge.js'
  import {
    aehnlicheNummern,
    istHydrantenNr,
    naechsteImVerzeichnis,
    positionenFuerVerzeichnis,
  } from '../lib/verzeichnis.js'
  import { letzterMangel, mangelText } from '../lib/unterwegs.js'

  /** @type {{ erfassung: object|null, vorbelegung?: {hydrantNr: string, strasse: string}|null, erfassungen: object[], verzeichnis?: object[], einstellungen: object, ongespeichert: () => void, onabbrechen: () => void }} */
  let {
    erfassung,
    vorbelegung = null,
    erfassungen,
    verzeichnis = [],
    einstellungen,
    ongespeichert,
    onabbrechen,
  } = $props()

  // The form edits a copy; nothing is written until "Speichern".
  const start = untrack(() => erfassung) ?? null
  // Number and street for a new record opened from the register.
  const vorgabe = untrack(() => vorbelegung) ?? null
  let hydrantNr = $state(start?.hydrantNr ?? vorgabe?.hydrantNr ?? '')
  let typ = $state(start?.typ ?? '')
  let strasse = $state(start?.strasse ?? vorgabe?.strasse ?? '')
  let status = $state(start?.status ?? '')
  let schaeden = $state([...(start?.schaeden ?? [])])
  let bemerkung = $state(start?.bemerkung ?? '')
  let position = $state(start?.position ?? null)

  /** @type {{ id: string, url: string, blob?: Blob }[]} blob set only for new photos */
  let fotos = $state([])
  let entfernteFotoIds = []
  // Photo ids referenced by the record whose blob is not on this device (e.g.
  // missing in an imported ZIP). Kept in the record so a later import can fill them in.
  let fehlendeFotoIds = []
  let fotosGeladen = $state(!start?.fotoIds?.length)
  let fotoLaeuft = $state(0)
  let fotoFehler = $state('')

  let gpsLaeuft = $state(false)
  let gpsFehler = $state('')
  let fehler = $state('')
  let speichert = $state(false)
  let zerstoert = false

  const gruppen = schadensGruppen()
  // Other records near the current position: hint against duplicates and a
  // shortcut to reuse number, type and street from an earlier inspection.
  let naheliegend = $derived(inDerNaehe(position, erfassungen, start?.id))
  const diesesJahr = jahrVon({ zeitpunkt: start?.zeitpunkt ?? new Date().toISOString() })

  // Defect found at this hydrant in an earlier year: ask whether it was fixed.
  let vorher = $derived(letzterMangel(erfassungen, hydrantNr, diesesJahr))
  let vorjahrErgebnis = $state(start?.vorjahr?.ergebnis ?? '')
  // What "Besteht weiter" filled in, so "Behoben" can take it back.
  let uebernommen = null

  // A different hydrant number means a different previous defect: ask again.
  let vorjahrNr = normNr(start?.hydrantNr ?? '')
  $effect(() => {
    const nr = normNr(hydrantNr)
    untrack(() => {
      if (nr === vorjahrNr) return
      vorjahrNr = nr
      if (vorjahrErgebnis === 'besteht') behoben()
      vorjahrErgebnis = ''
    })
  })

  /** "Besteht weiter": take over the previous result and defects as a starting point. */
  function bestehtWeiter() {
    if (vorjahrErgebnis === 'besteht') return
    vorjahrErgebnis = 'besteht'
    const alt = vorher.erfassung
    const neueSchaeden = alt.status === 'Schaden' ? (alt.schaeden ?? []).filter((s) => !schaeden.includes(s)) : []
    const vorStatus = status
    // "OK" contradicts a defect that still exists.
    if (!status || status === 'OK') status = alt.status
    uebernommen = { vorStatus, gesetzt: status, schaeden: neueSchaeden }
    schaeden = [...schaeden, ...neueSchaeden]
  }

  /** "Behoben": undo what "Besteht weiter" filled in. */
  function behoben() {
    if (uebernommen) {
      schaeden = schaeden.filter((s) => !uebernommen.schaeden.includes(s))
      if (status === uebernommen.gesetzt) status = uebernommen.vorStatus
      uebernommen = null
    }
    vorjahrErgebnis = 'behoben'
  }

  // Register entry matching the typed number (if a register exists).
  let imVerzeichnis = $derived(
    hydrantNr.trim() ? verzeichnis.find((e) => e.nr === normNr(hydrantNr)) : undefined,
  )

  // Register hydrants near the GPS fix (position from an earlier GPS check or
  // the geocoded address): helps to find the number on site. Hydrants already
  // shown as nearby records and the one already entered are left out.
  let verzeichnisPositionen = $derived(positionenFuerVerzeichnis(verzeichnis, erfassungen))
  let vorschlaege = $derived.by(() => {
    const schon = new Set(naheliegend.map((n) => normNr(n.erfassung.hydrantNr ?? '')))
    return naechsteImVerzeichnis(position, verzeichnis, verzeichnisPositionen)
      .filter((v) => v.eintrag.nr !== normNr(hydrantNr) && !schon.has(v.eintrag.nr))
      .slice(0, 3)
  })

  function ausVerzeichnis(e) {
    nrRueckfrage = false
    hydrantNr = e.nrAnzeige
    strasse = e.strasse
  }

  // A number missing in the register would create a new register entry on
  // saving (fehlendeEintraege). To keep typos and spelling variants out of the
  // register, saving such a number asks first: pick the meant hydrant or
  // confirm a new one. Not asked without a register, for placeholders ("?")
  // or when an existing record keeps its number.
  let aehnliche = $derived(
    verzeichnis.length && hydrantNr.trim() && !imVerzeichnis ? aehnlicheNummern(hydrantNr, verzeichnis) : [],
  )
  let neuBestaetigt = $state('')
  let nrRueckfrage = $state(false)
  let rueckfrageVorschlaege = $derived.by(() => {
    const liste = [...aehnliche]
    for (const v of vorschlaege) if (!liste.some((e) => e.nr === v.eintrag.nr)) liste.push(v.eintrag)
    return liste.slice(0, 5)
  })
  let nummerInput

  function brauchtRueckfrage() {
    const nr = hydrantNr.trim()
    if (!verzeichnis.length || !nr || imVerzeichnis || !istHydrantenNr(nr)) return false
    if (start && normNr(start.hydrantNr ?? '') === normNr(nr)) return false
    return neuBestaetigt !== normNr(nr)
  }

  function rueckfrageWahl(e) {
    nrRueckfrage = false
    ausVerzeichnis(e)
    speichern()
  }

  function alsNeuAufnehmen() {
    neuBestaetigt = normNr(hydrantNr)
    nrRueckfrage = false
    speichern()
  }

  function nummerKorrigieren() {
    nrRueckfrage = false
    nummerInput?.focus()
    nummerInput?.select()
  }

  /** Fill the street from the register when a known number is entered. */
  function nummerGewaehlt() {
    if (imVerzeichnis && !strasse.trim()) strasse = imVerzeichnis.strasse
  }

  function uebernehmen(e) {
    hydrantNr = e.hydrantNr || hydrantNr
    typ = e.typ || typ
    strasse = e.strasse || strasse
  }

  /** Object URL for a blob, or null if the form was closed meanwhile. */
  function vorschau(blob) {
    return zerstoert ? null : URL.createObjectURL(blob)
  }

  onMount(async () => {
    if (!start && einstellungen.gpsAuto) positionErfassen()
    try {
      for (const id of start?.fotoIds ?? []) {
        const f = await holeFoto(id)
        if (!f) {
          fehlendeFotoIds.push(id)
          continue
        }
        const url = vorschau(f.blob)
        if (!url) return
        fotos.push({ id, url })
      }
    } catch (err) {
      fotoFehler = 'Fotos konnten nicht geladen werden: ' + err.message
      // Keep all original references; saving must not drop photos it could not show.
      fehlendeFotoIds = (start?.fotoIds ?? []).filter((id) => !fotos.some((f) => f.id === id))
    } finally {
      fotosGeladen = true
    }
  })

  onDestroy(() => {
    zerstoert = true
    fotos.forEach((f) => URL.revokeObjectURL(f.url))
  })

  // Running GPS request; saving waits for it so the position is not lost.
  let gpsAuftrag = null
  // Resolver to stop waiting for GPS when saving (set while waiting).
  let nichtWarten = $state(null)

  function positionErfassen() {
    gpsLaeuft = true
    gpsFehler = ''
    gpsAuftrag = holePosition()
      .then((p) => (position = p))
      .catch((err) => (gpsFehler = err.message))
      .finally(() => (gpsLaeuft = false))
    return gpsAuftrag
  }

  async function fotosHinzufuegen(event) {
    const dateien = [...event.currentTarget.files]
    event.currentTarget.value = ''
    fotoFehler = ''
    for (const datei of dateien) {
      fotoLaeuft++
      try {
        const blob = await verkleinereFoto(datei)
        const url = vorschau(blob)
        if (!url) return
        fotos.push({ id: crypto.randomUUID(), url, blob })
      } catch (err) {
        fotoFehler = `${datei.name || 'Foto'}: ${err.message}`
      } finally {
        fotoLaeuft--
      }
    }
  }

  function fotoEntfernen(foto) {
    if (!confirm('Foto entfernen?')) return
    URL.revokeObjectURL(foto.url)
    fotos = fotos.filter((f) => f.id !== foto.id)
    if (!foto.blob) entfernteFotoIds.push(foto.id)
  }

  async function speichern() {
    fehler = ''
    if (gpsLaeuft) {
      speichert = true
      // Wait for the position, unless the user chooses "Ohne Position speichern".
      await Promise.race([gpsAuftrag, new Promise((weiter) => (nichtWarten = weiter))])
      nichtWarten = null
      // The user may have cancelled the form while waiting.
      if (zerstoert) return
      speichert = false
    }
    if (!status) {
      fehler = 'Bitte Befund wählen: OK, Schaden oder nicht auffindbar.'
      return
    }
    if (vorher && vorjahrErgebnis === 'besteht' && status === 'OK') {
      fehler = 'Der Mangel aus ' + vorher.jahr + ' besteht weiter, der Befund ist aber „OK“. Bitte eins von beiden ändern.'
      return
    }
    if (!hydrantNr.trim() && !position) {
      fehler = 'Bitte Hydranten-Nummer eintragen oder GPS-Position erfassen.'
      return
    }
    if (fotoLaeuft > 0 || !fotosGeladen) {
      fehler = 'Fotos werden noch verarbeitet, bitte kurz warten.'
      return
    }
    if (brauchtRueckfrage()) {
      nrRueckfrage = true
      return
    }
    speichert = true
    const jetzt = new Date().toISOString()
    const datensatz = {
      ...(start ?? {}),
      id: start?.id ?? crypto.randomUUID(),
      zeitpunkt: start?.zeitpunkt ?? jetzt,
      erfasser: start?.erfasser ?? einstellungen.erfasser,
      geraet: start?.geraet ?? einstellungen.geraet,
      geaendert: naechsterZeitstempel(start?.geaendert),
      geaendertVon: einstellungen.erfasser,
      hydrantNr: hydrantNr.trim(),
      typ,
      strasse: strasse.trim(),
      status,
      // Only keep damage entries when the result is "Schaden".
      schaeden: status === 'Schaden' ? [...schaeden] : [],
      bemerkung: bemerkung.trim(),
      position: position ? { ...position } : null,
      fotoIds: [...fehlendeFotoIds, ...fotos.map((f) => f.id)],
      appVersion: __APP_VERSION__,
      geloescht: false,
      vorjahr:
        vorher && vorjahrErgebnis
          ? { jahr: vorher.jahr, seit: vorher.seit, ergebnis: vorjahrErgebnis, mangel: mangelText(vorher.erfassung) }
          : // Previous record not on this device (or deleted): keep the synced answer
            // as long as the number is unchanged, so an edit here does not erase it.
            !vorher && start?.vorjahr && normNr(hydrantNr) === normNr(start.hydrantNr ?? '')
            ? start.vorjahr
            : null,
    }
    try {
      await speichereErfassung(
        datensatz,
        fotos.filter((f) => f.blob).map((f) => ({ id: f.id, blob: f.blob })),
        entfernteFotoIds,
      )
      // Ask once data exists; prompts in Firefox, silent in Chrome/Safari.
      dauerhaftSpeichern()
      ongespeichert()
    } catch (err) {
      fehler = 'Speichern fehlgeschlagen: ' + err.message
      speichert = false
    }
  }

  async function loeschen() {
    if (!confirm('Diese Erfassung wirklich löschen? Fotos werden ebenfalls gelöscht.')) return
    // Tombstone instead of hard delete, so the deletion syncs to other devices.
    const grab = {
      id: start.id,
      zeitpunkt: start.zeitpunkt,
      hydrantNr: start.hydrantNr,
      erfasser: start.erfasser,
      geaendert: naechsterZeitstempel(start.geaendert),
      geaendertVon: einstellungen.erfasser,
      geloescht: true,
      fotoIds: [],
      exportiertStand: start.exportiertStand,
    }
    try {
      await speichereErfassung(grab, [], start.fotoIds ?? [])
      ongespeichert()
    } catch (err) {
      fehler = 'Löschen fehlgeschlagen: ' + err.message
    }
  }
</script>

<div class="formular">
  <div class="titel">
    <button class="sekundaer klein" onclick={onabbrechen}>← Zurück</button>
    <h2>{start ? 'Erfassung bearbeiten' : 'Neuer Hydrant'}</h2>
  </div>
  {#if start}
    <p class="leise">
      Erfasst {lokalesDatum(start.zeitpunkt)}{start.erfasser ? ` von ${start.erfasser}` : ''}
    </p>
  {/if}

  <section>
    <label class="feld">
      Hydranten-Nummer
      <input
        type="text"
        bind:value={hydrantNr}
        autocomplete="off"
        placeholder={verzeichnis.length ? 'Nummer oder Straße tippen' : 'z. B. 1234'}
        list={verzeichnis.length ? 'verzeichnis-nummern' : undefined}
        onchange={nummerGewaehlt}
        oninput={() => (nrRueckfrage = false)}
        bind:this={nummerInput}
      />
    </label>
    {#if verzeichnis.length}
      <datalist id="verzeichnis-nummern">
        {#each verzeichnis as e (e.nr)}
          <option value={e.nrAnzeige}>{[e.strasse, e.standort].filter(Boolean).join(' · ')}</option>
        {/each}
      </datalist>
      {#if imVerzeichnis}
        <p class="leise">
          Laut Verzeichnis: {[imVerzeichnis.strasse, imVerzeichnis.standort].filter(Boolean).join(', ')}
          {#if imVerzeichnis.bereich}(Bereich {imVerzeichnis.bereich}){/if}
        </p>
      {:else if hydrantNr.trim()}
        <div class="meldung warnung">
          Nummer nicht im Hydrantenverzeichnis. Tippfehler?
          {#each aehnliche as e (e.nr)}
            <button class="sekundaer klein" onclick={() => ausVerzeichnis(e)}>
              {e.nrAnzeige}{e.strasse ? ` (${e.strasse})` : ''}
            </button>
          {/each}
        </div>
      {/if}
    {/if}
    <div class="feld">
      <span>Typ</span>
      <div class="auswahl zwei">
        {#each TYPEN as t (t)}
          <button
            class="sekundaer"
            class:gewaehlt={typ === t}
            aria-pressed={typ === t}
            onclick={() => (typ = typ === t ? '' : t)}>{t}</button
          >
        {/each}
      </div>
    </div>
    <label class="feld">
      Straße / Ort
      <input type="text" bind:value={strasse} autocomplete="off" placeholder="optional" />
    </label>
  </section>

  <section>
    <h3>GPS-Position</h3>
    {#if gpsLaeuft}
      <p class="meldung">Position wird ermittelt …</p>
    {:else if position}
      <p class="meldung erfolg">
        {position.lat.toFixed(5)}, {position.lon.toFixed(5)}
        <span class="leise">(± {position.genauigkeit} m)</span><br />
        <a href={kartenLink(position)} target="_blank" rel="noopener">Auf Karte zeigen</a>
      </p>
    {:else}
      <p class="leise">Keine Position gespeichert.</p>
    {/if}
    {#if gpsFehler}<p class="meldung fehler">{gpsFehler}</p>{/if}
    {#each naheliegend as { erfassung: n, meter } (n.id)}
      <div class="meldung {jahrVon(n) === diesesJahr ? 'warnung' : ''}">
        {#if jahrVon(n) === diesesJahr}
          <strong>Schon erfasst?</strong> In {Math.round(meter)} m Entfernung wurde {jahrVon(n)}
        {:else}
          In {Math.round(meter)} m Entfernung wurde {jahrVon(n)}
        {/if}
        {n.hydrantNr ? `Nr. ${n.hydrantNr}` : 'ein Hydrant ohne Nummer'}{n.strasse ? ` (${n.strasse})` : ''}
        erfasst{n.erfasser ? ` von ${n.erfasser}` : ''}.
        {#if (n.hydrantNr && n.hydrantNr !== hydrantNr) || (n.typ && !typ) || (n.strasse && !strasse)}
          <button class="sekundaer klein" onclick={() => uebernehmen(n)}>Nummer, Typ und Straße übernehmen</button>
        {/if}
      </div>
    {/each}
    {#each vorschlaege as { eintrag: v, meter } (v.nr)}
      <div class="meldung">
        Laut Verzeichnis in etwa {Math.round(meter)} m:
        <strong>Nr. {v.nrAnzeige}</strong>{v.strasse ? ` (${v.strasse})` : ''}{v.standort ? `, ${v.standort}` : ''}.
        {#if verzeichnisPositionen.get(v.nr)?.quelle === 'adresse'}
          <span class="leise">Position nur aus der Adresse, bitte vor Ort prüfen.</span>
        {/if}
        <button class="sekundaer klein" onclick={() => ausVerzeichnis(v)}>Nummer und Straße übernehmen</button>
      </div>
    {/each}
    {#if position && position.genauigkeit > 50}
      <p class="meldung warnung">Ungenau. Unter freiem Himmel erneut erfassen.</p>
    {/if}
    <div class="reihe">
      <button class="sekundaer" onclick={positionErfassen} disabled={gpsLaeuft}>
        {position ? 'Position neu erfassen' : 'Position erfassen'}
      </button>
      {#if position}
        <button class="sekundaer" onclick={() => (position = null)}>Entfernen</button>
      {/if}
    </div>
  </section>

  <section>
    <h3>Fotos</h3>
    <div class="reihe">
      <label class="dateiknopf">
        📷 Foto aufnehmen
        <input type="file" accept="image/*" capture="environment" onchange={fotosHinzufuegen} />
      </label>
      <label class="dateiknopf sekundaer">
        Aus Galerie
        <input type="file" accept="image/*" multiple onchange={fotosHinzufuegen} />
      </label>
    </div>
    {#if fotoLaeuft > 0}<p class="leise">Foto wird verarbeitet …</p>{/if}
    {#if fotoFehler}<p class="meldung fehler">{fotoFehler}</p>{/if}
    {#if fotos.length}
      <ul class="fotos">
        {#each fotos as foto (foto.id)}
          <li>
            <img src={foto.url} alt="Foto des Hydranten" />
            <button class="entfernen" aria-label="Foto entfernen" onclick={() => fotoEntfernen(foto)}
              >✕</button
            >
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if vorher}
    <section class="vorjahr" class:offen={!vorjahrErgebnis}>
      <h3>Mangel aus {vorher.jahr}{vorher.seit !== vorher.jahr ? ` (besteht seit ${vorher.seit})` : ''}</h3>
      <p>
        <strong>{mangelText(vorher.erfassung)}</strong>{vorher.erfassung.bemerkung ? `: ${vorher.erfassung.bemerkung}` : ''}
        <span class="leise">({vorher.erfassung.erfasser || 'unbekannt'})</span>
      </p>
      <div class="auswahl zwei">
        <button
          class="sekundaer"
          class:gewaehlt={vorjahrErgebnis === 'behoben'}
          aria-pressed={vorjahrErgebnis === 'behoben'}
          onclick={behoben}>Behoben</button
        >
        <button
          class="sekundaer"
          class:gewaehlt={vorjahrErgebnis === 'besteht'}
          aria-pressed={vorjahrErgebnis === 'besteht'}
          onclick={bestehtWeiter}>Besteht weiter</button
        >
      </div>
      {#if !vorjahrErgebnis}<p class="leise">Bitte prüfen, ob der Mangel noch besteht.</p>{/if}
    </section>
  {/if}

  <section>
    <h3>Befund</h3>
    <div class="auswahl drei">
      {#each STATUS as s (s.wert)}
        <button
          class="status {s.klasse}"
          class:gewaehlt={status === s.wert}
          aria-pressed={status === s.wert}
          onclick={() => (status = s.wert)}>{s.label}</button
        >
      {/each}
    </div>
  </section>

  {#if status === 'Schaden'}
    <section>
      <h3>Schäden</h3>
      {#each gruppen as g (g)}
        <fieldset>
          <legend>{g}</legend>
          {#each SCHAEDEN[g] as s (s)}
            <label class="haken">
              <input type="checkbox" value={s} bind:group={schaeden} />
              {s}
            </label>
          {/each}
        </fieldset>
      {/each}
      {#if schaeden.some((s) => !gruppen.some((g) => SCHAEDEN[g].includes(s)))}
        <p class="meldung warnung">
          Aus einer älteren Katalogversion (bleibt erhalten):
          {schaeden.filter((s) => !gruppen.some((g) => SCHAEDEN[g].includes(s))).join(', ')}
        </p>
      {/if}
    </section>
  {/if}

  <section>
    <label class="feld">
      Bemerkung
      <textarea
        bind:value={bemerkung}
        placeholder="Freitext. Tipp: Mikrofon-Taste der Tastatur zum Diktieren nutzen."
      ></textarea>
    </label>
  </section>

  {#if fehler}<p class="meldung fehler" role="alert">{fehler}</p>{/if}

  {#if nrRueckfrage && !imVerzeichnis}
    <div class="meldung warnung rueckfrage" role="alertdialog" aria-label="Nummer nicht im Verzeichnis">
      <p><strong>Nr. {hydrantNr.trim()} steht nicht im Hydrantenverzeichnis.</strong></p>
      {#if rueckfrageVorschlaege.length}
        <p>Ist einer dieser Hydranten gemeint?</p>
        {#each rueckfrageVorschlaege as e (e.nr)}
          <button class="sekundaer voll" onclick={() => rueckfrageWahl(e)}>
            Nr. {e.nrAnzeige}{e.strasse ? ` (${e.strasse})` : ''}
          </button>
        {/each}
      {/if}
      <button class="sekundaer voll" onclick={nummerKorrigieren}>Nummer korrigieren</button>
      <button class="voll" onclick={alsNeuAufnehmen}>Neuer Hydrant, ins Verzeichnis aufnehmen</button>
    </div>
  {/if}

  <div class="aktionen">
    <button class="voll" onclick={speichern} disabled={speichert}>
      {speichert ? (gpsLaeuft ? 'Warte auf GPS …' : 'Speichert …') : 'Speichern'}
    </button>
    {#if speichert && gpsLaeuft && nichtWarten}
      <button class="sekundaer voll" onclick={() => nichtWarten?.()}>Ohne Position speichern</button>
    {/if}
    <button class="sekundaer voll" onclick={onabbrechen}>Abbrechen</button>
    {#if start}
      <button class="sekundaer voll loeschen" onclick={loeschen}>Erfassung löschen</button>
    {/if}
  </div>
</div>

<style>
  .vorjahr.offen {
    border: 3px solid var(--orange);
    border-radius: 12px;
    padding: 0.75rem;
    background: var(--warnung-bg);
  }
  .vorjahr p {
    margin: 0;
  }
  .meldung button {
    display: block;
    margin-top: 0.5rem;
  }
  .formular {
    display: grid;
    gap: 0.5rem;
  }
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
    gap: 0.75rem;
    padding: 1rem 0;
    border-bottom: 1px solid var(--linie);
  }
  h3 {
    margin: 0;
    font-size: 1.05rem;
  }
  .feld {
    display: grid;
    gap: 0.3rem;
    font-weight: 600;
  }
  .reihe {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .reihe > :global(*) {
    flex: 1 1 10rem;
  }
  .auswahl {
    display: grid;
    gap: 0.5rem;
  }
  .auswahl.zwei {
    grid-template-columns: 1fr 1fr;
  }
  .auswahl.drei {
    grid-template-columns: repeat(3, 1fr);
  }
  .gewaehlt {
    border-color: var(--gewaehlt-bg) !important;
    background: var(--gewaehlt-bg) !important;
    color: var(--gewaehlt-text) !important;
  }
  .status {
    min-height: 72px;
    padding: 0 0.25rem;
    background: var(--karte);
    border: 3px solid currentColor;
    font-size: 1.05rem;
    line-height: 1.15;
  }
  .status.ok {
    color: var(--gruen-text);
  }
  .status.schaden {
    color: var(--rot-text);
  }
  .status.fehlt {
    color: var(--orange-text);
  }
  .status.ok.gewaehlt {
    color: #fff !important;
    background: var(--gruen) !important;
    border-color: var(--gruen) !important;
  }
  .status.schaden.gewaehlt {
    color: #fff !important;
    background: var(--rot) !important;
    border-color: var(--rot) !important;
  }
  .status.fehlt.gewaehlt {
    color: #fff !important;
    background: var(--orange) !important;
    border-color: var(--orange) !important;
  }
  fieldset {
    margin: 0;
    padding: 0.5rem 0.75rem;
    border: 2px solid var(--linie);
    border-radius: 10px;
  }
  legend {
    font-weight: 700;
    padding: 0 0.25rem;
  }
  .haken {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 48px;
    cursor: pointer;
  }
  .haken input {
    width: 28px;
    height: 28px;
    flex: none;
    accent-color: var(--rot);
  }
  .fotos {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 0.5rem;
  }
  .fotos li {
    position: relative;
  }
  .fotos img {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    object-fit: cover;
    border-radius: 10px;
    background: var(--flaeche);
  }
  .entfernen {
    position: absolute;
    top: 4px;
    right: 4px;
    min-height: 40px;
    width: 40px;
    padding: 0;
    border-radius: 50%;
    background: rgb(0 0 0 / 0.65);
  }
  .rueckfrage {
    display: grid;
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }
  .rueckfrage p {
    margin: 0;
  }
  .aktionen {
    display: grid;
    gap: 0.5rem;
    padding-top: 1rem;
  }
  .loeschen {
    color: var(--rot-text);
    border-color: var(--rot-text);
    margin-top: 1rem;
  }
</style>
