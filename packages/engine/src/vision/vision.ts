import { MOD, isUnit, type Entity } from '../core/entity.js';
import type { TeamId } from '../core/ids.js';
import type { World } from '../core/world.js';
import type { Vec2 } from '../math/vec2.js';

/** A circle a team can see into. */
export interface VisionCircle {
  x: number;
  y: number;
  r: number;
}

/**
 * Who can see what. Allies always see each other; enemies hidden by a status (invisibility)
 * or a hidden zone (a ward) are never seen. With fog of war (`WorldConfig.fogOfWar`), enemies,
 * their projectiles and their zones are seen only inside the viewing team's vision: circles
 * around its living units (`unit.sight`, plus the `sight` modifier) and its zones with `sight`
 * (wards, flares). Obstacles and terrain are always seen.
 *
 * Snapshots, unit targeting and bots all ask `canSee`, so nothing a team can't see reaches
 * its clients or can be clicked.
 */
export class VisionSystem {
  private cache: { tick: number; byTeam: Map<string, VisionCircle[]> } | null = null;

  constructor(private readonly world: World) {}

  /** Fog of war on? Without it, only hidden things are hidden. */
  get fogOfWar(): boolean {
    return this.world.config.fogOfWar;
  }

  /** A unit's vision radius with bonuses. */
  sightOf(unit: Entity): number {
    return isUnit(unit) ? Math.max(0, unit.sight + this.world.mod(unit, MOD.sight)) : 0;
  }

  /** A team's vision circles (its living units and its zones with sight), cached per tick. */
  sources(teamId: TeamId | null): readonly VisionCircle[] {
    if (teamId === null) return [];
    if (this.cache?.tick !== this.world.tick) {
      this.cache = { tick: this.world.tick, byTeam: new Map() };
    }
    let list = this.cache.byTeam.get(teamId);
    if (!list) {
      list = [];
      for (const e of this.world.entities.values()) {
        if (!this.world.teams.isAlly(teamId, e.teamId)) continue;
        if (e.kind === 'unit' && e.alive) {
          const r = this.sightOf(e);
          if (r > 0) list.push({ x: e.pos.x, y: e.pos.y, r });
        } else if (e.kind === 'zone' && e.sight > 0) {
          list.push({ x: e.pos.x, y: e.pos.y, r: e.sight });
        }
      }
      this.cache.byTeam.set(teamId, list);
    }
    return list;
  }

  /** Is a circle (a point, with `radius` 0) at least partly inside the team's vision? */
  inVision(teamId: TeamId | null, p: Vec2, radius = 0): boolean {
    for (const c of this.sources(teamId)) {
      const reach = c.r + radius;
      const dx = p.x - c.x;
      const dy = p.y - c.y;
      if (dx * dx + dy * dy <= reach * reach) return true;
    }
    return false;
  }

  /** May a team see this entity right now? */
  canSee(teamId: TeamId | null, e: Entity): boolean {
    if (e.kind === 'obstacle') return true;
    if (e.kind === 'link') {
      // A rope is seen only if both of its ends are.
      const a = this.world.get(e.a);
      const b = this.world.get(e.b);
      return !!a && !!b && this.canSee(teamId, a) && this.canSee(teamId, b);
    }
    if (this.world.teams.isAlly(teamId, e.teamId)) return true;
    if (e.kind === 'unit' && this.world.isHidden(e)) return false;
    if (e.kind === 'zone' && e.hidden) return false;
    if (!this.fogOfWar) return true;
    return this.inVision(teamId, e.pos, e.radius);
  }

  /** Drop the per-tick cache (after teleporting vision sources mid-tick, in tests). */
  invalidate(): void {
    this.cache = null;
  }
}
