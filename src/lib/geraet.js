// Small browser helpers: settings, photo compression, GPS, file download.

const KEY = 'hydrantenkontrolle.einstellungen'

/**
 * Settings stored in localStorage.
 * gpsAuto: capture the position automatically when a new inspection is started.
 * bereich: area of the register this device works on ("" = all), preselected
 * in list and map.
 * geraet: random id of this browser, written into each record (helps to tell
 * exports of different phones apart).
 */
export function ladeEinstellungen() {
  let gespeichert = {}
  try {
    gespeichert = JSON.parse(localStorage.getItem(KEY)) ?? {}
  } catch {
    gespeichert = {}
  }
  const e = {
    erfasser: '',
    gpsAuto: true,
    // Colour theme: 'system' (default, follows the OS), 'hell' or 'dunkel'.
    darstellung: 'system',
    geraet: '',
    letzterExport: null,
    bereich: '',
    // Town and postcode for geocoding the register addresses.
    ort: '',
    plz: '',
    ...gespeichert,
  }
  if (!e.geraet) {
    e.geraet = crypto.randomUUID()
    speichereEinstellungen(e)
  }
  return e
}

export function speichereEinstellungen(e) {
  localStorage.setItem(KEY, JSON.stringify(e))
}

// Photos are downscaled in the browser: long side 1600 px, JPEG quality 0.8
// (roughly 200 to 400 KB per photo instead of several MB).
const MAX_KANTE = 1600
const QUALITAET = 0.8

/** Downscale an image file to a JPEG blob. Browsers apply EXIF rotation when drawing. */
export async function verkleinereFoto(datei) {
  const url = URL.createObjectURL(datei)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    const faktor = Math.min(1, MAX_KANTE / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.naturalWidth * faktor)
    canvas.height = Math.round(img.naturalHeight * faktor)
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITAET))
    if (!blob) throw new Error('Foto konnte nicht umgewandelt werden.')
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Read the current GPS position.
 * Timeout 20 s, high accuracy, cached positions up to 10 s old are accepted.
 * The browser timeout only starts after permission is granted, and Firefox
 * never calls back if the permission prompt is dismissed, so there is an
 * additional overall limit of 30 s.
 * @returns {Promise<{lat: number, lon: number, genauigkeit: number, zeitpunkt: string}>}
 */
export function holePosition() {
  return new Promise((resolve, reject) => {
    const notbremse = setTimeout(
      () => reject(new Error('Keine Position erhalten. Standortfreigabe prüfen und erneut versuchen.')),
      30000,
    )
    if (!('geolocation' in navigator)) {
      clearTimeout(notbremse)
      reject(new Error('Dieses Gerät bietet kein GPS im Browser an.'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(notbremse)
        resolve({
          lat: Number(p.coords.latitude.toFixed(6)),
          lon: Number(p.coords.longitude.toFixed(6)),
          genauigkeit: Math.round(p.coords.accuracy),
          zeitpunkt: new Date(p.timestamp).toISOString(),
        })
      },
      (err) => {
        clearTimeout(notbremse)
        reject(new Error(gpsFehlertext(err)))
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 },
    )
  })
}

function gpsFehlertext(err) {
  switch (err.code) {
    case 1:
      return 'Standortzugriff verweigert. Bitte in den Browser-Einstellungen erlauben.'
    case 2:
      return 'Position nicht verfügbar. Ist das GPS eingeschaltet?'
    case 3:
      return 'GPS hat zu lange gebraucht. Bitte erneut versuchen.'
    default:
      return 'GPS-Fehler: ' + err.message
  }
}

export function kartenLink(pos) {
  return `https://www.openstreetmap.org/?mlat=${pos.lat}&mlon=${pos.lon}#map=19/${pos.lat}/${pos.lon}`
}

/** Offer a blob as file download. */
export function ladeHerunter(blob, dateiname) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = dateiname
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

/**
 * Share a file via the system share sheet (mail, messenger, cloud) where
 * supported, otherwise download it.
 * @returns {Promise<'geteilt'|'heruntergeladen'|'abgebrochen'>}
 */
export async function teileOderLade(datei) {
  if (navigator.canShare?.({ files: [datei] })) {
    try {
      await navigator.share({ files: [datei], title: datei.name })
      return 'geteilt'
    } catch (err) {
      if (err.name === 'AbortError') return 'abgebrochen'
      // Some browsers refuse large files or lose the user gesture: fall back.
    }
  }
  ladeHerunter(datei, datei.name)
  return 'heruntergeladen'
}

/** Ask the browser not to evict our data. Firefox may show a prompt. */
export async function dauerhaftSpeichern() {
  try {
    if (await navigator.storage?.persisted?.()) return true
    return (await navigator.storage?.persist?.()) ?? false
  } catch {
    return false
  }
}

export function lokalesDatum(iso, mitZeit = true) {
  const d = new Date(iso)
  return mitZeit
    ? d.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
    : d.toLocaleDateString('de-DE')
}

/** "2026-12-18" in local time, for file names. */
export function dateiDatum(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
