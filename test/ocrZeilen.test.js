import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nummerKorrigieren, pruefeZeilen, zeilenAusWoertern } from '../src/lib/ocrZeilen.js'

// Synthetic OCR output modelled on a scanned form (no real hydrant data).
// Columns: number 80-420, street 430-900, location 900-2000, check boxes from 2050.
function zeile(y, woerter) {
  return woerter.map(([text, x0, x1]) => ({ text, x0, x1, y0: y, y1: y + 70 }))
}
const SEITE = [
  { text: 'Hydranten-Nr.', x0: 130, x1: 390, y0: 630, y1: 668 },
  ...zeile(700, [['|_01-1000-01-H100', 77, 414], ['|Musterweg', 431, 640], ['3', 660, 680], ['[am', 925, 1000], ['Spielplatz', 1020, 1250], ['|X', 2060, 2100], ['|', 2150, 2160]]),
  ...zeile(780, [['|_01-1000-02-H080_|Musterweg', 77, 640], ['[gegenüber', 925, 1180], ['Haus', 1200, 1300], ['Nr.', 1320, 1380], ['7', 1400, 1420], ['HF', 2070, 2120]]),
  ...zeile(860, [['|_O1-1010-01-HlOO', 77, 414], ['|Am', 433, 500], ['Bach', 520, 620], ['1.___________[vor', 640, 1100], ['dem', 1120, 1200], ['Hof', 1220, 1300], ['IX]', 2050, 2300]]),
  ...zeile(940, [['|_01-1020-01-0080', 77, 414], ['|Hauptstraße', 433, 700], ['[Kreuzung', 940, 1200], ['|', 2060, 2070]]),
]

test('fixes typical OCR confusions in digit positions', () => {
  assert.equal(nummerKorrigieren('O1-1010-01-HlOO'), '01-1010-01-H100')
  assert.equal(nummerKorrigieren('01-1020-01-0080'), '01-1020-01-0080')
})

test('reads rows and splits street from location at the learned border', () => {
  const z = zeilenAusWoertern(SEITE)
  assert.deepEqual(
    z.map((r) => [r.nrAnzeige, r.strasse, r.standort, r.gueltig]),
    [
      ['01-1000-01-H100', 'Musterweg 3', 'am Spielplatz', true],
      ['01-1000-02-H080', 'Musterweg', 'gegenüber Haus Nr. 7', true],
      ['01-1010-01-H100', 'Am Bach 1', 'vor dem Hof', true],
      ['01-1020-01-0080', 'Hauptstraße', 'Kreuzung', false],
    ],
  )
})

test('flags invalid, duplicate and unusual numbers', () => {
  const h = pruefeZeilen([
    { nrAnzeige: '08-6280-01-H100', strasse: 'A' },
    { nrAnzeige: '08-6280-01-H100', strasse: 'A' },
    { nrAnzeige: '98-6480-01-H100', strasse: 'B' },
    { nrAnzeige: '08-6610-02-0080', strasse: '' },
  ])
  assert.deepEqual(h[0], ['Nummer doppelt'])
  assert.deepEqual(h[2], ['Beginnt nicht mit 08-'])
  assert.deepEqual(h[3], ['Nummer unvollständig oder falsch gelesen', 'Straße fehlt'])
})

test('without column borders, splits at the widest gap', () => {
  const z = zeilenAusWoertern(zeile(100, [['01-1000-01-H100', 0, 300], ['Weg', 320, 400], ['5', 410, 430], ['beim', 900, 980], ['Baum', 1000, 1100]]))
  assert.equal(z[0].strasse, 'Weg 5')
  assert.equal(z[0].standort, 'beim Baum')
})
