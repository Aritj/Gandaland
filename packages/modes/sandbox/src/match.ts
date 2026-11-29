import {
  Teams,
  World,
  computeSpawnPoints,
  distance,
  spawnPlayerUnits,
  type MatchContext,
  type MatchController,
  type MatchResult,
  type PlayerId,
  type PlayerInfo,
  type Unit,
  type Vec2,
} from '@gandaland/engine';
import { LAVA_SPELLS, STARTING_LOADOUT } from '@gandaland/mode-lava-arena';
import { SANDBOX_MAP, type SandboxSettings } from './definition.js';
import {
  SANDBOX_LIMITS,
  SANDBOX_MESSAGES,
  parsePoint,
  parseSetLevel,
  parseToggle,
  type SandboxState,
} from './tools.js';

const DUMMY_TEAM = 'dummies';
const PLAYER_RESPAWN_SECONDS = 2;
const DUMMY_RESPAWN_SECONDS = 2;

/**
 * No rounds, no hazards: a playground for trying abilities. Everyone starts with the Lava
 * Arena starting spells at the lobby's spell level, and the sandbox panel lets each player
 * add, level up, level down and remove any spell, turn cooldowns off for themselves, and
 * place or remove practice dummies. Players and dummies respawn until the host ends it.
 */
export class SandboxMatch implements MatchController {
  readonly world: World;
  private readonly roster: PlayerInfo[];
  private readonly units: Map<PlayerId, Unit>;
  private readonly dummies: Unit[] = [];
  private readonly diedAt = new Map<Unit, number>();
  private readonly home = new Map<Unit, Vec2>();
  private readonly freeSpells = new Set<PlayerId>();

  constructor(ctx: MatchContext, settings: SandboxSettings) {
    const teams = new Teams(ctx.teams, ctx.friendlyFire);
    teams.add({ id: DUMMY_TEAM, name: 'Dummies', color: 0x78716c });
    this.world = new World({
      map: SANDBOX_MAP,
      teams,
      abilities: LAVA_SPELLS,
      config: { seed: ctx.seed },
    });
    this.roster = [...ctx.players];
    this.units = spawnPlayerUnits(this.world, ctx, () => ({
      moveSpeed: 240,
      renderKey: 'wizard',
    }));
    for (const u of this.units.values()) {
      this.home.set(u, { ...u.pos });
      STARTING_LOADOUT.forEach((id, slot) => {
        const spell = LAVA_SPELLS.get(id);
        const level = Math.min(settings.spellLevel, spell?.levels.length ?? 1);
        this.world.abilities.grant(u, slot, id, level);
      });
    }

    // Dummies start in a loose circle around the middle.
    const spots = computeSpawnPoints(
      { type: 'ring', center: { x: 800, y: 550 }, radius: 180, groupSpacing: 60, angleOffset: 0 },
      Array<number>(settings.dummies).fill(1),
    );
    for (const [spot] of spots) if (spot) this.placeDummy(spot);

    // Free spells: refund the cooldown right after each cast.
    this.world.events.on('cast', (e) => {
      const caster = this.world.getUnit(e.casterId);
      if (caster?.playerId && this.freeSpells.has(caster.playerId)) {
        this.world.abilities.resetCooldowns(caster);
      }
    });
  }

  players(): PlayerInfo[] {
    return [...this.roster];
  }

  onPlayerLeave(playerId: PlayerId): void {
    const unit = this.units.get(playerId);
    if (unit) this.world.remove(unit.id);
    this.units.delete(playerId);
    this.freeSpells.delete(playerId);
    const i = this.roster.findIndex((p) => p.id === playerId);
    if (i >= 0) this.roster.splice(i, 1);
  }

  controlledUnit(playerId: PlayerId): Unit | undefined {
    return this.units.get(playerId);
  }

  onModeMessage(playerId: PlayerId, name: string, payload: unknown): void {
    const unit = this.units.get(playerId);
    switch (name) {
      case SANDBOX_MESSAGES.setLevel: {
        const msg = parseSetLevel(payload);
        if (msg && unit) this.setLevel(unit, msg.ability, msg.level);
        return;
      }
      case SANDBOX_MESSAGES.freeSpells: {
        const msg = parseToggle(payload);
        if (!msg) return;
        if (msg.on) this.freeSpells.add(playerId);
        else this.freeSpells.delete(playerId);
        if (msg.on && unit) this.world.abilities.resetCooldowns(unit);
        return;
      }
      case SANDBOX_MESSAGES.placeDummy: {
        const p = parsePoint(payload);
        if (p) this.placeDummy(p);
        return;
      }
      case SANDBOX_MESSAGES.removeDummy: {
        const p = parsePoint(payload);
        if (p) this.removeDummyAt(p);
        return;
      }
      case SANDBOX_MESSAGES.clearDummies:
        for (const d of [...this.dummies]) this.removeDummy(d);
        return;
    }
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

  serializeForPlayer(playerId: PlayerId): SandboxState {
    const unit = this.units.get(playerId);
    const since = unit ? this.diedAt.get(unit) : undefined;
    return {
      respawnIn:
        since === undefined
          ? null
          : Math.max(0, PLAYER_RESPAWN_SECONDS - (this.world.time - since)),
      freeSpells: this.freeSpells.has(playerId),
      dummies: this.dummies.length,
    };
  }

  result(): MatchResult | null {
    return this.roster.length === 0 ? { reason: 'abandoned', winnerTeamIds: [] } : null;
  }

  // ---- tools ---------------------------------------------------------------------------------

  /** Set a spell's level; 0 removes it. A new spell goes into the first free slot. */
  private setLevel(unit: Unit, abilityId: string, level: number): void {
    const spell = LAVA_SPELLS.get(abilityId);
    if (!spell || level < 0 || level > spell.levels.length) return;
    const slot = unit.abilities.findIndex((s) => s?.abilityId === abilityId);
    const abilities = this.world.abilities;
    if (level === 0) {
      if (slot >= 0) abilities.revoke(unit, slot);
    } else if (slot >= 0) {
      abilities.setLevel(unit, slot, level);
    } else {
      let free = unit.abilities.findIndex((s) => !s);
      if (free < 0) free = unit.abilities.length;
      if (free < SANDBOX_LIMITS.maxSlots) abilities.grant(unit, free, abilityId, level);
    }
  }

  private placeDummy(point: Vec2): void {
    if (this.dummies.length >= SANDBOX_LIMITS.maxDummies) return;
    const { width, height } = this.world.map.size;
    const pos = {
      x: Math.min(Math.max(point.x, 20), width - 20),
      y: Math.min(Math.max(point.y, 20), height - 20),
    };
    const dummy = this.world.spawnUnit({ pos, teamId: DUMMY_TEAM, renderKey: 'dummy' });
    this.dummies.push(dummy);
    this.home.set(dummy, pos);
  }

  /** Remove the dummy closest to a point, if the point is on (or right next to) it. */
  private removeDummyAt(point: Vec2): void {
    let best: Unit | null = null;
    let bestGap: number = SANDBOX_LIMITS.removeReach;
    for (const d of this.dummies) {
      // Dead dummies count at their home spot (that's where they'll come back).
      const at = d.alive ? d.pos : (this.home.get(d) ?? d.pos);
      const gap = distance(at, point) - d.radius;
      if (gap <= bestGap) [best, bestGap] = [d, gap];
    }
    if (best) this.removeDummy(best);
  }

  private removeDummy(dummy: Unit): void {
    this.world.remove(dummy.id);
    this.dummies.splice(this.dummies.indexOf(dummy), 1);
    this.home.delete(dummy);
    this.diedAt.delete(dummy);
  }
}
