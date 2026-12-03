// @vitest-environment jsdom
/**
 * SessionView 的真实 React 状态迁移：只替换音频引擎和视觉层，不复制组件状态逻辑。
 * 覆盖：首播声醒过渡、音频时钟对齐（防锁屏倒计时漂移）、后台自然结束关卡片、暂停续播、失败回滚、无操作渐隐与卸载释放。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../i18n/I18nProvider'
import { LANGUAGE_STORAGE_KEY } from '../i18n/language'
import { SessionView } from './SessionView'

const mocks = vi.hoisted(() => ({
  playing: false,
  elapsedSec: 0,
  onEnded: null as (() => void) | null,
  play: vi.fn(),
  stop: vi.fn(),
  stopImmediate: vi.fn(),
  prepareSession: vi.fn(),
  unloadMaterial: vi.fn(),
  resumeContext: vi.fn(),
  getElapsedSec: vi.fn(),
  setOnEnded: vi.fn(),
  startNowPlaying: vi.fn(),
  pauseNowPlaying: vi.fn(),
  stopNowPlaying: vi.fn(),
  updateNowPlaying: vi.fn(),
}))

vi.mock('../audio/engine', () => ({
  engine: {
    get playing() { return mocks.playing },
    prepareSession: mocks.prepareSession,
    unloadMaterial: mocks.unloadMaterial,
    getElapsedSec: mocks.getElapsedSec,
    setOnEnded: mocks.setOnEnded,
    play: mocks.play,
    stop: mocks.stop,
    stopImmediate: mocks.stopImmediate,
    resumeContext: mocks.resumeContext,
    getRecentEvents: () => [],
  },
}))
vi.mock('../audio/nowPlaying', () => ({
  startNowPlaying: mocks.startNowPlaying,
  pauseNowPlaying: mocks.pauseNowPlaying,
  stopNowPlaying: mocks.stopNowPlaying,
  updateNowPlaying: mocks.updateNowPlaying,
}))
vi.mock('./ParticleCanvas', () => ({ ParticleCanvas: () => null }))
vi.mock('./livingBackdrop/LivingBackdrop', () => ({ LivingBackdrop: () => null }))

let container: HTMLDivElement | null = null
let root: Root | null = null

async function renderSession(duration = 1, onReturn = vi.fn()) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(
      <I18nProvider>
        <SessionView duration={duration} onReturn={onReturn} />
      </I18nProvider>,
    )
  })
  return onReturn
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await Promise.resolve()
  })
}

async function advance(ms: number) {
  if (mocks.playing) {
    mocks.elapsedSec += ms / 1000
  }
  await act(async () => {
    vi.advanceTimersByTime(ms)
    await Promise.resolve()
  })
}

const main = () => container!.querySelector('main')!
const playButton = () => container!.querySelector<HTMLButtonElement>('.session-play-button')!
const timer = () => container!.querySelector('.countdown')!
const buttonWithText = (text: string) =>
  [...container!.querySelectorAll('button')].find((button) => button.textContent?.trim() === text)!

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  localStorage.clear()
  localStorage.setItem(LANGUAGE_STORAGE_KEY, 'zh')
  mocks.playing = false
  mocks.elapsedSec = 0
  mocks.onEnded = null
  mocks.getElapsedSec.mockImplementation(() => mocks.elapsedSec)
  mocks.setOnEnded.mockImplementation((cb: (() => void) | null) => {
    mocks.onEnded = cb
  })
  mocks.prepareSession.mockImplementation(() => {
    mocks.elapsedSec = 0
  })
  mocks.play.mockImplementation(async () => { mocks.playing = true })
  mocks.stop.mockImplementation(() => { mocks.playing = false })
  mocks.stopImmediate.mockImplementation(() => { mocks.playing = false })
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  })
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  container?.remove()
  container = null
  root = null
  vi.clearAllTimers()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('SessionView 状态迁移与播放加固', () => {
  it('展示新品牌「一程」与场景「竹间息」，并把场景名与品牌写入媒体卡片', async () => {
    await renderSession(10)
    expect(container!.querySelector('.session-wordmark')?.textContent).toBe('一程')
    expect(container!.querySelector('.session-title')?.textContent).toBe('竹间息')

    await click(playButton())
    expect(mocks.startNowPlaying).toHaveBeenCalledWith(
      '竹间息 · 10 分钟',
      expect.objectContaining({ onPlay: expect.any(Function), onPause: expect.any(Function) }),
      '一程',
    )
  })

  it('首播在 audioEngine.play() 就绪前显示「声醒」过渡且不扣秒，出声后才开始倒计时', async () => {
    let resolvePlay!: () => void
    mocks.play.mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        resolvePlay = () => {
          mocks.playing = true
          resolve()
        }
      }),
    )

    await renderSession(1)
    await click(playButton())

    // 加载期：进入 is-starting，按钮禁用，计时不扣秒
    expect(main().classList.contains('is-starting')).toBe(true)
    expect(main().classList.contains('is-playing')).toBe(false)
    expect(playButton().disabled).toBe(true)
    expect(container!.querySelector('.session-play-label')?.textContent).toBe('声醒')

    await act(async () => {
      vi.advanceTimersByTime(3000)
      await Promise.resolve()
    })
    expect(timer().textContent).toBe('01:00')

    // 首段就绪：切到 is-playing，再推进 1 秒才扣到 00:59
    await act(async () => {
      resolvePlay()
      await Promise.resolve()
    })
    expect(main().classList.contains('is-starting')).toBe(false)
    expect(main().classList.contains('is-playing')).toBe(true)
    expect(timer().textContent).toBe('01:00')

    await advance(1000)
    expect(timer().textContent).toBe('00:59')
  })

  it('播放 → 倒计时 → 暂停冻结 → 续播', async () => {
    await renderSession()
    expect(timer().textContent).toBe('01:00')
    expect(mocks.prepareSession).toHaveBeenCalledWith('meditate', 60, 'mid')

    await click(playButton())
    expect(mocks.play).toHaveBeenCalledTimes(1)
    expect(mocks.startNowPlaying).toHaveBeenCalledTimes(1)
    expect(main().classList.contains('is-playing')).toBe(true)
    expect(main().classList.contains('has-started')).toBe(true)

    await advance(1000)
    expect(timer().textContent).toBe('00:59')
    await click(playButton())
    expect(mocks.stop).toHaveBeenCalledTimes(1)
    expect(mocks.pauseNowPlaying).toHaveBeenCalledTimes(1)
    expect(main().classList.contains('is-playing')).toBe(false)

    await advance(5000)
    expect(timer().textContent).toBe('00:59')
    await click(playButton())
    expect(mocks.play).toHaveBeenCalledTimes(2)
    expect(main().classList.contains('is-playing')).toBe(true)
  })

  it('锁屏定时器节流后，回前台立刻按音频时钟对齐；后台音频自然结束时立刻撤掉媒体卡片', async () => {
    await renderSession(1)
    await click(playButton())

    // 模拟锁屏期间 setInterval 未跑，但音频时钟已经走到 52 秒
    mocks.elapsedSec = 52
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await Promise.resolve()
    })
    expect(mocks.resumeContext).toHaveBeenCalled()
    expect(timer().textContent).toBe('00:08')
    expect(main().classList.contains('is-ending')).toBe(true)

    // 模拟锁屏状态下音频最后一段 onended 触发，无需等 setInterval 即结束并撤掉媒体卡片
    mocks.elapsedSec = 60
    mocks.playing = false
    await act(async () => {
      mocks.onEnded?.()
      await Promise.resolve()
    })
    expect(timer().textContent).toBe('00:00')
    expect(main().classList.contains('is-finished')).toBe(true)
    expect(mocks.stopNowPlaying).toHaveBeenCalled()
  })

  it('结尾先进入 is-ending；归零后只留 is-finished，并可重新开始', async () => {
    await renderSession(21 / 60)
    await click(playButton())
    await advance(1000)
    expect(timer().textContent).toBe('00:20')
    expect(main().classList.contains('is-ending')).toBe(true)

    await advance(20_000)
    expect(timer().textContent).toBe('00:00')
    expect(main().classList.contains('is-finished')).toBe(true)
    expect(main().classList.contains('is-ending')).toBe(false)
    expect(main().classList.contains('is-playing')).toBe(false)
    expect(mocks.stop).toHaveBeenCalledTimes(1)
    expect(mocks.stopNowPlaying).toHaveBeenCalled()
    expect(container!.querySelector('.session-phase')?.textContent).toContain('圆满')

    await click(buttonWithText('再来一次'))
    expect(timer().textContent).toBe('00:21')
    expect(main().classList.contains('is-finished')).toBe(false)
    expect(main().classList.contains('has-started')).toBe(false)
    expect(mocks.stopImmediate).toHaveBeenCalled()
    expect(mocks.prepareSession).toHaveBeenCalledTimes(2)
    expect(playButton().getAttribute('aria-label')).toBe('播放声景')
  })

  it('起播失败会回滚播放和已起播状态，并显示错误', async () => {
    mocks.play.mockRejectedValueOnce(new Error('AudioContext blocked'))
    await renderSession()
    await click(playButton())

    expect(mocks.stopNowPlaying).toHaveBeenCalledTimes(1)
    expect(main().classList.contains('is-starting')).toBe(false)
    expect(main().classList.contains('is-playing')).toBe(false)
    expect(main().classList.contains('has-started')).toBe(false)
    expect(container!.querySelector('[role="alert"]')?.textContent).toBe('AudioContext blocked')
    expect(playButton().getAttribute('aria-label')).toBe('播放声景')
  })

  it('播放 9 秒无操作后隐去文字；任何唤醒事件重新计时', async () => {
    await renderSession()
    await click(playButton())
    await advance(8999)
    expect(main().classList.contains('is-idle')).toBe(false)
    await advance(1)
    expect(main().classList.contains('is-idle')).toBe(true)

    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'))
    })
    expect(main().classList.contains('is-idle')).toBe(false)
    await advance(8999)
    expect(main().classList.contains('is-idle')).toBe(false)
    await advance(1)
    expect(main().classList.contains('is-idle')).toBe(true)
  })

  it('离开只关闭一次；淡出结束才回调；卸载立即停声并释放素材', async () => {
    const onReturn = await renderSession()
    await click(playButton())
    const leave = buttonWithText('← 离开声景')
    await click(leave)
    expect(main().classList.contains('is-closing')).toBe(true)
    expect(mocks.stop).toHaveBeenCalledTimes(1)
    await click(leave)
    await advance(1399)
    expect(onReturn).not.toHaveBeenCalled()
    await advance(1)
    expect(onReturn).toHaveBeenCalledTimes(1)
    expect(mocks.stopImmediate).toHaveBeenCalledTimes(1)

    await act(async () => root!.unmount())
    root = null
    expect(mocks.unloadMaterial).toHaveBeenCalledTimes(1)
    expect(mocks.stopNowPlaying).toHaveBeenCalled()
    expect(mocks.stopImmediate).toHaveBeenCalledTimes(2)
  })
})
