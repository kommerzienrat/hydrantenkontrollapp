// Hydrant register (Verzeichnis): the list of hydrants to inspect, e.g. read
// from the water supplier's form. Pure functions, no browser APIs, so they can
// be tested in Node.
//
// Entry: { nr, nrAnzeige, strasse, standort, bereich, geaendert, geloescht }
//   nr         normalised hydrant number (normNr), key of the store
//   nrAnzeige  number as printed on the form
//   bereich    area letter ("A", "B", ...) or "" if not assigned
// Entries are synced like records: last "geaendert" wins, deletions are
// tombstones. Positions are not stored here; they are derived from the GPS
// positions of inspections with the same number (positionenProNr).

import { jahrVon, naechsterZeitstempel, normNr } from './merge.js'

/** Number format of the Wasserwerk form, e.g. 08-6280-01-H100 or 08-6610-02-Ü080. */
export const NR_MUSTER = /^\d{2}-\d{4}-\d{2}-[A-ZÄÖÜ]\d{3}$/

function isoZeit(wert) {
  if (typeof wert !== 'string') return null
  const ms = Date.parse(wert)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

/**
 * Validate an incoming register entry.
 * @returns {object|null} null if unusable
 */
export function normalisiereEintrag(e) {
  if (!e || typeof e !== 'object') return null
  const anzeige = String(e.nrAnzeige ?? e.nr ?? '').trim()
  const nr = normNr(anzeige)
  const geaendert = isoZeit(e.geaendert)
  if (!nr || !geaendert) return null
  const text = (v) => (v == null ? '' : String(v).trim())
  return {
    nr,
    nrAnzeige: anzeige,
    strasse: text(e.strasse),
    standort: text(e.standort),
    bereich: text(e.bereich).toUpperCase(),
    geaendert,
    geaendertVon: text(e.geaendertVon),
    geloescht: e.geloescht === true,
  }
}

/**
 * Merge incoming register entries into the local register (last writer wins).
 * @param {Map<string, object>} lokal local entries by nr
 * @param {object[]} eingehend
 * @returns {{ uebernehmen: object[], neu: number, aktualisiert: number, geloescht: number, unveraendert: number, ungueltig: number }}
 */
export function verzeichnisZusammenfuehren(lokal, eingehend) {
  const ergebnis = { neu: 0, aktualisiert: 0, geloescht: 0, unveraendert: 0, ungueltig: 0 }
  const gewinner = new Map()
  for (const roh of eingehend ?? []) {
    const e = normalisiereEintrag(roh)
    if (!e) {
      ergebnis.ungueltig++
      continue
    }
    const vorhanden = gewinner.get(e.nr) ?? lokal.get(e.nr)
    if (vorhanden && e.geaendert <= vorhanden.geaendert) {
      if (!gewinner.has(e.nr)) ergebnis.unveraendert++
      continue
    }
    gewinner.set(e.nr, e)
  }
  for (const e of gewinner.values()) {
    const alt = lokal.get(e.nr)
    if (e.geloescht) {
      if (alt && !alt.geloescht) ergebnis.geloescht++
      else ergebnis.unveraendert++
    } else if (!alt || alt.geloescht) ergebnis.neu++
    else ergebnis.aktualisiert++
  }
  return { ...ergebnis, uebernehmen: [...gewinner.values()] }
}

/**
 * New version of an entry after a local edit.
 * @param {object|undefined} alt previous version (if any)
 * @param {object} aenderung changed fields
 * @param {string} von name of the editing person
 */
export function bearbeiteEintrag(alt, aenderung, von) {
  const anzeige = String(aenderung.nrAnzeige ?? alt?.nrAnzeige ?? '').trim()
  return {
    strasse: '',
    standort: '',
    bereich: '',
    ...(alt ?? {}),
    ...aenderung,
    nr: normNr(anzeige),
    nrAnzeige: anzeige,
    geaendert: naechsterZeitstempel(alt?.geaendert),
    geaendertVon: von ?? '',
    geloescht: aenderung.geloescht === true,
  }
}

/** Active entries sorted by number. */
export function aktiveEintraege(verzeichnis) {
  return verzeichnis
    .filter((e) => !e.geloescht)
    .sort((a, b) => a.nr.localeCompare(b.nr, 'de', { numeric: true }))
}

/**
 * Latest inspection per hydrant number within a year.
 * @param {object[]} erfassungen active records
 * @param {string} jahr calendar year, or "" for all years
 * @returns {Map<string, object>} normNr -> record
 */
export function erfassungenProNr(erfassungen, jahr) {
  const m = new Map()
  for (const e of erfassungen) {
    if (e.geloescht || !e.hydrantNr) continue
    if (jahr && jahrVon(e) !== jahr) continue
    const nr = normNr(e.hydrantNr)
    const alt = m.get(nr)
    if (!alt || e.zeitpunkt > alt.zeitpunkt) m.set(nr, e)
  }
  return m
}

/**
 * Latest known GPS position per hydrant number (any year).
 * @returns {Map<string, {lat: number, lon: number}>}
 */
export function positionenProNr(erfassungen) {
  const m = new Map()
  const zeit = new Map()
  for (const e of erfassungen) {
    if (e.geloescht || !e.hydrantNr || !e.position) continue
    const nr = normNr(e.hydrantNr)
    if (zeit.has(nr) && zeit.get(nr) >= e.zeitpunkt) continue
    zeit.set(nr, e.zeitpunkt)
    m.set(nr, e.position)
  }
  return m
}

/** Progress state of a register hydrant: "offen", or the record's status class. */
export function fortschritt(erfassung) {
  if (!erfassung) return 'offen'
  if (erfassung.status === 'OK') return 'ok'
  if (erfassung.status === 'Schaden') return 'schaden'
  if (erfassung.status === 'nicht auffindbar') return 'fehlt'
  return 'offen'
}

/** Area letters for n groups: A, B, C, ... */
export function bereichsNamen(n) {
  return Array.from({ length: Math.max(0, Math.min(26, n)) }, (_, i) => String.fromCharCode(65 + i))
}
