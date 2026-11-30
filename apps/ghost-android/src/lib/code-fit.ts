/**
 * Fits an activation code (`LPA:1$<SM-DP+>$<matching id>`) on one line: JetBrains Mono advances
 * 0.6 em per character, so the size that fits is width / (0.6 x length x fontScale). The system
 * font scale (Settings > Display > Font size: Android multiplies every size by it) counts, or a
 * code that "fits" at 1.0 wraps mid-token at 1.3. Down to 70 % of the base size; below that it
 * wraps, only right after a `$`, at a size where the longest `$`-segment still fits one line (so
 * no token is ever broken), but never below `floor` dp.
 */
export const MONO_ADVANCE = 0.6;

export function codeFit(
  length: number,
  widthDp: number,
  base = 18,
  minScale = 0.7,
  opts: { fontScale?: number; longest?: number; floor?: number } = {},
): { fontSize: number; wrap: boolean } {
  const scale = opts.fontScale && opts.fontScale > 0 ? opts.fontScale : 1;
  if (length <= 0 || widthDp <= 0) return { fontSize: base, wrap: false };
  const fitFor = (n: number) => Math.floor((widthDp / (MONO_ADVANCE * n * scale)) * 10) / 10;
  const fits = fitFor(length);
  if (fits >= base) return { fontSize: base, wrap: false };
  if (fits >= base * minScale) return { fontSize: fits, wrap: false };
  const wrapped = Math.round(base * minScale * 10) / 10;
  const segment = opts.longest ? fitFor(opts.longest) : wrapped;
  return { fontSize: Math.max(opts.floor ?? 9, Math.min(wrapped, segment)), wrap: true };
}

/** Length of the longest part between `$` (with its `$`): what must fit one wrapped line. */
export const longestSegment = (code: string) =>
  Math.max(...code.split('$').map((s, i, a) => s.length + (i < a.length - 1 ? 1 : 0)));

/** Break opportunities only after `$` (zero-width space), for the wrapped fallback. */
export const breakAfterDollar = (code: string) => code.replace(/\$/g, '$​');
