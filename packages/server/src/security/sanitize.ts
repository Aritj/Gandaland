import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Make user-supplied display text safe and tidy: Unicode-normalized, no control or
 * bidirectional-override characters, whitespace collapsed, length-capped.
 * (Clients must still render it as text, never as HTML.)
 */
export function sanitizeText(raw: string, maxLength: number): string {
  return raw
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

export function sanitizeName(raw: string, maxLength: number, fallback = 'Wizard'): string {
  const name = sanitizeText(raw, maxLength);
  return name.length > 0 ? name : fallback;
}

/** Constant-time string comparison (hashes first so lengths don't leak). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}
