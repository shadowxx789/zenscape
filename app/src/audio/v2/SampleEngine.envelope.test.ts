/**
 * SampleEngine 包络与播放加固自动化：
 * 1. 整场 offset 切片、流式 span 网格对齐，以及纹理淡入／续播／淡出三条路径；
 * 2. 真实播放时钟 getElapsedSec()、iOS audioSession 与 WebKit interrupted 恢复、playStream onended 接力与自然结束回调。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SampleEngine } from './SampleEngine'
import { NEW_LAYERS, type Layer, type NewLayer, type SessionPlan, type SoundscapeManifest, type TextureSegment } from './plan'

const M = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../public/audio/v2/soundscape.json', import.meta.url)), 'utf-8'),
) as SoundscapeManifest

class ParamProbe {
  value = 0
  setValueAtTime = vi.fn()
  linearRampToValueAtTime = vi.fn()
  setValueCurveAtTime = vi.fn()
  cancelScheduledValues = vi.fn()
}

class NodeProbe {
  connect = vi.fn()
  disconnect = vi.fn()
}

class GainProbe extends NodeProbe {
  gain = new ParamProbe()
}

class FilterProbe extends NodeProbe {
  frequency = new ParamProbe()
}

class SourceProbe extends NodeProbe {
  buffer: unknown = null
  onended: (() => void) | null = null
  start = vi.fn()
  stop = vi.fn()
}

class ContextProbe {
  currentTime = 0
  sampleRate = 100
  state: string = 'running'
  destination = new NodeProbe()
  gains: GainProbe[] = []
  sources: SourceProbe[] = []
  listeners = new Map<string, Array<() => void>>()
  resume = vi.fn(async () => {
    this.state = 'running'
  })

  createGain() {
    const node = new GainProbe()
    this.gains.push(node)
    return node
  }

  createBufferSource() {
    const node = new SourceProbe()
    this.sources.push(node)
    return node
  }

  addEventListener(type: string, cb: () => void) {
    const list = this.listeners.get(type) ?? []
    list.push(cb)
    this.listeners.set(type, list)
  }

  emit(type: string) {
    for (const cb of this.listeners.get(type) ?? []) cb()
  }
}

type GraphProbe = {
  layerGain: Record<Layer, GainProbe>
  newLayerGain: Record<NewLayer, GainProbe>
  lpBed: FilterProbe
  lpLayers: FilterProbe
  bedOut: GainProbe
}

type EngineProbe = {
  manifest: SoundscapeManifest
  buffers: Record<Layer, object>
  ctx: ContextProbe
  plan: SessionPlan | null
  offset: number
  t0: number
  _playing: boolean
  streamStarted: boolean
  streamMode: boolean
  applyEnvelopes(g: GraphProbe, plan: SessionPlan, t0: number, offset: number): void
  applyEnvelopesSpan(g: GraphProbe, plan: SessionPlan, s0: number, s1: number): void
  scheduleSegment(ctx: ContextProbe, g: GraphProbe, segment: TextureSegment, when: number, skip?: number): void
  playStream(): Promise<void>
  renderSpan: (aF: number, bF: number, sr: number) => Promise<unknown>
  ensureMaterial: (pos: number, horizon: number) => Promise<void>
  releaseMaterial: (pos: number) => void
  resumeContext(): void
  getElapsedSec(): number
  setOnEnded(cb: (() => void) | null): void
  stopImmediate(): void
}

function graphProbe(): GraphProbe {
  const newLayerGain = Object.fromEntries(NEW_LAYERS.map((cat) => [cat, new GainProbe()])) as Record<NewLayer, GainProbe>
  return {
    layerGain: { bamboo: new GainProbe(), breeze: new GainProbe(), water: new GainProbe() },
    newLayerGain,
    lpBed: new FilterProbe(),
    lpLayers: new FilterProbe(),
    bedOut: new GainProbe(),
  }
}

function planProbe(dur = 4): SessionPlan {
  const envDb = {
    bamboo: Float32Array.from({ length: 9 }, (_, i) => i - 4),
    breeze: Float32Array.from({ length: 9 }, (_, i) => -2 * i),
    water: Float32Array.from({ length: 9 }, (_, i) => -20 + i),
  }
  const layerEnvDb = Object.fromEntries(
    NEW_LAYERS.map((cat) => [cat, Float32Array.from({ length: 9 }, () => -120)]),
  ) as Record<NewLayer, Float32Array>
  const layerClips = Object.fromEntries(NEW_LAYERS.map((cat) => [cat, -1])) as Record<NewLayer, number>
  const zeros = Float32Array.from({ length: 9 }, () => 0)
  const layerPhoneDb = Object.fromEntries(
    NEW_LAYERS.map((cat) => [cat, Float32Array.from({ length: 9 }, () => -120)]),
  ) as Record<NewLayer, Float32Array>
  return {
    seed: 1,
    dur,
    ctrlRate: 2,
    bedIrSeed: 1,
    stages: [],
    envDb,
    bedOutDb: Float32Array.from({ length: 9 }, (_, i) => -i),
    bedPhoneDb: Float32Array.from({ length: 9 }, () => -30),
    bedRefDb: -30,
    layerEnvDb,
    layerClips,
    layerPhoneDb,
    refPhoneDb: Float32Array.from({ length: 9 }, () => -30),
    ambPhoneDb: Float32Array.from({ length: 9 }, () => -30),
    pocketDb: zeros,
    lpHz: Float32Array.from({ length: 9 }, () => 12000),
    residency: [],
    segments: [],
    lulls: [],
    pockets: [],
    phrases: [],
    bells: [],
    endBell: dur,
    quietMin: 0.35,
  }
}

function engineProbe(): EngineProbe {
  const engine = new SampleEngine() as unknown as EngineProbe
  engine.manifest = M
  engine.buffers = { bamboo: {}, breeze: {}, water: {} }
  return engine
}

function curve(gain: GainProbe) {
  expect(gain.gain.setValueCurveAtTime).toHaveBeenCalledTimes(1)
  return gain.gain.setValueCurveAtTime.mock.calls[0]
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('SampleEngine 包络切片', () => {
  it('整场包络从 floor(offset × rate) 起切，dB 与素材增益恢复都逐点保留', () => {
    const engine = engineProbe()
    const graph = graphProbe()
    const plan = planProbe()
    engine.applyEnvelopes(graph, plan, 10, 1.25)

    // i0 = floor(1.25 × 2) = 2，所以 start = 11，余下 7 点跨 3 秒。
    for (const layer of ['bamboo', 'breeze', 'water'] as Layer[]) {
      const [values, start, duration] = curve(graph.layerGain[layer])
      expect(start).toBe(11)
      expect(duration).toBe(3)
      expect(values).toHaveLength(7)
      for (let k = 0; k < 7; k++) {
        expect(values[k]).toBe(Math.fround(10 ** ((plan.envDb[layer][k + 2] + M.files[layer].gainDb) / 20)))
      }
    }
    const [out, start, duration] = curve(graph.bedOut)
    expect(start).toBe(11)
    expect(duration).toBe(3)
    for (let k = 0; k < 7; k++) expect(out[k]).toBe(Math.fround(10 ** (-(k + 2) / 20)))
  })

  it('流式 span 与整场使用同一控制网格，并把首点立即写入 param.value', () => {
    const engine = engineProbe()
    const graph = graphProbe()
    const plan = planProbe()
    engine.applyEnvelopesSpan(graph, plan, 0.75, 2.25)

    // i0 = ceil(0.75 × 2) = 2；i1 = ceil(2.25 × 2) + 1 = 6。
    for (const layer of ['bamboo', 'breeze', 'water'] as Layer[]) {
      const [values, start, duration] = curve(graph.layerGain[layer])
      expect(start).toBe(0.25)
      expect(duration).toBe(2)
      expect(values).toHaveLength(5)
      expect(graph.layerGain[layer].gain.value).toBeCloseTo(values[0], 10)
      for (let k = 0; k < 5; k++) {
        expect(values[k]).toBe(Math.fround(10 ** ((plan.envDb[layer][k + 2] + M.files[layer].gainDb) / 20)))
      }
    }
    expect(graph.bedOut.gain.value).toBeCloseTo(curve(graph.bedOut)[0][0], 10)
  })
})

describe('SampleEngine 纹理 ADSR', () => {
  it('正常片段使用 64 点正弦淡入／余弦淡出，逐点等功率', () => {
    vi.stubGlobal('AudioContext', ContextProbe)
    const engine = engineProbe()
    const ctx = new ContextProbe()
    engine.ctx = ctx
    const graph = graphProbe()
    const segment: TextureSegment = { layer: 'bamboo', at: 10, offset: 5, len: 20, xf: 4, swapLR: false }
    engine.scheduleSegment(ctx, graph, segment, 10)

    expect(ctx.gains).toHaveLength(1)
    const gain = ctx.gains[0].gain
    expect(gain.setValueCurveAtTime).toHaveBeenCalledTimes(2)
    const fadeIn = gain.setValueCurveAtTime.mock.calls[0]
    const fadeOut = gain.setValueCurveAtTime.mock.calls[1]
    expect(fadeIn.slice(1)).toEqual([10, 4])
    expect(fadeOut.slice(1)).toEqual([26, 4])
    expect(fadeIn[0]).toHaveLength(64)
    expect(fadeOut[0]).toHaveLength(64)
    expect(fadeIn[0][0]).toBe(0)
    expect(fadeIn[0][63]).toBe(1)
    expect(fadeOut[0][0]).toBe(1)
    expect(fadeOut[0][63]).toBeCloseTo(0, 6)
    for (let i = 0; i < 64; i++) expect(fadeIn[0][i] ** 2 + fadeOut[0][i] ** 2).toBeCloseTo(1, 5)
    expect(ctx.sources[0].start).toHaveBeenCalledWith(10, 5, 20)
  })

  it('续播落在淡入中时，从当前正弦值接回 1，再按原时刻淡出', () => {
    vi.stubGlobal('AudioContext', ContextProbe)
    const engine = engineProbe()
    const ctx = new ContextProbe()
    engine.ctx = ctx
    const graph = graphProbe()
    const segment: TextureSegment = { layer: 'bamboo', at: 10, offset: 5, len: 20, xf: 4, swapLR: false }
    engine.scheduleSegment(ctx, graph, segment, 10, 2)

    const gain = ctx.gains[0].gain
    expect(gain.setValueAtTime.mock.calls[0][0]).toBeCloseTo(Math.SQRT1_2, 12)
    expect(gain.setValueAtTime.mock.calls[0][1]).toBe(12)
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, 14)
    const fadeOut = curve(ctx.gains[0])
    expect(fadeOut.slice(1)).toEqual([26, 4])
    expect(ctx.sources[0].start).toHaveBeenCalledWith(12, 7, 18)
  })

  it('续播落在淡出中时，从当前余弦值线性接到原片段终点', () => {
    vi.stubGlobal('AudioContext', ContextProbe)
    const engine = engineProbe()
    const ctx = new ContextProbe()
    engine.ctx = ctx
    const graph = graphProbe()
    const segment: TextureSegment = { layer: 'bamboo', at: 10, offset: 5, len: 20, xf: 4, swapLR: false }
    engine.scheduleSegment(ctx, graph, segment, 10, 18)

    const gain = ctx.gains[0].gain
    expect(gain.setValueAtTime).toHaveBeenCalledWith(Math.SQRT1_2, 28)
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 30)
    expect(gain.setValueCurveAtTime).not.toHaveBeenCalled()
    expect(ctx.sources[0].start).toHaveBeenCalledWith(28, 23, 2)
  })
})

describe('SampleEngine 播放时钟与后台恢复加固', () => {
  it('getElapsedSec 按 AudioContext 时钟单调推进，首段未就绪或暂停时冻结在 offset', () => {
    const engine = engineProbe()
    const ctx = new ContextProbe()
    engine.ctx = ctx
    engine.plan = planProbe(60)
    engine.streamMode = true
    engine.offset = 12
    engine.t0 = 10
    engine._playing = true
    engine.streamStarted = false

    // 流式首段渲染中：保持 offset 不前冲
    ctx.currentTime = 25
    expect(engine.getElapsedSec()).toBe(12)

    // 首段就绪后：按 ctx.currentTime - t0 推进，并限制在 [offset, dur]
    engine.streamStarted = true
    expect(engine.getElapsedSec()).toBe(15)
    ctx.currentTime = 90
    expect(engine.getElapsedSec()).toBe(60)

    // 暂停后冻结
    engine._playing = false
    engine.offset = 15
    ctx.currentTime = 120
    expect(engine.getElapsedSec()).toBe(15)
  })

  it('resumeContext 兼容 WebKit interrupted 状态并设置 iOS audioSession = playback', () => {
    const audioSession = { type: 'ambient' }
    vi.stubGlobal('navigator', { audioSession })
    const engine = engineProbe()
    const ctx = new ContextProbe()
    ctx.state = 'interrupted'
    engine.ctx = ctx

    engine.resumeContext()
    expect(audioSession.type).toBe('playback')
    expect(ctx.resume).toHaveBeenCalledTimes(1)
  })

  it('playStream 在最后一段 onended 时主动触发会话自然结束回调，且中间段 onended 可接力唤醒渲染', async () => {
    vi.stubGlobal('document', { visibilityState: 'hidden' })
    const engine = engineProbe()
    const ctx = new ContextProbe()
    engine.ctx = ctx
    engine.streamMode = true
    engine.plan = planProbe(120) // > STREAM_LEAD (60s)，会进入 sleep 等待接力
    engine.ensureMaterial = vi.fn(async () => undefined)
    engine.releaseMaterial = vi.fn()
    const renderCalls: Array<[number, number]> = []
    engine.renderSpan = vi.fn(async (aF: number, bF: number) => {
      renderCalls.push([aF / ctx.sampleRate, bF / ctx.sampleRate])
      return {}
    })
    const onEnded = vi.fn()
    engine.setOnEnded(onEnded)

    await engine.playStream()
    // 等微任务把超出 STREAM_LEAD 前的初始几段渲完并进入等待
    for (let i = 0; i < 10; i++) await Promise.resolve()
    const countBeforeEnd = renderCalls.length
    expect(countBeforeEnd).toBeGreaterThanOrEqual(2)
    expect(countBeforeEnd).toBeLessThan(6) // 还没渲完 120s

    // 模拟锁屏推进时钟：定时器未触发，由前段 src.onended 接力唤醒下一段渲染
    ctx.currentTime = 45
    const firstSrc = ctx.sources[0]
    firstSrc.onended?.()
    for (let i = 0; i < 10; i++) await Promise.resolve()
    expect(renderCalls.length).toBeGreaterThan(countBeforeEnd)

    // 推进到最后并让所有缓冲自然播完 → 触发 onEnded
    ctx.currentTime = 120
    while (ctx.sources.length > 0) {
      const s = ctx.sources.shift()!
      s.onended?.()
      for (let i = 0; i < 5; i++) await Promise.resolve()
    }
    expect(onEnded).toHaveBeenCalledTimes(1)
    engine.stopImmediate()
  })
})
