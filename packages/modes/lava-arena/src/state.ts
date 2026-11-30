import type { PlayerId, TeamId } from '@gandaland/engine';

/** Shared between server (match.ts) and client (HUD): the per-snapshot mode state. */

export type LavaPhase = 'countdown' | 'round' | 'roundEnd' | 'shop' | 'matchEnd' | 'over';

export interface LavaPlayerStats {
  id: PlayerId;
  kills: number;
  deaths: number;
  damage: number;
}

export interface LavaRoundSummary {
  round: number;
  /** Best first; teams in the same entry tied. */
  placements: TeamId[][];
  pointsGained: Record<TeamId, number>;
  /** Null when nobody (or several teams at the time limit) survived. */
  winnerTeamId: TeamId | null;
}

/** What one round paid a player, itemized for the shop screen. */
export interface LavaIncome {
  round: number;
  total: number;
  parts: { label: string; amount: number }[];
}

/** One line of a damage breakdown: someone (null = the lava) and how much, plus the kill. */
export interface LavaBreakdownEntry {
  playerId: PlayerId | null;
  damage: number;
  killed: boolean;
}

/** Last round from one player's point of view: who they hurt, and who hurt them. */
export interface LavaBreakdown {
  round: number;
  dealt: LavaBreakdownEntry[];
  taken: LavaBreakdownEntry[];
}

/** The receiving player's own economy and round breakdown (not sent to anyone else). */
export interface LavaWalletState {
  gold: number;
  income: LavaIncome | null;
  /** Done shopping (shop phase). */
  ready: boolean;
  breakdown: LavaBreakdown | null;
}

export interface LavaModeState {
  phase: LavaPhase;
  /** Seconds left in the current phase. */
  timeLeft: number | null;
  round: number;
  rounds: number;
  /** Seconds until the platform shrinks again (during a round). */
  shrinkIn: number | null;
  scores: { teamId: TeamId; points: number }[];
  stats: LavaPlayerStats[];
  lastRound: LavaRoundSummary | null;
  /** Spell slots a wizard can fill from the shop. */
  maxSpells: number;
  /** Players who are done shopping (shop phase). */
  shopReady: PlayerId[];
  you: LavaWalletState | null;
}
