/**
 * Every Hook Arena balance number lives here (item stats live in each item's file, per
 * level). Lobby settings override parts of it via `configForSettings`.
 */

/** The hook's four upgrade tracks, bought in the shop. */
export const HOOK_TRACKS = ['speed', 'size', 'range', 'damage'] as const;
export type HookTrack = (typeof HOOK_TRACKS)[number];

export interface HookArenaConfig {
  brute: {
    maxHp: number;
    /** Hit points regained per second. */
    regen: number;
    moveSpeed: number;
    radius: number;
    mass: number;
    /** Vision radius under fog of war. */
    sight: number;
  };
  hook: {
    /** Seconds between hooks (it can't be thrown again while it's out, either). */
    cooldown: number;
    /** Each track's value per level (index 0 = level 1). */
    levels: Record<HookTrack, readonly number[]>;
    /** Price of level 2, 3, ... on every track. */
    upgradeCosts: readonly number[];
    /** The chain comes back this many times faster than it went out. */
    retractSpeedFactor: number;
    /** Two enemy hooks catching the same target this close together: a headshot. */
    headshotWindowSeconds: number;
  };
  river: {
    /** Region id of the river that splits the map; it must run from the top to the bottom. */
    regionId: string;
  };
  runes: {
    /** Seconds until the first rune. */
    firstAfterSeconds: number;
    everySeconds: number;
    /** How fast runes drift down (or up) the river. */
    speed: number;
    radius: number;
  };
  match: {
    countdownSeconds: number;
    respawnSeconds: number;
    killsToWin: number;
    matchEndSeconds: number;
  };
  economy: {
    startingGold: number;
    goldPerSecond: number;
    kill: number;
    assist: number;
    /** On top of the kill. */
    headshot: number;
    /** For catching an enemy with your hook. */
    hookHit: number;
    /** Item slots (hotkeys 1–6). */
    maxItems: number;
    /** Share of what an item cost you that selling it gives back. */
    sellRefund: number;
  };
  killCreditWindowSeconds: number;
}

export const HOOK_ARENA_CONFIG: HookArenaConfig = {
  brute: { maxHp: 100, regen: 1.25, moveSpeed: 280, radius: 22, mass: 1, sight: 700 },
  hook: {
    cooldown: 3,
    levels: {
      speed: [950, 1100, 1250, 1400, 1550],
      size: [14, 18, 22, 26, 30],
      range: [800, 925, 1050, 1175, 1300],
      damage: [25, 35, 45, 55, 65],
    },
    upgradeCosts: [40, 70, 110, 160],
    retractSpeedFactor: 1,
    headshotWindowSeconds: 0.25,
  },
  river: { regionId: 'river' },
  runes: { firstAfterSeconds: 12, everySeconds: 25, speed: 110, radius: 18 },
  match: { countdownSeconds: 3, respawnSeconds: 5, killsToWin: 15, matchEndSeconds: 10 },
  economy: {
    startingGold: 60,
    goldPerSecond: 1.5,
    kill: 50,
    assist: 20,
    headshot: 30,
    hookHit: 8,
    maxItems: 6,
    sellRefund: 0.5,
  },
  killCreditWindowSeconds: 6,
};

/** A track's value at a level (1-based, clamped). */
export function trackValue(config: HookArenaConfig, track: HookTrack, level: number): number {
  const table = config.hook.levels[track];
  return table[Math.min(Math.max(1, level), table.length) - 1] ?? 0;
}

/** Highest level on every track. */
export const maxTrackLevel = (config: HookArenaConfig): number =>
  config.hook.upgradeCosts.length + 1;
