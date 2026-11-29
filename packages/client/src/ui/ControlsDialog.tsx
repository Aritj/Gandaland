import { useEffect, useState } from 'preact/hooks';
import {
  DEFAULT_ABILITY_KEYS,
  RESERVED_KEYS,
  abilityKeys,
  keyLabel,
  quickCast,
  setAbilityKeys,
  setQuickCast,
} from '../game/controls.js';
import type { GameClient } from '../state/game-client.js';
import { cx } from './util.js';

/**
 * Rebind the spell keys (click a slot, press a key; taking a key another slot uses swaps
 * them) and toggle quick cast. Saved per browser, applied right away, even mid-match.
 */
export function ControlsDialog({ client }: { client: GameClient }) {
  const [keys, setKeys] = useState(abilityKeys);
  const [quick, setQuick] = useState(quickCast);
  const [listening, setListening] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const close = (): void => {
    client.controlsOpen.value = false;
  };

  useEffect(() => {
    if (listening === null) return;
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      const key = e.key.toLowerCase();
      if (key === 'escape') {
        setListening(null);
        return;
      }
      if (RESERVED_KEYS.has(key)) {
        setNote(`${keyLabel(key)} is used for something else.`);
        return;
      }
      const next = [...keys];
      const other = next.indexOf(key);
      if (other >= 0 && other !== listening) next[other] = next[listening] ?? key; // swap
      next[listening] = key;
      setKeys(next);
      setAbilityKeys(next);
      setNote(other >= 0 && other !== listening ? 'Swapped with the slot that had it.' : '');
      setListening(null);
    };
    // Capture phase: the game's own key handler must not see this key press.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening, keys]);

  return (
    <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && close()}>
      <div class="panel modal narrow controls">
        <h2>Controls</h2>
        <p class="muted small">
          Spell slots, in the order they fill up. Click one, then press a key (Esc cancels).
        </p>
        <div class="key-slots">
          {keys.map((k, i) => (
            <button
              key={i}
              class={cx('key-slot', listening === i && 'listening')}
              onClick={() => {
                setNote('');
                setListening(listening === i ? null : i);
              }}
            >
              <span class="muted small">Slot {i + 1}</span>
              <kbd>{listening === i ? '…' : keyLabel(k)}</kbd>
            </button>
          ))}
        </div>
        {note && <p class="muted small">{note}</p>}
        <label class="check">
          <input
            type="checkbox"
            checked={quick}
            onChange={(e) => {
              setQuick(e.currentTarget.checked);
              setQuickCast(e.currentTarget.checked);
            }}
          />
          Quick cast: a spell key casts at the cursor right away (no aiming click)
        </label>
        <p class="muted small">
          Also: right-click to move, S to stop, Esc to cancel aiming, Tab for the scoreboard, F3 for
          network stats.
        </p>
        <div class="row end">
          <button
            onClick={() => {
              const defaults = [...DEFAULT_ABILITY_KEYS];
              setKeys(defaults);
              setAbilityKeys(defaults);
              setNote('');
            }}
          >
            Reset to Q W E R D F
          </button>
          <button class="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
