import assert from 'node:assert/strict'
import { test } from 'node:test'
import { maengelListe, maengelText } from '../src/lib/meldung.js'
import {
  entfernungText,
  istApple,
  letzteMaengel,
  letzterMangel,
  nachEntfernung,
  navigationsLink,
  richtung,
  vorjahrText,
} from '../src/lib/unterwegs.js'

test('direction and distance text', () => {
  const a = { lat: 51.0, lon: 9.0 }
  assert.equal(richtung(a, { lat: 51.01, lon: 9.0 }), 'N')
  assert.equal(richtung(a, { lat: 51.0, lon: 9.01 }), 'O')
  assert.equal(richtung(a, { lat: 50.99, lon: 8.99 }), 'SW')
  assert.equal(entfernungText(84), '80 m')
  assert.equal(entfernungText(4), '4 m')
  assert.equal(entfernungText(1234), '1,2 km')
})

test('navigation link per platform', () => {
  assert.match(navigationsLink({ lat: 1, lon: 2 }, true), /^https:\/\/maps\.apple\.com\/\?daddr=1,2&dirflg=w$/)
  assert.match(navigationsLink({ lat: 1, lon: 2 }, false), /destination=1,2&travelmode=walking/)
  assert.equal(istApple({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' }), true)
  assert.equal(istApple({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 5 }), true)
  assert.equal(istApple({ userAgent: 'Mozilla/5.0 (Linux; Android 15)' }), false)
})

test('sort by distance, unknown positions last', () => {
  const pos = { a: { lat: 51.002, lon: 9 }, b: { lat: 51.0005, lon: 9 } }
  const r = nachEntfernung(['a', 'x', 'b'], (k) => pos[k], { lat: 51, lon: 9 })
  assert.deepEqual(r.map((x) => x.item), ['b', 'a', 'x'])
  assert.equal(r[2].meter, null)
})

const rec = (id, zeitpunkt, status, extra = {}) => ({ id, hydrantNr: '08-1', zeitpunkt, status, ...extra })

test('last defect before the year, with chain of unresolved years', () => {
  const er = [
    rec('a', '2025-05-01T10:00:00Z', 'Schaden', { schaeden: ['Schild defekt'] }),
    rec('b', '2026-05-01T10:00:00Z', 'Schaden', { vorjahr: { jahr: '2025', seit: '2025', ergebnis: 'besteht' } }),
    rec('c', '2027-05-01T10:00:00Z', 'OK'),
  ]
  const m = letzterMangel(er, '08-1', '2027')
  assert.equal(m.erfassung.id, 'b')
  assert.equal(m.seit, '2025')
  assert.equal(letzterMangel(er, '08-1', '2028'), null) // OK in 2027
  assert.equal(letzterMangel(er, '08-2', '2027'), null)
  assert.equal(letzterMangel(er, '08-1', '2026').seit, '2025')
})

test('last defects of all hydrants in one pass', () => {
  const er = [
    rec('a', '2025-05-01T10:00:00Z', 'Schaden'),
    { ...rec('b', '2025-06-01T10:00:00Z', 'nicht auffindbar'), hydrantNr: '08-2' },
    { ...rec('c', '2025-07-01T10:00:00Z', 'Schaden'), hydrantNr: '08-3', geloescht: true },
  ]
  const m = letzteMaengel(er, '2026')
  assert.deepEqual([...m.keys()].sort(), ['08-1', '08-2'])
  assert.equal(m.get('08-2').erfassung.id, 'b')
})

test('follow-up text', () => {
  assert.equal(vorjahrText({ jahr: '2026', seit: '2025', ergebnis: 'besteht' }), 'Mangel aus 2026 besteht weiter (seit 2025)')
  assert.equal(vorjahrText({ jahr: '2026', seit: '2026', ergebnis: 'behoben' }), 'Mangel aus 2026 behoben')
  assert.equal(vorjahrText({ jahr: '2026' }), '')
})

test('defect report text lists defects, follow-up and map link', () => {
  const e = {
    status: 'Schaden',
    schaeden: ['Schild defekt', 'Verdreckt'],
    bemerkung: 'Deckel lose',
    zeitpunkt: '2027-05-01T10:00:00Z',
    erfasser: 'Gruppe A',
    position: { lat: 51.5, lon: 9.1 },
    vorjahr: { jahr: '2026', seit: '2026', ergebnis: 'besteht' },
  }
  assert.deepEqual(maengelListe(e), ['Schild defekt', 'Verdreckt; Deckel lose; Mangel aus 2026 besteht weiter'])
  const t = maengelText([{ nr: '08-1', strasse: 'Musterweg 3', standort: 'Ecke', erfassung: e }], { jahr: '2027', absender: 'FF Muster' })
  assert.match(t, /^Hydrantenkontrolle 2027: Mängel an 1 Hydrant\n/)
  assert.match(t, /1\. 08-1: Musterweg 3, Ecke\n {3}Mangel: Schild defekt; Verdreckt; Deckel lose/)
  assert.match(t, /Mangel aus 2026 besteht weiter/)
  assert.match(t, /Karte: https:\/\/www\.openstreetmap\.org\/\?mlat=51\.5&mlon=9\.1/)
  assert.match(t, /Freundliche Grüße\nFF Muster$/)
})
