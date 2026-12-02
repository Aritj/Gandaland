import type { AbilityRegistry } from '../abilities/ability.js';
import type { ItemRegistry } from '../items/item.js';
import type { PlayerId, TeamId } from '../core/ids.js';
import type { BotBrain } from './bot.js';
import { Registry } from '../core/registry.js';
import type { PlayerInfo } from '../net/protocol.js';
import { FRIENDLY_FIRE, type FriendlyFirePolicy, type TeamDef } from '../teams/teams.js';
import type { MatchController } from './match.js';
import type { SettingsSpec } from './settings.js';

/** A team slot as configured in the lobby. */
export interface TeamSlot extends TeamDef {
  /** Maximum players on this team. */
  size: number;
}

/** Team layout derived from a mode's lobby settings. */
export interface TeamConfig {
  /** FFA: every player is on their own team (created at match start). */
  format: 'ffa' | 'teams';
  /** Team slots (empty in FFA). */
  teams: TeamSlot[];
  /** Players may choose their own team in the lobby (the host can always move them). */
  allowTeamPick: boolean;
  friendlyFire: FriendlyFirePolicy;
}

export const TEAM_PRESETS: readonly { name: string; color: number }[] = [
  { name: 'Red', color: 0xef4444 },
  { name: 'Blue', color: 0x3b82f6 },
  { name: 'Green', color: 0x22c55e },
  { name: 'Yellow', color: 0xeab308 },
  { name: 'Purple', color: 0xa855f7 },
  { name: 'Orange', color: 0xf97316 },
];

/** Distinct, readable player colors (used in FFA). */
export const PLAYER_COLORS: readonly number[] = [
  0x60a5fa, 0xf87171, 0x4ade80, 0xfacc15, 0xc084fc, 0xfb923c, 0x2dd4bf, 0xf472b6, 0xa3e635,
  0x93c5fd, 0xfca5a5, 0xe5e7eb,
];

export function ffaTeamConfig(friendlyFire: FriendlyFirePolicy = FRIENDLY_FIRE.full): TeamConfig {
  return { format: 'ffa', teams: [], allowTeamPick: false, friendlyFire: { ...friendlyFire } };
}

export function teamsTeamConfig(opts: {
  count: number;
  size: number;
  allowTeamPick: boolean;
  friendlyFire: FriendlyFirePolicy;
}): TeamConfig {
  const count = Math.min(opts.count, TEAM_PRESETS.length);
  return {
    format: 'teams',
    teams: TEAM_PRESETS.slice(0, count).map((p, i) => ({
      id: `team-${i + 1}`,
      name: p.name,
      color: p.color,
      size: opts.size,
    })),
    allowTeamPick: opts.allowTeamPick,
    friendlyFire: { ...opts.friendlyFire },
  };
}

/** What every mode shares between server and client: identity, settings and team layout. */
export interface GameModeDefinition<S> {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly settings: SettingsSpec<S>;
  /** Abilities this mode uses (the client needs them for the ability bar and tooltips). */
  readonly abilities?: AbilityRegistry;
  /** Items this mode has (the client shows an item bar when there are any). */
  readonly items?: ItemRegistry;
  /** The host can add computer players (the server entry must implement `createBot`). */
  readonly bots?: boolean;
  teamConfig(settings: S): TeamConfig;
  /** Short format label for lobby lists, e.g. "FFA" or "2v2". */
  formatLabel(settings: S): string;
}

/** Everything the server knows about the players when a match starts. */
export interface MatchContext {
  /** Players with their assigned team and color. In FFA each player has their own team. */
  readonly players: readonly PlayerInfo[];
  readonly teams: readonly TeamDef[];
  readonly friendlyFire: FriendlyFirePolicy;
  readonly seed: number;
}

/** One line of a final scoreboard, shown generically in the lobby after a match. */
export interface Standing {
  teamId: TeamId;
  name: string;
  color: number;
  points: number;
}

export interface MatchResult {
  reason: 'finished' | 'ended-by-host' | 'abandoned';
  winnerTeamIds: TeamId[];
  /** Final standings, best first (optional). */
  standings?: Standing[];
  /** Mode-specific extra data. */
  summary?: unknown;
}

/** The server entry of a mode. */
export interface ServerGameMode<S> extends GameModeDefinition<S> {
  createMatch(ctx: MatchContext, settings: S): MatchController;
  /** A brain for one bot player in a match this mode created (see `bots`). */
  createBot?(match: MatchController, playerId: PlayerId, settings: S): BotBrain;
}

/** Lookup table of modes by id (one on the server, one on the client). */
export class ModeRegistry<M extends { readonly id: string }> extends Registry<M> {}

/** Group match players by team, in team order (used for spawning). */
export function playersByTeam(ctx: MatchContext): { team: TeamDef; players: PlayerInfo[] }[] {
  return ctx.teams
    .map((team) => ({ team, players: ctx.players.filter((p) => p.teamId === team.id) }))
    .filter((g) => g.players.length > 0);
}
