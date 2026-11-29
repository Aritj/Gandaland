/**
 * Every Lava Arena balance number lives here. Lobby settings override parts of it
 * (wired up in later milestones); maps describe geometry, not balance.
 */
export interface LavaArenaConfig {
  wizard: { maxHp: number; moveSpeed: number; radius: number; mass: number };
  lava: {
    /** Terrain id in the map that counts as lava. */
    terrainId: string;
    /** Overrides whatever the map file says, so balance stays in one place. */
    damagePerSecond: number;
  };
  platform: {
    /** Region id of the shrinking platform; must be a circle. */
    regionId: string;
    shrinkIntervalSeconds: number;
    /** Fraction of the current radius removed per shrink. */
    shrinkFraction: number;
    minRadius: number;
  };
  physics: {
    friction: number;
    knockbackControlLoss: number;
    bounce: number;
    knockbackGrowth: { enabled: boolean; perDamage: number; max: number };
  };
  killCreditWindowSeconds: number;
}

export const LAVA_ARENA_CONFIG: LavaArenaConfig = {
  wizard: { maxHp: 100, moveSpeed: 230, radius: 20, mass: 1 },
  lava: { terrainId: 'lava', damagePerSecond: 14 },
  platform: {
    regionId: 'platform',
    shrinkIntervalSeconds: 20,
    shrinkFraction: 0.1,
    minRadius: 140,
  },
  physics: {
    friction: 3.2,
    knockbackControlLoss: 250,
    bounce: 0.5,
    knockbackGrowth: { enabled: false, perDamage: 0.012, max: 3 },
  },
  killCreditWindowSeconds: 6,
};
