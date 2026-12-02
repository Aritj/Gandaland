import type { PlayerId, TeamId } from '@gandaland/engine';
import type { HookTrack } from './config.js';
import type { RuneType } from './runes.js';

/** Shared between server (match.ts) and client (HUD): the per-snapshot mode state. */

export type HookPhase = 'countdown' | 'play' | 'matchEnd' | 'over';

export interface HookPlayerStats {
  id: PlayerId;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  /** Hooks thrown, and how many caught an enemy. */
  hooks: number;
  hits: number;
  runes: number;
}

/** Something worth a banner, kept for a few seconds. `seq` grows by one per notice. */
export type HookNotice =
  | { seq: number; kind: 'headshot'; killerId: PlayerId; victimId: PlayerId }
  | { seq: number; kind: 'rune'; playerId: PlayerId; rune: RuneType };

/** The receiving player's own economy (not sent to anyone else). */
export interface HookWalletState {
  gold: number;
  /** Level of each hook upgrade track (1 = not upgraded). */
  upgrades: Record<HookTrack, number>;
  /** Seconds until you're back (while dead). */
  respawnIn: number | null;
}

export interface HookModeState {
  phase: HookPhase;
  /** Seconds left in the current phase (countdown, match end). */
  timeLeft: number | null;
  killsToWin: number;
  scores: { teamId: TeamId; kills: number }[];
  stats: HookPlayerStats[];
  /** Seconds until the next rune enters the river. */
  nextRuneIn: number | null;
  notices: HookNotice[];
  /** Item slots (hotkeys 1–6). */
  maxItems: number;
  you: HookWalletState | null;
}
