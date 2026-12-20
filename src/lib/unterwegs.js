// Helpers for working on site: distance and direction to register hydrants,
// links to the phone's navigation app, and the previous year's defects.
// Pure functions, testable in Node.

import { entfernungMeter, jahrVon, normNr } from './merge.js'

const RICHTUNGEN = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW']

/** Compass direction (8 sectors, German abbreviations) from one position to another. */
export function richtung(von, nach) {
  const rad = Math.PI / 180
  const y = Math.sin((nach.lon - von.lon) * rad) * Math.cos(nach.lat * rad)
  const x =
    Math.cos(von.lat * rad) * Math.sin(nach.lat * rad) -
    Math.sin(von.lat * rad) * Math.cos(nach.lat * rad) * Math.cos((nach.lon - von.lon) * rad)
  const grad = (Math.atan2(y, x) / rad + 360) % 360
  return RICHTUNGEN[Math.round(grad / 45) % 8]
}

/** Distance as text: "80 m", "1,2 km". */
export function entfernungText(meter) {
  if (meter < 1000) return `${Math.round(meter / 10) * 10 || Math.round(meter)} m`
  return `${(meter / 1000).toFixed(1).replace('.', ',')} km`
}

/**
 * Walking directions to a position in the phone's map app: Apple Maps on
 * iPhone/iPad, Google Maps elsewhere (opens the app if installed).
 * @param {{lat: number, lon: number}} ziel
 * @param {boolean} apple
 */
export function navigationsLink(ziel, apple) {
  const ort = `${ziel.lat},${ziel.lon}`
  return apple
    ? `https://maps.apple.com/?daddr=${ort}&dirflg=w`
    : `https://www.google.com/maps/dir/?api=1&destination=${ort}&travelmode=walking`
}

/** True on iPhone/iPad (including iPadOS, which reports itself as Mac). */
export function istApple(nav = globalThis.navigator) {
  if (!nav) return false
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)
}

/**
 * Sort list items by distance from a position. Items without a known position
 * keep their order at the end.
 * @template T
 * @param {T[]} liste
 * @param {(item: T) => {lat: number, lon: number}|undefined} positionVon
 * @param {{lat: number, lon: number}} standort
 * @returns {{ item: T, meter: number|null, richtung: string }[]}
 */
export function nachEntfernung(liste, positionVon, standort) {
  const mit = []
  const ohne = []
  for (const item of liste) {
    const p = positionVon(item)
    if (p) mit.push({ item, meter: entfernungMeter(standort, p), richtung: richtung(standort, p) })
    else ohne.push({ item, meter: null, richtung: '' })
  }
  return [...mit.sort((a, b) => a.meter - b.meter), ...ohne]
}

/**
 * The defect the hydrant had in its latest inspection before the given year
 * (status "Schaden" or "nicht auffindbar"), or null if it was OK then or
 * never inspected.
 * @param {object[]} erfassungen active records
 * @param {string} hydrantNr
 * @param {string} jahr year of the current inspection
 * @returns {{ erfassung: object, jahr: string, seit: string } | null}
 *   "seit": first year of an unbroken chain of "still there" answers
 */
export function letzterMangel(erfassungen, hydrantNr, jahr) {
  const nr = normNr(hydrantNr ?? '')
  if (!nr) return null
  let letzte = null
  for (const e of erfassungen) {
    if (e.geloescht || !e.hydrantNr || normNr(e.hydrantNr) !== nr) continue
    if (jahrVon(e) >= jahr) continue
    if (!letzte || e.zeitpunkt > letzte.zeitpunkt) letzte = e
  }
  if (!letzte || (letzte.status !== 'Schaden' && letzte.status !== 'nicht auffindbar')) return null
  const j = jahrVon(letzte)
  const seit = letzte.vorjahr?.ergebnis === 'besteht' && letzte.vorjahr.seit ? String(letzte.vorjahr.seit) : j
  return { erfassung: letzte, jahr: j, seit }
}

/** Short description of a defect record: "Schaden: Schild defekt, Verdreckt". */
export function mangelText(e) {
  if (!e) return ''
  if (e.status === 'nicht auffindbar') return 'nicht auffindbar'
  return e.schaeden?.length ? e.schaeden.join(', ') : 'Schaden (ohne Angabe)'
}

/** Text of the follow-up of last year's defect for lists and reports. */
export function vorjahrText(v) {
  if (!v || !v.ergebnis) return ''
  const seit = v.seit && v.seit !== v.jahr ? ` (seit ${v.seit})` : ''
  return v.ergebnis === 'behoben'
    ? `Mangel aus ${v.jahr} behoben`
    : `Mangel aus ${v.jahr} besteht weiter${seit}`
}
