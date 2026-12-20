// Damage catalog and status values.
//
// The main defects are the columns of the water supplier's inspection form:
// Schild fehlt, Schild defekt, Hydr.-Kappe defekt, Entwässert nicht. The
// further entries are the remarks most often written by hand into its
// "Sonstiges" column. Free text goes to "Bemerkung".

import { vorjahrText } from './unterwegs.js'

export const STATUS = [
  { wert: 'OK', label: 'OK', klasse: 'ok' },
  { wert: 'Schaden', label: 'Schaden', klasse: 'schaden' },
  { wert: 'nicht auffindbar', label: 'Nicht auffindbar', klasse: 'fehlt' },
]

export const TYPEN = ['Unterflur', 'Überflur']

export const SCHILD_FEHLT = 'Schild fehlt'
export const SCHILD_DEFEKT = 'Schild defekt'
export const KAPPE_DEFEKT = 'Hydr.-Kappe defekt'
export const ENTWAESSERT_NICHT = 'Entwässert nicht'

export const SCHAEDEN = {
  'Wasserwerk-Formular': [SCHILD_FEHLT, SCHILD_DEFEKT, KAPPE_DEFEKT, ENTWAESSERT_NICHT],
  Weitere: ['Verdreckt', 'Klauendeckel fehlt', 'Schwer zu öffnen', 'Kein Zugang'],
}

/**
 * Entries of the first catalog draft that correspond to a column of the
 * Wasserwerk form. Older records keep their original text; only the report
 * maps them.
 */
const ALT_AUF_SPALTE = {
  'Hinweisschild fehlt': SCHILD_FEHLT,
  'Hinweisschild beschädigt': SCHILD_DEFEKT,
  'Straßenkappe beschädigt': KAPPE_DEFEKT,
}

/**
 * Damage groups shown in the form. The Wasserwerk form does not distinguish
 * hydrant types, so all groups are shown for every type.
 */
export function schadensGruppen() {
  return Object.keys(SCHAEDEN)
}

/**
 * Map a record to the columns of the Wasserwerk form. Defects without an own
 * column (including entries of older catalog versions), "nicht auffindbar",
 * the free text and the follow-up of last year's defect end up in "sonstiges".
 * @param {object|null|undefined} e record, or nothing if the hydrant is still open
 */
export function berichtsSpalten(e) {
  const ergebnis = {
    offen: !e,
    ok: false,
    schildFehlt: false,
    schildDefekt: false,
    kappeDefekt: false,
    entwaessertNicht: false,
    sonstiges: '',
  }
  if (!e) return ergebnis
  const schaeden = e.status === 'Schaden' ? (e.schaeden ?? []).map((s) => ALT_AUF_SPALTE[s] ?? s) : []
  const spalten = new Set(SCHAEDEN['Wasserwerk-Formular'])
  const rest = schaeden.filter((s) => !spalten.has(s))
  if (e.status === 'nicht auffindbar') rest.unshift('nicht auffindbar')
  if (e.bemerkung) rest.push(e.bemerkung)
  // Follow-up of the previous year's defect ("behoben" / "besteht weiter").
  const vj = vorjahrText(e.vorjahr)
  if (vj) rest.push(vj)
  return {
    ...ergebnis,
    ok: e.status === 'OK',
    schildFehlt: schaeden.includes(SCHILD_FEHLT),
    schildDefekt: schaeden.includes(SCHILD_DEFEKT),
    kappeDefekt: schaeden.includes(KAPPE_DEFEKT),
    entwaessertNicht: schaeden.includes(ENTWAESSERT_NICHT),
    sonstiges: [...new Set(rest)].join('; '),
  }
}
