import type { EntitySnapshot } from './snapshot.js';

/** Ordered buffer of recent snapshots, sampled at a render time slightly in the past. */
export class SnapshotBuffer<T extends { tick: number }> {
  private items: T[] = [];

  constructor(private readonly capacity = 64) {}

  push(item: T): void {
    const last = this.items[this.items.length - 1];
    if (last && item.tick <= last.tick) {
      // Out of order or duplicate (shouldn't happen over TCP, but be safe).
      if (this.items.some((s) => s.tick === item.tick)) return;
      this.items.push(item);
      this.items.sort((a, b) => a.tick - b.tick);
    } else {
      this.items.push(item);
    }
    if (this.items.length > this.capacity) this.items.shift();
  }

  latest(): T | undefined {
    return this.items[this.items.length - 1];
  }

  clear(): void {
    this.items = [];
  }

  /**
   * The two snapshots around `tick` and the blend factor between them. Before the oldest
   * snapshot it returns the oldest; past the newest it holds the newest (no extrapolation).
   */
  sample(tick: number): { from: T; to: T; t: number } | null {
    const items = this.items;
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return null;
    if (tick <= first.tick) return { from: first, to: first, t: 0 };
    if (tick >= last.tick) return { from: last, to: last, t: 0 };
    for (let i = items.length - 1; i > 0; i--) {
      const a = items[i - 1] as T;
      const b = items[i] as T;
      if (a.tick <= tick && tick <= b.tick) {
        return { from: a, to: b, t: (tick - a.tick) / (b.tick - a.tick) };
      }
    }
    return { from: last, to: last, t: 0 };
  }
}

/**
 * Smoothed estimate of the server's current tick, advanced locally every frame and nudged
 * toward each snapshot as it arrives. Render remote entities at `renderTick()`.
 */
export class TickClock {
  private estimate = -1;

  constructor(
    private readonly tickRate: number,
    /** How far behind the newest snapshot to render, in ticks (3 ticks = 100 ms at 30 Hz). */
    public delayTicks = 3,
  ) {}

  advance(dt: number): void {
    if (this.estimate >= 0) this.estimate += dt * this.tickRate;
  }

  onSnapshot(tick: number): void {
    if (this.estimate < 0 || Math.abs(tick - this.estimate) > 10) this.estimate = tick;
    else this.estimate += (tick - this.estimate) * 0.1;
  }

  renderTick(): number {
    return this.estimate - this.delayTicks;
  }
}

const TELEPORT_DISTANCE = 150;

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** Interpolate positions between two snapshots. Entities missing from `to` are dropped. */
export function interpolateEntities(
  from: readonly EntitySnapshot[],
  to: readonly EntitySnapshot[],
  t: number,
): EntitySnapshot[] {
  if (from === to || t <= 0) return [...(t <= 0 ? from : to)];
  const byId = new Map(from.map((e) => [e.id, e]));
  return to.map((b) => {
    const a = byId.get(b.id);
    if (!a || a.kind !== b.kind) return b;
    // Don't slide across the map on respawn or teleport.
    if (Math.hypot(b.x - a.x, b.y - a.y) > TELEPORT_DISTANCE) return b;
    if (a.kind === 'unit' && b.kind === 'unit' && a.alive !== b.alive) return b;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    if (a.kind === 'unit' && b.kind === 'unit') {
      return { ...b, x, y, facing: lerpAngle(a.facing, b.facing, t) };
    }
    return { ...b, x, y };
  });
}
