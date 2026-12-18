import { formatAud } from './money'

test('formats whole AUD with thousands separators', () => {
  expect(formatAud(12450)).toBe('$12,450')
})

test('rounds to whole dollars and keeps the sign in front', () => {
  expect(formatAud(-300.5)).toBe('-$301')
})

test('non-finite input shows a dash, never $0 or $NaN', () => {
  expect(formatAud(Number.NaN)).toBe('—')
  expect(formatAud(Number.POSITIVE_INFINITY)).toBe('—')
  expect(formatAud(null)).toBe('—')
  expect(formatAud(undefined)).toBe('—')
})
