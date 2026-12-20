// Defect report for the water supplier as plain text (e-mail body or
// clipboard). Pure, testable in Node.

import { kartenLink, lokalesDatum } from './geraet.js'
import { berichtsSpalten } from './katalog.js'

/** Rows that belong in a defect report: damage or not found. */
export function istMangel(erfassung) {
  return erfassung?.status === 'Schaden' || erfassung?.status === 'nicht auffindbar'
}

/** Defects of one record as a list of short texts, in form column order. */
export function maengelListe(erfassung) {
  const s = berichtsSpalten(erfassung)
  return [
    s.schildFehlt && 'Schild fehlt',
    s.schildDefekt && 'Schild defekt',
    s.kappeDefekt && 'Hydr.-Kappe defekt',
    s.entwaessertNicht && 'Entwässert nicht',
    s.sonstiges,
  ].filter(Boolean)
}

/**
 * Plain-text defect report.
 * @param {{ nr: string, strasse: string, standort: string, erfassung: object }[]} zeilen rows with a defect
 * @param {{ jahr: string, titel?: string, absender?: string }} opt
 * @param {(z: object) => {lat: number, lon: number}|undefined} positionVon
 */
export function maengelText(zeilen, { jahr, titel = 'Hydrantenkontrolle', absender = '' }, positionVon = () => undefined) {
  const kopf = `${titel} ${jahr}: Mängel an ${zeilen.length} ${zeilen.length === 1 ? 'Hydrant' : 'Hydranten'}`
  const teile = zeilen.map((z, i) => {
    const e = z.erfassung
    const ort = [z.strasse, z.standort].filter(Boolean).join(', ')
    const zeilenText = [`${i + 1}. ${z.nr}${ort ? `: ${ort}` : ''}`, `   Mangel: ${maengelListe(e).join('; ')}`]
    zeilenText.push(`   Geprüft: ${lokalesDatum(e.zeitpunkt, false)}${e.erfasser ? `, ${e.erfasser}` : ''}`)
    const p = e.position ?? positionVon(z)
    if (p) zeilenText.push(`   Karte: ${kartenLink(p)}`)
    return zeilenText.join('\n')
  })
  return [kopf, '', ...teile.flatMap((t) => [t, '']), absender ? `Freundliche Grüße\n${absender}` : '']
    .join('\n')
    .trim()
}
