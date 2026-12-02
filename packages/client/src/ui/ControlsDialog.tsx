import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  DEFAULT_ABILITY_KEYS,
  DEFAULT_ITEM_KEYS,
  RESERVED_KEYS,
  abilityKeys,
  itemKeys,
  keyLabel,
  quickCast,
  setAbilityKeys,
  setItemKeys,
  setQuickCast,
  setSoundVolume,
  soundVolume,
  type SoundChannel,
} from '../game/controls.js';
import type { GameClient } from '../state/game-client.js';
import { cx } from './util.js';

function VolumeSlider({ channel, label }: { channel: SoundChannel; label: string }) {
  const [value, setValue] = useState(() => Math.round(soundVolume(channel) * 100));
  return (
    <label class="volume">
      <span>{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        value={value}
        onInput={(e) => {
          const v = Number(e.currentTarget.value);
          setValue(v);
          setSoundVolume(channel, v / 100);
        }}
      />
      <span class="muted small">{value === 0 ? 'off' : `${value}%`}</span>
    </label>
  );
}

const SPELL_SLOTS = DEFAULT_ABILITY_KEYS.length;

/** Spell keys first, then item keys, as one list (so a key can't be used twice). */
const allKeys = (): string[] => [...abilityKeys(), ...itemKeys()];

function saveKeys(keys: string[]): void {
  setAbilityKeys(keys.slice(0, SPELL_SLOTS));
  setItemKeys(keys.slice(SPELL_SLOTS));
}

/**
 * Rebind the spell and item keys (click a slot, press a key; taking a key another slot uses
 * swaps them) and toggle quick cast. Saved per browser, applied right away, even mid-match.
 */
export function ControlsDialog({ client }: { client: GameClient }) {
  const [keys, setKeys] = useState(allKeys);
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
      saveKeys(next);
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
        {[
          { title: null, from: 0, to: SPELL_SLOTS },
          { title: 'Item slots (modes with items)', from: SPELL_SLOTS, to: keys.length },
        ].map((row) => (
          <Fragment key={row.from}>
            {row.title && <p class="muted small">{row.title}</p>}
            <div class="key-slots">
              {keys.slice(row.from, row.to).map((k, j) => {
                const i = row.from + j;
                return (
                  <button
                    key={i}
                    class={cx('key-slot', listening === i && 'listening')}
                    onClick={() => {
                      setNote('');
                      setListening(listening === i ? null : i);
                    }}
                  >
                    <span class="muted small">Slot {j + 1}</span>
                    <kbd>{listening === i ? '…' : keyLabel(k)}</kbd>
                  </button>
                );
              })}
            </div>
          </Fragment>
        ))}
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
        <h3 class="controls-sub">Sound</h3>
        <VolumeSlider channel="announcer" label="Announcer" />
        <VolumeSlider channel="effects" label="Effects" />
        <p class="muted small">
          Also: right-click to move, S to stop, Esc to cancel aiming, Tab for the scoreboard, B for
          the shop (in modes with one), F3 for network stats.
        </p>
        <div class="row end">
          <button
            onClick={() => {
              const defaults = [...DEFAULT_ABILITY_KEYS, ...DEFAULT_ITEM_KEYS];
              setKeys(defaults);
              saveKeys(defaults);
              setNote('');
            }}
          >
            Reset to Q W E R D F, 1–6
          </button>
          <button class="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
