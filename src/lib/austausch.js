import JSZip from 'jszip'
import {
  alleErfassungen,
  alleVerzeichnisEintraege,
  holeFoto,
  speichereMehrere,
  speichereVerzeichnis,
  vorhandeneFotoIds,
} from './db.js'
import { dateiDatum } from './geraet.js'
import { fuerExport, normNr, zusammenfuehren } from './merge.js'
import { verzeichnisZusammenfuehren } from './verzeichnis.js'

// Exchange format (ZIP):
//   daten.json  { format, formatVersion, exportiertAm, erfasser, geraet, erfassungen: [...],
//                 verzeichnis: [...] }
//   "verzeichnis" (hydrant register incl. tombstones) is always exported in
//   full; it is small. Added without a format version bump: older app
//   versions ignore the field.
//   fotos/<fotoId>.jpg
// Any device can import any number of these files; records are merged by id
// (see merge.js), so files can be imported repeatedly and in any order.

export const FORMAT = 'hydrantenkontrolle'
export const FORMAT_VERSION = 1

export function istUnexportiert(e) {
  return e.exportiertStand !== e.geaendert
}

function dateiTeil(text) {
  return (
    String(text || '')
      .trim()
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'unbekannt'
  )
}

/**
 * Build an export ZIP.
 * @param {{ nurNeue: boolean, erfasser: string, geraet: string }} opt
 * @returns {Promise<{ datei: File, stand: Map<string, string>, anzahl: number } | null>} null if nothing to export;
 *   "stand" maps each exported id to the "geaendert" value that went into the file
 */
export async function erstelleExport({ nurNeue, erfasser, geraet }) {
  const alle = await alleErfassungen()
  const auswahl = nurNeue ? alle.filter(istUnexportiert) : alle
  const verzeichnis = await alleVerzeichnisEintraege()
  // "Alles exportieren" must also work on a device that only holds the
  // register (the coordinator distributing the areas before the inspection).
  if (auswahl.length === 0 && (nurNeue || verzeichnis.length === 0)) return null

  const zip = new JSZip()
  const fotoOrdner = zip.folder('fotos')
  for (const e of auswahl) {
    if (e.geloescht) continue
    for (const id of e.fotoIds ?? []) {
      const foto = await holeFoto(id)
      if (foto) fotoOrdner.file(`${id}.jpg`, foto.blob)
    }
  }
  const daten = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    exportiertAm: new Date().toISOString(),
    erfasser,
    geraet,
    erfassungen: auswahl.map(fuerExport),
    verzeichnis,
  }
  zip.file('daten.json', JSON.stringify(daten, null, 1), { compression: 'DEFLATE' })
  // Photos are JPEGs already, compressing them again only costs time.
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' })
  const jetzt = new Date()
  // Seconds included so that several exports in one minute get distinct names.
  const zeit = [jetzt.getHours(), jetzt.getMinutes(), jetzt.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join('')
  const name = `hydranten_${dateiTeil(erfasser)}_${dateiDatum(jetzt)}_${zeit}.zip`
  return {
    datei: new File([blob], name, { type: 'application/zip' }),
    stand: new Map(auswahl.map((e) => [e.id, e.geaendert])),
    anzahl: auswahl.filter((e) => !e.geloescht).length,
    verzeichnisAnzahl: verzeichnis.filter((e) => !e.geloescht).length,
  }
}

/**
 * Import one export ZIP and merge it into the local data.
 * @returns {Promise<{ datei: string, neu: number, aktualisiert: number, unveraendert: number, ungueltig: number, fotos: number, fotosFehlen: number, erfasser: string }>}
 */
