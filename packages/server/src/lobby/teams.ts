import type { PlayerId, Rng, TeamId, TeamSlot } from '@gandaland/engine';

export type Assignment = Map<PlayerId, TeamId | null>;

function leastFilled(teams: readonly TeamSlot[], counts: Map<TeamId, number>): TeamSlot | null {
  let best: TeamSlot | null = null;
  for (const t of teams) {
    const n = counts.get(t.id) ?? 0;
    if (n >= t.size) continue;
    if (!best || n < (counts.get(best.id) ?? 0)) best = t;
  }
  return best;
}

/**
 * Fit members into team slots after a join or a settings change: keep valid existing
 * choices (first come, first served), put everyone else in the emptiest team with room.
 * Members who don't fit anywhere stay unassigned (null).
 */
export function reconcileTeams(
  memberIds: readonly PlayerId[],
  teams: readonly TeamSlot[],
  current: ReadonlyMap<PlayerId, TeamId | null>,
): Assignment {
  const counts = new Map<TeamId, number>();
  const result: Assignment = new Map();
  const pending: PlayerId[] = [];
  for (const id of memberIds) {
    const teamId = current.get(id) ?? null;
    const team = teams.find((t) => t.id === teamId);
    if (team && (counts.get(team.id) ?? 0) < team.size) {
      counts.set(team.id, (counts.get(team.id) ?? 0) + 1);
      result.set(id, team.id);
    } else {
      pending.push(id);
    }
  }
  for (const id of pending) {
    const team = leastFilled(teams, counts);
    if (team) counts.set(team.id, (counts.get(team.id) ?? 0) + 1);
    result.set(id, team?.id ?? null);
  }
  return result;
}

/** Spread members as evenly as possible, in the given order. */
export function balanceTeams(
  memberIds: readonly PlayerId[],
  teams: readonly TeamSlot[],
): Assignment {
  return reconcileTeams(memberIds, teams, new Map());
}

export function shuffleTeams(
  memberIds: readonly PlayerId[],
  teams: readonly TeamSlot[],
  rng: Rng,
): Assignment {
  return balanceTeams(rng.shuffle([...memberIds]), teams);
}

export interface StartCheck {
  format: 'ffa' | 'teams';
  teams: readonly TeamSlot[];
  members: readonly { id: PlayerId; teamId: TeamId | null; ready: boolean }[];
  hostId: PlayerId;
  minPlayers: number;
  maxPlayers: number;
}

/** Why a match can't start yet, or null if it can. */
export function startProblem(c: StartCheck): string | null {
  const n = c.members.length;
  if (n < c.minPlayers)
    return `Needs at least ${c.minPlayers} player${c.minPlayers === 1 ? '' : 's'}`;
  if (n > c.maxPlayers) return `At most ${c.maxPlayers} players`;
  if (c.format === 'teams') {
    if (c.members.some((m) => m.teamId === null)) return 'Everyone needs a team';
    for (const t of c.teams) {
      const count = c.members.filter((m) => m.teamId === t.id).length;
      if (count > t.size) return `${t.name} has too many players`;
    }
    const nonEmpty = new Set(c.members.map((m) => m.teamId)).size;
    if (n > 1 && nonEmpty < 2) return 'Players must be on at least two teams';
  }
  const waiting = c.members.filter((m) => m.id !== c.hostId && !m.ready).length;
  if (waiting > 0) return `Waiting for ${waiting} player${waiting === 1 ? '' : 's'} to ready up`;
  return null;
}
