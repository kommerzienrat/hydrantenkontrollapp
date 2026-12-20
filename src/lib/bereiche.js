// Proposal for splitting the register into areas (one per group), so that
// groups can work in parallel without a server. Pure functions.

import { bereichsNamen } from './verzeichnis.js'

/** Share of entries that need a known position for a geographic split. */
export const MIN_ANTEIL_POSITION = 0.8

/**
 * Split counts as evenly as possible: 10 into 3 -> [4, 3, 3].
 * @returns {number[]}
 */
function groessen(gesamt, n) {
  return Array.from({ length: n }, (_, i) => Math.floor(gesamt / n) + (i < gesamt % n ? 1 : 0))
}

/**
 * Propose an area for every active register entry.
 *
 * Geographic (if at least MIN_ANTEIL_POSITION of the entries have a position
 * from earlier inspections): recursive bisection along the longer extent
 * into n parts of nearly equal size. Entries without a position join the
 * area of their street, or the smallest area.
 *
 * Otherwise by street: entries are kept in register order (the water
 * supplier numbers hydrants street by street), grouped by street, and the
 * streets are cut into n consecutive chunks of about equal size. A street is
 * never split.
 *
 * @param {object[]} eintraege active register entries (sorted by number)
 * @param {Map<string, {lat: number, lon: number}>} positionen nr -> position
 * @param {number} n number of areas
 * @returns {{ zuordnung: Map<string, string>, art: 'geografisch' | 'strassen' }}
 */
export function vorschlag(eintraege, positionen, n) {
  const namen = bereichsNamen(n)
  if (namen.length === 0 || eintraege.length === 0) return { zuordnung: new Map(), art: 'strassen' }
  const mitPos = eintraege.filter((e) => positionen.has(e.nr))
  if (mitPos.length >= MIN_ANTEIL_POSITION * eintraege.length && mitPos.length >= namen.length) {
    return { zuordnung: geografisch(eintraege, mitPos, positionen, namen), art: 'geografisch' }
  }
  return { zuordnung: nachStrassen(eintraege, namen), art: 'strassen' }
}

/** Street name without house number, for grouping. */
export function strassenName(strasse) {
  return String(strasse ?? '')
    .replace(/\s+\d+\s*[a-z]?$/i, '')
    .trim()
    .toLowerCase()
}

function nachStrassen(eintraege, namen) {
  const gruppen = []
  const index = new Map()
  for (const e of eintraege) {
    const s = strassenName(e.strasse) || `#${e.nr}`
    if (!index.has(s)) {
      index.set(s, gruppen.length)
      gruppen.push([])
    }
    gruppen[index.get(s)].push(e)
  }
  const ziel = eintraege.length / namen.length
  const zuordnung = new Map()
  let bereich = 0
  let imBereich = 0
  let vergeben = 0
  gruppen.forEach((g, i) => {
    const uebrigeGruppen = gruppen.length - i
    const uebrigeBereiche = namen.length - bereich
    // Move to the next area when this one is full: close it if adding the
    // street overshoots the target more than stopping short does, and always
    // when the remaining streets are just enough for the remaining areas.
    if (bereich < namen.length - 1 && imBereich > 0) {
      const sollBisHier = ziel * (bereich + 1)
      const ohne = Math.abs(sollBisHier - vergeben)
      const mit = Math.abs(sollBisHier - (vergeben + g.length))
      if (mit > ohne || uebrigeGruppen < uebrigeBereiche) {
        bereich++
        imBereich = 0
      }
    }
    for (const e of g) zuordnung.set(e.nr, namen[bereich])
    imBereich += g.length
    vergeben += g.length
  })
  return zuordnung
}

function geografisch(eintraege, mitPos, positionen, namen) {
  const zuordnung = new Map()
  const punkte = mitPos.map((e) => ({ nr: e.nr, ...positionen.get(e.nr) }))
  teile(punkte, namen, zuordnung)
  // Entries without a position: same area as another hydrant of the street,
  // otherwise the area with the fewest entries.
  const proStrasse = new Map()
  for (const e of mitPos) {
    const s = strassenName(e.strasse)
    if (s && !proStrasse.has(s)) proStrasse.set(s, zuordnung.get(e.nr))
  }
  const anzahl = new Map(namen.map((b) => [b, 0]))
  for (const b of zuordnung.values()) anzahl.set(b, anzahl.get(b) + 1)
  for (const e of eintraege) {
    if (zuordnung.has(e.nr)) continue
    let b = proStrasse.get(strassenName(e.strasse))
    if (!b) b = [...anzahl].sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0]))[0][0]
    zuordnung.set(e.nr, b)
    anzahl.set(b, anzahl.get(b) + 1)
  }
  return zuordnung
}

/** Recursive bisection: split along the longer extent, sizes proportional to the area count. */
function teile(punkte, namen, zuordnung) {
  if (namen.length === 1) {
    for (const p of punkte) zuordnung.set(p.nr, namen[0])
    return
  }
  const lats = punkte.map((p) => p.lat)
  const lons = punkte.map((p) => p.lon)
  const mitteLat = (Math.min(...lats) + Math.max(...lats)) / 2
  // Compare extents in metres: one degree of longitude shrinks with cos(latitude).
  const hoehe = Math.max(...lats) - Math.min(...lats)
  const breite = (Math.max(...lons) - Math.min(...lons)) * Math.cos((mitteLat * Math.PI) / 180)
  const achse = breite > hoehe ? 'lon' : 'lat'
  // North to south / west to east, ties broken by number for a stable result.
  const sortiert = [...punkte].sort((a, b) =>
    achse === 'lat' ? b.lat - a.lat || a.nr.localeCompare(b.nr) : a.lon - b.lon || a.nr.localeCompare(b.nr),
  )
  const links = Math.floor(namen.length / 2)
  const anteil = groessen(sortiert.length, namen.length).slice(0, links).reduce((s, x) => s + x, 0)
  teile(sortiert.slice(0, anteil), namen.slice(0, links), zuordnung)
  teile(sortiert.slice(anteil), namen.slice(links), zuordnung)
}
