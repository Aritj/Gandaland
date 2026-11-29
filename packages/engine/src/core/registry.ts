/** Lookup table by id (modes, abilities, ...). Insertion order is preserved. */
export class Registry<T extends { readonly id: string }> {
  private readonly items = new Map<string, T>();

  constructor(items: readonly T[] = []) {
    for (const item of items) this.add(item);
  }

  add(item: T): this {
    if (this.items.has(item.id)) throw new Error(`Duplicate id "${item.id}"`);
    this.items.set(item.id, item);
    return this;
  }

  get(id: string): T | undefined {
    return this.items.get(id);
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  list(): T[] {
    return [...this.items.values()];
  }

  /** The first registered item. */
  get default(): T {
    const first = this.items.values().next();
    if (first.done) throw new Error('Registry is empty');
    return first.value;
  }
}
