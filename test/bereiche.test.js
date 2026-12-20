import assert from 'node:assert/strict'
import { test } from 'node:test'
import { strassenName, vorschlag } from '../src/lib/bereiche.js'

const e = (nr, strasse) => ({ nr, strasse })
const zaehle = (m) => [...m.values()].reduce((a, b) => ((a[b] = (a[b] ?? 0) + 1), a), {})

test('street name drops the house number', () => {
  assert.equal(strassenName('Am Ring 15'), 'am ring')
  assert.equal(strassenName('Marktstraße 1a'), 'marktstraße')
})

test('splits by street without cutting a street', () => {
  const liste = [
    e('1', 'A 1'), e('2', 'A 2'), e('3', 'A 3'),
    e('4', 'B 1'), e('5', 'B 2'),
    e('6', 'C 1'), e('7', 'C 2'), e('8', 'C 3'),
    e('9', 'D 1'), e('10', 'D 2'), e('11', 'E 1'), e('12', 'E 2'),
  ]
  const { zuordnung, art } = vorschlag(liste, new Map(), 4)
  assert.equal(art, 'strassen')
  for (const s of ['A', 'B', 'C', 'D', 'E']) {
    const b = new Set(liste.filter((x) => x.strasse.startsWith(s)).map((x) => zuordnung.get(x.nr)))
    assert.equal(b.size, 1, `street ${s} split`)
  }
  assert.deepEqual(Object.keys(zaehle(zuordnung)).sort(), ['A', 'B', 'C', 'D'])
})

test('every area gets at least one street when streets suffice', () => {
  const liste = [e('1', 'A 1'), e('2', 'A 2'), e('3', 'A 3'), e('4', 'A 4'), e('5', 'B 1'), e('6', 'C 1')]
  const { zuordnung } = vorschlag(liste, new Map(), 3)
  assert.equal(Object.keys(zaehle(zuordnung)).length, 3)
})

test('geographic split gives equal sizes when positions are known', () => {
  const liste = []
  const pos = new Map()
  for (let i = 0; i < 20; i++) {
    liste.push(e(String(i), `S${i} 1`))
    pos.set(String(i), { lat: 51.7 + (i % 5) * 0.001, lon: 9.3 + Math.floor(i / 5) * 0.002 })
  }
  const { zuordnung, art } = vorschlag(liste, pos, 4)
  assert.equal(art, 'geografisch')
  assert.deepEqual(Object.values(zaehle(zuordnung)), [5, 5, 5, 5])
})

test('entries without position follow their street in a geographic split', () => {
  const liste = []
  const pos = new Map()
  for (let i = 0; i < 10; i++) {
    liste.push(e(String(i), `S${i} 1`))
    pos.set(String(i), { lat: 51.7, lon: 9.3 + i * 0.001 })
  }
  liste.push(e('x', 'S9 5'))
  const { zuordnung } = vorschlag(liste, pos, 2)
  assert.equal(zuordnung.get('x'), zuordnung.get('9'))
})
