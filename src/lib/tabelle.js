// Hydrant lists from Excel (.xlsx) or CSV files. The parsing helpers are pure
// and testable in Node; liesTabelle() needs the browser (File API) and loads
// the Excel reader only when it is used.
//
// Columns are found by their header (first rows of the sheet), e.g.
// "Hydranten-Nr." / "Straße/Hausnummer" / "Standort" / "Bereich". Separate
// "Straße" and "Hausnummer" columns are joined. Without a recognisable header
// the first three columns are taken as number, street and location if the
// first column contains hydrant numbers. Optional "Breite"/"Länge" columns
// carry coordinates; verzeichnisCsv() writes such a file for re-import.
// Survey lists with "Rechtswert"/"Hochwert" (ETRS89/UTM) are converted.

import { utmAusZellen } from './utm.js'
import { NR_MUSTER, quellenText } from './verzeichnis.js'

/** How many rows from the top are searched for the header. */
const KOPF_SUCHE = 15

/**
 * Decode file bytes: UTF-8 (BOM removed), or Windows-1252 if the bytes are
 * not valid UTF-8 (Excel in German Windows saves CSV that way).
 * @param {ArrayBuffer|Uint8Array} bytes
 */
export function dekodiere(bytes) {
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes)
  }
  return text.replace(/^\uFEFF/, '')
}

/**
 * Guess the delimiter (; tab ,) from the first lines: the one that occurs
 * (outside quotes) in the most lines wins, then the one occurring most often.
 * Several lines are looked at because a title line may come first.
 */
export function erkenneTrenner(text) {
  const zeilen = text.split(/\r?\n/).filter((z) => z.trim()).slice(0, KOPF_SUCHE)
  const ohneAnf = zeilen.map((z) => z.replace(/"[^"]*"/g, ''))
  const wertung = (t) => {
    const n = ohneAnf.map((z) => z.split(t).length - 1)
    return [n.filter((x) => x > 0).length, n.reduce((a, b) => a + b, 0)]
  }
  return [';', '\t', ','].sort((a, b) => {
    const [za, sa] = wertung(a)
    const [zb, sb] = wertung(b)
    return zb - za || sb - sa
  })[0]
}

/**
 * Parse CSV text into rows. Quoted fields may contain delimiters, quotes ("")
 * and line breaks.
 * @returns {string[][]}
 */
export function parseCsv(text) {
  const trenner = erkenneTrenner(text)
  const zeilen = []
  let zeile = []
  let feld = ''
  let inAnf = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inAnf) {
      if (c === '"' && text[i + 1] === '"') {
        feld += '"'
        i++
      } else if (c === '"') inAnf = false
      else feld += c
    } else if (c === '"' && feld === '') inAnf = true
    else if (c === trenner) {
      zeile.push(feld)
      feld = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      zeile.push(feld)
      zeilen.push(zeile)
      zeile = []
      feld = ''
    } else feld += c
  }
  if (feld !== '' || zeile.length) {
    zeile.push(feld)
    zeilen.push(zeile)
  }
  return zeilen
}

/** Cell value as trimmed text (numbers, dates and empty cells included). */
function text(wert) {
  if (wert == null) return ''
  if (wert instanceof Date) return wert.toISOString().slice(0, 10)
  return String(wert).replace(/\s+/g, ' ').trim()
}

/**
 * Recognise the column roles in a header row.
 * @returns {{ nr?: number, strasse?: number, hausnr?: number, standort?: number, bereich?: number }}
 */
