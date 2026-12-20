import assert from 'node:assert/strict'
import { test } from 'node:test'
import { berichtsSpalten } from '../src/lib/katalog.js'
import {
  bearbeiteEintrag,
  erfassungenProNr,
  positionenProNr,
  verzeichnisZusammenfuehren,
} from '../src/lib/verzeichnis.js'

const eintrag = (nr, geaendert, extra = {}) => ({ nr, nrAnzeige: nr, strasse: 'X', geaendert, ...extra })

test('register merge: later version wins, tombstones count as deletions', () => {
  const lokal = new Map([
    ['08-1', eintrag('08-1', '2026-01-01T00:00:00.000Z', { bereich: 'A' })],
    ['08-2', eintrag('08-2', '2026-01-05T00:00:00.000Z')],
  ])
  const r = verzeichnisZusammenfuehren(lokal, [
    eintrag('08-1', '2026-01-02T00:00:00.000Z', { bereich: 'b' }),
    eintrag('08-2', '2026-01-03T00:00:00.000Z'),
    eintrag('08-3', '2026-01-03T00:00:00.000Z'),
    eintrag('08-3', '2026-01-04T00:00:00.000Z', { geloescht: true }),
    { nr: '', geaendert: 'x' },
  ])
  assert.equal(r.aktualisiert, 1)
  assert.equal(r.unveraendert, 2)
  assert.equal(r.ungueltig, 1)
  assert.equal(r.uebernehmen.find((e) => e.nr === '08-1').bereich, 'B')
  assert.equal(r.uebernehmen.find((e) => e.nr === '08-3').geloescht, true)
})

test('editing an entry gets a strictly later timestamp and keeps the key normalised', () => {
  const alt = eintrag('08-1', '2999-01-01T00:00:00.000Z')
  const neu = bearbeiteEintrag(alt, { bereich: 'C', nrAnzeige: ' 08-1 ' }, 'Kim')
  assert.ok(neu.geaendert > alt.geaendert)
  assert.equal(neu.nr, '08-1')
  assert.equal(neu.bereich, 'C')
})

test('latest inspection per number and year, latest position over all years', () => {
  const er = [
    { id: 'a', hydrantNr: '08-1', zeitpunkt: '2025-05-01T10:00:00.000Z', status: 'OK', position: { lat: 1, lon: 1 } },
    { id: 'b', hydrantNr: '08-1 ', zeitpunkt: '2026-05-01T10:00:00.000Z', status: 'Schaden' },
    { id: 'c', hydrantNr: '08-1', zeitpunkt: '2026-06-01T10:00:00.000Z', status: 'OK', geloescht: true },
  ]
  assert.equal(erfassungenProNr(er, '2026').get('08-1').id, 'b')
  assert.equal(erfassungenProNr(er, '2025').get('08-1').id, 'a')
  assert.deepEqual(positionenProNr(er).get('08-1'), { lat: 1, lon: 1 })
})

test('report columns follow the Wasserwerk form', () => {
  assert.equal(berichtsSpalten(null).offen, true)
  const s = berichtsSpalten({
    status: 'Schaden',
    schaeden: ['Schild fehlt', 'Hinweisschild beschädigt', 'Verdreckt'],
    bemerkung: 'Deckel lose',
  })
  assert.equal(s.schildFehlt, true)
  assert.equal(s.schildDefekt, true)
  assert.equal(s.ok, false)
  assert.equal(s.sonstiges, 'Verdreckt; Deckel lose')
  assert.equal(berichtsSpalten({ status: 'nicht auffindbar' }).sonstiges, 'nicht auffindbar')
})

test('GPS of the latest inspection is stored in the register entry', async () => {
  const { gpsInsVerzeichnis } = await import('../src/lib/verzeichnis.js')
  const eintrag = (nr, position = null) => ({ nr, nrAnzeige: nr, strasse: 'Weg 1', standort: '', bereich: '', position, geaendert: '2026-01-01T00:00:00.000Z' })
  const verz = [
    eintrag('08-6280-01-H100', { lat: 52.3, lon: 9.6, quelle: 'adresse' }),
    eintrag('08-6280-01-H101', { lat: 52.31, lon: 9.61, quelle: 'gps', zeit: '2026-05-01T10:00:00.000Z' }),
    eintrag('08-6280-01-H102'),
  ]
  const rec = (nr, zeitpunkt, lat, lon) => ({ id: nr + zeitpunkt, hydrantNr: nr, zeitpunkt, position: { lat, lon } })
  const erf = [
    rec('08-6280-01-H100', '2025-05-01T10:00:00.000Z', 52.30001, 9.60001),
    rec('08-6280-01-H100', '2026-05-01T10:00:00.000Z', 52.30002, 9.60002),
    rec('08-6280-01-H101', '2025-05-01T10:00:00.000Z', 52.4, 9.7), // older than the stored fix
  ]
  const neu = gpsInsVerzeichnis(verz, erf)
  assert.equal(neu.length, 1)
  assert.deepEqual(neu[0].position, { lat: 52.30002, lon: 9.60002, quelle: 'gps', zeit: '2026-05-01T10:00:00.000Z' })
  // No new version: edits on other devices are not overwritten.
  assert.equal(neu[0].geaendert, verz[0].geaendert)
  // Second run: nothing left to do (no sync churn).
  assert.equal(gpsInsVerzeichnis([neu[0], verz[1], verz[2]], erf).length, 0)
  // A list imported after the inspection is kept; inaccurate fixes are ignored.
  const liste = eintrag('08-6280-01-H102', { lat: 52.2, lon: 9.5, quelle: 'liste', zeit: '2026-06-01T00:00:00.000Z' })
  const ungenau = { ...rec('08-6280-01-H102', '2026-07-01T00:00:00.000Z', 52.21, 9.51), position: { lat: 52.21, lon: 9.51, genauigkeit: 120 } }
  assert.equal(gpsInsVerzeichnis([liste], [rec('08-6280-01-H102', '2026-05-01T00:00:00.000Z', 52.21, 9.51), ungenau]).length, 0)
})

