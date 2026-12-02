import { useId, useState } from 'preact/hooks';
import type { SettingField, SettingsSpec } from '@gandaland/engine';
import { cx } from './util.js';

type Values = Readonly<Record<string, unknown>>;

interface Props {
  spec: SettingsSpec<unknown>;
  value: unknown;
  onChange?: (next: Record<string, unknown>) => void;
  /** Read-only view (non-hosts, or while a match runs). */
  disabled?: boolean;
}

/**
 * Renders any mode's settings from its field metadata. No per-mode UI code needed. A field
 * with `help` gets an info marker that explains it.
 */
export function SettingsForm({ spec, value, onChange, disabled = false }: Props) {
  const values = (value ?? spec.defaults) as Values;
  const set = (key: string, v: unknown): void => onChange?.({ ...values, [key]: v });
  const idBase = useId();

  return (
    <div class="settings-form">
      {spec.fields
        .filter((f) => spec.isVisible(f.key, values))
        .map((f) => {
          const id = `${idBase}-${f.key}`;
          return (
            <div key={f.key} class={`field field-${f.kind}`}>
              <span class="field-head">
                <label class="field-label" for={id}>
                  {f.label}
                </label>
                {f.help && <InfoTip text={f.help} />}
              </span>
              <FieldInput
                id={id}
                field={f}
                value={values[f.key]}
                disabled={disabled}
                onChange={(v) => set(f.key, v)}
              />
            </div>
          );
        })}
    </div>
  );
}

/** An "i" that shows what a setting does: hover or focus it, or tap it on a touch screen. */
function InfoTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span class="info-tip">
      <button
        type="button"
        class="info-mark"
        aria-label="What does this do?"
        aria-describedby={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onBlur={() => setOpen(false)}
      >
        i
      </button>
      <span id={id} role="tooltip" class={cx('info-bubble', open && 'open')}>
        {text}
      </span>
    </span>
  );
}

function FieldInput(props: {
  id: string;
  field: SettingField;
  value: unknown;
  disabled: boolean;
  onChange: (v: unknown) => void;
}) {
  const { id, field: f, value, disabled, onChange } = props;
  switch (f.kind) {
    case 'select':
      return (
        <select
          id={id}
          value={String(value ?? f.default)}
          disabled={disabled}
          onChange={(e) => onChange(e.currentTarget.value)}
        >
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case 'int':
      return (
        <span class="int-input">
          <input
            id={id}
            type="number"
            min={f.min}
            max={f.max}
            step={f.step ?? 1}
            value={Number(value ?? f.default)}
            disabled={disabled}
            onChange={(e) => {
              const n = Math.round(Number(e.currentTarget.value));
              if (Number.isFinite(n)) onChange(Math.min(f.max, Math.max(f.min, n)));
            }}
          />
          {f.unit && <span class="unit">{f.unit}</span>}
        </span>
      );
    case 'bool':
      return (
        <input
          id={id}
          type="checkbox"
          checked={Boolean(value ?? f.default)}
          disabled={disabled}
          onChange={(e) => onChange(e.currentTarget.checked)}
        />
      );
  }
}
