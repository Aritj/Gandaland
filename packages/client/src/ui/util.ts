export const toCss = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

export const cx = (...names: (string | false | null | undefined)[]): string =>
  names.filter(Boolean).join(' ');
