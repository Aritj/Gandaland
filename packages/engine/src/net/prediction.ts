import { createUnit, type Unit } from '../core/entity.js';
import { World, type WorldConfig } from '../core/world.js';
import type { MapDefinition } from '../map/map-schema.js';
import { distance, type Vec2 } from '../math/vec2.js';
import type { Command } from './protocol.js';
import {
  applyUnitSnapshot,
  entityFromSnapshot,
  type ObstacleSnapshot,
  type UnitSnapshot,
} from './snapshot.js';

interface PredictedState {
  pos: Vec2;
  knockbackVel: Vec2;
  moveTarget: Vec2 | null;
}

const POS_EPSILON = 0.5;
const VEL_EPSILON = 2;

/**
 * Client-side prediction for the locally controlled unit.
 *
 * Every client tick the client sends `input{seq, cmd?}` and calls `applyInput` with the same
 * values, which steps a private copy of the world containing only static geometry and this
 * unit. The server applies exactly one input per tick and echoes the last applied `seq` as
 * `ack`, so the server's state matches `history[ack]`. On mismatch (knockback, collisions
 * with other units, dropped inputs) we adopt the server state and replay the unacked inputs.
 */
export class LocalPredictor {
  /** Static-only world (terrain, obstacles) used for prediction. Hazards are off. */
  readonly world: World;
  private unit: Unit | null = null;
  private pending: { seq: number; cmd: Command | undefined }[] = [];
  private readonly history = new Map<number, PredictedState>();
  /** Number of reconciliations that had to correct the prediction. */
  corrections = 0;
  /** Position before the most recent step, for render interpolation between ticks. */
  previousPos: Vec2 | null = null;

  constructor(
    map: MapDefinition,
    config: Partial<WorldConfig>,
    private readonly dt: number,
  ) {
    this.world = new World({ map, config: { ...config, hazards: false } });
  }

  get state(): Unit | null {
    return this.unit;
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  /**
   * Match the prediction world's obstacles to the server's (boulders appear, break and get
   * replaced between rounds), so the local unit bumps into the same things.
   */
  syncObstacles(snapshots: readonly ObstacleSnapshot[]): void {
    const ids = new Set(snapshots.map((s) => s.id));
    for (const o of [...this.world.obstacles()]) if (!ids.has(o.id)) this.world.remove(o.id);
    for (const s of snapshots) {
      const existing = this.world.get(s.id);
      this.world.entities.set(s.id, entityFromSnapshot(s, existing));
    }
  }

  /** Apply a local input immediately (call right after sending it to the server). */
  applyInput(seq: number, cmd: Command | undefined): void {
    this.pending.push({ seq, cmd });
    if (this.pending.length > 256) this.pending.shift();
    if (!this.unit) return;
    this.previousPos = { ...this.unit.pos };
    this.simulate(seq, cmd);
  }

  /**
   * Reconcile with authoritative state. Returns the visual position jump caused by a
   * correction (render code can smooth it out), or null if the prediction was right.
   */
  reconcile(ack: number, server: UnitSnapshot | null): Vec2 | null {
    this.pending = this.pending.filter((p) => p.seq > ack);
    for (const seq of this.history.keys()) if (seq < ack) this.history.delete(seq);

    if (!server) {
      if (this.unit) this.world.remove(this.unit.id);
      this.unit = null;
      return null;
    }
    if (!this.unit || this.unit.id !== server.id) {
      if (this.unit) this.world.remove(this.unit.id);
      this.unit = createUnit(server.id, { pos: { x: server.x, y: server.y }, teamId: server.team });
      this.world.entities.set(this.unit.id, this.unit);
      this.adopt(ack, server);
      this.previousPos = null;
      return null;
    }

    const predicted = this.history.get(ack);
    // Non-predicted properties always come from the server.
    const unit = this.unit;
    unit.hp = server.hp;
    unit.maxHp = server.maxHp;
    unit.teamId = server.team;
    unit.frozen = server.fz;
    if (predicted && unit.alive === server.alive && this.matches(predicted, server)) return null;

    const before = { ...unit.pos };
    this.corrections++;
    this.adopt(ack, server);
    return { x: before.x - unit.pos.x, y: before.y - unit.pos.y };
  }

  /** Take the server's state as truth at `ack`, then replay the inputs it hasn't seen yet. */
  private adopt(ack: number, server: UnitSnapshot): void {
    const unit = this.unit;
    if (!unit) return;
    applyUnitSnapshot(unit, server);
    // Snapshot statuses are timed relative to the server's "now", which is `ack` here: move
    // them onto this world's clock, so a root or stun ends on time during the replay.
    for (const s of unit.statuses) {
      s.appliedAt += this.world.time;
      s.expiresAt += this.world.time;
    }
    this.history.clear();
    // Later snapshots may repeat the same ack (no new input processed yet); they must compare
    // against this state rather than count as a misprediction.
    this.history.set(ack, this.capture(unit));
    for (const p of this.pending) this.simulate(p.seq, p.cmd);
  }

  private capture(unit: Unit): PredictedState {
    return {
      pos: { ...unit.pos },
      knockbackVel: { ...unit.knockbackVel },
      moveTarget: unit.moveTarget ? { ...unit.moveTarget } : null,
    };
  }

  private simulate(seq: number, cmd: Command | undefined): void {
    const unit = this.unit;
    if (!unit) return;
    if (cmd?.type === 'move') this.world.commandMove(unit, { x: cmd.x, y: cmd.y });
    else if (cmd?.type === 'stop') this.world.commandStop(unit);
    // Casts are server-confirmed; nothing to predict here (yet). Statuses from the server
    // (roots, stuns, flying) apply to the replay; their effects come from the server.
    this.world.step(this.dt);
    this.history.set(seq, this.capture(unit));
  }

  private matches(p: PredictedState, s: UnitSnapshot): boolean {
    if (distance(p.pos, { x: s.x, y: s.y }) > POS_EPSILON) return false;
    if (distance(p.knockbackVel, { x: s.kx, y: s.ky }) > VEL_EPSILON) return false;
    if ((p.moveTarget === null) !== (s.mt === null)) return false;
    if (p.moveTarget && s.mt && distance(p.moveTarget, { x: s.mt[0], y: s.mt[1] }) > POS_EPSILON) {
      return false;
    }
    return true;
  }
}
