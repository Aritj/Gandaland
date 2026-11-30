/**
 * Announcer callouts for kills: first blood, multi-kills (double, triple, team "ownage") and
 * personal kill streaks. Pure bookkeeping (no DOM, no audio). The server keeps one tracker per
 * match, so the callouts hold across rounds and survive a client reloading the page; clients
 * get them on the death event and only show and play them.
 */

export type Callout =
  | 'first-blood'
  | 'double-kill'
  | 'triple-kill'
  | 'ownage'
  | 'killing-spree'
  | 'dominating'
  | 'mega-kill'
  | 'unstoppable'
  | 'wicked-sick'
  | 'monster-kill'
  | 'godlike'
  | 'holy-shit';

export const CALLOUT_TEXT: Readonly<Record<Callout, string>> = {
  'first-blood': 'First Blood!',
  'double-kill': 'Double Kill!',
  'triple-kill': 'Triple Kill!',
  ownage: 'Ownage!',
  'killing-spree': 'Killing Spree!',
  dominating: 'Dominating!',
  'mega-kill': 'Mega Kill!',
  unstoppable: 'Unstoppable!',
  'wicked-sick': 'Wicked Sick!',
  'monster-kill': 'Monster Kill!',
  godlike: 'Godlike!',
  'holy-shit': 'Holy Shit!',
};

/** Kills in a row without dying → callout (10 and up: Holy Shit). Never reset by rounds. */
const STREAKS: readonly Callout[] = [
  'killing-spree', // 3
  'dominating', // 4
  'mega-kill', // 5
  'unstoppable', // 6
  'wicked-sick', // 7
  'monster-kill', // 8
  'godlike', // 9
  'holy-shit', // 10+
];

/** Multi-kills: each kill must come within this many seconds of the one before it. */
export const MULTI_KILL_SECONDS = 20;
/** Team kills in quick succession, with nobody on the team dying, for "Ownage". */
export const OWNAGE_KILLS = 5;

export interface Combatant {
  /** Stable id (a player id, or a unit key for non-players like dummies). */
  id: string;
  teamId: string | null;
}

interface Chain {
  count: number;
  /** Time of the latest kill in the chain. */
  at: number;
}

/** Extends a chain of quick kills (or starts a new one) with a kill at `time`. */
function extend(chains: Map<string, Chain>, key: string, time: number): number {
  const last = chains.get(key);
  const count = last && time - last.at <= MULTI_KILL_SECONDS ? last.count + 1 : 1;
  chains.set(key, { count, at: time });
  return count;
}

export class KillTracker {
  private firstBloodDone = false;
  private readonly streaks = new Map<string, number>();
  private readonly personal = new Map<string, Chain>();
  private readonly team = new Map<string, Chain>();

  /**
   * A kills B at `time` (seconds of match time). Returns the callouts it earns, in the order
   * to play them: first blood, then at most one multi-kill, then the streak.
   */
  kill(killer: Combatant, victim: Combatant, time: number): Callout[] {
    this.died(victim);
    const out: Callout[] = [];
    if (!this.firstBloodDone) {
      this.firstBloodDone = true; // the first kill of the match, by anyone
      out.push('first-blood');
    }

    const mine = extend(this.personal, killer.id, time);
    const ours = killer.teamId !== null ? extend(this.team, killer.teamId, time) : mine;
    if (ours >= OWNAGE_KILLS) out.push('ownage');
    else if (mine === 2) out.push('double-kill');
    else if (mine === 3) out.push('triple-kill');

    const streak = (this.streaks.get(killer.id) ?? 0) + 1;
    this.streaks.set(killer.id, streak);
    if (streak >= 3) out.push(STREAKS[Math.min(streak - 3, STREAKS.length - 1)] ?? 'holy-shit');
    return out;
  }

  /** Someone died (with or without a killer): their streak, quick kills and team chain end. */
  died(victim: Combatant): void {
    this.streaks.delete(victim.id);
    this.personal.delete(victim.id);
    if (victim.teamId !== null) this.team.delete(victim.teamId);
  }

  /** Current kills in a row for someone (for display). */
  streakOf(id: string): number {
    return this.streaks.get(id) ?? 0;
  }
}