export function erkenneSpalten(kopf) {
  const spalten = {}
  const zellen = kopf.map((z) => text(z).toLowerCase())
  const setze = (rolle, i) => {
    if (spalten[rolle] === undefined) spalten[rolle] = i
  }
  zellen.forEach((z, i) => {
    if (!z) return
    // "Breite (WGS84)", "GPS Breite", "Längengrad °" and the like; not "Leitungslänge".
    if (/(^|[^a-zäöüß])breite(ngrad)?([^a-zäöüß]|$)|(^|[^a-z])lat(itude)?([^a-z]|$)/.test(z)) setze('lat', i)
    else if (/(^|[^a-zäöüß])l(ä|ae)nge(ngrad)?([^a-zäöüß]|$)|(^|[^a-z])(lon|lng|longitude)([^a-z]|$)/.test(z)) setze('lon', i)
    // ETRS89/UTM easting and northing, e.g. from a survey office export.
    // Short names only as the whole cell ("E-Mail", "Ost-West-Lage" are not
    // coordinates). X/Y follow the German survey convention: X = Hochwert.
    else if (/^(rechtswert|ostwert|easting)\b|^(ost|east|e|y)$|^utm[\s_-]*(e|ost|east)$/.test(z)) setze('ost', i)
    else if (/^(hochwert|nordwert|northing)\b|^(nord|north|n|x)$|^utm[\s_-]*(n|nord|north)$/.test(z)) setze('nord', i)
    else if (/^(quelle|positionsquelle|koordinatenquelle)$/.test(z)) setze('quelle', i)
    else if (/^haus[\s.-]*(nummer|nr\.?)$/.test(z)) setze('hausnr', i)
    else if (/stra(ß|ss)e|adresse|anschrift/.test(z)) setze('strasse', i)
    else if (/standort|lage|beschreibung/.test(z)) setze('standort', i)
    else if (/hydrant/.test(z) && /n(r|ummer)|^hydrant(en)?$|kennung|bezeichnung/.test(z)) setze('nr', i)
    else if (/bereich|gruppe|bezirk/.test(z)) setze('bereich', i)
  })
  // Plain "Nr." / "Nummer": hydrant number if none found yet, else house number.
  zellen.forEach((z, i) => {
    if (!/^(nr\.?|nummer)$/.test(z) || Object.values(spalten).includes(i)) return
    if (spalten.nr === undefined) spalten.nr = i
    else setze('hausnr', i)
  })
  return spalten
}

/**
 * Turn sheet rows into register rows.
 * @param {unknown[][]} tabelle rows of cells
 * @returns {{ zeilen: { nrAnzeige: string, strasse: string, standort: string, bereich: string }[], spalten: object, kopf: string[]|null }}
 *   "kopf" is the header row used (null if columns were guessed); empty if nothing usable
 */
