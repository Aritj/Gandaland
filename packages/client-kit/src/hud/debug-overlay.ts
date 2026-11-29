/** F3 debug overlay. Callers push key/value stats each frame; it renders a few times a second. */
export class DebugOverlay {
  readonly el: HTMLDivElement;
  private visible = false;
  private readonly stats = new Map<string, string>();
  private lastRender = 0;

  constructor(parent: HTMLElement, toggleKey = 'F3') {
    this.el = document.createElement('div');
    this.el.className = 'gl-debug-overlay';
    Object.assign(this.el.style, {
      position: 'absolute',
      top: '8px',
      left: '8px',
      padding: '6px 10px',
      font: '12px/1.5 ui-monospace, monospace',
      color: '#e5e7eb',
      background: 'rgba(0,0,0,0.65)',
      borderRadius: '4px',
      pointerEvents: 'none',
      whiteSpace: 'pre',
      display: 'none',
      zIndex: '10',
    });
    parent.appendChild(this.el);
    this.onKey = (e: KeyboardEvent) => {
      if (e.key === toggleKey) {
        e.preventDefault();
        this.visible = !this.visible;
        this.el.style.display = this.visible ? 'block' : 'none';
      }
    };
    window.addEventListener('keydown', this.onKey);
  }

  private readonly onKey: (e: KeyboardEvent) => void;

  destroy(): void {
    window.removeEventListener('keydown', this.onKey);
    this.el.remove();
  }

  set(key: string, value: string | number): void {
    this.stats.set(key, typeof value === 'number' ? value.toFixed(1) : value);
  }

  render(now: number): void {
    if (!this.visible || now - this.lastRender < 200) return;
    this.lastRender = now;
    this.el.textContent = [...this.stats].map(([k, v]) => `${k.padEnd(14)} ${v}`).join('\n');
  }
}
