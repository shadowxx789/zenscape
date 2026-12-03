/**
 * OneShotPlayer 的 ADSR 自动化：从公开 play() 入口记录真实 AudioParam 调用。
 * 重点：attack 必须先从 0 线性上升；decay 才从正值指数衰减，不能出现 exponential(0)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OneShotPlayer } from './OneShotPlayer'

class ParamProbe {
  setValueAtTime = vi.fn()
  linearRampToValueAtTime = vi.fn()
  exponentialRampToValueAtTime = vi.fn()
}

class NodeProbe {
  connect = vi.fn()
  disconnect = vi.fn()
}

class GainProbe extends NodeProbe {
  gain = new ParamProbe()
}

class OscillatorProbe extends NodeProbe {
  frequency = { value: 0 }
  type = ''
  onended: (() => void) | null = null
  start = vi.fn()
  stop = vi.fn()
}

class SourceProbe extends NodeProbe {
  buffer: unknown = null
  onended: (() => void) | null = null
  start = vi.fn()
  stop = vi.fn()
}

class FilterProbe extends NodeProbe {
  frequency = { value: 0 }
  Q = { value: 0 }
  gain = { value: 0 }
  type = ''
}

class PannerProbe extends NodeProbe {
  pan = { value: 0 }
}

class ContextProbe {
  currentTime = 10
  sampleRate = 100
  gains: GainProbe[] = []
  oscillators: OscillatorProbe[] = []
  sources: SourceProbe[] = []

  createGain() {
    const node = new GainProbe()
    this.gains.push(node)
    return node
  }

  createOscillator() {
    const node = new OscillatorProbe()
    this.oscillators.push(node)
    return node
  }

  createBufferSource() {
    const node = new SourceProbe()
    this.sources.push(node)
    return node
  }

  createBiquadFilter() {
    return new FilterProbe()
  }

  createStereoPanner() {
    return new PannerProbe()
  }

  createBuffer(_channels: number, length: number, sampleRate: number) {
    return { length, sampleRate, copyToChannel: vi.fn() }
  }
}

function makePlayer() {
  const ctx = new ContextProbe()
  const bus = new GainProbe()
  const player = new OneShotPlayer(
    ctx as unknown as ConstructorParameters<typeof OneShotPlayer>[0],
    bus as unknown as ConstructorParameters<typeof OneShotPlayer>[1],
  )
  return { ctx, bus, player }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('OneShotPlayer ADSR', () => {
  it('钟的每个分音：0 → 线性 attack → 指数 decay → 停止并留出 100ms 余量', () => {
    const { ctx, player } = makePlayer()
    player.setInstrumentLevel(1)
    player.play('temple_bell', { volumeRange: [0.2, 0.2], panRange: [0, 0] })

    expect(ctx.gains).toHaveLength(7)
    expect(ctx.oscillators).toHaveLength(7)
    for (let i = 0; i < ctx.gains.length; i++) {
      const gain = ctx.gains[i].gain
      const start = gain.setValueAtTime.mock.calls[0]
      const attack = gain.linearRampToValueAtTime.mock.calls[0]
      const decay = gain.exponentialRampToValueAtTime.mock.calls[0]

      expect(start[0]).toBe(0)
      expect(attack[0]).toBeGreaterThan(0)
      expect(attack[1]).toBeGreaterThan(start[1])
      expect(decay[0]).toBe(0.0001)
      expect(decay[1]).toBeGreaterThan(attack[1])
      expect(gain.linearRampToValueAtTime).toHaveBeenCalledTimes(1)
      expect(gain.exponentialRampToValueAtTime).toHaveBeenCalledTimes(1)
      expect(ctx.oscillators[i].start).toHaveBeenCalledWith(start[1])
      expect(ctx.oscillators[i].stop.mock.calls[0][0]).toBeCloseTo(decay[1] + 0.1, 10)
    }
  })

  it('古琴：缓冲起点外另有 50ms 保护，再从 0 做 50ms 线性 attack', () => {
    const { ctx, bus, player } = makePlayer()
    player.setInstrumentLevel(1)
    player.play('guqin_harmonic', { volumeRange: [0.2, 0.2], panRange: [0, 0] })

    expect(ctx.gains).toHaveLength(1)
    expect(ctx.sources).toHaveLength(1)
    const sourceStart = ctx.currentTime + 0.05
    const gain = ctx.gains[0].gain
    expect(gain.setValueAtTime).toHaveBeenCalledWith(0, sourceStart)
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.2, sourceStart + 0.05)
    expect(gain.exponentialRampToValueAtTime).not.toHaveBeenCalled()
    expect(ctx.sources[0].start).toHaveBeenCalledWith(sourceStart)
    expect(ctx.sources[0].stop.mock.calls[0][0]).toBeCloseTo(sourceStart + 8.1, 10)
    expect(bus.connect).not.toHaveBeenCalled()
    expect(ctx.gains[0].connect).toHaveBeenCalledWith(bus)
  })
})
