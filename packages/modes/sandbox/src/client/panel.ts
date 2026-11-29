import { attachTooltip, type ClientModeContext, type ModeHud } from '@gandaland/client-kit';
import { statsAt, type AbilityDefinition } from '@gandaland/engine';
import { LAVA_SPELLS } from '@gandaland/mode-lava-arena';
import { SANDBOX_LIMITS, SANDBOX_MESSAGES, type SandboxState } from '../tools.js';

type Tool = 'place' | 'remove' | null;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A button that doesn't keep keyboard focus (so Q/W/E keep working after clicking it). */
function button(text: string, onClick: () => void, className = ''): HTMLButtonElement {
  const b = el('button', className, text);
  b.addEventListener('click', () => {
    b.blur();
    onClick();
  });
  return b;
}

function isSandboxState(v: unknown): v is SandboxState {
  return typeof v === 'object' && v !== null && 'freeSpells' in v && 'dummies' in v;
}

/**
 * Sandbox testing tools: every spell with level − / + (level 0 removes it), a free-spells
 * toggle, and dummy placement (left-click the map to place or remove, Esc to stop).
 */
export function createSandboxHud(ctx: ClientModeContext): ModeHud {
  const respawn = el('div', 'hud-center');
  const panel = el('div', 'sandbox-panel');
  ctx.hud.append(respawn, panel);

  let state: SandboxState | null = null;
  let tool: Tool = null;
  let shownKey = '';
  /** Tooltips on the current rows (detached when the panel is rebuilt). */
  let tooltips: (() => void)[] = [];

  const send = (name: string, payload?: unknown): void => ctx.sendModeMessage(name, payload);
  const setTool = (next: Tool): void => {
    tool = tool === next ? null : next;
    shownKey = '';
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && tool) {
      tool = null;
      shownKey = '';
    }
  };
  window.addEventListener('keydown', onKey);

  function spellRow(def: AbilityDefinition, slots: ReturnType<typeof ctx.abilities>): HTMLElement {
    const slot = slots.findIndex((s) => s?.id === def.id);
    const level = slots[slot]?.level ?? 0;
    const full = slots.filter((s) => s).length >= SANDBOX_LIMITS.maxSlots;
    const row = el('div', `sb-spell${level > 0 ? ' owned' : ''}`);
    tooltips.push(
      attachTooltip(row, () => ({
        title: level > 0 ? `${def.name} · level ${level}` : def.name,
        subtitle: def.description,
        lines: def.describe?.(statsAt(def, Math.max(1, level))) ?? [],
      })),
    );
    row.append(el('span', 'sb-icon', def.icon), el('span', 'sb-name', def.name));
    row.append(
      el('kbd', level > 0 ? '' : 'empty', level > 0 ? (ctx.abilityKeys()[slot] ?? '?') : ''),
    );
    row.append(el('span', 'sb-level', level > 0 ? `${level}/${def.levels.length}` : '–'));
    const down = button('−', () =>
      send(SANDBOX_MESSAGES.setLevel, { ability: def.id, level: level - 1 }),
    );
    down.disabled = level === 0;
    down.title = level === 1 ? 'Remove' : 'Level down';
    const up = button('+', () =>
      send(SANDBOX_MESSAGES.setLevel, { ability: def.id, level: level + 1 }),
    );
    up.disabled = level >= def.levels.length || (level === 0 && full);
    up.title =
      level === 0 && full
        ? `All ${SANDBOX_LIMITS.maxSlots} slots are full: remove a spell first`
        : level === 0
          ? 'Add'
          : 'Level up';
    row.append(down, up);
    return row;
  }

  function detachTooltips(): void {
    for (const fn of tooltips) fn();
    tooltips = [];
  }

  function render(): void {
    if (!state) return;
    const slots = ctx.abilities();
    const key = JSON.stringify([
      state.freeSpells,
      state.dummies,
      tool,
      slots.map((s) => s && [s.id, s.level]),
    ]);
    if (key === shownKey) return;
    shownKey = key;
    detachTooltips();
    panel.replaceChildren();

    panel.append(el('h3', '', 'Sandbox'));
    const owned = slots.filter((s) => s).length;
    panel.append(el('div', 'sb-section', `Spells · ${owned}/${SANDBOX_LIMITS.maxSlots} slots`));
    const list = el('div', 'sb-spells');
    for (const def of LAVA_SPELLS.list()) list.append(spellRow(def, slots));
    panel.append(list);

    const free = el('label', 'sb-toggle');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = state.freeSpells;
    box.addEventListener('change', () => {
      box.blur();
      send(SANDBOX_MESSAGES.freeSpells, { on: box.checked });
    });
    free.append(box, ' Free spells (no cooldowns)');
    panel.append(free);

    panel.append(
      el('div', 'sb-section', `Dummies · ${state.dummies}/${SANDBOX_LIMITS.maxDummies}`),
    );
    const tools = el('div', 'sb-tools');
    tools.append(
      button('Place', () => setTool('place'), tool === 'place' ? 'active' : ''),
      button('Remove', () => setTool('remove'), tool === 'remove' ? 'active' : ''),
      button('Clear all', () => send(SANDBOX_MESSAGES.clearDummies)),
    );
    panel.append(tools);
    if (tool) {
      panel.append(
        el(
          'div',
          'sb-hint',
          tool === 'place'
            ? 'Left-click the map to place dummies. Esc to stop.'
            : 'Left-click a dummy to remove it. Esc to stop.',
        ),
      );
    }
  }

  return {
    onState(raw) {
      if (!isSandboxState(raw)) return;
      state = raw;
      const secs = raw.respawnIn !== null ? Math.ceil(raw.respawnIn) : null;
      respawn.textContent = secs !== null ? `Respawning in ${secs}…` : '';
    },
    onFrame() {
      render();
    },
    onPointerDown(e) {
      if (!tool || e.button !== 0) return false;
      send(tool === 'place' ? SANDBOX_MESSAGES.placeDummy : SANDBOX_MESSAGES.removeDummy, {
        x: Math.round(e.world.x),
        y: Math.round(e.world.y),
      });
      return true;
    },
    destroy() {
      window.removeEventListener('keydown', onKey);
      detachTooltips();
      respawn.remove();
      panel.remove();
    },
  };
}
