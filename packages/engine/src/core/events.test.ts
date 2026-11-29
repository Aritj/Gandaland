import { describe, expect, it } from 'vitest';
import { EventBus } from './events.js';

describe('EventBus', () => {
  it('delivers typed events and supports unsubscribe', () => {
    const bus = new EventBus<{ hit: { n: number } }>();
    const got: number[] = [];
    const off = bus.on('hit', (e) => got.push(e.n));
    bus.emit('hit', { n: 1 });
    off();
    bus.emit('hit', { n: 2 });
    expect(got).toEqual([1]);
  });

  it('lets handlers unsubscribe while being dispatched', () => {
    const bus = new EventBus<{ x: null }>();
    let calls = 0;
    const off = bus.on('x', () => {
      calls++;
      off();
    });
    bus.on('x', () => calls++);
    bus.emit('x', null);
    bus.emit('x', null);
    expect(calls).toBe(3);
  });
});
