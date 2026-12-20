import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bereichsName, dekodiere, erkenneSpalten, erkenneTrenner, parseCsv, zeilenAusTabelle } from '../src/lib/tabelle.js'
import { pruefeZeilen } from '../src/lib/ocrZeilen.js'

// Synthetic data only (no real hydrant list in the repository).

test('CSV with semicolons, quotes, line breaks and BOM', () => {
  const text = '\uFEFFNr;Text\r\n01;"a;b"\r\n02;"Zeile 1\nZeile 2 ""x"""\r\n'
  const r = parseCsv(dekodiere(new TextEncoder().encode(text)))
  assert.deepEqual(r, [['Nr', 'Text'], ['01', 'a;b'], ['02', 'Zeile 1\nZeile 2 "x"']])
})

test('comma CSV and Windows-1252 umlauts', () => {
  const bytes = new Uint8Array([...'Straße,Ort\n'].map((c) => (c === 'ß' ? 0xdf : c.charCodeAt(0))))
  assert.deepEqual(parseCsv(dekodiere(bytes)), [['Straße', 'Ort']])
})

test('recognises Wasserwerk-like headers below a title row', () => {
  const tabelle = [
    ['Hydrantenkontrolle 2026', null, null],
    ['Hydranten-Nr.', 'Straße/Hausnummer', 'Standort', 'OK', 'Sonstiges'],
    ['01-1000-01-H100', 'Musterweg 3', 'am Spielplatz', 'x', ''],
    [null, null, null],
    ['01-1000-02-H080', 'Musterweg', 'gegenüber Nr. 7', '', ''],
  ]
  const r = zeilenAusTabelle(tabelle)
  assert.deepEqual(r.kopf.slice(0, 3), ['Hydranten-Nr.', 'Straße/Hausnummer', 'Standort'])
  assert.deepEqual(r.zeilen, [
    { nrAnzeige: '01-1000-01-H100', strasse: 'Musterweg 3', standort: 'am Spielplatz', bereich: '' },
    { nrAnzeige: '01-1000-02-H080', strasse: 'Musterweg', standort: 'gegenüber Nr. 7', bereich: '' },
  ])
})

test('separate house number column and area column', () => {
  const s = erkenneSpalten(['Bereich', 'Hydrant Nr', 'Straße', 'Hausnummer', 'Lage'])
  assert.deepEqual(s, { bereich: 0, nr: 1, strasse: 2, hausnr: 3, standort: 4 })
  const r = zeilenAusTabelle([
    ['Bereich', 'Hydrant Nr', 'Straße', 'Hausnummer', 'Lage'],
    ['a', 4711, 'Am Bach', 12, 'Ecke'],
  ])
  assert.deepEqual(r.zeilen, [{ nrAnzeige: '4711', strasse: 'Am Bach 12', standort: 'Ecke', bereich: 'A' }])
})

test('plain "Nr." is the hydrant number, a second one the house number', () => {
  assert.deepEqual(erkenneSpalten(['Nr.', 'Straße', 'Nr.']), { nr: 0, strasse: 1, hausnr: 2 })
})

test('without header, accepts a first column of hydrant numbers', () => {
  const r = zeilenAusTabelle([
    ['01-1000-01-H100', 'Musterweg 3', 'am Spielplatz'],
    ['01-1000-02-H080', 'Musterweg 9', ''],
  ])
  assert.equal(r.kopf, null)
  assert.equal(r.zeilen.length, 2)
  assert.equal(zeilenAusTabelle([['Name', 'Wert'], ['x', 1]]).zeilen.length, 0)
})

test("the app's own CSV export is readable", () => {
  const r = zeilenAusTabelle(parseCsv('Hydrant-Nr;Typ;Straße / Ort;Status\n01-1000-01-H100;Unterflur;Musterweg 3;OK\n'))
  assert.deepEqual(r.zeilen, [{ nrAnzeige: '01-1000-01-H100', strasse: 'Musterweg 3', standort: '', bereich: '' }])
})

