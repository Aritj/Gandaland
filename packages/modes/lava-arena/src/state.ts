import type { PlayerId, TeamId } from '@gandaland/engine';

/** Shared between server (match.ts) and client (HUD): the per-snapshot mode state. */

export type LavaPhase = 'countdown' | 'round' | 'roundEnd' | 'matchEnd' | 'over';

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
}
