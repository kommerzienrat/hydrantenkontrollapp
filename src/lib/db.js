import { openDB } from 'idb'

// Local storage of inspections and photos (IndexedDB).
//
// Store "erfassungen": one record per inspection, keyPath "id" (UUID).
//   Deleted records are kept as tombstones ({ geloescht: true }) so that a
//   deletion also propagates when files from several phones are merged.
//   Local-only bookkeeping: "exportiertStand" = value of "geaendert" at the
//   last export; a record is unexported while the two differ.
// Store "fotos": { id, erfassungId, blob }, keyPath "id".

const DB_NAME = 'hydrantenkontrolle'
const DB_VERSION = 1

let dbPromise

function db() {
  dbPromise ??= openDB(DB_NAME, DB_VERSION, {
    upgrade(d) {
      if (!d.objectStoreNames.contains('erfassungen')) {
        d.createObjectStore('erfassungen', { keyPath: 'id' })
      }
      if (!d.objectStoreNames.contains('fotos')) {
        const fotos = d.createObjectStore('fotos', { keyPath: 'id' })
        fotos.createIndex('erfassungId', 'erfassungId')
      }
    },
  })
  return dbPromise
}

/** All inspection records, including tombstones. */
export async function alleErfassungen() {
  return (await db()).getAll('erfassungen')
}

export async function holeErfassung(id) {
  return (await db()).get('erfassungen', id)
}

/**
 * Save a record together with its photo changes in one transaction.
 * @param {object} erfassung record to store
 * @param {{id: string, blob: Blob}[]} neueFotos photos to add
 * @param {string[]} entfernteFotoIds photo ids to delete
 */
export async function speichereErfassung(erfassung, neueFotos = [], entfernteFotoIds = []) {
  const tx = (await db()).transaction(['erfassungen', 'fotos'], 'readwrite')
  const fotos = tx.objectStore('fotos')
  await Promise.all([
    tx.objectStore('erfassungen').put(erfassung),
    ...neueFotos.map((f) => fotos.put({ id: f.id, erfassungId: erfassung.id, blob: f.blob })),
    ...entfernteFotoIds.map((id) => fotos.delete(id)),
    tx.done,
  ])
}

/** Write several records (and photos) at once, used by the import. */
export async function speichereMehrere(erfassungen, fotos) {
  const tx = (await db()).transaction(['erfassungen', 'fotos'], 'readwrite')
  const e = tx.objectStore('erfassungen')
  const f = tx.objectStore('fotos')
  await Promise.all([...erfassungen.map((x) => e.put(x)), ...fotos.map((x) => f.put(x)), tx.done])
}

export async function holeFoto(id) {
  return (await db()).get('fotos', id)
}

export async function vorhandeneFotoIds() {
  return new Set(await (await db()).getAllKeys('fotos'))
}

export async function loescheFotos(ids) {
  const tx = (await db()).transaction('fotos', 'readwrite')
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
}

/** Mark records as exported at their current change timestamp. */
export async function markiereExportiert(ids) {
  const tx = (await db()).transaction('erfassungen', 'readwrite')
  await Promise.all([
    ...ids.map(async (id) => {
      const r = await tx.store.get(id)
      if (r) await tx.store.put({ ...r, exportiertStand: r.geaendert })
    }),
    tx.done,
  ])
}
