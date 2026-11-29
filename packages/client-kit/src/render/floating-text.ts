import { Container, Text } from 'pixi.js';
import type { Vec2 } from '@gandaland/engine';

export interface FloatingTextOptions {
  color?: number;
  /** World-space font size. */
  size?: number;
  /** Seconds on screen. */
  life?: number;
}

interface Item {
  text: Text;
  age: number;
  life: number;
}

const MAX_ITEMS = 40;

/** Numbers and words that pop up, float upward and fade (damage numbers and the like). */
export class FloatingTextLayer {
  readonly root = new Container();
  private readonly items: Item[] = [];

  spawn(pos: Vec2, label: string, opts: FloatingTextOptions = {}): void {
    if (this.items.length >= MAX_ITEMS) this.remove(0);
    const text = new Text({
      text: label,
      style: {
        fontFamily: 'system-ui, "Segoe UI", sans-serif',
        fontSize: opts.size ?? 26,
        fontWeight: '800',
        fill: opts.color ?? 0xffffff,
        stroke: { color: 0x000000, width: 5 },
      },
    });
    text.anchor.set(0.5);
    // A little sideways jitter so numbers from quick hits don't stack exactly.
    text.position.set(pos.x + (Math.random() - 0.5) * 24, pos.y - 34);
    this.root.addChild(text);
    this.items.push({ text, age: 0, life: opts.life ?? 0.9 });
  }

  update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i] as Item;
      item.age += dt;
      const t = item.age / item.life;
      if (t >= 1) {
        this.remove(i);
        continue;
      }
      item.text.y -= 46 * dt;
      item.text.alpha = 1 - t * t;
      const pop = t < 0.15 ? 1 + (0.15 - t) * 3 : 1; // a quick pop when it appears
      item.text.scale.set(pop);
    }
  }

  destroy(): void {
    for (let i = this.items.length - 1; i >= 0; i--) this.remove(i);
    this.root.destroy();
  }

  private remove(i: number): void {
    const [item] = this.items.splice(i, 1);
    item?.text.destroy();
  }
}
