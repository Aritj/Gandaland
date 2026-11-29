import type { TeamId } from '../core/ids.js';

export type FriendlyFireEffect = 'collide' | 'damage' | 'knockback';

/** What hostile effects from allies still apply. Enemies are always affected. */
export interface FriendlyFirePolicy {
  /** Ally projectiles/abilities physically hit (and are consumed by) allies. */
  collide: boolean;
  damage: boolean;
  knockback: boolean;
}

export const FRIENDLY_FIRE = {
  off: { collide: false, damage: false, knockback: false },
  knockbackOnly: { collide: true, damage: false, knockback: true },
  full: { collide: true, damage: true, knockback: true },
} as const satisfies Record<string, FriendlyFirePolicy>;

export interface TeamDef {
  id: TeamId;
  name: string;
  /** 0xRRGGBB */
  color: number;
}

/**
 * Alliance rules. A `null` team is neutral: allied with nobody, hostile to everybody.
 * Ability code must go through these checks and never assume FFA.
 */
export class Teams {
  private readonly defs = new Map<TeamId, TeamDef>();

  constructor(
    teams: readonly TeamDef[] = [],
    public friendlyFire: FriendlyFirePolicy = { ...FRIENDLY_FIRE.knockbackOnly },
  ) {
    for (const t of teams) this.defs.set(t.id, t);
  }

  add(team: TeamDef): void {
    this.defs.set(team.id, team);
  }

  remove(id: TeamId): void {
    this.defs.delete(id);
  }

  get(id: TeamId): TeamDef | undefined {
    return this.defs.get(id);
  }

  list(): TeamDef[] {
    return [...this.defs.values()];
  }

  isAlly(a: TeamId | null, b: TeamId | null): boolean {
    return a !== null && a === b;
  }

  isEnemy(a: TeamId | null, b: TeamId | null): boolean {
    return !this.isAlly(a, b);
  }

  /** Whether an effect from `source`'s team may apply to `target`'s team. */
  canAffect(source: TeamId | null, target: TeamId | null, effect: FriendlyFireEffect): boolean {
    return this.isEnemy(source, target) || this.friendlyFire[effect];
  }
}
