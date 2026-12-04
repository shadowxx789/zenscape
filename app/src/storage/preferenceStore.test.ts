// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { loadPreferences, savePreferences } from './preferenceStore'

beforeEach(() => localStorage.clear())

describe('preferenceStore 时长校验', () => {
  it('旧档 10 读回默认 15', () => {
    savePreferences({ duration: 10 })
    expect(loadPreferences().duration).toBe(15)
  })

  it('+15 档 75 原样读回', () => {
    savePreferences({ duration: 75 })
    expect(loadPreferences().duration).toBe(75)
  })
})
