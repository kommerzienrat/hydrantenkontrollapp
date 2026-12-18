// Damage catalog and status values. Draft from the project plan, to be
// aligned with the fire brigade's checklist (see README "Offene Punkte").

export const STATUS = [
  { wert: 'OK', label: 'OK', klasse: 'ok' },
  { wert: 'Schaden', label: 'Schaden', klasse: 'schaden' },
  { wert: 'nicht auffindbar', label: 'Nicht auffindbar', klasse: 'fehlt' },
]

export const TYPEN = ['Unterflur', 'Überflur']

export const SCHAEDEN = {
  Unterflur: [
    'Straßenkappe beschädigt',
    'Straßenkappe verschüttet',
    'Straßenkappe überteert',
    'Zugeparkt',
    'Deckel klemmt',
    'Klaue beschädigt',
    'Wasser im Schacht',
  ],
  Überflur: [
    'Anfahrschaden',
    'Kappen fehlen',
    'Spindel schwergängig',
    'Bewuchs / Zugang behindert',
  ],
  Allgemein: [
    'Hinweisschild fehlt',
    'Hinweisschild beschädigt',
    'Hinweisschild: Angaben falsch',
    'Undicht',
    'Sonstiges (siehe Bemerkung)',
  ],
}

/** Damage groups to show for a hydrant type (all groups if type unknown). */
export function schadensGruppen(typ) {
  if (typ === 'Unterflur') return ['Unterflur', 'Allgemein']
  if (typ === 'Überflur') return ['Überflur', 'Allgemein']
  return ['Unterflur', 'Überflur', 'Allgemein']
}
