import type { SettingField, SettingsSpec } from '@gandaland/engine';

type Values = Readonly<Record<string, unknown>>;

interface Props {
  spec: SettingsSpec<unknown>;
  value: unknown;
  onChange?: (next: Record<string, unknown>) => void;
  /** Read-only view (non-hosts, or while a match runs). */
  disabled?: boolean;
}

/** Renders any mode's settings from its field metadata. No per-mode UI code needed. */
export function SettingsForm({ spec, value, onChange, disabled = false }: Props) {
  const values = (value ?? spec.defaults) as Values;
  const set = (key: string, v: unknown): void => onChange?.({ ...values, [key]: v });

  return (
    <div class="settings-form">
      {spec.fields
        .filter((f) => spec.isVisible(f.key, values))
        .map((f) => (
          <label key={f.key} class={`field field-${f.kind}`} title={f.help}>
            <span class="field-label">{f.label}</span>
            <FieldInput
              field={f}
              value={values[f.key]}
              disabled={disabled}
              onChange={(v) => set(f.key, v)}
            />
          </label>
        ))}
    </div>
  );
}

function FieldInput(props: {
  field: SettingField;
  value: unknown;
  disabled: boolean;
  onChange: (v: unknown) => void;
}) {
  const { field: f, value, disabled, onChange } = props;
  switch (f.kind) {
    case 'select':
      return (
        <select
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
          type="checkbox"
          checked={Boolean(value ?? f.default)}
          disabled={disabled}
          onChange={(e) => onChange(e.currentTarget.checked)}
        />
      );
  }
}
