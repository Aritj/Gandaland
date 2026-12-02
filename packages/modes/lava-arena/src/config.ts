/**
 * Every Lava Arena balance number lives here (spell stats live in each spell's file, per
 * level). Lobby settings override parts of it via `configForSettings`.
 */
export interface LavaArenaConfig {
  wizard: {
    maxHp: number;
    moveSpeed: number;
    radius: number;
    mass: number;
    /** Vision radius under fog of war. */
    sight: number;
  };
  /** Each team sees only what's near its own wizards (a lobby toggle). */
  fogOfWar: boolean;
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
    /** How far past the map's edges a wizard can be thrown (into more lava). */
    outOfBounds: number;
  };
  killCreditWindowSeconds: number;
  /** Breakable boulders (random maps place them; map files can too, with `hp`). */
  boulders: {
    hp: number;
    /** Spells deal this many times their normal damage to boulders. */
    spellDamageMultiplier: number;
  };
  rounds: {
    count: number;
    countdownSeconds: number;
    /** A round that runs this long ends in a draw among the survivors. */
    timeLimitSeconds: number;
    roundEndSeconds: number;
    /** Shopping time between rounds (ends early once everyone is ready). */
    shopSeconds: number;
    matchEndSeconds: number;
  };
  /**
   * Points per round: each team outlasted is worth `perTeamOutlasted`, the sole survivor gets
   * `winBonus` on top, and every kill is worth `kill`.
   */
  scoring: { perTeamOutlasted: number; winBonus: number; kill: number };
  /**
   * Gold, paid to every player after each round: `roundIncome` for everyone, plus
   * `perTeamOutlasted` for each team that went out before yours, `winBonus` for the last one
   * standing, and `perKill` for each of your kills. Spell prices are in each spell's file.
   */
  economy: {
    startingGold: number;
    roundIncome: number;
    perTeamOutlasted: number;
    winBonus: number;
    perKill: number;
    /** Spell slots (hotkeys Q W E R D F). */
    maxSpells: number;
  };
}

export const LAVA_ARENA_CONFIG: LavaArenaConfig = {
  wizard: { maxHp: 100, moveSpeed: 230, radius: 20, mass: 1, sight: 500 },
  fogOfWar: false,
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
    outOfBounds: 4000,
  },
  killCreditWindowSeconds: 6,
  boulders: { hp: 200, spellDamageMultiplier: 4 },
  rounds: {
    count: 10,
    countdownSeconds: 3,
    timeLimitSeconds: 180,
    roundEndSeconds: 4,
    shopSeconds: 20,
    matchEndSeconds: 10,
  },
  scoring: { perTeamOutlasted: 1, winBonus: 1, kill: 1 },
  economy: {
    startingGold: 0,
    roundIncome: 10,
    perTeamOutlasted: 2,
    winBonus: 3,
    perKill: 4,
    maxSpells: 6,
  },
};
