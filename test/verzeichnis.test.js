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
