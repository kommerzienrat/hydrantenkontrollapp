// Hydrant register (Verzeichnis): the list of hydrants to inspect, e.g. read
// from the water supplier's form. Pure functions, no browser APIs, so they can
// be tested in Node.
//
// Entry: { nr, nrAnzeige, strasse, standort, bereich, position, geaendert, geloescht }
//   nr         normalised hydrant number (normNr), key of the store
//   nrAnzeige  number as printed on the form
//   bereich    area letter ("A", "B", ...) or "" if not assigned
//   position   { lat, lon, quelle, zeit } or null. quelle:
//              'gps'     taken over from an inspection on site (exact), see
//                        gpsInsVerzeichnis(); zeit = time of that inspection
//              'liste'   coordinates from an imported Excel/CSV list
//              'vermessung' surveyed ETRS89/UTM coordinates from an imported list
//              'manuell' moved on the map or typed in by hand
//              'adresse' geocoded street address (approximate)
//              'vermessung' and 'manuell' are protected: a GPS fix never
//              replaces them (phone GPS is 5 to 15 m off), see GESCHUETZT.
//              zeit = when the position was set (missing in old entries)
// Entries are synced like records: last "geaendert" wins, deletions are
// tombstones. A GPS position is the exception: it is merged on its own (the
// later "zeit" wins), because it is taken over automatically without a new
// "geaendert", so it never overwrites edits made on another device.

import { entfernungMeter, jahrVon, naechsterZeitstempel, normNr } from './merge.js'

/** Number format of the Wasserwerk form, e.g. 08-6280-01-H100 or 08-6610-02-Ü080. */
export const NR_MUSTER = /^\d{2}-\d{4}-\d{2}-[A-ZÄÖÜ]\d{3}$/

function isoZeit(wert) {
  if (typeof wert !== 'string') return null
  const ms = Date.parse(wert)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

/**
 * Validate an incoming register entry.
 * @returns {object|null} null if unusable
 */
export function normalisiereEintrag(e) {
  if (!e || typeof e !== 'object') return null
  const anzeige = String(e.nrAnzeige ?? e.nr ?? '').trim()
  const nr = normNr(anzeige)
  const geaendert = isoZeit(e.geaendert)
  if (!nr || !geaendert) return null
  const text = (v) => (v == null ? '' : String(v).trim())
  return {
    nr,
    nrAnzeige: anzeige,
    strasse: text(e.strasse),
    standort: text(e.standort),
    bereich: text(e.bereich).toUpperCase(),
    position: normalisierePosition(e.position),
    geaendert,
    geaendertVon: text(e.geaendertVon),
    geloescht: e.geloescht === true,
  }
}

const QUELLEN = ['gps', 'liste', 'vermessung', 'manuell', 'adresse']

/** Position sources placed deliberately; a GPS fix never replaces them. */
export const GESCHUETZT = ['vermessung', 'manuell']

/**
 * GPS position a should win over position b: b is missing or only an address,
 * or a is newer. A protected position b always stays.
 */
export function neuereGps(a, b) {
  if (a?.quelle !== 'gps' || !a.zeit) return false
  if (GESCHUETZT.includes(b?.quelle)) return false
  return !b || b.quelle === 'adresse' || a.zeit > (b.zeit ?? '')
}

/** A GPS fix taken at "zeitpunkt" should replace the stored position p. */
function gpsErsetzt(p, zeitpunkt) {
  if (GESCHUETZT.includes(p?.quelle)) return false
  return !p || p.quelle === 'adresse' || zeitpunkt > (p.zeit ?? '')
}

function normalisierePosition(p) {
  if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lon)) return null
  if (Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) return null
  const quelle = QUELLEN.includes(p.quelle) ? p.quelle : 'adresse'
  const zeit = isoZeit(p.zeit)
  return { lat: p.lat, lon: p.lon, quelle, ...(zeit ? { zeit } : {}) }
}

/**
 * The position of the older entry version should survive the merge: a newer
 * GPS fix, or a protected position that the newer version does not replace
 * on purpose (e.g. the area was changed on a device that had not received the
 * position moved on the map yet). Positions are compared by when they were
 * set ("zeit"), not by the entry version: a protected position gives way only
 * to a position set later by a list import or by hand, never to a GPS fix or
 * an address lookup (both are automatic or approximate).
 * @param {object|null} alt position of the losing (older) version
 * @param {object|null} neu position of the winning (newer) version
 */
function altePositionBleibt(alt, neu) {
  if (neuereGps(alt, neu)) return true
  if (!GESCHUETZT.includes(alt?.quelle)) return false
  if (!neu || neu.quelle === 'gps' || neu.quelle === 'adresse') return true
  return (alt.zeit ?? '') > (neu.zeit ?? '')
}

