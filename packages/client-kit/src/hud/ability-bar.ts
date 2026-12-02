import { statsAt, type AbilitySlotSnapshot } from '@gandaland/engine';
import { attachTooltip, type TooltipContent } from './tooltip.js';

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/** What the bar needs to know about an ability or item definition. */
export interface SlotDefinition {
  readonly name: string;
  readonly description: string;
  readonly icon: string;
  readonly color: number;
  readonly levels: readonly unknown[];
  /** Items only: passive items have none (nothing to press). */
  readonly targeting?: string;
  describe?(stats: never): string[];
}

/** Looks definitions up by id (an `AbilityRegistry` or `ItemRegistry` fits). */
export interface SlotCatalog {
  get(id: string): SlotDefinition | undefined;
}

/** One slot's state from a snapshot (ability or item; `ch` = charges left). */
export type SlotSnapshot = AbilitySlotSnapshot & { ch?: number };

/** Tooltip lines for a definition at a level. */
export function describeLevel(def: SlotDefinition, level: number): string[] {
  const describe = def.describe as ((stats: unknown) => string[]) | undefined;
  return describe?.(statsAt(def, level)) ?? [];
}

/**
 * Generic ability (or item) bar: hotkey, icon, cooldown sweep, level pips, charges and a
 * tooltip per slot. Clicking a slot behaves like pressing its key.
 */
export class AbilityBar {
  readonly el: HTMLDivElement;
  private readonly slots: HTMLDivElement[] = [];
  private shownIds: (string | null)[] = [];
  private readonly tips: (TooltipContent | null)[] = [];
  private readonly detach: (() => void)[] = [];

  /** `keys`: the label shown on each slot, e.g. "Q". */
  constructor(
    parent: HTMLElement,
    keys: readonly string[],
    private readonly registry: SlotCatalog | undefined,
    onActivate: (slot: number) => void,
    className = 'ability-bar',
  ) {
    this.el = document.createElement('div');
    this.el.className = className;
    keys.forEach((key, i) => {
      const slot = document.createElement('div');
      slot.className = 'ability empty';
      slot.innerHTML = `<span class="icon"></span><span class="cd"></span><span class="key"></span><span class="pips"></span><span class="charges"></span>`;
      (slot.querySelector('.key') as HTMLElement).textContent = key;
      slot.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onActivate(i);
      });
      this.tips.push(null);
      this.detach.push(attachTooltip(slot, () => this.tips[i] ?? null));
      this.slots.push(slot);
      this.el.appendChild(slot);
    });
    parent.appendChild(this.el);
  }

  /**
   * @param elapsed seconds since the snapshot these cooldowns came from (smooths the sweep)
   */
  update(
    abilities: readonly (SlotSnapshot | null)[],
    elapsed: number,
    selected: number | null,
  ): void {
    this.slots.forEach((el, i) => {
      const s = abilities[i] ?? null;
      const def = s ? this.registry?.get(s.id) : undefined;
      const key = s ? `${s.id}:${s.level}:${s.ch ?? ''}` : null;
      if (this.shownIds[i] !== key) {
        this.shownIds[i] = key;
        this.renderStatic(el, s, def);
        const passive = def !== undefined && def.targeting === undefined;
        this.tips[i] =
          s && def
            ? {
                title: def.levels.length > 1 ? `${def.name} · level ${s.level}` : def.name,
                subtitle: def.description,
                lines: [
                  ...describeLevel(def, s.level),
                  ...(s.ch !== undefined ? [`${s.ch} left`] : []),
                  ...(passive ? ['Passive'] : []),
                ],
              }
            : null;
      }
      el.classList.toggle('selected', selected === i);
      const cdEl = el.querySelector('.cd') as HTMLElement;
      if (!s) {
        cdEl.style.background = '';
        cdEl.textContent = '';
        return;
      }
      const left = Math.max(0, s.cd - elapsed);
      const frac = s.cdMax > 0 ? left / s.cdMax : 0;
      el.classList.toggle('cooling', left > 0);
      cdEl.style.background =
        left > 0 ? `conic-gradient(rgba(0,0,0,0.7) ${frac * 360}deg, transparent 0)` : '';
      cdEl.textContent = left > 0 ? (left >= 1 ? String(Math.ceil(left)) : left.toFixed(1)) : '';
    });
  }

  /** A quick shake on a slot that was pressed while it can't be used (on cooldown). */
  deny(slot: number): void {
    const el = this.slots[slot];
    if (!el) return;
    el.classList.remove('denied');
    void el.offsetWidth; // restart the animation on repeated presses
    el.classList.add('denied');
  }

  /** Relabel the slots after the player rebinds their keys. */
  setKeys(keys: readonly string[]): void {
    this.slots.forEach((slot, i) => {
      const label = slot.querySelector('.key') as HTMLElement;
      label.textContent = keys[i] ?? '';
    });
  }

  destroy(): void {
    for (const fn of this.detach) fn();
    this.el.remove();
  }

  private renderStatic(
    el: HTMLDivElement,
    s: SlotSnapshot | null,
    def: SlotDefinition | undefined,
  ): void {
    el.classList.toggle('empty', !s);
    el.classList.toggle('passive', !!def && def.targeting === undefined);
    const icon = el.querySelector('.icon') as HTMLElement;
    const pips = el.querySelector('.pips') as HTMLElement;
    const charges = el.querySelector('.charges') as HTMLElement;
    icon.textContent = def?.icon ?? (s ? '?' : '');
    el.style.borderColor = def ? css(def.color) : '';
    pips.textContent = s && def && def.levels.length > 1 ? '•'.repeat(s.level) : '';
    charges.textContent = s?.ch !== undefined ? String(s.ch) : '';
  }
}
