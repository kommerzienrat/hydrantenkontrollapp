import assert from 'node:assert/strict'
import { test } from 'node:test'
import { entfernungMeter } from '../src/lib/merge.js'
import { utmAusZellen, utmNachWgs84 } from '../src/lib/utm.js'

// Reference values from pyproj (EPSG:25832/25833 -> EPSG:4326), synthetic points.
const REFERENZ = [
  [535000, 5794000, 32, 52.29523558, 9.5132132],
  [500000, 5300000, 32, 47.85334195, 9.0],
  [690123.45, 6080000.5, 32, 54.83098825, 11.96015498],
  [300000, 5500000, 32, 49.61941719, 6.23094225],
  [390000, 5820000, 33, 52.51899531, 13.37881177],
]

test('UTM to latitude/longitude matches pyproj within 0.5 m', () => {
  for (const [ost, nord, zone, lat, lon] of REFERENZ) {
    const p = utmNachWgs84(ost, nord, zone)
    assert.ok(entfernungMeter(p, { lat, lon }) < 0.5, `${ost} ${nord}: ${JSON.stringify(p)}`)
  }
})

test('survey cells: zone prefix, decimal comma, Gauß-Krüger and junk', () => {
  const erwartet = { lat: 52.29523558, lon: 9.5132132 }
  for (const [ost, nord] of [
    ['535000', '5794000'],
    ['32535000', '5794000'],
    ['32535000,00', '5794000,00'],
    ['535.000,00', '5.794.000,00'],
    [32535000, 5794000],
  ]) {
    const p = utmAusZellen(ost, nord)
    assert.ok(p && entfernungMeter(p, erwartet) < 0.5, `${ost} ${nord}`)
  }
  assert.ok(entfernungMeter(utmAusZellen('33390000', '5820000'), { lat: 52.51899531, lon: 13.37881177 }) < 0.5)
  assert.deepEqual(utmAusZellen('3535000', '5794000'), { fehler: 'gauss-krueger' })
  // Swapped columns are detected by the number of digits.
  assert.ok(entfernungMeter(utmAusZellen('5794000', '32535000'), erwartet) < 0.5)
  assert.equal(utmAusZellen('', ''), null)
  assert.equal(utmAusZellen('abc', '5794000'), null)
  assert.equal(utmAusZellen('1234', '5794000'), null)
})