export async function importiereZip(datei) {
  let zip
  try {
    zip = await JSZip.loadAsync(datei)
  } catch {
    throw new Error(`${datei.name}: keine gültige ZIP-Datei.`)
  }
  const json = zip.file('daten.json')
  if (!json) throw new Error(`${datei.name}: enthält keine daten.json, ist das ein Export dieser App?`)
  let daten
  try {
    daten = JSON.parse(await json.async('string'))
  } catch {
    throw new Error(`${datei.name}: daten.json ist beschädigt.`)
  }
  if (!daten || daten.format !== FORMAT || !Array.isArray(daten.erfassungen)) {
    throw new Error(`${datei.name}: unbekanntes Format.`)
  }
  if (daten.formatVersion > FORMAT_VERSION) {
    throw new Error(`${datei.name}: stammt aus einer neueren App-Version. Bitte App aktualisieren.`)
  }

  const lokalListe = await alleErfassungen()
  const lokal = new Map(lokalListe.map((e) => [e.id, e]))
  const ergebnis = zusammenfuehren(lokal, daten.erfassungen)

  const vorhanden = await vorhandeneFotoIds()
  const neueFotos = []
  const zuLoeschen = []
  let fotosFehlen = 0
  for (const e of ergebnis.uebernehmen) {
    const neueIds = e.geloescht ? [] : (e.fotoIds ?? [])
    for (const id of neueIds) {
      if (vorhanden.has(id)) continue
      const eintrag = zip.file(`fotos/${id}.jpg`)
      if (!eintrag) {
        fotosFehlen++
        continue
      }
      const blob = await eintrag.async('blob')
      neueFotos.push({ id, erfassungId: e.id, blob: new Blob([blob], { type: 'image/jpeg' }) })
    }
    // Photos the older local version had but the winning version no longer has.
    const alt = lokal.get(e.id)
    for (const id of alt?.fotoIds ?? []) if (!neueIds.includes(id)) zuLoeschen.push(id)
  }

  // Backfill: records that are unchanged here but miss photos locally (an
  // earlier file lacked them) get the photos from this file.
  const uebernommen = new Set(ergebnis.uebernehmen.map((e) => e.id))
  for (const e of lokalListe) {
    if (e.geloescht || uebernommen.has(e.id)) continue
    for (const id of e.fotoIds ?? []) {
      if (vorhanden.has(id) || neueFotos.some((f) => f.id === id)) continue
      const eintrag = zip.file(`fotos/${id}.jpg`)
      if (!eintrag) continue
      const blob = await eintrag.async('blob')
      neueFotos.push({ id, erfassungId: e.id, blob: new Blob([blob], { type: 'image/jpeg' }) })
    }
  }

  await speichereMehrere(ergebnis.uebernehmen, neueFotos, zuLoeschen)

  let verzeichnis = null
  if (Array.isArray(daten.verzeichnis)) {
    const lokalVz = new Map((await alleVerzeichnisEintraege()).map((e) => [e.nr, e]))
    verzeichnis = verzeichnisZusammenfuehren(lokalVz, daten.verzeichnis)
    await speichereVerzeichnis(verzeichnis.uebernehmen)
  }

  return {
    datei: datei.name,
    erfasser: daten.erfasser ?? '',
    neu: ergebnis.neu,
    aktualisiert: ergebnis.aktualisiert,
    geloescht: ergebnis.geloescht,
    unveraendert: ergebnis.unveraendert,
    ungueltig: ergebnis.ungueltig,
    fotos: neueFotos.length,
    fotosFehlen,
    verzeichnisNeu: verzeichnis?.neu ?? 0,
    verzeichnisAktualisiert: (verzeichnis?.aktualisiert ?? 0) + (verzeichnis?.geloescht ?? 0),
  }
}

const CSV_SPALTEN = [
  ['Hydrant-Nr', (e) => e.hydrantNr],
  ['Typ', (e) => e.typ],
  ['Straße / Ort', (e) => e.strasse],
  ['Status', (e) => e.status],
  ['Schäden', (e) => (e.schaeden ?? []).join(', ')],
  ['Bemerkung', (e) => e.bemerkung],
  ['Datum', (e) => new Date(e.zeitpunkt).toLocaleString('de-DE')],
  ['Erfasser', (e) => e.erfasser],
  ['Breite', (e) => e.position?.lat?.toString().replace('.', ',')],
  ['Länge', (e) => e.position?.lon?.toString().replace('.', ',')],
  ['GPS-Genauigkeit (m)', (e) => e.position?.genauigkeit],
  ['Fotos', (e) => (e.fotoIds ?? []).length],
  ['ID', (e) => e.id],
]

/**
 * CSV for Excel (German locale): semicolon separated, UTF-8 with BOM so that
 * umlauts are shown correctly when the file is double-clicked.
 */
export function erstelleCsv(erfassungen, doppelt) {
  const zelle = (v) => {
    let s = v == null ? '' : String(v)
    // Free text from any phone ends up here: stop Excel from evaluating it as a
    // formula. Plain numbers such as negative coordinates stay untouched.
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(,\d+)?$/.test(s)) s = "'" + s
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const kopf = [...CSV_SPALTEN.map(([n]) => n), 'Doppelprüfung']
  const zeilen = erfassungen.map((e) =>
    [...CSV_SPALTEN.map(([, f]) => f(e)), doppelt.has(e.id) ? 'ja' : ''].map(zelle).join(';'),
  )
  return new Blob(['\uFEFF' + [kopf.join(';'), ...zeilen].join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  })
}

/** ZIP with all photos, named <hydrant number>_<date>_<n>.jpg for the archive. */
export async function erstelleFotoZip(erfassungen) {
  const zip = new JSZip()
  const vergeben = new Set()
  let anzahl = 0
  for (const e of erfassungen) {
    const nr = e.hydrantNr ? dateiTeil(normNr(e.hydrantNr)) : `ohne-Nr-${e.id.slice(0, 8)}`
    const basis = `${nr}_${dateiDatum(new Date(e.zeitpunkt))}`
    let n = 1
    for (const id of e.fotoIds ?? []) {
      const foto = await holeFoto(id)
      if (!foto) continue
      while (vergeben.has(`${basis}_${n}`)) n++
      vergeben.add(`${basis}_${n}`)
      zip.file(`${basis}_${n}.jpg`, foto.blob)
      anzahl++
    }
  }
  if (anzahl === 0) return null
  return zip.generateAsync({ type: 'blob', compression: 'STORE' })
}
