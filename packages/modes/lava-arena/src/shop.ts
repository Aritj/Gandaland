/**
 * The between-rounds shop's client → server messages (inside the core `modeMessage`
 * envelope), shared by the match (server) and the HUD (client). Prices and what a purchase
 * does come from the engine's `shopOffer`, so both sides agree on them.
 */

export const SHOP_MESSAGES = { buy: 'shop.buy', ready: 'shop.ready' } as const;

/**
 * Buy a spell, or upgrade it if you own it. `toLevel` is the level you expect to end up at:
 * a stale or doubled click then can't buy twice.
 */
export interface ShopBuyPayload {
  ability: string;
  toLevel: number;
}

export interface ShopReadyPayload {
  ready: boolean;
}

const record = (p: unknown): Record<string, unknown> | null =>
  typeof p === 'object' && p !== null && !Array.isArray(p) ? (p as Record<string, unknown>) : null;

export function parseShopBuy(payload: unknown): ShopBuyPayload | null {
  const p = record(payload);
  if (!p) return null;
  const { ability, toLevel } = p;
  if (typeof ability !== 'string' || ability.length > 64) return null;
  if (typeof toLevel !== 'number' || !Number.isInteger(toLevel)) return null;
  return { ability, toLevel };
}

export function parseShopReady(payload: unknown): ShopReadyPayload | null {
  const p = record(payload);
  return p && typeof p.ready === 'boolean' ? { ready: p.ready } : null;
}
