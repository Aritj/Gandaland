import { statsAt, type AbilityRegistry, type AbilitySlotSnapshot } from '@gandaland/engine';
import { attachTooltip, type TooltipContent } from './tooltip.js';

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/**
 * Generic ability bar: hotkey, icon, cooldown sweep, level pips and a tooltip per slot.
 * Clicking a slot behaves like pressing its key.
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
    private readonly registry: AbilityRegistry | undefined,
    onActivate: (slot: number) => void,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'ability-bar';
    keys.forEach((key, i) => {
      const slot = document.createElement('div');
      slot.className = 'ability empty';
      slot.innerHTML = `<span class="icon"></span><span class="cd"></span><span class="key"></span><span class="pips"></span>`;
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
    abilities: readonly (AbilitySlotSnapshot | null)[],
    elapsed: number,
    selected: number | null,
  ): void {
    this.slots.forEach((el, i) => {
      const s = abilities[i] ?? null;
      const def = s ? this.registry?.get(s.id) : undefined;
      if (this.shownIds[i] !== (s ? `${s.id}:${s.level}` : null)) {
        this.shownIds[i] = s ? `${s.id}:${s.level}` : null;
        this.renderStatic(el, s, def);
        this.tips[i] =
          s && def
            ? {
                title: `${def.name} · level ${s.level}`,
                subtitle: def.description,
                lines: def.describe?.(statsAt(def, s.level)) ?? [],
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
    s: AbilitySlotSnapshot | null,
    def: ReturnType<AbilityRegistry['get']>,
  ): void {
    el.classList.toggle('empty', !s);
    const icon = el.querySelector('.icon') as HTMLElement;
    const pips = el.querySelector('.pips') as HTMLElement;
    icon.textContent = def?.icon ?? (s ? '?' : '');
    el.style.borderColor = def ? css(def.color) : '';
    pips.textContent = s && def && def.levels.length > 1 ? '•'.repeat(s.level) : '';
  }
}
