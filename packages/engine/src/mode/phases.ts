export interface PhaseDef<P extends string> {
  /** Seconds; when it runs out the machine moves to `next()`. Omit for open-ended phases. */
  duration?: number;
  onEnter?(): void;
  onTick?(dt: number): void;
  onExit?(): void;
  /** Where to go when the duration runs out. */
  next?(): P;
}

/**
 * Small, generic phase/state machine for match flow (e.g. COUNTDOWN → ROUND → ROUND_END).
 * Phases can also be switched explicitly with `go()` (e.g. when a round's win condition hits).
 */
export class PhaseMachine<P extends string> {
  private phase: P;
  private elapsedInPhase = 0;
  private started = false;

  constructor(
    private readonly defs: Record<P, PhaseDef<P>>,
    initial: P,
  ) {
    this.phase = initial;
  }

  get current(): P {
    return this.phase;
  }

  get elapsed(): number {
    return this.elapsedInPhase;
  }

  /** Seconds left in a timed phase, or null for open-ended ones. */
  get timeLeft(): number | null {
    const d = this.defs[this.phase].duration;
    return d === undefined ? null : Math.max(0, d - this.elapsedInPhase);
  }

  /** Enter the initial phase (separate from the constructor so callers can finish setup). */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.defs[this.phase].onEnter?.();
  }

  go(next: P): void {
    this.defs[this.phase].onExit?.();
    this.phase = next;
    this.elapsedInPhase = 0;
    this.defs[next].onEnter?.();
  }

  tick(dt: number): void {
    this.start();
    const at = this.phase;
    const def = this.defs[at];
    def.onTick?.(dt);
    if (this.phase !== at) return; // onTick switched phases
    this.elapsedInPhase += dt;
    if (def.duration !== undefined && this.elapsedInPhase >= def.duration && def.next) {
      this.go(def.next());
    }
  }
}
