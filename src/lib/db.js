import { openDB } from 'idb'

// Local storage of inspections and photos (IndexedDB).
//
// Store "erfassungen": one record per inspection, keyPath "id" (UUID).
//   Deleted records are kept as tombstones ({ geloescht: true }) so that a
//   deletion also propagates when files from several phones are merged.
//   Local-only bookkeeping: "exportiertStand" = value of "geaendert" at the
//   last export; a record is unexported while the two differ.
// Store "fotos": { id, erfassungId, blob }, keyPath "id".
// Store "verzeichnis" (since version 2): hydrant register, keyPath "nr"
//   (normalised number), see verzeichnis.js.

const DB_NAME = 'hydrantenkontrolle'
const DB_VERSION = 2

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
      if (!d.objectStoreNames.contains('verzeichnis')) {
        d.createObjectStore('verzeichnis', { keyPath: 'nr' })
      }
    },
    // Another tab (with a newer app version) wants to upgrade the database:
    // release it so that tab is not blocked. No automatic reload, an open
    // form here would lose its input; the app asks the user to reload.
    blocking(_alt, _neu, event) {
      event.target.close()
      dbPromise = undefined
      window.dispatchEvent(new CustomEvent('hk-datenbank', { detail: 'veraltet' }))
    },
    // An open tab with an older app version keeps the database open.
    blocked() {
      window.dispatchEvent(new CustomEvent('hk-datenbank', { detail: 'blockiert' }))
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

/** Write records, add photos and delete photos in one transaction (used by the import). */
export async function speichereMehrere(erfassungen, fotos, loeschFotoIds = []) {
  const tx = (await db()).transaction(['erfassungen', 'fotos'], 'readwrite')
  const e = tx.objectStore('erfassungen')
  const f = tx.objectStore('fotos')
  await Promise.all([
    ...erfassungen.map((x) => e.put(x)),
    ...fotos.map((x) => f.put(x)),
    ...loeschFotoIds.map((id) => f.delete(id)),
    tx.done,
  ])
}

export async function holeFoto(id) {
  return (await db()).get('fotos', id)
}

export async function vorhandeneFotoIds() {
  return new Set(await (await db()).getAllKeys('fotos'))
}

/**
 * Mark records as exported at the version that went into the file. Records
 * edited after the file was built stay "not exported".
 * @param {Map<string, string>} stand id -> "geaendert" value contained in the export
 */
export async function markiereExportiert(stand) {
  const tx = (await db()).transaction('erfassungen', 'readwrite')
  await Promise.all([
    ...[...stand].map(async ([id, geaendert]) => {
      const r = await tx.store.get(id)
      if (r && r.geaendert === geaendert) await tx.store.put({ ...r, exportiertStand: geaendert })
    }),
    tx.done,
  ])
}

/** All register entries, including tombstones. */
export async function alleVerzeichnisEintraege() {
  return (await db()).getAll('verzeichnis')
}

/** Write register entries in one transaction. */
export async function speichereVerzeichnis(eintraege) {
  const tx = (await db()).transaction('verzeichnis', 'readwrite')
  await Promise.all([...eintraege.map((e) => tx.store.put(e)), tx.done])
}