/**
 * Merge incoming register entries into the local register (last writer wins).
 * @param {Map<string, object>} lokal local entries by nr
 * @param {object[]} eingehend
 * @returns {{ uebernehmen: object[], neu: number, aktualisiert: number, geloescht: number, unveraendert: number, ungueltig: number }}
 */
export function verzeichnisZusammenfuehren(lokal, eingehend) {
  const ergebnis = { neu: 0, aktualisiert: 0, geloescht: 0, unveraendert: 0, ungueltig: 0 }
  const gewinner = new Map()
  for (const roh of eingehend ?? []) {
    const e = normalisiereEintrag(roh)
    if (!e) {
      ergebnis.ungueltig++
      continue
    }
    const vorhanden = gewinner.get(e.nr) ?? lokal.get(e.nr)
    if (vorhanden && e.geaendert <= vorhanden.geaendert) {
      // Older entry, but maybe a newer GPS or a protected position.
      if (altePositionBleibt(e.position, vorhanden.position)) gewinner.set(e.nr, { ...vorhanden, position: e.position })
      else if (!gewinner.has(e.nr)) ergebnis.unveraendert++
      continue
    }
    const behalten = vorhanden && altePositionBleibt(vorhanden.position, e.position)
    gewinner.set(e.nr, behalten ? { ...e, position: vorhanden.position } : e)
  }
  for (const e of gewinner.values()) {
    const alt = lokal.get(e.nr)
    if (e.geloescht) {
      if (alt && !alt.geloescht) ergebnis.geloescht++
      else ergebnis.unveraendert++
    } else if (!alt || alt.geloescht) ergebnis.neu++
    else ergebnis.aktualisiert++
  }
  return { ...ergebnis, uebernehmen: [...gewinner.values()] }
}

/**
 * New version of an entry after a local edit.
 * @param {object|undefined} alt previous version (if any)
 * @param {object} aenderung changed fields
 * @param {string} von name of the editing person
 */
export function bearbeiteEintrag(alt, aenderung, von) {
  const anzeige = String(aenderung.nrAnzeige ?? alt?.nrAnzeige ?? '').trim()
  // A new address makes the geocoded position of the old one wrong. GPS and
  // list positions describe the hydrant itself and stay.
  const neueAdresse =
    alt &&
    'strasse' in aenderung &&
    !('position' in aenderung) &&
    aenderung.strasse !== alt.strasse &&
    (!alt.position || alt.position.quelle === 'adresse')
  return {
    strasse: '',
    standort: '',
    bereich: '',
    ...(alt ?? {}),
    ...aenderung,
    ...(neueAdresse ? { position: null } : {}),
    nr: normNr(anzeige),
    nrAnzeige: anzeige,
    geaendert: naechsterZeitstempel(alt?.geaendert),
    geaendertVon: von ?? '',
    geloescht: aenderung.geloescht === true,
  }
}

/** Active entries sorted by number. */
export function aktiveEintraege(verzeichnis) {
  return verzeichnis
    .filter((e) => !e.geloescht)
    .sort((a, b) => a.nr.localeCompare(b.nr, 'de', { numeric: true }))
}

/**
 * Latest inspection per hydrant number within a year.
 * @param {object[]} erfassungen active records
 * @param {string} jahr calendar year, or "" for all years
 * @returns {Map<string, object>} normNr -> record
 */
export function erfassungenProNr(erfassungen, jahr) {
  const m = new Map()
  for (const e of erfassungen) {
    if (e.geloescht || !e.hydrantNr) continue
    if (jahr && jahrVon(e) !== jahr) continue
    const nr = normNr(e.hydrantNr)
    const alt = m.get(nr)
    if (!alt || e.zeitpunkt > alt.zeitpunkt) m.set(nr, e)
  }
  return m
}

/**
 * Latest known GPS position per hydrant number (any year).
 * @returns {Map<string, {lat: number, lon: number}>}
 */
export function positionenProNr(erfassungen) {
  const m = new Map()
  const zeit = new Map()
  for (const e of erfassungen) {
    if (e.geloescht || !e.hydrantNr || !e.position) continue
    const nr = normNr(e.hydrantNr)
    if (zeit.has(nr) && zeit.get(nr) >= e.zeitpunkt) continue
    zeit.set(nr, e.zeitpunkt)
    m.set(nr, e.position)
  }
  return m
}

/**
 * Best known position per register hydrant: GPS of the latest inspection
 * (exact, from the site) or else the position stored in the entry.
 * @returns {Map<string, {lat: number, lon: number, quelle: 'gps'|'liste'|'adresse'}>}
 */
