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
 * Decide what to do with incoming records.
 *
 * Rule: records are matched by "id". The version with the later "geaendert"
 * timestamp wins (last writer wins); equal timestamps count as unchanged.
 * Tombstones ("geloescht") are records like any other, so a later deletion
 * overrides an earlier edit and vice versa.
 *
 * Imported records keep "exportiertStand" equal to "geaendert": data that came
 * from another device does not count as "not yet exported" here.
 *
 * @param {Map<string, object>} lokal local records by id
 * @param {object[]} eingehend records from the import file
 * @returns {{ uebernehmen: object[], neu: number, aktualisiert: number, unveraendert: number, ungueltig: number }}
 */
export function zusammenfuehren(lokal, eingehend) {
  const ergebnis = { uebernehmen: [], neu: 0, aktualisiert: 0, unveraendert: 0, ungueltig: 0 }
  for (const e of eingehend) {
    if (!istGueltig(e)) {
      ergebnis.ungueltig++
      continue
    }
    const vorhanden = lokal.get(e.id)
    if (!vorhanden) {
      ergebnis.neu++
    } else if (e.geaendert > vorhanden.geaendert) {
      ergebnis.aktualisiert++
    } else {
      ergebnis.unveraendert++
      continue
    }
    ergebnis.uebernehmen.push({ ...fuerExport(e), exportiertStand: e.geaendert })
  }
  return ergebnis
}

function istGueltig(e) {
  return (
    e &&
    typeof e === 'object' &&
    typeof e.id === 'string' &&
    e.id.length > 0 &&
    typeof e.geaendert === 'string' &&
    Array.isArray(e.fotoIds ?? [])
  )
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
    const key = `${normNr(e.hydrantNr)}|${e.zeitpunkt.slice(0, 4)}`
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
