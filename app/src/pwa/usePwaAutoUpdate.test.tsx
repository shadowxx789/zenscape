// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePwaAutoUpdate } from './usePwaAutoUpdate'

const swMocks = vi.hoisted(() => ({
  updateSW: vi.fn(async () => undefined),
  onNeedRefresh: null as (() => void) | null,
}))

vi.mock('virtual:pwa-register', () => ({
  registerSW: vi.fn((opts?: { onNeedRefresh?: () => void }) => {
    swMocks.onNeedRefresh = opts?.onNeedRefresh ?? null
    return swMocks.updateSW
  }),
}))

function Harness({ idle }: { idle: boolean }) {
  usePwaAutoUpdate(idle)
  return null
}

describe('usePwaAutoUpdate', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.clearAllMocks()
    swMocks.onNeedRefresh = null
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {},
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('会话进行中不打断；回到首页空闲后再静默接管新版', () => {
    act(() => root.render(<Harness idle={false} />))
    expect(swMocks.onNeedRefresh).toBeTypeOf('function')

    act(() => swMocks.onNeedRefresh?.())
    expect(swMocks.updateSW).not.toHaveBeenCalled()

    act(() => root.render(<Harness idle={true} />))
    expect(swMocks.updateSW).toHaveBeenCalledTimes(1)
    expect(swMocks.updateSW).toHaveBeenCalledWith(true)
  })

  it('首页空闲且未输入时，新版就绪立即静默接管', () => {
    act(() => root.render(<Harness idle={true} />))
    act(() => swMocks.onNeedRefresh?.())
    expect(swMocks.updateSW).toHaveBeenCalledTimes(1)
    expect(swMocks.updateSW).toHaveBeenCalledWith(true)
  })
})
