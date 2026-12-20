// Turns OCR words of a scanned hydrant list into table rows. Pure functions,
// testable in Node without OCR.
//
// Expected layout (water supplier form): Hydranten-Nr | Straße/Hausnummer |
// Standort | check boxes (OK, Schild fehlt, ...) | Sonstiges. Only the first
// three columns are read; check boxes and handwriting are ignored.
//
// Approach:
// 1. Words are split at cell borders that OCR reads as characters (| [ ] _),
//    with x positions interpolated inside the word box.
// 2. Every token that looks like a hydrant number starts a row; tokens on the
//    same height belong to it.
// 3. Column borders are learned from where border characters pile up across
//    all rows (a histogram over x). The first pile right of the number column
//    is the border Straße | Standort, the next one the start of the check boxes.

/** Characters OCR produces for table lines. */
const RAND = /[|[\]{}_]/

/** Loose number pattern: tolerates typical OCR confusions, fixed in nummerKorrigieren. */
const NR_LOSE = /^[0-9OoIlSBZ]{2}-[0-9OoIlSBZ]{4}-[0-9OoIlSBZ]{2}-[A-Za-zÄÖÜ0-9][0-9OoIlSBZ]{3}$/

const ZIFFER = { O: '0', o: '0', I: '1', l: '1', S: '5', B: '8', Z: '2' }

import { NR_MUSTER } from "./verzeichnis.js"

/** Fix letter/digit confusions in the digit positions of a number. */
export function nummerKorrigieren(text) {
  const teile = text.split('-')
  const ziffern = (s) => s.replace(/[OoIlSBZ]/g, (c) => ZIFFER[c])
  const [a, b, c, d] = teile
  return [ziffern(a), ziffern(b), ziffern(c), d[0].toUpperCase() + ziffern(d.slice(1))].join('-')
}

/**
 * Split OCR words at border characters into tokens with interpolated x ranges.
 * @param {{text: string, x0: number, y0: number, x1: number, y1: number}[]} woerter
 */
export function zerlege(woerter) {
  const tokens = []
  const raender = []
  for (const w of woerter) {
    const text = String(w.text ?? '')
    if (!text) continue
    const breite = (w.x1 - w.x0) / text.length
    let start = -1
    const flush = (ende) => {
      if (start < 0) return
      tokens.push({
        text: text.slice(start, ende),
        x0: w.x0 + start * breite,
        x1: w.x0 + ende * breite,
        y0: w.y0,
        y1: w.y1,
      })
      start = -1
    }
    for (let i = 0; i < text.length; i++) {
      if (RAND.test(text[i])) {
        flush(i)
        raender.push({ x: w.x0 + (i + 0.5) * breite, y: (w.y0 + w.y1) / 2, zeichen: text[i] })
      } else if (start < 0) start = i
    }
    flush(text.length)
  }
  return { tokens, raender }
}

/** Number candidate of a token (trailing punctuation removed), or null. */
function nummerKandidat(text) {
  const t = text.replace(/^[.,:;]+|[.,:;]+$/g, '')
  return NR_LOSE.test(t) ? t : null
}

