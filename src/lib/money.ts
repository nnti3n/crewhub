const aud = new Intl.NumberFormat('en-AU', {
  style: 'currency',
  currency: 'AUD',
  maximumFractionDigits: 0,
  // 'negative' hides the sign on values that round to -0 (no "-$0").
  signDisplay: 'negative',
})

/**
 * Whole Australian dollars, e.g. `$12,450` or `-$301`. A missing or non-finite value
 * (a nullable view column, a bad sum) shows `—`, never `$0` or `$NaN`.
 */
export function formatAud(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—'
  return aud.format(n)
}
