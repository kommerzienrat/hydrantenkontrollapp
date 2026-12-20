// Geocoding of register addresses with Nominatim (OpenStreetMap), so the
// areas can be split geographically already in the first year, before any
// GPS position exists.
//
// Privacy: street names, town and postcode are sent to
// nominatim.openstreetmap.org. Nothing else (no numbers, no remarks).
// Usage policy (https://operations.osmfoundation.org/policies/nominatim/):
// at most 1 request per second, single thread, results cached (they are
// stored in the register and never requested again), attribution shown in
// the UI. The browser identifies the app via the Referer header.

const URL_BASIS = 'https://nominatim.openstreetmap.org/search'
// Slightly above the policy limit of 1 request per second.
const PAUSE_MS = 1100
// Hits further than this from the median of all hits are discarded: most
// likely a street of the same name in another town.
export const MAX_ABSTAND_KM = 10

/** Street with house number as on the form, without trailing punctuation. */
export function adresseVon(eintrag) {
  return String(eintrag.strasse ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:]+$/, '')
}

/** Street without house number (fallback query when the house is unknown). */
export function strasseOhneNummer(adresse) {
  return adresse.replace(/\s+\d+\s*[a-z]?$/i, '').trim()
}

function median(werte) {
  const s = [...werte].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Drop hits far away from the others (same street name in another town).
 * @param {Map<string, {lat: number, lon: number}>} treffer
 * @returns {{ gut: Map<string, {lat: number, lon: number}>, ausreisser: string[] }}
 */
export function ohneAusreisser(treffer, maxKm = MAX_ABSTAND_KM) {
  const werte = [...treffer.values()]
  if (werte.length < 3) return { gut: new Map(treffer), ausreisser: [] }
  const mitte = { lat: median(werte.map((p) => p.lat)), lon: median(werte.map((p) => p.lon)) }
  const gut = new Map()
  const ausreisser = []
  for (const [k, p] of treffer) {
    const dLat = (p.lat - mitte.lat) * 111
    const dLon = (p.lon - mitte.lon) * 111 * Math.cos((mitte.lat * Math.PI) / 180)
    if (Math.hypot(dLat, dLon) <= maxKm) gut.set(k, p)
    else ausreisser.push(k)
  }
  return { gut, ausreisser }
}

// Waits before retrying after a temporary failure. Nominatim answers an
// overload with 503 without CORS headers, which the browser only reports as
// a network error ("Failed to fetch").
const WIEDERHOLEN_MS = [5000, 15000]

/** One request with retries on network errors and 5xx answers. */
async function frage(strasse, ortsangabe, signal) {
  for (let versuch = 0; ; versuch++) {
    try {
      return await frageEinmal(strasse, ortsangabe, signal)
    } catch (err) {
      const voruebergehend = err.voruebergehend || err instanceof TypeError
      if (err.name === 'AbortError' || !voruebergehend || versuch >= WIEDERHOLEN_MS.length) throw err
      await warte(WIEDERHOLEN_MS[versuch], signal)
    }
  }
}

async function frageEinmal(strasse, { ort, plz }, signal) {
  const params = new URLSearchParams({
    street: strasse,
    countrycodes: 'de',
    format: 'jsonv2',
    limit: '1',
  })
  if (ort) params.set('city', ort)
  if (plz) params.set('postalcode', plz)
  const antwort = await fetch(`${URL_BASIS}?${params}`, { signal, headers: { Accept: 'application/json' } })
  if (antwort.status === 429) throw new Error('Zu viele Anfragen an OpenStreetMap, bitte später erneut versuchen.')
  if (!antwort.ok) {
    const fehler = new Error(`OpenStreetMap antwortet mit Fehler ${antwort.status}.`)
    fehler.voruebergehend = antwort.status >= 500
    throw fehler
  }
  const daten = await antwort.json()
  const t = daten?.[0]
  const lat = Number(t?.lat)
  const lon = Number(t?.lon)
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null
}

const warte = (ms, signal) =>
  new Promise((ok, fehler) => {
    let t
    const abbruch = () => {
      clearTimeout(t)
      fehler(new DOMException('Abgebrochen', 'AbortError'))
    }
    if (signal?.aborted) return abbruch()
    t = setTimeout(() => {
      signal?.removeEventListener('abort', abbruch)
      ok()
    }, ms)
    signal?.addEventListener('abort', abbruch, { once: true })
  })

/**
 * Geocode the addresses of register entries, one request per distinct address.
 * If an address with house number is not found, the street alone is tried.
 * @param {object[]} eintraege entries to locate
 * @param {{ ort: string, plz: string }} ortsangabe
 * @param {(text: string) => void} meldung progress text
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ positionen: Map<string, {lat: number, lon: number}>, nichtGefunden: string[], ausreisser: string[] }>}
 *   positions by register nr. On failure the thrown error carries the result
 *   so far in "teilergebnis", so finished lookups are not lost.
 */
export async function verorte(eintraege, ortsangabe, meldung = () => {}, signal) {
  const cache = new Map()
  let anfragen = 0
  const suche = async (strasse) => {
    if (cache.has(strasse)) return cache.get(strasse)
    if (anfragen++ > 0) await warte(PAUSE_MS, signal)
    const p = await frage(strasse, ortsangabe, signal)
    cache.set(strasse, p)
    return p
  }

  const roh = new Map()
  const nichtGefunden = []
  let i = 0
  try {
    for (const e of eintraege) {
      i++
      const adresse = adresseVon(e)
      if (!adresse) {
        nichtGefunden.push(e.nr)
        continue
      }
      meldung(`${i} von ${eintraege.length}: ${adresse}`)
      let p = await suche(adresse)
      const ohneNr = strasseOhneNummer(adresse)
      if (!p && ohneNr && ohneNr !== adresse) p = await suche(ohneNr)
      if (p) roh.set(e.nr, p)
      else nichtGefunden.push(e.nr)
    }
  } catch (err) {
    err.teilergebnis = { ...ohneAusreisser(roh), nichtGefunden }
    throw err
  }
  const { gut, ausreisser } = ohneAusreisser(roh)
  return { positionen: gut, nichtGefunden, ausreisser }
}