export function positionenFuerVerzeichnis(verzeichnis, erfassungen) {
  const gps = letzteGpsProNr(erfassungen)
  const m = new Map()
  for (const e of verzeichnis) {
    if (e.geloescht) continue
    const r = gps.get(e.nr)
    // A list imported after the inspection (later "zeit") is kept.
    if (r && gpsErsetzt(e.position, r.zeitpunkt)) m.set(e.nr, { lat: r.position.lat, lon: r.position.lon, quelle: 'gps' })
    else if (e.position) m.set(e.nr, { lat: e.position.lat, lon: e.position.lon, quelle: e.position.quelle || 'adresse' })
  }
  return m
}

/** Fixes less accurate than this are not kept as the hydrant's position. */
export const GPS_MAX_UNGENAU_METER = 50

/** Latest inspection with a usable GPS fix per hydrant number. */
function letzteGpsProNr(erfassungen) {
  const letzte = new Map()
  for (const e of erfassungen) {
    if (e.geloescht || !e.hydrantNr || !e.position) continue
    if (!Number.isFinite(e.position.lat) || !Number.isFinite(e.position.lon)) continue
    if (e.position.genauigkeit > GPS_MAX_UNGENAU_METER) continue
    const nr = normNr(e.hydrantNr)
    const alt = letzte.get(nr)
    if (!alt || e.zeitpunkt > alt.zeitpunkt) letzte.set(nr, e)
  }
  return letzte
}

/** Below this distance a new GPS fix does not count as a change (no sync churn). */
const GPS_GLEICH_METER = 3

/**
 * Register entries that should take over the GPS position of their latest
 * inspection, so the coordinates stay when records are deleted and travel
 * with the register (sync, export). A position set later (newer GPS, list
 * import or address lookup after the inspection) is kept. "geaendert" is not
 * touched: the merge takes the newer GPS position on its own, and edits made
 * on other devices in the meantime are not overwritten.
 * @param {object[]} verzeichnis all entries (tombstones are skipped)
 * @param {object[]} erfassungen all records
 * @returns {object[]} new versions of the changed entries
 */
export function gpsInsVerzeichnis(verzeichnis, erfassungen) {
  const letzte = letzteGpsProNr(erfassungen)
  const neu = []
  for (const eintrag of verzeichnis) {
    const r = letzte.get(eintrag.nr)
    if (eintrag.geloescht || !r) continue
    const p = eintrag.position
    if (!gpsErsetzt(p, r.zeitpunkt)) continue
    if (p?.quelle === 'gps' && entfernungMeter(p, r.position) < GPS_GLEICH_METER) continue
    neu.push({ ...eintrag, position: { lat: r.position.lat, lon: r.position.lon, quelle: 'gps', zeit: r.zeitpunkt } })
  }
  return neu
}

/**
 * A number the register can take over automatically: the Wasserwerk format,
 * or at least two digits with one of them not zero. Placeholders such as
 * "?", "-", "0" or "unbekannt" would merge different hydrants into one entry.
 */
export function istHydrantenNr(nr) {
  const s = String(nr ?? '').trim().toUpperCase()
  return NR_MUSTER.test(s) || (/\d.*\d/.test(s) && /[1-9]/.test(s))
}

/** Street without house number, for matching entries of the same street. */
function strassenTeil(strasse) {
  return String(strasse ?? '').replace(/\s+\d+\s*[a-z]?$/i, '').trim().toLowerCase()
}

/**
 * Register entries for inspections whose number is not in the register yet
 * (a hydrant missing in the imported list, or no list at all), so its
 * position, progress and export work like for listed hydrants.
 *
 * The result depends only on synced data, so every device creates the same
 * entry: "geaendert" is the time of the inspection and the area is taken from
 * other entries of the same street if they all share one (else empty). That
 * also means a deletion made after the inspection always wins, so typos
 * deleted from the register stay deleted. Records without a usable number
 * (see istHydrantenNr) are skipped.
 * @param {object[]} verzeichnis all entries, tombstones included
 * @param {object[]} erfassungen all records
 * @returns {object[]} new entries
 */
