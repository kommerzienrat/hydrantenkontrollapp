// UTM coordinates (ETRS89, e.g. EPSG:25832 used by German survey offices) to
// latitude/longitude. Pure functions, testable in Node.
//
// ETRS89 is treated as WGS84: both differ by well under 1 m in Germany, far
// below phone GPS accuracy. Inverse transverse Mercator with the Krüger series
// (3 terms) on the GRS80 ellipsoid, accurate to millimetres within a zone.

const A = 6378137
const F = 1 / 298.257222101
const K0 = 0.9996
const FALSCH_OST = 500000

const N = F / (2 - F)
const A_RECT = (A / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64)
const BETA = [N / 2 - (2 / 3) * N ** 2 + (37 / 96) * N ** 3, N ** 2 / 48 + N ** 3 / 15, (17 / 480) * N ** 3]
const DELTA = [2 * N - (2 / 3) * N ** 2 - 2 * N ** 3, (7 / 3) * N ** 2 - (8 / 5) * N ** 3, (56 / 15) * N ** 3]

/**
 * UTM easting/northing (northern hemisphere) to latitude/longitude in degrees.
 * @param {number} ost easting in metres, without zone prefix
 * @param {number} nord northing in metres
 * @param {number} zone UTM zone (Germany: 32, east of 12° E: 33)
 */
export function utmNachWgs84(ost, nord, zone = 32) {
  const xi = nord / (K0 * A_RECT)
  const eta = (ost - FALSCH_OST) / (K0 * A_RECT)
  let xi1 = xi
  let eta1 = eta
  for (let j = 1; j <= 3; j++) {
    xi1 -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta)
    eta1 -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta)
  }
  const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1))
  let phi = chi
  for (let j = 1; j <= 3; j++) phi += DELTA[j - 1] * Math.sin(2 * j * chi)
  const lambda0 = ((zone - 1) * 6 - 180 + 3) * (Math.PI / 180)
  const lambda = lambda0 + Math.atan2(Math.sinh(eta1), Math.cos(xi1))
  return { lat: (phi * 180) / Math.PI, lon: (lambda * 180) / Math.PI }
}

/** Metres from a cell: "548123,45", "548123.45", "548.123,45" or a number. */
function meter(wert) {
  let s = String(wert ?? '').replace(/[\s']/g, '')
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.')
  else s = s.replace(',', '.')
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN
}

/**
 * Easting/northing cells of a survey list to latitude/longitude.
 * Accepts the easting with zone prefix ("32548123.4") or without it
 * ("548123.4", then zone 32 is assumed). A 7-digit easting is the old
 * Gauß-Krüger system (DHDN), which is not converted.
 * @returns {{lat: number, lon: number} | {fehler: 'gauss-krueger'} | null} null if empty or unusable
 */
export function utmAusZellen(ostZelle, nordZelle) {
  let ost = meter(ostZelle)
  let nord = meter(nordZelle)
  if (!Number.isFinite(ost) || !Number.isFinite(nord)) return null
  // Swapped columns (X/Y conventions differ): a 7-digit easting with a
  // 6- or 8-digit northing can only be UTM the other way round.
  const ziffern = (x) => String(Math.floor(x)).length
  if (ziffern(ost) === 7 && [6, 8].includes(ziffern(nord))) [ost, nord] = [nord, ost]
  const stellen = ziffern(ost)
  let zone = 32
  let rest = ost
  if (stellen === 8) {
    zone = Math.floor(ost / 1e6)
    rest = ost - zone * 1e6
    if (zone < 1 || zone > 60) return null
  } else if (stellen === 7) {
    return { fehler: 'gauss-krueger' }
  } else if (stellen !== 6) {
    return null
  }
  // Northern hemisphere, plausible range of a UTM northing.
  if (nord < 0 || nord > 9_400_000) return null
  return utmNachWgs84(rest, nord, zone)
}
