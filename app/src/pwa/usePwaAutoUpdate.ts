/// <reference types="vite-plugin-pwa/vanillajs" />
import { useCallback, useEffect, useRef } from 'react'
import { registerSW } from 'virtual:pwa-register'

/** 两次主动检查更新的最小间隔（避免频繁切前台反复拉取 sw.js） */
const CHECK_COOLDOWN_MS = 60_000

/**
 * 首页空闲时静默接管新版 PWA：
 * - registerType: 'prompt' + skipWaiting: false 保证会话进行中绝不被新 SW 重置；
 * - 若新版本在首页就绪（或会话结束后回到首页），且用户未在输入自定义时长，静默触发 updateSW(true)。
 */
export function usePwaAutoUpdate(isIdleOnHome: boolean): void {
  const idleRef = useRef(isIdleOnHome)
  const pendingRef = useRef(false)
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null)
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null)
  const lastCheckRef = useRef(0)

  const tryApply = useCallback(() => {
    if (!idleRef.current || !pendingRef.current || !updateSwRef.current) return
    const activeTag = document.activeElement?.tagName
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return
    pendingRef.current = false
    void updateSwRef.current(true)
  }, [])

  useEffect(() => {
    idleRef.current = isIdleOnHome
    if (isIdleOnHome && pendingRef.current) {
      tryApply()
    }
  }, [isIdleOnHome, tryApply])

  useEffect(() => {
    if ((import.meta.env.DEV && import.meta.env.MODE !== 'test') || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return
    }
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        pendingRef.current = true
        tryApply()
      },
      onRegisteredSW(_swUrl, registration) {
        registrationRef.current = registration ?? null
      },
    })
    updateSwRef.current = updateSW

    const handleVisibility = () => {
      if (document.visibilityState !== 'visible' || !idleRef.current) return
      const now = Date.now()
      if (now - lastCheckRef.current < CHECK_COOLDOWN_MS) return
      lastCheckRef.current = now
      void registrationRef.current?.update().catch(() => undefined)
    }

    const handleFocusOut = () => {
      if (pendingRef.current) {
        window.setTimeout(tryApply, 0)
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    document.addEventListener('focusout', handleFocusOut)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      document.removeEventListener('focusout', handleFocusOut)
    }
  }, [tryApply])
}
