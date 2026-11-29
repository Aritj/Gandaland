import type { GameModeDefinition } from '@gandaland/engine';
import type { RenderRegistry } from '../render/render-registry.js';

/** What the client gives a mode while a match of that mode is running. */
export interface ClientModeContext {
  /** Send a message through the `modeMessage` envelope (server validates it). */
  sendModeMessage(name: string, payload?: unknown): void;
  /** Container for mode-specific HUD elements (absolutely positioned over the game). */
  readonly hud: HTMLElement;
  readonly isHost: boolean;
}

export interface ControlHint {
  keys: string[];
  text: string;
}

/** The client entry of a mode: how it looks and any mode-specific UI. */
export interface ClientGameMode<S> extends GameModeDefinition<S> {
  /** Register render components for the mode's entity render keys. */
  registerRenderers(registry: RenderRegistry): void;
  /** Extra lines for the controls help panel. */
  readonly controlHints?: readonly ControlHint[];
  /** Called when a match starts; return a cleanup function. Add HUD widgets and keys here. */
  attach?(ctx: ClientModeContext): () => void;
  /** Mode-specific server messages (validate payloads; they come from the network). */
  onModeMessage?(name: string, payload: unknown): void;
}
