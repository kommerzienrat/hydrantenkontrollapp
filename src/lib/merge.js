// Pure merge logic for combining exports from several phones.
// Kept free of browser APIs so it can be tested in Node.

/** Fields that only make sense on the local device and are never exported. */
const LOKALE_FELDER = ['exportiertStand']

/** Strip local-only fields before a record leaves the device. */
export function fuerExport(erfassung) {
  const kopie = { ...erfassung }
  for (const f of LOKALE_FELDER) delete kopie[f]
  return kopie
}

/**
 * Timestamp for a new version of a record: now, but always strictly later
 * than the previous version. Otherwise an edit on a device whose clock is
 * behind would lose against the older version during merge.
 * @param {string|undefined} vorher previous "geaendert" (ISO) or undefined
 */
export function naechsterZeitstempel(vorher, jetzt = Date.now()) {
  const alt = vorher ? Date.parse(vorher) : NaN
  return new Date(Number.isNaN(alt) ? jetzt : Math.max(jetzt, alt + 1)).toISOString()
}

/**
 * Decide what to do with incoming records.
 *
 * Rule: records are matched by "id". The version with the later "geaendert"
 * timestamp wins (last writer wins); equal timestamps count as unchanged.
 * Tombstones ("geloescht") are records like any other, so a later deletion
 * overrides an earlier edit and vice versa. If a file contains the same id
 * twice, the later timestamp wins as well.
 *
 * Imported records keep "exportiertStand" equal to "geaendert": data that came
 * from another device does not count as "not yet exported" here.
 *
 * Counters: "neu"/"aktualisiert" count active records only, incoming deletions
 * are counted in "geloescht".
 *
 * @param {Map<string, object>} lokal local records by id
 * @param {object[]} eingehend records from the import file
 * @returns {{ uebernehmen: object[], neu: number, aktualisiert: number, geloescht: number, unveraendert: number, ungueltig: number }}
 */
export function zusammenfuehren(lokal, eingehend) {
  const ergebnis = { neu: 0, aktualisiert: 0, geloescht: 0, unveraendert: 0, ungueltig: 0 }
  const stand = new Map(lokal)
  const gewinner = new Map()
  for (const roh of eingehend) {
    const e = normalisiere(roh)
    if (!e) {
      ergebnis.ungueltig++
      continue
    }
    const vorhanden = stand.get(e.id)
    if (vorhanden && e.geaendert <= vorhanden.geaendert) {
      if (!gewinner.has(e.id)) ergebnis.unveraendert++
      continue
    }
    const neu = { ...fuerExport(e), exportiertStand: e.geaendert }
    stand.set(e.id, neu)
    gewinner.set(e.id, neu)
  }
  for (const e of gewinner.values()) {
    const alt = lokal.get(e.id)
    if (e.geloescht) {
      // Only count deletions that remove something visible here. Tombstones
      // for unknown records are still stored, so the deletion keeps syncing.
      if (alt && !alt.geloescht) ergebnis.geloescht++
      else ergebnis.unveraendert++
    } else if (!alt || alt.geloescht) ergebnis.neu++
    else ergebnis.aktualisiert++
  }
  return { ...ergebnis, uebernehmen: [...gewinner.values()] }
}

/** ISO string in UTC ("Z"), so that string comparison equals time order. */
function isoZeit(wert) {
  if (typeof wert !== 'string') return null
  const ms = Date.parse(wert)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

/**
 * Validate an incoming record and normalise its timestamps.
 * @returns {object|null} null if the record is unusable
 */
export function normalisiere(e) {
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id) return null
  const geaendert = isoZeit(e.geaendert)
  const zeitpunkt = isoZeit(e.zeitpunkt)
  const fotoIds = e.fotoIds ?? []
  if (!geaendert || !zeitpunkt) return null
  if (!Array.isArray(fotoIds) || !fotoIds.every((id) => typeof id === 'string' && /^[\w-]+$/.test(id))) {
    return null
  }
  const text = (v) => (v == null ? '' : String(v))
  return {
    ...e,
    geaendert,
    zeitpunkt,
    fotoIds,
    hydrantNr: text(e.hydrantNr),
    strasse: text(e.strasse),
    bemerkung: text(e.bemerkung),
    schaeden: Array.isArray(e.schaeden) ? e.schaeden.map(String) : [],
    position:
      Number.isFinite(e.position?.lat) && Number.isFinite(e.position?.lon)
        ? { ...e.position, genauigkeit: Number(e.position.genauigkeit) || 0 }
        : null,
    geloescht: e.geloescht === true,
    vorjahr: normalisiereVorjahr(e.vorjahr),
  }
}

