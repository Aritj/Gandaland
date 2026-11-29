/** Hover delay before a tooltip shows (the browser's own `title` tooltips take about twice this). */
export const TOOLTIP_DELAY_MS = 250;

export interface TooltipContent {
  title: string;
  /** Shown under the title, dimmer. */
  subtitle?: string;
  lines?: readonly string[];
}

let shared: HTMLDivElement | null = null;

function tooltipElement(): HTMLDivElement {
  if (!shared || !shared.isConnected) {
    shared = document.createElement('div');
    shared.className = 'gl-tooltip';
    shared.hidden = true;
    document.body.appendChild(shared);
  }
  return shared;
}

/**
 * Show a styled tooltip above `target` after a short hover. `content` is read when it shows,
 * so it's always current; return null for no tooltip. Returns a function that detaches it.
 */
export function attachTooltip(
  target: HTMLElement,
  content: () => TooltipContent | null,
  delayMs = TOOLTIP_DELAY_MS,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let showing = false;

  const show = (): void => {
    const c = content();
    if (!c || !target.isConnected) return;
    const tip = tooltipElement();
    tip.replaceChildren();
    const title = document.createElement('b');
    title.textContent = c.title; // textContent only: content may include user text
    tip.appendChild(title);
    if (c.subtitle) {
      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = c.subtitle;
      tip.appendChild(sub);
    }
    for (const line of c.lines ?? []) {
      const row = document.createElement('div');
      row.textContent = line;
      tip.appendChild(row);
    }
    tip.hidden = false;
    const r = target.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const left = Math.min(
      Math.max(8, r.left + r.width / 2 - t.width / 2),
      innerWidth - t.width - 8,
    );
    const above = r.top - t.height - 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${above >= 8 ? above : r.bottom + 8}px`;
    showing = true;
  };
  const hide = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (showing && shared) shared.hidden = true;
    showing = false;
  };
  const enter = (): void => {
    hide();
    timer = setTimeout(show, delayMs);
  };

  target.addEventListener('mouseenter', enter);
  target.addEventListener('mouseleave', hide);
  target.addEventListener('mousedown', hide);
  return () => {
    hide();
    target.removeEventListener('mouseenter', enter);
    target.removeEventListener('mouseleave', hide);
    target.removeEventListener('mousedown', hide);
  };
}
