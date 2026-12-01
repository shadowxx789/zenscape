/**
 * preferenceStore.ts
 *
 * 读写用户偏好到 localStorage：会话时长。
 * 旧版存过的模式、声音疏密及五个滑杆值（mode / density / soundParams）读到后直接忽略。
 */

import type { DurationMinutes } from '../components/duration'
import { DEFAULT_DURATION } from '../components/duration'

const STORAGE_KEY = 'zenscape:prefs'

export interface Preferences {
  duration: DurationMinutes
}

export const DEFAULT_PREFS: Preferences = {
  duration: DEFAULT_DURATION,
}

export function loadPreferences(): Preferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PREFS }
    const parsed = JSON.parse(raw)
    return {
      duration:
        typeof parsed.duration === 'number' && parsed.duration > 0 && parsed.duration <= 180
          ? parsed.duration
          : DEFAULT_PREFS.duration,
    }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

export function savePreferences(prefs: Preferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // localStorage 满了或不可用，静默失败
  }
}

export function resetPreferences(): Preferences {
  const prefs = { ...DEFAULT_PREFS }
  savePreferences(prefs)
  return prefs
}
