import { describe, expect, it } from 'vitest'
import { isValidDuration, nextExtended } from './duration'

describe('nextExtended', () => {
  it('从三个档位第一次点「+15」都落到 60', () => {
    expect(nextExtended(15)).toBe(60)
    expect(nextExtended(30)).toBe(60)
    expect(nextExtended(45)).toBe(60)
  })

  it('60 → 75 → 90 → null，不循环', () => {
    expect(nextExtended(60)).toBe(75)
    expect(nextExtended(75)).toBe(90)
    expect(nextExtended(90)).toBeNull()
  })
})

describe('isValidDuration', () => {
  it('档位与 +15 档合法', () => {
    for (const n of [15, 30, 45, 60, 75, 90]) expect(isValidDuration(n)).toBe(true)
  })

  it('其他值不合法', () => {
    for (const n of [14, 20, 59, 61, 105, 180, 0, -15, 15.5, NaN]) expect(isValidDuration(n)).toBe(false)
    expect(isValidDuration('15')).toBe(false)
    expect(isValidDuration(null)).toBe(false)
  })
})