export function fehlendeEintraege(verzeichnis, erfassungen) {
  const vorhanden = new Map(verzeichnis.map((e) => [e.nr, e]))
  const letzte = new Map()
  for (const e of erfassungen) {
    if (e.geloescht || !istHydrantenNr(e.hydrantNr) || !isoZeit(e.zeitpunkt)) continue
    const nr = normNr(e.hydrantNr)
    if (!nr) continue
    const alt = letzte.get(nr)
    if (!alt || e.zeitpunkt > alt.zeitpunkt) letzte.set(nr, e)
  }
  const bereicheProStrasse = new Map()
  for (const e of verzeichnis) {
    if (e.geloescht || !e.bereich) continue
    const s = strassenTeil(e.strasse)
    if (!s) continue
    if (!bereicheProStrasse.has(s)) bereicheProStrasse.set(s, new Set())
    bereicheProStrasse.get(s).add(e.bereich)
  }
  const neu = []
  for (const [nr, r] of letzte) {
    const v = vorhanden.get(nr)
    const zeit = isoZeit(r.zeitpunkt)
    if (v && (!v.geloescht || v.geaendert >= zeit)) continue
    const strasse = (r.strasse ?? '').trim()
    const bereiche = bereicheProStrasse.get(strassenTeil(strasse))
    neu.push({
      nr,
      nrAnzeige: r.hydrantNr.trim().toUpperCase(),
      strasse,
      standort: '',
      bereich: bereiche?.size === 1 ? [...bereiche][0] : '',
      position: null,
      geaendert: zeit,
      geaendertVon: r.erfasser ?? '',
      geloescht: false,
    })
  }
  return neu
}

/** Same place within a metre (CSV export rounds to 6 decimals). */
export function gleichePosition(a, b) {
  if (!a || !b) return !a && !b
  return a.quelle === b.quelle && entfernungMeter(a, b) < 1
}

/** Short German label of a position source. */
export function quellenText(quelle) {
  return { gps: 'GPS', liste: 'Liste', vermessung: 'Vermessung', manuell: 'Manuell', adresse: 'Adresse' }[quelle] ?? ''
}

/**
 * Register hydrants near a position (e.g. the GPS fix in the form), nearest
 * first. Address positions are only approximate, hence the generous radius.
 * @param {{lat: number, lon: number}} position
 * @param {object[]} verzeichnis active entries
 * @param {Map<string, {lat: number, lon: number}>} positionen from positionenFuerVerzeichnis
 * @returns {{ eintrag: object, meter: number }[]}
 */
export function naechsteImVerzeichnis(position, verzeichnis, positionen, maxMeter = 60) {
  if (!position) return []
  return verzeichnis
    .filter((e) => positionen.has(e.nr))
    .map((e) => ({ eintrag: e, meter: entfernungMeter(position, positionen.get(e.nr)) }))
    .filter((x) => x.meter <= maxMeter)
    .sort((a, b) => a.meter - b.meter)
}

/** Progress state of a register hydrant: "offen", or the record's status class. */
export function fortschritt(erfassung) {
  if (!erfassung) return 'offen'
  if (erfassung.status === 'OK') return 'ok'
  if (erfassung.status === 'Schaden') return 'schaden'
  if (erfassung.status === 'nicht auffindbar') return 'fehlt'
  return 'offen'
}

/** Area letters for n groups: A, B, C, ... */
export function bereichsNamen(n) {
  return Array.from({ length: Math.max(0, Math.min(26, n)) }, (_, i) => String.fromCharCode(65 + i))
}

/** Number without separators, for spotting spelling variants ("08-6280-01-H100" = "0862800 1H100"). */
function kompakt(nr) {
  return normNr(nr ?? '').replace(/[^0-9A-ZÄÖÜ]/g, '')
}

/** Edit distance (Levenshtein), stops early above "grenze". */
function abstand(a, b, grenze) {
  if (Math.abs(a.length - b.length) > grenze) return grenze + 1
  let zeile = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const neu = [i]
    for (let j = 1; j <= b.length; j++) {
      neu[j] = Math.min(zeile[j] + 1, neu[j - 1] + 1, zeile[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    if (Math.min(...neu) > grenze) return grenze + 1
    zeile = neu
  }
  return zeile[b.length]
}

/**
 * Register entries whose number looks like a typo or spelling variant of
 * "nr": same digits and letters without separators, or one character
 * different, missing, extra or swapped. Closest first.
 * @param {string} nr typed number (not in the register)
 * @param {object[]} verzeichnis active entries
 * @returns {object[]} at most "max" entries
 */
export function aehnlicheNummern(nr, verzeichnis, max = 3) {
  const k = kompakt(nr)
  if (k.length < 3) return []
  const treffer = []
  for (const e of verzeichnis) {
    const ke = kompakt(e.nr)
    let d = ke === k ? 0 : abstand(k, ke, 1)
    // Two neighbouring characters swapped ("H010" for "H100") count as one typo.
    if (d > 1 && ke.length === k.length) {
      const diff = [...k].map((c, i) => (c === ke[i] ? -1 : i)).filter((i) => i >= 0)
      if (diff.length === 2 && diff[1] === diff[0] + 1 && k[diff[0]] === ke[diff[1]] && k[diff[1]] === ke[diff[0]]) d = 1
    }
    if (d <= 1) treffer.push({ e, d })
  }
  return treffer
    .sort((a, b) => a.d - b.d || a.e.nr.localeCompare(b.e.nr))
    .slice(0, max)
    .map((t) => t.e)
}
