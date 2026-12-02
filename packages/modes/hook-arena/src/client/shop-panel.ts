import type { ClientModeContext } from '@gandaland/client-kit';
import {
  inventoryFromSnapshot,
  statsAt,
  type Inventory,
  type ItemDefinition,
  type ItemOffer,
} from '@gandaland/engine';
import {
  HOOK_ARENA_CONFIG,
  HOOK_TRACKS,
  maxTrackLevel,
  trackValue,
  type HookTrack,
} from '../config.js';
import { HOOK_ITEMS } from '../items/index.js';
import {
  SHOP_MESSAGES,
  itemPurchase,
  sellPrice,
  upgradeOffer,
  type ShopItemPayload,
  type ShopSellPayload,
  type ShopUpgradePayload,
} from '../shop.js';
import type { HookModeState, HookWalletState } from '../state.js';
import { css, el, goldAmount } from './dom.js';

/** How long to wait for the server to confirm a purchase before re-enabling the buttons. */
const PENDING_MS = 800;

const TRACKS: Record<HookTrack, { name: string; icon: string; unit: string; help: string }> = {
  speed: { name: 'Speed', icon: '💨', unit: '', help: 'How fast the hook flies (and comes back).' },
  size: { name: 'Size', icon: '⭕', unit: '', help: 'How big the hook is: easier to land.' },
  range: {
    name: 'Range',
    icon: '📏',
    unit: '',
    help: 'How far the chain reaches, bounces included.',
  },
  damage: { name: 'Damage', icon: '💥', unit: '', help: 'Damage when it catches an enemy.' },
};

/**
 * The shop, open the whole match (B or the Shop button): hook upgrades and items. Prices come
 * from the same functions the server validates purchases with (`upgradeOffer`, `itemOffer`).
 */
