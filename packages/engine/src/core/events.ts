type Handler<T> = (event: T) => void;

/**
 * Minimal typed event bus. `M` maps event names to payload types, e.g.
 * `EventBus<{ damage: DamageEvent; death: DeathEvent }>`.
 */
export class EventBus<M extends object> {
  private readonly handlers: { [K in keyof M]?: Set<Handler<M[K]>> } = {};

  /** Subscribe; returns an unsubscribe function. */
  on<K extends keyof M>(type: K, handler: Handler<M[K]>): () => void {
    const set = this.handlers[type] ?? new Set<Handler<M[K]>>();
    this.handlers[type] = set;
    set.add(handler);
    return () => {
      set.delete(handler);
    };
  }

  emit<K extends keyof M>(type: K, event: M[K]): void {
    const set = this.handlers[type];
    if (!set) return;
    // Copy so handlers may unsubscribe while being called.
    for (const handler of [...set]) handler(event);
  }

  clear(): void {
    for (const key of Object.keys(this.handlers) as (keyof M)[]) delete this.handlers[key];
  }
}
