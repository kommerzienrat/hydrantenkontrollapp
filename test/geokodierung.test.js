import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adresseVon, ohneAusreisser, strasseOhneNummer } from '../src/lib/geokodierung.js'
import { naechsteImVerzeichnis, normalisiereEintrag, positionenFuerVerzeichnis } from '../src/lib/verzeichnis.js'

test('address helpers', () => {
  assert.equal(adresseVon({ strasse: ' Auf der Bache  2. ' }), 'Auf der Bache 2')
  assert.equal(strasseOhneNummer('Marktstraße 1a'), 'Marktstraße')
  assert.equal(strasseOhneNummer('Steingrund'), 'Steingrund')
})

test('drops hits far away from the others', () => {
  const t = new Map([
    ['a', { lat: 51.656, lon: 9.12 }],
    ['b', { lat: 51.658, lon: 9.117 }],
    ['c', { lat: 51.66, lon: 9.115 }],
    ['d', { lat: 52.33, lon: 9.6 }], // same street name, other town
  ])
  const r = ohneAusreisser(t)
  assert.deepEqual([...r.gut.keys()], ['a', 'b', 'c'])
  assert.deepEqual(r.ausreisser, ['d'])
})

test('register keeps a valid address position and drops invalid ones', () => {
  const basis = { nr: '1', geaendert: '2026-01-01T00:00:00Z' }
  assert.deepEqual(normalisiereEintrag({ ...basis, position: { lat: 1, lon: 2 } }).position, {
    lat: 1,
    lon: 2,
    quelle: 'adresse',
  })
  assert.equal(normalisiereEintrag({ ...basis, position: { lat: 'x' } }).position, null)
})

test('GPS of an inspection beats the address position; nearest lookup', () => {
  const vz = [
    { nr: '1', position: { lat: 51.0, lon: 9.0 } },
    { nr: '2', position: { lat: 51.0003, lon: 9.0 } },
    { nr: '3', position: null },
  ]
  const er = [{ hydrantNr: '1', zeitpunkt: '2026-05-01T00:00:00Z', position: { lat: 51.001, lon: 9.0 } }]
  const pos = positionenFuerVerzeichnis(vz, er)
  assert.equal(pos.get('1').quelle, 'gps')
  assert.equal(pos.get('2').quelle, 'adresse')
  assert.equal(pos.has('3'), false)
  const n = naechsteImVerzeichnis({ lat: 51.0, lon: 9.0 }, vz, pos)
  assert.deepEqual(n.map((x) => x.eintrag.nr), ['2'])
})

test('changing the street drops the geocoded position, other edits keep it', async () => {
  const { bearbeiteEintrag } = await import('../src/lib/verzeichnis.js')
  const alt = { nr: '1', nrAnzeige: '1', strasse: 'Am Ring 7', position: { lat: 1, lon: 2, quelle: 'adresse' }, geaendert: '2026-01-01T00:00:00.000Z' }
  assert.equal(bearbeiteEintrag(alt, { strasse: 'Am Ring 9' }, 'x').position, null)
  assert.deepEqual(bearbeiteEintrag(alt, { bereich: 'A' }, 'x').position, alt.position)
  assert.deepEqual(bearbeiteEintrag(alt, { strasse: 'Am Ring 7' }, 'x').position, alt.position)
})
