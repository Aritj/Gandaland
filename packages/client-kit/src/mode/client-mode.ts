import type {
  AbilitySlotSnapshot,
  GameModeDefinition,
  ItemSlotSnapshot,
  PlayerId,
  PlayerInfo,
  TeamDef,
  Unit,
  Vec2,
} from '@gandaland/engine';
import type { EffectRegistry } from '../render/effects.js';
import type { RenderRegistry } from '../render/render-registry.js';

/** What the client gives a mode while a match of that mode is running. */
export interface ClientModeContext {
  /** Send a message through the `modeMessage` envelope (server validates it). */
  sendModeMessage(name: string, payload?: unknown): void;
  /** Container for mode-specific HUD elements (absolutely positioned over the game). */
  readonly hud: HTMLElement;
  readonly playerId: PlayerId;
  isHost(): boolean;
  teams(): TeamDef[];
  players(): PlayerInfo[];
  /** The local player's unit as last seen (null if none). */
  localUnit(): Unit | null;
  /** The local player's ability slots from the latest snapshot (index = hotkey slot). */
  abilities(): readonly (AbilitySlotSnapshot | null)[];
  /** Hotkey label per ability slot, e.g. ["Q", "W", ...] (players can rebind them). */
  abilityKeys(): readonly string[];
  /** The local player's inventory from the latest snapshot (index = slot). */
  items(): readonly (ItemSlotSnapshot | null)[];
  /** Hotkey label per inventory slot, e.g. ["1", "2", ...]. */
  itemKeys(): readonly string[];
}

/** A running mode HUD. Created by `attach`, destroyed when the match view closes. */
export interface ModeHud {
  /** The mode's per-player state from each snapshot (validate shape; it's network data). */
  onState?(state: unknown): void;
  onFrame?(dt: number): void;
  onModeMessage?(name: string, payload: unknown): void;
  /**
   * A mouse button went down on the game view (`world` is the map point under the cursor).
   * Return true to consume it: the game then won't move, cast or cancel aiming.
   */
  onPointerDown?(e: { button: number; world: Vec2 }): boolean;
  destroy(): void;
}

export interface ControlHint {
  keys: string[];
  text: string;
}

/** The client entry of a mode: how it looks and any mode-specific UI. */
export interface ClientGameMode<S> extends GameModeDefinition<S> {
  /** Register render components for the mode's entity render keys. */
  registerRenderers(registry: RenderRegistry): void;
  /** Register renderers for the effect kinds the mode's abilities emit. */
  registerEffects?(registry: EffectRegistry): void;
  /** Extra lines for the controls help panel. */
  readonly controlHints?: readonly ControlHint[];
  /** Called when a match starts: add HUD widgets and keys here. */
  attach?(ctx: ClientModeContext): ModeHud;
}
