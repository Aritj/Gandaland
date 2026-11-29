import { z } from 'zod';

/**
 * Lobby settings for a game mode, declared once as fields. From that we derive:
 *  - the Zod schema the server validates against (with defaults for missing keys),
 *  - the TypeScript type of the settings object,
 *  - the metadata the lobby UI renders the settings form from.
 */

interface FieldBase<T> {
  label: string;
  help?: string;
  default: T;
  /** Hide the field in the form unless this returns true (value is still kept). */
  visibleIf?: (settings: Readonly<Record<string, unknown>>) => boolean;
}

export interface SelectField<T extends string = string> extends FieldBase<T> {
  kind: 'select';
  options: readonly { value: T; label: string }[];
}

export interface IntField extends FieldBase<number> {
  kind: 'int';
  min: number;
  max: number;
  step?: number;
  /** Shown after the input, e.g. "s" or "gold". */
  unit?: string;
}

export interface BoolField extends FieldBase<boolean> {
  kind: 'bool';
}

export type SettingField = SelectField | IntField | BoolField;

export const field = {
  select<const T extends string>(opts: Omit<SelectField<T>, 'kind'>): SelectField<T> {
    return { kind: 'select', ...opts };
  },
  int(opts: Omit<IntField, 'kind'>): IntField {
    return { kind: 'int', ...opts };
  },
  bool(opts: Omit<BoolField, 'kind'>): BoolField {
    return { kind: 'bool', ...opts };
  },
};

type ValueOf<F> =
  F extends SelectField<infer T>
    ? T
    : F extends IntField
      ? number
      : F extends BoolField
        ? boolean
        : never;

export type SettingsOf<F extends Record<string, SettingField>> = { [K in keyof F]: ValueOf<F[K]> };

export type SettingsParseResult<S> = { ok: true; value: S } | { ok: false; error: string };

export interface SettingsSpec<S> {
  readonly fields: readonly (SettingField & { key: string })[];
  readonly defaults: S;
  /** Validate untrusted input. Missing keys get defaults; unknown keys are dropped. */
  parse(input: unknown): SettingsParseResult<S>;
  /** Whether a field should be shown for the given settings. */
  isVisible(key: string, settings: S): boolean;
}

function fieldSchema(f: SettingField): z.ZodType {
  switch (f.kind) {
    case 'select': {
      const values = f.options.map((o) => o.value);
      if (values.length === 0) throw new Error(`Select field "${f.label}" has no options`);
      return z.enum(values as [string, ...string[]]).default(f.default);
    }
    case 'int':
      return z.number().int().min(f.min).max(f.max).default(f.default);
    case 'bool':
      return z.boolean().default(f.default);
  }
}

export function defineSettings<F extends Record<string, SettingField>>(
  fields: F,
  opts: {
    /** Cross-field rules. Return an error message, or null if the settings are fine. */
    validate?: (settings: SettingsOf<F>) => string | null;
  } = {},
): SettingsSpec<SettingsOf<F>> {
  const entries = Object.entries(fields);
  const schema = z.object(Object.fromEntries(entries.map(([k, f]) => [k, fieldSchema(f)])));

  const parse = (input: unknown): SettingsParseResult<SettingsOf<F>> => {
    const result = schema.safeParse(input ?? {});
    if (!result.success) return { ok: false, error: z.prettifyError(result.error) };
    // The schema is built from exactly these fields, so its output matches SettingsOf<F>.
    const value = result.data as SettingsOf<F>;
    const problem = opts.validate?.(value) ?? null;
    return problem ? { ok: false, error: problem } : { ok: true, value };
  };

  const defaults = parse({});
  if (!defaults.ok) throw new Error(`Default settings are invalid: ${defaults.error}`);

  return {
    fields: entries.map(([key, f]) => ({ ...f, key })),
    defaults: defaults.value,
    parse,
    isVisible(key, settings) {
      const f = fields[key];
      return !f?.visibleIf || f.visibleIf(settings as Readonly<Record<string, unknown>>);
    },
  };
}
