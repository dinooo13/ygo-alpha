// What the icon of a Spell or Trap Card says ("Continuous", "Counter", …).
// YGOPRODeck keeps it in `race`, next to the monster types, so both filter by
// `race=`; only the menus are apart.
export const SPELL_TRAP_PROPERTIES = ['Normal', 'Quick-Play', 'Continuous', 'Equip', 'Field', 'Ritual', 'Counter'] as const

export function isSpellTrapProperty(race: string): boolean {
  return (SPELL_TRAP_PROPERTIES as readonly string[]).includes(race)
}
