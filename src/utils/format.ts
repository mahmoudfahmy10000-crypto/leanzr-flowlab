/**
 * Text that has to survive a right-to-left sentence.
 *
 * A difference of minus eighty prints as "٨٠-" in an RTL line, because the minus is neutral and
 * the paragraph direction decides where it lands. Wrapping the sign in a left-to-right mark keeps
 * it where the reader expects it, in both languages.
 */
export const LEFT_TO_RIGHT_MARK = '\u200E';
/** Isolates the sign and digits so an RTL paragraph cannot reorder the minus to the wrong side. */
export const LEFT_TO_RIGHT_ISOLATE = '\u2066';
export const POP_DIRECTIONAL_ISOLATE = '\u2069';

export function signedText(
  value: number | null | undefined,
  format: (value: number, digits?: number) => string,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const digits = format(Math.abs(value), 0);
  return value < 0 ? `${LEFT_TO_RIGHT_ISOLATE}-${digits}${POP_DIRECTIONAL_ISOLATE}` : digits;
}