test('delimiter found below a title line', () => {
  assert.equal(erkenneTrenner('Hydrantenliste Musterdorf\nNr,Straße,Lage\n1,A,B\n'), ',')
  assert.equal(erkenneTrenner('Liste, Stand 2027\nNr\tStraße\tLage\n1\tA\tB\n'), '\t')
})

test('guessed columns skip titles and footers', () => {
  const r = zeilenAusTabelle([
    ['Hydrantenliste'],
    ['01-1000-01-H100', 'Musterweg 3', ''],
    ['01-1000-02-H080', 'Musterweg 9', ''],
    ['Stand: 2027'],
  ])
  assert.deepEqual(r.zeilen.map((z) => z.nrAnzeige), ['01-1000-01-H100', '01-1000-02-H080'])
})

test('house number headers with hyphen or space, area names', () => {
  assert.deepEqual(erkenneSpalten(['Nr.', 'Straße', 'Haus-Nr.']), { nr: 0, strasse: 1, hausnr: 2 })
  assert.deepEqual(erkenneSpalten(['Hydranten-Nr.', 'Straße', 'Haus Nr']), { nr: 0, strasse: 1, hausnr: 2 })
  assert.equal(bereichsName('Bereich a'), 'A')
  assert.equal(bereichsName(' gruppe B '), 'B')
})

test('OCR rows are always checked against the Wasserwerk format', () => {
  const zeilen = [
    { nrAnzeige: '08-6280-01-0100', strasse: 'A' },
    { nrAnzeige: '08-6280-02-0100', strasse: 'A' },
    { nrAnzeige: '08-6290-01-H100', strasse: 'B' },
  ]
  assert.equal(pruefeZeilen(zeilen, { wasserwerk: true })[0].length, 1)
  assert.equal(pruefeZeilen(zeilen)[0].length, 0)
})

test('the template is recognised by the import itself', async () => {
  const { vorlageCsv } = await import('../src/lib/tabelle.js')
  const text = dekodiere(new Uint8Array(await vorlageCsv().arrayBuffer()))
  const kopf = parseCsv(text + '08-6280-01-H100;Alter Graben;3;vor dem Haus;b\r\n')
  assert.deepEqual(zeilenAusTabelle(kopf).zeilen, [
    { nrAnzeige: '08-6280-01-H100', strasse: 'Alter Graben 3', standort: 'vor dem Haus', bereich: 'B' },
  ])
})

test('register export with coordinates can be imported again', async () => {
  const { verzeichnisCsv, koordinaten } = await import('../src/lib/tabelle.js')
  const eintraege = [
    { nr: '08-6280-01-H100', nrAnzeige: '08-6280-01-H100', strasse: 'Alter Graben 3', standort: 'vor dem Haus', bereich: 'A' },
    { nr: '08-6280-01-H101', nrAnzeige: '08-6280-01-H101', strasse: 'Weg; Ecke', standort: '', bereich: '' },
  ]
  const positionen = new Map([['08-6280-01-H100', { lat: 52.301234, lon: 9.600123, quelle: 'gps' }]])
  const text = dekodiere(new Uint8Array(await verzeichnisCsv(eintraege, positionen).arrayBuffer()))
  assert.match(text, /52,301234;9,600123;GPS/)
  assert.deepEqual(zeilenAusTabelle(parseCsv(text)).zeilen, [
    { nrAnzeige: '08-6280-01-H100', strasse: 'Alter Graben 3', standort: 'vor dem Haus', bereich: 'A', position: { lat: 52.301234, lon: 9.600123, quelle: 'gps' } },
    { nrAnzeige: '08-6280-01-H101', strasse: 'Weg; Ecke', standort: '', bereich: '' },
  ])
  assert.deepEqual(koordinaten('52.3', '9.6'), { lat: 52.3, lon: 9.6, quelle: 'liste' })
  assert.equal(koordinaten('95', '9'), null)
  assert.equal(koordinaten('abc', '9'), null)
  assert.deepEqual(erkenneSpalten(['Hydranten-Nr.', 'Straße', 'Breitengrad', 'Längengrad']), { nr: 0, strasse: 1, lat: 2, lon: 3 })
  assert.deepEqual(erkenneSpalten(['Hydrant Nr', 'Lage', 'Breite (WGS84)', 'GPS Länge', 'Leitungslänge']), { nr: 0, standort: 1, lat: 2, lon: 3 })
  // The formula guard of the export is removed on import.
  assert.equal(zeilenAusTabelle([['Hydranten-Nr.', 'Standort'], ['08-6280-01-H100', "'- links"]]).zeilen[0].standort, '- links')
})

