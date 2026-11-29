import type { ClientModeContext } from '@gandaland/client-kit';
import {
  loadoutFromSnapshot,
  shopOffer,
  statsAt,
  type AbilityDefinition,
  type Loadout,
  type ShopOffer,
} from '@gandaland/engine';
import { SHOP_MESSAGES, type ShopBuyPayload, type ShopReadyPayload } from '../shop.js';
import { LAVA_SPELLS } from '../spells/index.js';
import type { LavaModeState, LavaWalletState } from '../state.js';
import { css, el, goldAmount } from './dom.js';

/** How long to wait for the server to confirm a purchase before re-enabling the buttons. */
const PENDING_MS = 800;

/**
 * The between-rounds shop: gold, what the last round paid, a card per spell (buy or upgrade,
 * with what the next level changes) and a Ready button. Prices and availability come from the
 * engine's `shopOffer`, the same function the server validates purchases with.
 */
export class ShopPanel {
  readonly root = el('div', 'lava-shop');
  private readonly timer = el('span', 'shop-timer');
  private readonly body = el('div', 'shop-body');
  private shownKey = '';
  private pending = false;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly ctx: ClientModeContext) {
    const head = el('div', 'shop-head');
    head.append(el('h2', '', 'Shop'), this.timer);
    this.root.append(head, this.body);
    this.root.hidden = true;
  }

  /** Call every frame. `timeLeft` is the phase timer, already advanced locally. */
  update(state: LavaModeState, timeLeft: number | null): void {
    const you = state.you;
    this.root.hidden = state.phase !== 'shop' || !you;
    if (this.root.hidden || !you) return;

    const secs = Math.max(0, Math.ceil(timeLeft ?? 0));
    this.timer.textContent = `Round ${state.round + 1} starts in ${secs}s`;

    const loadout = loadoutFromSnapshot(this.ctx.abilities());
    const key = JSON.stringify([you, loadout, state.shopReady, state.maxSpells]);
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.setPending(false);
    this.build(state, you, loadout);
  }

  destroy(): void {
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.root.remove();
  }

  private build(state: LavaModeState, you: LavaWalletState, loadout: Loadout): void {
    this.body.replaceChildren();

    const wallet = el('div', 'shop-wallet');
    wallet.append(goldAmount(you.gold, 'gold big'));
    if (you.income) {
      const income = el('div', 'shop-income');
      income.append(el('b', '', `Round ${you.income.round}: +${you.income.total}`));
      for (const part of you.income.parts) {
        income.append(el('span', '', `${part.label} +${part.amount}`));
      }
      wallet.append(income);
    }
    this.body.append(wallet);

    const items = el('div', 'shop-items');
    for (const def of LAVA_SPELLS.list()) {
      items.append(this.card(def, shopOffer(def, loadout, you.gold, state.maxSpells), loadout));
    }
    this.body.append(items);

    const foot = el('div', 'shop-foot');
    const total = this.ctx.players().length;
    foot.append(el('span', 'muted', `${state.shopReady.length} of ${total} ready`));
    const ready = el('button', you.ready ? 'ready' : 'primary', you.ready ? 'Ready ✓' : 'Ready');
    ready.title = you.ready
      ? 'Waiting for the others. Click to keep shopping.'
      : 'Done shopping. The round starts early once everyone is ready.';
    ready.addEventListener('click', () => {
      const payload: ShopReadyPayload = { ready: !you.ready };
      this.ctx.sendModeMessage(SHOP_MESSAGES.ready, payload);
    });
    foot.append(ready);
    this.body.append(foot);
  }

  private card(def: AbilityDefinition, offer: ShopOffer, loadout: Loadout): HTMLElement {
    const owned = offer.kind === 'upgrade' || offer.kind === 'maxed' ? offer.slot : -1;
    const level = loadout[owned]?.level ?? 0;
    const card = el('div', `shop-item ${owned >= 0 ? 'owned' : 'new'}`);
    card.style.setProperty('--accent', css(def.color));

    const head = el('div', 'item-head');
    head.append(el('span', 'item-icon', def.icon), el('b', 'item-name', def.name));
    if (owned >= 0) {
      const tag = el('span', 'item-tag');
      tag.append(
        el('kbd', '', this.ctx.abilityKeys()[owned] ?? '?'),
        ` Lv ${level}/${def.levels.length}`,
      );
      head.append(tag);
    } else {
      head.append(el('span', 'item-tag new', 'New'));
    }
    card.append(head, el('p', 'item-desc', def.description));

    // Stats: what you'd get, with upgrade changes highlighted.
    const now = describe(def, Math.max(1, level));
    const next = offer.kind === 'upgrade' ? describe(def, offer.toLevel) : now;
    const stats = el('ul', 'item-stats');
    now.forEach((line, i) => stats.append(statLine(line, next[i] ?? line)));
    card.append(stats);

    const button = el('button', 'item-buy');
    if (offer.kind === 'buy' || offer.kind === 'upgrade') {
      button.append(offer.kind === 'buy' ? 'Buy ' : `Upgrade to Lv ${offer.toLevel} `);
      button.append(goldAmount(offer.cost, 'price'));
      button.disabled = !offer.affordable;
      if (!offer.affordable) button.title = 'Not enough gold';
      button.addEventListener('click', () => {
        if (this.pending) return;
        const payload: ShopBuyPayload = { ability: def.id, toLevel: offer.toLevel };
        this.ctx.sendModeMessage(SHOP_MESSAGES.buy, payload);
        this.setPending(true);
      });
    } else {
      button.textContent = offer.kind === 'maxed' ? 'Max level' : 'No free slot';
      button.disabled = true;
    }
    card.append(button);
    return card;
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

function describe(def: AbilityDefinition, level: number): string[] {
  return def.describe?.(statsAt(def, level)) ?? [];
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
