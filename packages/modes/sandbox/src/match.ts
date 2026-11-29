import {
  Teams,
  World,
  computeSpawnPoints,
  debugShove,
  spawnPlayerUnits,
  type CastTarget,
  type MatchContext,
  type MatchController,
  type MatchResult,
  type PlayerId,
  type PlayerInfo,
  type Unit,
  type Vec2,
} from '@gandaland/engine';
import { SANDBOX_MAP, type SandboxSettings } from './definition.js';

const DUMMY_TEAM = 'dummies';
const PLAYER_RESPAWN_SECONDS = 2;
const DUMMY_RESPAWN_SECONDS = 2;

/** No rounds, no hazards: players and dummies respawn forever until the host ends it. */
export class SandboxMatch implements MatchController {
  readonly world: World;
  private readonly roster: PlayerInfo[];
  private readonly units: Map<PlayerId, Unit>;
  private readonly dummies: Unit[] = [];
  private readonly diedAt = new Map<Unit, number>();
  private readonly home = new Map<Unit, Vec2>();

  constructor(ctx: MatchContext, settings: SandboxSettings) {
    const teams = new Teams(ctx.teams, ctx.friendlyFire);
    teams.add({ id: DUMMY_TEAM, name: 'Dummies', color: 0x78716c });
    this.world = new World({ map: SANDBOX_MAP, teams, config: { seed: ctx.seed } });
    this.roster = [...ctx.players];
    this.units = spawnPlayerUnits(this.world, ctx, () => ({ moveSpeed: 240 }));
    for (const u of this.units.values()) this.home.set(u, { ...u.pos });

    // Dummies stand in a loose circle around the middle.
    const spots = computeSpawnPoints(
      { type: 'ring', center: { x: 800, y: 550 }, radius: 180, groupSpacing: 60, angleOffset: 0 },
      Array<number>(settings.dummies).fill(1),
    );
    for (const [spot] of spots) {
      if (!spot) continue;
      const dummy = this.world.spawnUnit({ pos: spot, teamId: DUMMY_TEAM, renderKey: 'dummy' });
      this.dummies.push(dummy);
      this.home.set(dummy, spot);
    }
  }

  players(): PlayerInfo[] {
    return [...this.roster];
  }

  onPlayerLeave(playerId: PlayerId): void {
    const unit = this.units.get(playerId);
    if (unit) this.world.remove(unit.id);
    this.units.delete(playerId);
    const i = this.roster.findIndex((p) => p.id === playerId);
    if (i >= 0) this.roster.splice(i, 1);
  }

  controlledUnit(playerId: PlayerId): Unit | undefined {
    return this.units.get(playerId);
  }

  onCast(playerId: PlayerId, slot: number, _target: CastTarget): void {
    const unit = this.units.get(playerId);
    if (unit?.alive && slot === 0) debugShove(this.world, unit);
  }

  onModeMessage(): void {
    // Sandbox has no mode-specific messages yet.
  }

  tick(dt: number): void {
    this.world.step(dt);
    const now = this.world.time;
    for (const unit of [...this.units.values(), ...this.dummies]) {
      if (unit.alive) continue;
      const since = this.diedAt.get(unit) ?? now;
      this.diedAt.set(unit, since);
      const delay = unit.playerId ? PLAYER_RESPAWN_SECONDS : DUMMY_RESPAWN_SECONDS;
      if (now - since >= delay) {
        this.world.revive(unit, this.home.get(unit) ?? unit.pos);
        this.diedAt.delete(unit);
      }
    }
  }

  serializeForPlayer(playerId: PlayerId): unknown {
    const unit = this.units.get(playerId);
    const since = unit ? this.diedAt.get(unit) : undefined;
    return {
      respawnIn:
        since === undefined
          ? null
          : Math.max(0, PLAYER_RESPAWN_SECONDS - (this.world.time - since)),
    };
  }

  result(): MatchResult | null {
    return this.roster.length === 0 ? { reason: 'abandoned', winnerTeamIds: [] } : null;
  }
}