test('register merge keeps the newer GPS position independent of the entry version', async () => {
  const { verzeichnisZusammenfuehren } = await import('../src/lib/verzeichnis.js')
  const gps = { lat: 52.3, lon: 9.6, quelle: 'gps', zeit: '2026-05-01T10:00:00.000Z' }
  const lokal = new Map([['08-1', { nr: '08-1', nrAnzeige: '08-1', strasse: 'Alt', position: gps, geaendert: '2026-01-01T00:00:00.000Z' }]])
  // Street edited elsewhere later, without the GPS position: street and GPS both survive.
  const r = verzeichnisZusammenfuehren(lokal, [{ nr: '08-1', nrAnzeige: '08-1', strasse: 'Neu', geaendert: '2026-02-01T00:00:00.000Z' }])
  assert.equal(r.uebernehmen[0].strasse, 'Neu')
  assert.deepEqual(r.uebernehmen[0].position, gps)
  // Same version, incoming GPS only: taken over.
  const lokal2 = new Map([['08-1', { nr: '08-1', nrAnzeige: '08-1', strasse: 'Alt', position: null, geaendert: '2026-01-01T00:00:00.000Z' }]])
  const r2 = verzeichnisZusammenfuehren(lokal2, [{ ...lokal.get('08-1') }])
  assert.deepEqual(r2.uebernehmen[0].position, gps)
  assert.equal(r2.aktualisiert, 1)
})

test('changing the street keeps a GPS position but drops an address position', async () => {
  const { bearbeiteEintrag } = await import('../src/lib/verzeichnis.js')
  const alt = (quelle) => ({ nr: '08-6280-01-H100', nrAnzeige: '08-6280-01-H100', strasse: 'Weg 1', position: { lat: 1, lon: 2, quelle }, geaendert: '2026-01-01T00:00:00.000Z' })
  assert.equal(bearbeiteEintrag(alt('adresse'), { strasse: 'Weg 2' }, 'x').position, null)
  assert.equal(bearbeiteEintrag(alt('gps'), { strasse: 'Weg 2' }, 'x').position.quelle, 'gps')
})

test('inspections with an unknown number get a register entry', async () => {
  const { fehlendeEintraege } = await import('../src/lib/verzeichnis.js')
  const rec = (hydrantNr, zeitpunkt, extra = {}) => ({ id: hydrantNr + zeitpunkt, hydrantNr, strasse: 'Neuer Weg 5', zeitpunkt, ...extra })
  const verz = [
    { nr: '08-6280-01-H100', nrAnzeige: '08-6280-01-H100', strasse: 'X', geaendert: '2026-01-01T00:00:00.000Z' },
    // deleted after the inspection below: stays deleted
    { nr: '08-6280-01-H102', nrAnzeige: '08-6280-01-H102', strasse: 'X', geaendert: '2026-08-01T00:00:00.000Z', geloescht: true },
    // deleted before a newer inspection: comes back
    { nr: '08-6280-01-H103', nrAnzeige: '08-6280-01-H103', strasse: 'X', geaendert: '2026-01-01T00:00:00.000Z', geloescht: true },
  ]
  const erf = [
    rec('08-6280-01-H100', '2026-05-01T10:00:00.000Z'),
    rec('08-6280-01-h101 ', '2026-05-01T10:00:00.000Z'),
    rec('08-6280-01-H102', '2026-05-01T10:00:00.000Z'),
    rec('08-6280-01-H103', '2026-05-01T10:00:00.000Z'),
    rec('', '2026-05-01T10:00:00.000Z'),
    rec('08-6280-01-H104', '2026-05-01T10:00:00.000Z', { geloescht: true }),
  ]
  verz.push({ nr: '08-6280-01-H200', nrAnzeige: '08-6280-01-H200', strasse: 'Neuer Weg 1', bereich: 'B', geaendert: '2026-01-01T00:00:00.000Z' })
  erf.push(rec('?', '2026-05-01T10:00:00.000Z'), rec('0', '2026-05-01T10:00:00.000Z'))
  const neu = fehlendeEintraege(verz, erf)
  assert.deepEqual(neu.map((e) => e.nr).sort(), ['08-6280-01-H101', '08-6280-01-H103'])
  const e = neu.find((x) => x.nr === '08-6280-01-H101')
  assert.equal(e.nrAnzeige, '08-6280-01-H101')
  assert.equal(e.strasse, 'Neuer Weg 5')
  assert.equal(e.bereich, 'B') // same street as H200
  assert.equal(e.geaendert, '2026-05-01T10:00:00.000Z') // same on every device
  assert.equal(e.geloescht, false)
  assert.equal(fehlendeEintraege([...verz, ...neu], erf).length, 0)
})