test('survey list with Rechtswert/Hochwert is converted and protected', async () => {
  const { verzeichnisCsv } = await import('../src/lib/tabelle.js')
  assert.deepEqual(erkenneSpalten(['Hydranten-Nr.', 'Straße', 'Rechtswert', 'Hochwert']), { nr: 0, strasse: 1, ost: 2, nord: 3 })
  assert.deepEqual(erkenneSpalten(['Hydrant Nr', 'Lage', 'East', 'North']), { nr: 0, standort: 1, ost: 2, nord: 3 })
  assert.deepEqual(erkenneSpalten(['Hydrant Nr', 'Lage', 'Ost', 'Nord', 'Nordstraße']), { nr: 0, standort: 1, ost: 2, nord: 3, strasse: 4 })
  assert.deepEqual(erkenneSpalten(['Hydrant Nr', 'Lage', 'E-Mail', 'Ost-West-Lage', 'Rechtswert (ETRS89)', 'Hochwert UTM32']), { nr: 0, standort: 1, ost: 4, nord: 5 })
  assert.deepEqual(erkenneSpalten(['Hydrant Nr', 'Lage', 'X', 'Y']), { nr: 0, standort: 1, nord: 2, ost: 3 })
  const { zeilen } = zeilenAusTabelle([
    ['Hydranten-Nr.', 'Straße', 'Rechtswert', 'Hochwert'],
    ['08-6280-01-H100', 'Weg 1', '32535000,00', '5794000,00'],
    ['08-6280-01-H101', 'Weg 2', '3535000', '5794000'],
    ['08-6280-01-H102', 'Weg 3', '', ''],
  ])
  assert.equal(zeilen[0].position.quelle, 'vermessung')
  assert.ok(Math.abs(zeilen[0].position.lat - 52.29523558) < 1e-6)
  assert.equal(zeilen[1].koordinatenFehler, 'gauss-krueger')
  assert.equal(zeilen[1].position, undefined)
  assert.equal(zeilen[2].position, undefined)
  const hinweise = pruefeZeilen(zeilen)
  assert.deepEqual(hinweise[0], [])
  assert.match(hinweise[1].join(), /Gauß-Krüger/)
  // Breite/Länge win over Rechtswert/Hochwert.
  const beide = zeilenAusTabelle([
    ['Hydranten-Nr.', 'Straße', 'Breite', 'Länge', 'Rechtswert', 'Hochwert'],
    ['08-6280-01-H100', 'Weg 1', '52,1', '9,1', '32535000', '5794000'],
  ])
  assert.deepEqual(beide.zeilen[0].position, { lat: 52.1, lon: 9.1, quelle: 'liste' })
  // Swapped coordinates are flagged.
  assert.match(pruefeZeilen([{ nrAnzeige: '08-6280-01-H100', strasse: 'Weg', position: { lat: 9.6, lon: 52.3 } }])[0].join(), /außerhalb/)
  // Export and re-import keep the protected sources.
  const eintraege = ['08-1', '08-2'].map((nr) => ({ nr, nrAnzeige: nr, strasse: 'Weg', standort: '', bereich: '' }))
  const positionen = new Map([
    ['08-1', { lat: 52.3, lon: 9.6, quelle: 'manuell' }],
    ['08-2', { lat: 52.4, lon: 9.7, quelle: 'vermessung' }],
  ])
  const text = dekodiere(new Uint8Array(await verzeichnisCsv(eintraege, positionen).arrayBuffer()))
  assert.deepEqual(zeilenAusTabelle(parseCsv(text)).zeilen.map((z) => z.position.quelle), ['manuell', 'vermessung'])
})