export function zeilenAusTabelle(tabelle) {
  const rows = tabelle.filter((r) => Array.isArray(r))
  let start = -1
  let spalten = null
  for (let i = 0; i < Math.min(KOPF_SUCHE, rows.length); i++) {
    const s = erkenneSpalten(rows[i])
    if (s.nr !== undefined && (s.strasse !== undefined || s.standort !== undefined)) {
      start = i + 1
      spalten = s
      break
    }
  }
  let kopf = start > 0 ? rows[start - 1].map(text) : null
  if (!spalten) {
    // No header: accept if the first column holds hydrant numbers.
    const mitNr = rows.filter((r) => NR_MUSTER.test(text(r[0]))).length
    if (mitNr === 0 || mitNr < rows.filter((r) => text(r[0])).length / 2) {
      return { zeilen: [], spalten: {}, kopf: null }
    }
    spalten = { nr: 0, strasse: 1, standort: 2 }
    start = 0
    kopf = null
  }
  // A leading apostrophe is the formula guard of csvZelle(): drop it again.
  const zelle = (r, rolle) =>
    spalten[rolle] === undefined ? '' : text(r[spalten[rolle]]).replace(/^'(?=[=+\-@])/, '')
  const zeilen = []
  for (const r of rows.slice(start)) {
    const nrAnzeige = zelle(r, 'nr')
    if (!nrAnzeige) continue
    // Guessed columns: skip titles, notes and footers in column 1.
    if (!kopf && !NR_MUSTER.test(nrAnzeige)) continue
    const strasse = [zelle(r, 'strasse'), zelle(r, 'hausnr')].filter(Boolean).join(' ')
    const zeile = { nrAnzeige, strasse, standort: zelle(r, 'standort'), bereich: bereichsName(zelle(r, 'bereich')) }
    const position = koordinaten(zelle(r, 'lat'), zelle(r, 'lon'), zelle(r, 'quelle'))
    if (position) zeile.position = position
    else if (spalten.ost !== undefined && spalten.nord !== undefined) {
      // Breite/Länge win if both kinds are present; else convert UTM.
      const utm = utmAusZellen(zelle(r, 'ost'), zelle(r, 'nord'))
      if (utm?.fehler) zeile.koordinatenFehler = utm.fehler
      else if (utm) zeile.position = { ...utm, quelle: quelleAus(zelle(r, 'quelle'), 'vermessung') }
    }
    zeilen.push(zeile)
  }
  return { zeilen, spalten, kopf }
}

/** Decimal number with comma or point ("52,3012" / "52.3012"), else NaN. */
function zahl(wert) {
  const s = wert.replace(/\s/g, '').replace(',', '.').replace(/°$/, '')
  return /^[-+]?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN
}

/**
 * Position from coordinate cells, or null if missing or out of range.
 * Without a "Quelle" column the coordinates count as coming from the list.
 */
export function koordinaten(lat, lon, quelle = '') {
  const la = zahl(lat)
  const lo = zahl(lon)
  if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return null
  if (la === 0 && lo === 0) return null
  return { lat: la, lon: lo, quelle: quelleAus(quelle, 'liste') }
}

/** Source from a "Quelle" cell (as written by verzeichnisCsv), else the default. */
function quelleAus(zelle, vorgabe) {
  const q = String(zelle ?? '').trim().toLowerCase()
  return ['gps', 'adresse', 'liste', 'vermessung', 'manuell'].includes(q) ? q : vorgabe
}

/** Area value from a file: "Bereich a" / "Gruppe B" / "c" -> "A" / "B" / "C". */
export function bereichsName(wert) {
  return text(wert)
    .replace(/^(bereich|gruppe|bezirk)\s*/i, '')
    .toUpperCase()
}

/** File is a spreadsheet or CSV (by type or extension). */
export function istTabelle(datei) {
  return /\.(xlsx|csv|txt)$/i.test(datei.name) || /csv|spreadsheetml/.test(datei.type)
}

/**
 * Read register rows from an .xlsx or .csv file. For workbooks the first sheet
 * with a recognisable header is used.
 * @param {File} datei
 */
export async function liesTabelle(datei) {
  if (/\.xls$/i.test(datei.name)) {
    throw new Error('Altes Excel-Format (.xls) wird nicht unterstützt. In Excel als .xlsx oder CSV speichern.')
  }
  if (/\.xlsx$/i.test(datei.name) || /spreadsheetml/.test(datei.type)) {
    const { default: readXlsxFile } = await import('read-excel-file/browser')
    const blaetter = await readXlsxFile(datei)
    let erstes = null
    for (const b of blaetter) {
      const r = zeilenAusTabelle(b.data)
      if (r.zeilen.length) return { ...r, blatt: b.sheet }
      erstes ??= { ...r, blatt: b.sheet }
    }
    return erstes ?? { zeilen: [], spalten: {}, kopf: null, blatt: '' }
  }
  return { ...zeilenAusTabelle(parseCsv(dekodiere(await datei.arrayBuffer()))), blatt: '' }
}

/** Column headers of the template, in the order the help text explains them. */
export const VORLAGE_SPALTEN = ['Hydranten-Nr.', 'Straße', 'Hausnummer', 'Standort', 'Bereich', 'Breite', 'Länge']

/**
 * Empty template for preparing a list in Excel: header row only, semicolon
 * separated, UTF-8 with BOM so Excel shows the umlauts.
 */
export function vorlageCsv() {
  return new Blob(['\uFEFF' + VORLAGE_SPALTEN.join(';') + '\r\n'], { type: 'text/csv;charset=utf-8' })
}

/**
 * One CSV cell for Excel: quoted if needed; text that Excel would evaluate as
 * a formula gets a leading apostrophe. Plain numbers such as negative
 * coordinates stay untouched.
 */
export function csvZelle(v) {
  let s = v == null ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(,\d+)?$/.test(s)) s = "'" + s
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Coordinate with 6 decimals (about 0.1 m) and a decimal comma for German Excel. */
const grad = (x) => x.toFixed(6).replace('.', ',')

/**
 * The register as CSV with coordinates, readable by the import above (and by
 * Excel): Hydranten-Nr.; Straße; Standort; Bereich; Breite; Länge; Quelle.
 * @param {object[]} eintraege active register entries
 * @param {Map<string, {lat: number, lon: number, quelle: string}>} positionen best position per nr
 */
export function verzeichnisCsv(eintraege, positionen) {
  const kopf = ['Hydranten-Nr.', 'Straße', 'Standort', 'Bereich', 'Breite', 'Länge', 'Quelle']
  const zeilen = eintraege.map((e) => {
    const p = positionen.get(e.nr)
    return [e.nrAnzeige, e.strasse, e.standort, e.bereich, p ? grad(p.lat) : '', p ? grad(p.lon) : '', p ? quellenText(p.quelle) : '']
      .map(csvZelle)
      .join(';')
  })
  return new Blob(['\uFEFF' + [kopf.join(';'), ...zeilen].join('\r\n') + '\r\n'], {
    type: 'text/csv;charset=utf-8',
  })
}
