/** Who/what is involved in a kill, already resolved to display names and colors. */
export interface KillInfo {
  victim: { name: string; color: string };
  killer: { name: string; color: string } | null;
  /** The spell that killed (or knocked them into the hazard), if any. */
  spell: { name: string; icon: string } | null;
  /** Lowercase terrain name ("lava") if a hazard finished them. */
  hazard: string | null;
  /** The local player is the killer or the victim (shown bigger). */
  involvesMe: boolean;
}

/** A piece of an announcement; names come with their player color. */
export interface TextPiece {
  text: string;
  color?: string;
}

/**
 * The announcement for a kill, as pieces: "Alice killed Bob using 🔥 Fireball",
 * "Alice killed Bob by knockback into lava with 🔥 Fireball!", "Bob fell into the lava".
 */
export function describeKill(info: KillInfo): TextPiece[] {
  const { killer, victim, spell, hazard } = info;
  const spellText = spell ? `${spell.icon} ${spell.name}` : '';
  const v = { text: victim.name, color: victim.color };
  if (killer) {
    const k = { text: killer.name, color: killer.color };
    if (hazard) {
      const how = spell ? ` with ${spellText}` : '';
      return [k, { text: ' killed ' }, v, { text: ` by knockback into ${hazard}${how}!` }];
    }
    return spell
      ? [k, { text: ' killed ' }, v, { text: ` using ${spellText}` }]
      : [k, { text: ' killed ' }, v];
  }
  return hazard ? [v, { text: ` fell into the ${hazard}` }] : [v, { text: ' died' }];
}

const MULTI_KILL_NAMES = ['', '', 'Double kill!', 'Triple kill!', 'Quadra kill!'];

/** "Double kill!" and friends for the n-th kill in a quick streak (empty below 2). */
export function multiKillName(streak: number): string {
  if (streak < 2) return '';
  return MULTI_KILL_NAMES[streak] ?? 'Rampage!';
}
