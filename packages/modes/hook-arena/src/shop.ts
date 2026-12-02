import { itemOffer, type Inventory, type ItemDefinition, type ItemOffer } from '@gandaland/engine';
import {
  HOOK_ARENA_CONFIG,
  HOOK_TRACKS,
  maxTrackLevel,
  type HookArenaConfig,
  type HookTrack,
} from './config.js';

/**
 * The shop's client → server messages (inside the core `modeMessage` envelope), shared by
 * the match (server) and the HUD (client), and the pricing both sides compute the same way.
 * The shop is open the whole match, wherever you are, even while dead.
 */
export const SHOP_MESSAGES = {
  upgrade: 'shop.upgrade',
  item: 'shop.item',
  sell: 'shop.sell',
} as const;

/** Upgrade a hook track. `toLevel` is the level you expect, so a doubled click can't buy twice. */
export interface ShopUpgradePayload {
  track: HookTrack;
  toLevel: number;
}

/**
 * Buy, upgrade or restock an item. `kind` and `to` (the level, or the charges, you expect to
 * end up with) must match the shop's current offer.
 */
export interface ShopItemPayload {
  item: string;
  kind: 'buy' | 'upgrade' | 'restock';
  to: number;
}

export interface ShopSellPayload {
  slot: number;
}

const record = (p: unknown): Record<string, unknown> | null =>
  typeof p === 'object' && p !== null && !Array.isArray(p) ? (p as Record<string, unknown>) : null;
const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

export function parseShopUpgrade(payload: unknown): ShopUpgradePayload | null {
  const p = record(payload);
  if (!p || !HOOK_TRACKS.includes(p.track as HookTrack) || !isInt(p.toLevel)) return null;
  return { track: p.track as HookTrack, toLevel: p.toLevel };
}

export function parseShopItem(payload: unknown): ShopItemPayload | null {
  const p = record(payload);
  if (!p || typeof p.item !== 'string' || p.item.length > 64 || !isInt(p.to)) return null;
  if (p.kind !== 'buy' && p.kind !== 'upgrade' && p.kind !== 'restock') return null;
  return { item: p.item, kind: p.kind, to: p.to };
}

export function parseShopSell(payload: unknown): ShopSellPayload | null {
  const p = record(payload);
  return p && isInt(p.slot) && p.slot >= 0 && p.slot < 16 ? { slot: p.slot } : null;
}

/** What upgrading a hook track would cost (null at max level). */
export function upgradeOffer(
  track: HookTrack,
  level: number,
  gold: number,
  config: HookArenaConfig = HOOK_ARENA_CONFIG,
): { toLevel: number; cost: number; affordable: boolean } | null {
  if (level >= maxTrackLevel(config)) return null;
  const cost = config.hook.upgradeCosts[level - 1] ?? 0;
  return { toLevel: level + 1, cost, affordable: gold >= cost };
}

/** An item offer and the payload that accepts it (null if there's nothing to buy). */
export function itemPurchase(
  def: ItemDefinition,
  inventory: Inventory,
  gold: number,
  maxItems: number,
): { offer: ItemOffer; payload: ShopItemPayload | null } {
  const offer = itemOffer(def, inventory, gold, maxItems);
  const payload: ShopItemPayload | null =
    offer.kind === 'buy' || offer.kind === 'upgrade'
      ? { item: def.id, kind: offer.kind, to: offer.toLevel }
      : offer.kind === 'restock'
        ? { item: def.id, kind: 'restock', to: offer.charges }
        : null;
  return { offer, payload };
}

/** What a carried item cost in total (its level's upgrades, or each pack of charges). */
export function itemValue(def: ItemDefinition, level: number, charges: number | null): number {
  if (def.charges && charges !== null) {
    return def.cost * Math.ceil(charges / def.charges.perPurchase);
  }
  return def.cost + def.upgradeCosts.slice(0, level - 1).reduce((a, b) => a + b, 0);
}

/** Gold back for selling a carried item. */
export function sellPrice(
  def: ItemDefinition,
  level: number,
  charges: number | null,
  config: HookArenaConfig = HOOK_ARENA_CONFIG,
): number {
  return Math.floor(itemValue(def, level, charges) * config.economy.sellRefund);
}