/** Follow-up of last year's defect: { jahr, seit, ergebnis: 'behoben'|'besteht', mangel } or null. */
function normalisiereVorjahr(v) {
  if (!v || typeof v !== 'object' || !['behoben', 'besteht'].includes(v.ergebnis)) return null
  const text = (x) => (x == null ? '' : String(x))
  return { jahr: text(v.jahr), seit: text(v.seit || v.jahr), ergebnis: v.ergebnis, mangel: text(v.mangel) }
}

/** Calendar year of a record in local time (as shown in the list). */
export function jahrVon(e) {
  return String(new Date(e.zeitpunkt).getFullYear())
}

/**
 * Group active records by hydrant number and year to find hydrants that were
 * inspected more than once in the same year.
 * @returns {Set<string>} ids of records that belong to such a double check
 */
export function doppelpruefungen(erfassungen) {
  const gruppen = new Map()
  for (const e of erfassungen) {
    if (e.geloescht || !e.hydrantNr) continue
    const key = `${normNr(e.hydrantNr)}|${jahrVon(e)}`
    if (!gruppen.has(key)) gruppen.set(key, [])
    gruppen.get(key).push(e.id)
  }
  const ids = new Set()
  for (const g of gruppen.values()) if (g.length > 1) g.forEach((id) => ids.add(id))
  return ids
}

export function normNr(nr) {
  return String(nr).trim().toUpperCase().replace(/\s+/g, '')
}

/**
 * Radius for "probably the same hydrant". Phone GPS is typically off by
 * 5 to 15 m, while hydrants in built-up areas are usually 80 to 150 m apart.
 */
export const NAEHE_METER = 20

/** Great-circle distance in metres (haversine). */
export function entfernungMeter(a, b) {
  const r = 6371000
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(h))
}

/**
 * Active records within NAEHE_METER of a position, nearest first.
 * @param {{lat: number, lon: number}} position
 * @param {object[]} erfassungen
 * @param {string} [ohneId] record to leave out (the one being edited)
 * @returns {{ erfassung: object, meter: number }[]}
 */
export function inDerNaehe(position, erfassungen, ohneId) {
  if (!position) return []
  return erfassungen
    .filter((e) => !e.geloescht && e.position && e.id !== ohneId)
    .map((e) => ({ erfassung: e, meter: entfernungMeter(position, e.position) }))
    .filter((x) => x.meter <= NAEHE_METER)
    .sort((a, b) => a.meter - b.meter)
}

/**
 * Possible duplicates by position: records of the same year within
 * NAEHE_METER of each other whose hydrant numbers do not match (missing or
 * different number). Same numbers are already covered by doppelpruefungen().
 * Only a hint for the user, nothing is merged automatically.
 * @returns {Map<string, { nr: string, meter: number }>} id -> nearest such neighbour
 */
export function naheDuplikate(erfassungen) {
  // Sweep over records sorted by latitude: once two records are further apart
  // in latitude alone than the radius, no later record can be close either.
  // Keeps the check fast for a few thousand records.
  // 1 degree latitude is at least 110.5 km; dividing by 110 km errs on the safe side.
  const MAX_DLAT = NAEHE_METER / 110000
  const mitPos = erfassungen
    .filter((e) => !e.geloescht && e.position)
    .map((e) => ({ e, jahr: jahrVon(e), nr: e.hydrantNr ? normNr(e.hydrantNr) : '' }))
    .sort((x, y) => x.e.position.lat - y.e.position.lat)
  const treffer = new Map()
  const merke = (e, andere, meter) => {
    const alt = treffer.get(e.id)
    if (!alt || meter < alt.meter) treffer.set(e.id, { nr: andere.hydrantNr, meter })
  }
  for (let i = 0; i < mitPos.length; i++) {
    const a = mitPos[i]
    for (let j = i + 1; j < mitPos.length; j++) {
      const b = mitPos[j]
      if (b.e.position.lat - a.e.position.lat > MAX_DLAT) break
      if (a.jahr !== b.jahr) continue
      if (a.nr && b.nr && a.nr === b.nr) continue
      const meter = entfernungMeter(a.e.position, b.e.position)
      if (meter > NAEHE_METER) continue
      merke(a.e, b.e, meter)
      merke(b.e, a.e, meter)
    }
  }
  return treffer
}
