import { MOD, defineItem, type BaseItemStats } from '@gandaland/engine';
import { HOOK_MOD } from '../mods.js';

const pct = (x: number): string => `${Math.round(x * 100)}%`;

/** Enemies you drag take damage for every step of the way. */
export const rendingBarbs = defineItem<BaseItemStats>({
  id: 'rending-barbs',
  name: 'Rending Barbs',
  description: 'Enemies your hook drags take damage for every step of the way back.',
  icon: '🩸',
  color: 0xdc2626,
  cost: 120,
  upgradeCosts: [80, 110],
  levels: [0.025, 0.04, 0.055].map((rend) => ({ mods: { [HOOK_MOD.rend]: rend } })),
  describe: (s) => [`${Math.round((s.mods?.[HOOK_MOD.rend] ?? 0) * 1000)} damage per 1000 dragged`],
});

/** Heal for part of your hook's damage. */
export const leechBarbs = defineItem<BaseItemStats>({
  id: 'leech-barbs',
  name: 'Leech Barbs',
  description: "Heal for part of the damage your hook's catch deals.",
  icon: '🧛',
  color: 0x9f1239,
  cost: 100,
  upgradeCosts: [70, 100],
  levels: [0.4, 0.6, 0.8].map((steal) => ({ mods: { [HOOK_MOD.lifesteal]: steal } })),
  describe: (s) => [`Heal ${pct(s.mods?.[HOOK_MOD.lifesteal] ?? 0)} of hook damage`],
});

/** Run faster, and your hook hits harder the faster you run. */
export const momentumBoots = defineItem<BaseItemStats>({
  id: 'momentum-boots',
  name: 'Momentum Boots',
  description: 'Run faster, and your hook hits harder the faster you are.',
  icon: '👢',
  color: 0x0ea5e9,
  cost: 110,
  upgradeCosts: [80, 110],
  levels: [
    { speed: 20, perSpeed: 0.04 },
    { speed: 35, perSpeed: 0.06 },
    { speed: 50, perSpeed: 0.08 },
  ].map(({ speed, perSpeed }) => ({
    mods: { [MOD.moveSpeed]: speed, [HOOK_MOD.speedDamage]: perSpeed },
  })),
  describe: (s) => [
    `+${s.mods?.[MOD.moveSpeed] ?? 0} move speed`,
    `+${Math.round((s.mods?.[HOOK_MOD.speedDamage] ?? 0) * 100)} damage per 100 move speed`,
  ],
});

/** Every bounce before a catch adds damage. */
export const ricochetGear = defineItem<BaseItemStats>({
  id: 'ricochet-gear',
  name: 'Ricochet Gear',
  description: 'Your hook deals extra damage for every bounce before it catches someone.',
  icon: '⚙️',
  color: 0x94a3b8,
  cost: 90,
  upgradeCosts: [70, 100],
  levels: [12, 20, 28].map((dmg) => ({ mods: { [HOOK_MOD.damagePerBounce]: dmg } })),
  describe: (s) => [`+${s.mods?.[HOOK_MOD.damagePerBounce] ?? 0} damage per bounce`],
});
