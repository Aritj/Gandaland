/** Tiny DOM helpers for the HUD. Text always goes through textContent (names are user input). */

export const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** "12" preceded by a gold coin. */
export function goldAmount(amount: number, className = 'gold'): HTMLSpanElement {
  const span = el('span', className);
  span.append(el('span', 'coin'), String(amount));
  return span;
}