export class ShopPanel {
  readonly root = el('div', 'hook-shop');
  private readonly gold = el('span');
  private readonly body = el('div', 'shop-body');
  private open = false;
  private shownKey = '';
  private pending = false;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly ctx: ClientModeContext) {
    const head = el('div', 'shop-head');
    const close = el('button', 'hook-close', '×');
    close.title = 'Close (B)';
    close.addEventListener('click', () => this.toggle(false));
    head.append(el('h2', '', 'Shop'), this.gold, el('span', 'muted', 'B to close'), close);
    this.root.append(head, this.body);
    this.root.hidden = true;
  }

  get isOpen(): boolean {
    return this.open;
  }

  toggle(open = !this.open): void {
    this.open = open;
    this.shownKey = '';
  }

  /** Call every frame. */
  update(state: HookModeState): void {
    const you = state.you;
    const usable = !!you && (state.phase === 'countdown' || state.phase === 'play');
    this.root.hidden = !this.open || !usable;
    if (this.root.hidden || !you) return;
    const inventory = inventoryFromSnapshot(this.ctx.items());
    const key = JSON.stringify([you.gold, you.upgrades, inventory, this.ctx.itemKeys()]);
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.setPending(false);
    this.gold.replaceChildren(goldAmount(you.gold, 'gold big'));
    this.build(state, you, inventory);
  }

  destroy(): void {
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.root.remove();
  }

  private build(state: HookModeState, you: HookWalletState, inventory: Inventory): void {
    const hook = el('div', 'hook-tracks');
    for (const track of HOOK_TRACKS) hook.append(this.trackRow(track, you));
    const items = el('div', 'shop-items');
    for (const def of HOOK_ITEMS.list()) {
      const { offer, payload } = itemPurchase(def, inventory, you.gold, state.maxItems);
      items.append(this.itemCard(def, offer, payload, inventory));
    }
    this.body.replaceChildren(
      el('h3', '', 'Hook upgrades'),
      hook,
      el('h3', '', `Items (${inventory.filter(Boolean).length}/${state.maxItems})`),
      items,
    );
  }

  private trackRow(track: HookTrack, you: HookWalletState): HTMLElement {
    const info = TRACKS[track];
    const level = you.upgrades[track];
    const max = maxTrackLevel(HOOK_ARENA_CONFIG);
    const row = el('div', 'hook-track');
    row.title = info.help;
    const name = el('span', 'track-name');
    name.append(el('span', 'item-icon', info.icon), ` ${info.name}`);
    const pips = el('span', 'pips');
    for (let i = 1; i <= max; i++) pips.append(el('span', i <= level ? 'pip on' : 'pip'));
    const value = el('span', 'track-value', String(trackValue(HOOK_ARENA_CONFIG, track, level)));
    const offer = upgradeOffer(track, level, you.gold);
    if (offer)
      value.append(
        ' → ',
        el('b', 'up', String(trackValue(HOOK_ARENA_CONFIG, track, offer.toLevel))),
      );
    const button = el('button', 'item-buy');
    if (offer) {
      button.append(goldAmount(offer.cost, 'price'));
      button.disabled = !offer.affordable;
      if (!offer.affordable) button.title = 'Not enough gold';
      button.addEventListener('click', () => {
        const payload: ShopUpgradePayload = { track, toLevel: offer.toLevel };
        this.send(SHOP_MESSAGES.upgrade, payload);
      });
    } else {
      button.textContent = 'Max';
      button.disabled = true;
    }
    row.append(name, pips, value, button);
    return row;
  }

  private itemCard(
    def: ItemDefinition,
    offer: ItemOffer,
    payload: ShopItemPayload | null,
    inventory: Inventory,
  ): HTMLElement {
    const slot = offer.kind === 'buy' || offer.kind === 'no-slot' ? -1 : offer.slot;
    const owned = slot >= 0 ? inventory[slot] : undefined;
    const card = el('div', `shop-item ${owned ? 'owned' : 'new'}`);
    card.style.setProperty('--accent', css(def.color));

    const head = el('div', 'item-head');
    head.append(el('span', 'item-icon', def.icon), el('b', 'item-name', def.name));
    const tag = el('span', owned ? 'item-tag' : 'item-tag new');
    if (owned) {
      tag.append(el('kbd', '', this.ctx.itemKeys()[slot] ?? '?'));
      tag.append(
        owned.charges !== null ? ` ×${owned.charges}` : ` Lv ${owned.level}/${def.levels.length}`,
      );
    } else {
      tag.textContent =
        def.targeting === undefined ? 'Passive' : def.charges ? 'Consumable' : 'Active';
    }
    head.append(tag);
    card.append(head, el('p', 'item-desc', def.description));

    const level = owned?.level ?? 1;
    const now = def.describe?.(statsAt(def, level)) ?? [];
    const next =
      offer.kind === 'upgrade' ? (def.describe?.(statsAt(def, offer.toLevel)) ?? []) : now;
    const stats = el('ul', 'item-stats');
    now.forEach((line, i) => stats.append(statLine(line, next[i] ?? line)));
    card.append(stats);

    const buttons = el('div', 'item-buttons');
    const buy = el('button', 'item-buy');
    if (offer.kind === 'buy' || offer.kind === 'upgrade' || offer.kind === 'restock') {
      buy.append(
        offer.kind === 'buy' ? 'Buy ' : offer.kind === 'upgrade' ? `Lv ${offer.toLevel} ` : 'More ',
      );
      buy.append(goldAmount(offer.cost, 'price'));
      buy.disabled = !offer.affordable;
      if (!offer.affordable) buy.title = 'Not enough gold';
      buy.addEventListener('click', () => {
        if (payload) this.send(SHOP_MESSAGES.item, payload);
      });
    } else {
      buy.textContent =
        offer.kind === 'maxed' ? (def.charges ? 'Full' : 'Max level') : 'No free slot';
      buy.disabled = true;
    }
    buttons.append(buy);
    if (owned) {
      const sell = el('button', 'item-sell', 'Sell ');
      sell.append(goldAmount(sellPrice(def, owned.level, owned.charges), 'price'));
      sell.addEventListener('click', () => {
        const msg: ShopSellPayload = { slot };
        this.send(SHOP_MESSAGES.sell, msg);
      });
      buttons.append(sell);
    }
    card.append(buttons);
    return card;
  }

  private send(name: string, payload: unknown): void {
    if (this.pending) return;
    this.ctx.sendModeMessage(name, payload);
    this.setPending(true);
  }

  /** Between a click and the server's answer, ignore further clicks. */
  private setPending(on: boolean): void {
    this.pending = on;
    this.root.classList.toggle('pending', on);
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = on
      ? setTimeout(() => {
          this.shownKey = ''; // rejected (or lost): rebuild from the latest state
          this.setPending(false);
        }, PENDING_MS)
      : null;
  }
}

/** "Range 500" vs "Range 580" → "Range 500 → 580" with the new value highlighted. */
function statLine(now: string, next: string): HTMLLIElement {
  const li = el('li');
  if (now === next) {
    li.textContent = now;
    return li;
  }
  const cut = now.lastIndexOf(' ');
  const label = now.slice(0, cut);
  if (cut > 0 && next.startsWith(`${label} `)) {
    li.append(`${now} → `, el('b', 'up', next.slice(cut + 1)));
  } else {
    li.append(el('b', 'up', next));
  }
  return li;
}