/** Tokens that are only remains of table lines or check marks. */
const MUELL = /^[|[\]{}_IXxlL=~—–\-.,:;'"`*]+$/

function median(werte) {
  if (!werte.length) return 0
  const s = [...werte].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

/**
 * Find column borders from border characters inside the rows.
 * @returns {{ standort: number|null, ende: number|null }}
 */
export function spaltenGrenzen(zeilen, raender) {
  const BIN = 40
  const zaehler = new Map()
  const nrEnde = median(zeilen.map((z) => z.anker.x1))
  for (const z of zeilen) {
    const gesehen = new Set()
    for (const r of raender) {
      // Underscores are read from the underline of a cell and run across the
      // whole cell, so only vertical-line characters mark a border.
      if (r.zeichen === '_' || r.y < z.y0 || r.y > z.y1 || r.x < nrEnde + 60) continue
      const bin = Math.floor(r.x / BIN)
      // Count each bin once per row, so a wide junk word cannot fake a column.
      if (gesehen.has(bin)) continue
      gesehen.add(bin)
      zaehler.set(bin, (zaehler.get(bin) ?? 0) + 1)
    }
  }
  const schwelle = Math.max(2, zeilen.length * 0.25)
  // Merge neighbouring bins: a border drifts a little from row to row.
  const stark = [...zaehler]
    .map(([bin, n]) => [bin, n + (zaehler.get(bin - 1) ?? 0) + (zaehler.get(bin + 1) ?? 0)])
    .filter(([, n]) => n >= schwelle)
    .map(([bin]) => bin * BIN)
    .sort((a, b) => a - b)
  const standort = stark[0] ?? null
  const ende = standort == null ? null : (stark.find((x) => x > standort + 300) ?? null)
  return { standort, ende }
}

/**
 * Extract table rows from OCR words of one page.
 * @param {{text: string, x0: number, y0: number, x1: number, y1: number}[]} woerter
 * @returns {{ nrAnzeige: string, strasse: string, standort: string, gueltig: boolean, y0: number, y1: number }[]}
 */
export function zeilenAusWoertern(woerter) {
  const { tokens, raender } = zerlege(woerter)
  const anker = tokens
    .map((t) => ({ t, nr: nummerKandidat(t.text) }))
    .filter((a) => a.nr)
    .sort((a, b) => a.t.y0 - b.t.y0)
  const zeilen = anker.map(({ t, nr }) => {
    const mitte = (t.y0 + t.y1) / 2
    const halb = Math.max(10, (t.y1 - t.y0) * 0.6)
    return { anker: t, nr: nummerKorrigieren(nr), y0: mitte - halb, y1: mitte + halb }
  })
  const grenzen = spaltenGrenzen(zeilen, raender)

  return zeilen.map((z) => {
    const inZeile = tokens
      .filter((t) => t !== z.anker && t.x0 >= z.anker.x1 - 5)
      .filter((t) => {
        const m = (t.y0 + t.y1) / 2
        return m >= z.y0 && m <= z.y1
      })
      .sort((a, b) => a.x0 - b.x0)
    let strasse = []
    let standort = []
    if (grenzen.standort != null) {
      for (const t of inZeile) {
        const m = (t.x0 + t.x1) / 2
        if (grenzen.ende != null && t.x0 >= grenzen.ende) continue
        if (m < grenzen.standort) strasse.push(t)
        else standort.push(t)
      }
    } else {
      // No column borders found: split at the widest gap between words.
      let luecke = -1
      let breit = 0
      for (let i = 1; i < inZeile.length; i++) {
        const g = inZeile[i].x0 - inZeile[i - 1].x1
        if (g > breit) {
          breit = g
          luecke = i
        }
      }
      strasse = luecke > 0 ? inZeile.slice(0, luecke) : inZeile
      standort = luecke > 0 ? inZeile.slice(luecke) : []
    }
    return {
      nrAnzeige: z.nr,
      strasse: text(strasse).replace(/[.,;:]+$/, ''),
      standort: text(ohneRestMarken(standort, z.anker.y1 - z.anker.y0)),
      gueltig: NR_MUSTER.test(z.nr),
      y0: Math.min(z.y0, z.anker.y0),
      y1: Math.max(z.y1, z.anker.y1),
    }
  })
}

function text(tokens) {
  const woerter = tokens.map((t) => t.text.trim()).filter((t) => t && !MUELL.test(t))
  return woerter
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/^[‘’'`´]+|[‘’'`´]+$/g, '')
    .trim()
}

/** Short token without lower-case letters, typical for check marks read as text ("HF", "IX", "0"). */
const MARKE = /^[^a-zäöüß]{1,3}$/

/**
 * Remove trailing check-mark remains: short tokens without lower-case letters
 * that stand far apart from the text before them (more than one row height).
 */
function ohneRestMarken(tokens, zeilenHoehe) {
  const liste = tokens.filter((t) => !MUELL.test(t.text.trim()))
  while (liste.length > 1) {
    const letzter = liste[liste.length - 1]
    const davor = liste[liste.length - 2]
    if (!MARKE.test(letzter.text.trim()) || letzter.x0 - davor.x1 < zeilenHoehe) break
    liste.pop()
  }
  return liste
}

/** Rough bounding box of Germany, to catch swapped or wrong coordinates. */
function inDeutschland(p) {
  return p.lat >= 47 && p.lat <= 56 && p.lon >= 5 && p.lon <= 16
}

/**
 * Mark rows that need a look: invalid pattern, duplicates, or a prefix that
 * differs from the majority (e.g. "98-..." instead of "08-...").
 * @returns {string[][]} hints per row
 */
export function pruefeZeilen(zeilen, { wasserwerk = false } = {}) {
  const anzahl = new Map()
  const praefixe = new Map()
  for (const z of zeilen) {
    anzahl.set(z.nrAnzeige, (anzahl.get(z.nrAnzeige) ?? 0) + 1)
    const p = z.nrAnzeige.slice(0, 2)
    praefixe.set(p, (praefixe.get(p) ?? 0) + 1)
  }
  const haeufig = [...praefixe].sort((a, b) => b[1] - a[1])[0]?.[0]
  // Lists from other sources (Excel/CSV) may use another number format; only
  // check the Wasserwerk pattern if most rows follow it.
  // OCR rows always follow the Wasserwerk format (rows are only found by it),
  // so misread numbers must be flagged however many there are.
  const muster = wasserwerk || zeilen.filter((z) => NR_MUSTER.test(z.nrAnzeige)).length >= zeilen.length / 2
  return zeilen.map((z) => {
    const hinweise = []
    if (!z.nrAnzeige.trim()) hinweise.push('Nummer fehlt')
    else if (muster && !NR_MUSTER.test(z.nrAnzeige)) hinweise.push('Nummer unvollständig oder falsch gelesen')
    else if (muster && haeufig && z.nrAnzeige.slice(0, 2) !== haeufig) hinweise.push(`Beginnt nicht mit ${haeufig}-`)
    if (anzahl.get(z.nrAnzeige) > 1) hinweise.push('Nummer doppelt')
    if (!z.strasse) hinweise.push('Straße fehlt')
    if (z.koordinatenFehler === 'gauss-krueger') {
      hinweise.push('Gauß-Krüger wird nicht unterstützt, bitte als ETRS89/UTM32 exportieren')
    } else if (z.position && !inDeutschland(z.position)) hinweise.push('Koordinate außerhalb Deutschlands')
    return hinweise
  })
}
