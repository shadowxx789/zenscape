/**
 * SampleEngine — 竹间息 v2 发声层（真实录音采样）。
 *
 * 程序只决定「何时、何处、多大」（plan.ts，纯函数，按种子可复现）；
 * 声音全部来自 public/audio/v2 的真实录音（ab-demo/export_assets.py 导出）。
 * 定稿参考：ab-demo/ZenScape_R8_Cpp6_s64.mp3（Eric 认可的 C++6）。
 *
 * 信号链：
 *   竹叶 / 微风 / 水 的随机片段（等功率交叉）→ 各层包络 → bedSum
 *     → 大空间（真立体声卷积，含干声）→ bedOut（深静 + 结尾退场 + 开头淡入）→ natureGain ─┐
 *   古琴单音 → 空气低通 → 远处空间（单声道卷积，含干声）→ 音量 → 定位 ─┐                    │
 *   钟       → 微调音高 → 空气低通 → 远处空间（真立体声卷积）→ 音量 ──┴→ eventGain ───────┤
 *                                                                     masterGain → limiter → fadeGain → 输出
 *
 * 播放时用 10s 预调度（lookahead），只为即将发声的片段/音符建节点，放完即断开——手机上同时只有几条卷积在跑。
 * 离线渲染（OfflineAudioContext）一次性排完整段，用于和 Python 参考版做同一套门槛验收。
 */
import { AudioDiagnostics } from '../AudioDiagnostics'
import type { RecentEvent } from '../AudioEngine'
import { enablePlaybackAudioSession } from '../nowPlaying'
import type { SchedulerParams } from '../scheduler'
import { getModePreset } from '../soundscapes'
import type { Mode } from '../../types'
import { planSession, type Layer, type NewLayer, type SessionPlan, type SoundscapeManifest, type TextureSegment, type QinNote, type BellStrike, NEW_LAYERS } from './plan'
import { presetFor, type Density } from './preset'
import { newSeed } from './rng'
import { MaterialPool } from './material'
import { buildSpaceIR, connectTrueStereo } from './space'

/** 预调度窗口。后台标签页的定时器会被节流到每秒一次甚至更慢，留 20s 余量；同时在场的节点仍只有十来个 */
const LOOKAHEAD = 20 // 秒
const TICK_MS = 1000
const FADE_OUT = 3
/**
 * 流式预渲染（?render=stream / bgtest H、I）：整段声音不再实时算，而是分段用 OfflineAudioContext 渲好，
 * 实时线程只放现成的 AudioBuffer（和 bgtest B 一样轻）。手机后台 CPU 被压低时，只要离线渲染平均跑得比实时快就不断。
 */
const STREAM_FIRST = 8 // 秒：第一段短，起播快
const STREAM_SEG = 30 // 秒：之后每段（每段 48kHz 立体声 ≈ 11.5MB）
const STREAM_LEAD = 60 // 秒：最多提前渲染这么多（控制内存）
/** 每段前面至少多渲的秒数：底层混响尾巴（rt60 2.6s → IR ≈ 3.7s）+ 限幅器状态。还在响的琴 / 钟另按其起点往前补 */
const STREAM_PREROLL = 4
/** 输出补偿：参考版整体约 -38 LUFS，手机上偏轻；默认主音量下抬 8dB，比例不变 */
const MAKEUP_DB = 8
/** 琴远处链的固定参数（C++6 定稿 QIN_FAR：predelay 0.09 / lp 3000；airLp、rt60、干湿在乐谱每个音里） */
const QIN_PREDELAY = 0.09
const QIN_LP = 3000

const db = (x: number) => Math.pow(10, x / 20)

type Buffers = {
  bamboo: AudioBuffer
  breeze: AudioBuffer
  water: AudioBuffer
  bell: AudioBuffer
  qin: AudioBuffer[]
}

type Graph = {
  layerGain: Record<Layer, GainNode>
  /** 一程新层的每类增益（包络见 plan.layerEnvDb） */
  newLayerGain: Record<NewLayer, GainNode>
  layersSum: GainNode
  /** 床层低通（见雾 9k→2.5k 扫暗，接在 bedRev 之后）与新层低通，同吃 plan.lpHz */
  lpBed: BiquadFilterNode
  lpLayers: BiquadFilterNode
  bedSum: GainNode
  bedOut: GainNode
  nature: GainNode
  events: GainNode
  master: GainNode
  shelf: BiquadFilterNode
  limiter: DynamicsCompressorNode
  fade: GainNode
  /** 底层大空间的卷积 / 声道互换节点 */
  bedRev: AudioNode[]
}

export class SampleEngine {
  /** v2 的阶段变化已经写进乐谱，SessionView 不再按阶段改滑杆 */
  readonly ownsDynamics = true

  private ctx: AudioContext | null = null
  private manifest: SoundscapeManifest | null = null
  private buffers: Buffers | null = null
  private loading: Promise<void> | null = null
  private graph: Graph | null = null
  private plan: SessionPlan | null = null

  private mode: Mode = 'meditate'
  private density: Density = 'mid'
  private durationSec = 600
  private seed = newSeed()
  private offset = 0 // 会话内已播放的秒数（暂停时记住）
  private t0 = 0 // ctx 时间里的会话 0 秒
  private cursor = 0 // 已排到会话内的哪一秒
  private timer: ReturnType<typeof setInterval> | null = null
  private live: AudioNode[][] = []
  private pending: ReturnType<typeof setTimeout>[] = []
  private _playing = false
  private _fading = false
  private fadeToken = 0
  private playToken = 0
  private onEndedCallback: (() => void) | null = null

  private _masterVolume = 0.48
  private _natureLevel = 0.62
  private _instrumentLevel = 0.42
  private _spatialLevel = 0.44
  private _brightness = 0.44
  private _ambientMuted = false
  private _eventsSolo = false
  private _recent: RecentEvent[] = []
  private _diagnostics: AudioDiagnostics | null = null

  get playing() {
    return this._playing
  }
  get diagnostics() {
    return this._diagnostics
  }
  get ambientMuted() {
    return this._ambientMuted
  }
  get eventsSolo() {
    return this._eventsSolo
  }
  get currentPlan(): SessionPlan | null {
    return this.plan
  }
  /** 诊断用（?diag=1）：读 playbackStats */
  get context(): AudioContext | null {
    return this.ctx
  }

  /** 默认流式预渲染（安卓 Chrome 后台实时混响会断，真机验证 H 模式不断）；?render=live 回到实时引擎 */
  private streamMode = !(typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('render') === 'live')
  private streamFade: GainNode | null = null
  private streamSrcs: AudioBufferSourceNode[] = []
  private streamToken = 0
  private streamStarted = false
  private streamWake: (() => void) | null = null
  /** 诊断：渲染耗时 / 音频时长（前台、后台分开）；最小余量（已渲到 − 播放位置）；迟到段数 */
  readonly streamStats = { fgWall: 0, fgAudio: 0, bgWall: 0, bgAudio: 0, minLead: Infinity, late: 0 }
  /** 素材驻留池：解码结果只从这里进出（按段驻留见 JOURNEY_SPEC §5.1） */
  private readonly pool = new MaterialPool<AudioBuffer>((file) => decode(this.ctx!, file))
  /** 一程新层 + 第二口钟的驻留素材（按段预取 / 释放；layerBufs 是当前驻留着的解码结果） */
  private layerBufs = new Map<string, AudioBuffer>()
  /** 预取提前量：≥ 渲染 lead 60s + 交叉淡化 40s（JOURNEY_SPEC §5.1） */
  private static readonly LAYER_LEAD = 110

  /** 素材按段驻留：把 [pos, pos+lead] 窗口内要用的素材解码驻留（去重、并发安全） */
  private async ensureMaterial(pos: number, horizon: number): Promise<void> {
    const plan = this.plan
    if (!plan || !plan.residency.length) return
    const files: string[] = []
    for (const r of plan.residency) {
      if (r.from <= horizon && r.to >= pos - 5 && !this.layerBufs.has(r.file)) files.push(r.file)
    }
    if (!files.length) return
    const got = await this.pool.ensure(files)
    for (const [f, b] of got) if (b) this.layerBufs.set(f, b)
  }

  /** 段尾淡出后释放：素材只在驻留表里被引用，已排程的节点拿着自己的引用继续响 */
  private releaseMaterial(pos: number): void {
    const plan = this.plan
    if (!plan) return
    const done: string[] = []
    for (const r of plan.residency) {
      if (r.to + 5 < pos && this.layerBufs.has(r.file)) done.push(r.file)
    }
    if (!done.length) return
    this.pool.release(done)
    for (const f of done) this.layerBufs.delete(f)
  }

  setStreamMode(on: boolean): void {
    this.streamMode = on
  }

  setOnEnded(cb: (() => void) | null): void {
    this.onEndedCallback = cb
  }

  /** 当前会话真实已播放秒数（音频时钟为准，暂停或首段尚未出声时返回冻结位置） */
  getElapsedSec(): number {
    const limit = this.plan?.dur ?? this.durationSec
    if (this._playing && !this._fading && this.ctx && (!this.streamMode || this.streamStarted)) {
      return Math.max(this.offset, Math.min(limit, this.ctx.currentTime - this.t0))
    }
    return Math.max(0, Math.min(limit, this.offset))
  }

  // ───────────────────────── 会话

  /** 新会话：新种子，从 0 秒开始。SessionView 挂载 / 再来一次时调用。疏密开始前定，播放中不改 */
  prepareSession(mode: Mode, durationSec: number, density: Density = 'mid', seed = newSeed()): void {
    this.stopImmediate()
    this.mode = mode
    this.density = density
    this.durationSec = durationSec
    this.seed = seed
    this.offset = 0
    this.plan = null
    void this.load().catch(() => undefined)
  }

  setMode(mode: Mode): void {
    if (mode === this.mode) return
    this.mode = mode
    this.plan = null // 下次播放按新模式重排（同一种子）
  }

  async play(): Promise<void> {
    const token = ++this.playToken
    enablePlaybackAudioSession()
    await this.ensureRunning()
    await this.load()
    if (this.playToken !== token) return
    this.stopImmediate()
    const ctx = this.ctx!
    const M = this.manifest!
    if (!this.plan) this.plan = planSession(this.seed, this.durationSec, presetFor(this.mode, this.density), M)
    if (this.offset >= this.plan.dur - 0.5) this.offset = 0
    if (this.streamMode) return this.playStream()

    const g = this.buildGraph(ctx, ctx.destination)
    this.graph = g
    const now = ctx.currentTime + 0.12
    this.t0 = now - this.offset
    this.cursor = this.offset
    g.fade.gain.setValueAtTime(0, now)
    g.fade.gain.linearRampToValueAtTime(1, now + (this.offset > 0 ? 1.5 : 0.5))
    this.applyEnvelopes(g, this.plan, this.t0, this.offset)
    this.applyLevels(true)
    await this.ensureMaterial(this.offset, this.offset + SampleEngine.LAYER_LEAD)

    this._playing = true
    this.scheduleUntil(this.offset + LOOKAHEAD)
    this.timer = setInterval(() => this.tick(), TICK_MS)
  }

  stop(): void {
    const fadeNode = this.graph?.fade ?? this.streamFade
    if (!this._playing || !this.ctx || !fadeNode) {
      this.playToken++
      this._playing = false
      return
    }
    if (this._fading) return
    this._fading = true
    const ctx = this.ctx
    const now = ctx.currentTime
    if (!this.streamMode || this.streamStarted) {
      this.offset = Math.max(0, Math.min(this.plan?.dur ?? this.durationSec, now - this.t0))
    }
    const fg = fadeNode.gain
    fg.cancelScheduledValues(now)
    fg.setValueAtTime(fg.value, now)
    fg.linearRampToValueAtTime(0, now + FADE_OUT)
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    const token = ++this.fadeToken
    setTimeout(() => {
      if (this.fadeToken !== token) return
      this.stopImmediate()
      this._fading = false
    }, FADE_OUT * 1000)
  }

  /** 立即停声，记住暂停位置；进度由 prepareSession 重置 */
  stopImmediate(): void {
    if (this.ctx && (this.graph || this.streamFade) && this._playing && !this._fading && (!this.streamMode || this.streamStarted)) {
      this.offset = Math.max(0, Math.min(this.plan?.dur ?? this.durationSec, this.ctx.currentTime - this.t0))
    }
    this.playToken++
    this.streamToken++
    this.streamStarted = false
    const wake = this.streamWake
    this.streamWake = null
    wake?.()
    for (const src of this.streamSrcs) disconnectAll([src])
    this.streamSrcs = []
    if (this.streamFade) {
      disconnectAll([this.streamFade])
      this.streamFade = null
    }
    this.fadeToken++
    this._fading = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const id of this.pending) clearTimeout(id)
    this.pending = []
    for (const nodes of this.live) disconnectAll(nodes)
    this.live = []
    if (this.graph) {
      const g = this.graph
      disconnectAll([
        ...Object.values(g.layerGain),
        ...Object.values(g.newLayerGain),
        g.layersSum,
        g.lpBed,
        g.lpLayers,
        g.bedSum,
        ...g.bedRev,
        g.bedOut,
        g.nature,
        g.events,
        g.master,
        g.shelf,
        g.limiter,
        g.fade,
      ])
      this.graph = null
    }
    this._playing = false
  }

  private finishPlayback(): void {
    if (!this._playing || this._fading) return
    const limit = this.plan?.dur ?? this.durationSec
    this.offset = limit
    this._playing = false
    this.stopImmediate()
    this.onEndedCallback?.()
  }

  dispose(): void {
    this.stopImmediate()
    this._diagnostics?.dispose()
    this._diagnostics = null
    void this.ctx?.close()
    this.ctx = null
    this.pool.releaseAll()
    this.layerBufs.clear()
    this.buffers = null
    this.loading = null
  }

  private isResumable(): boolean {
    if (!this.ctx) return false
    const state = this.ctx.state as string
    return state === 'suspended' || state === 'interrupted'
  }

  resumeContext(): void {
    enablePlaybackAudioSession()
    if (this.isResumable()) this.ctx!.resume().catch(() => undefined)
    const wake = this.streamWake
    this.streamWake = null
    wake?.()
  }

  // ───────────────────────── 滑杆（比例都相对于该模式的默认值：默认值 = 定稿声音）

  setMasterVolume(v: number): void {
    this._masterVolume = clamp01(v)
    this.applyLevels()
  }
  setNatureLevel(v: number): void {
    this._natureLevel = clamp01(v)
    this.applyLevels()
  }
  setInstrumentLevel(v: number): void {
    this._instrumentLevel = clamp01(v)
    this.applyLevels()
  }
  /** 空间：古琴左右散开的程度（0 = 居中，默认 = 定稿） */
  setSpatialLevel(v: number): void {
    this._spatialLevel = clamp01(v)
  }
  /** 明亮：3kHz 以上高架 ±6dB（默认 = 0dB = 定稿） */
  setBrightness(v: number): void {
    this._brightness = clamp01(v)
    this.applyLevels()
  }
  setReverbWet(): void {
    /* v2 的空间由定稿参数决定 */
  }
  setSchedulerParams(_p: Partial<SchedulerParams>): void {
    void _p /* v2 的事件由乐谱决定 */
  }

  muteAmbient(muted: boolean): void {
    this._ambientMuted = muted
    this.applyLevels()
  }
  soloEvents(solo: boolean): void {
    this._eventsSolo = solo
    this.muteAmbient(solo)
  }
  getRecentEvents(): RecentEvent[] {
    return [...this._recent]
  }

  /** dev：立即敲一下（用乐谱里的第一个参数） */
  triggerEvent(type: 'temple_bell' | 'guqin_harmonic'): void {
    if (!this.ctx || !this.graph || !this.plan || !this.buffers) return
    const when = this.ctx.currentTime + 0.05
    const main = this.plan.bells.find((b) => b.clip < 0) ?? this.plan.bells[0]
    if (type === 'temple_bell' && main) this.scheduleBell(this.ctx, this.graph, main, when)
    const n = this.plan.phrases[0]?.notes[0]
    if (type === 'guqin_harmonic' && n) this.scheduleQin(this.ctx, this.graph, n, when)
    this.record(type, 0, 0)
  }

  // ───────────────────────── 离线渲染（验收用）

  /** 用 OfflineAudioContext 把整段渲染出来；返回立体声 PCM。与实时播放走同一套节点与参数（滑杆取默认） */
  async renderOffline(
    seed: number,
    durSec: number,
    mode: Mode = 'meditate',
    sampleRate = 48000,
    layers: { bed?: boolean; events?: boolean } = {},
    density: Density = 'mid',
  ): Promise<{ plan: SessionPlan; buffer: AudioBuffer }> {
    const M = await fetchManifest()
    const ctx = new OfflineAudioContext(2, Math.ceil(durSec * sampleRate), sampleRate)
    const buffers = await decodeAll(ctx, M)
    const layerBufs = await decodeLayerFiles(ctx, M)
    const plan = planSession(seed, durSec, presetFor(mode, density), M)
    const saved = { b: this.buffers, m: this.manifest, mode: this.mode, density: this.density, lb: this.layerBufs }
    this.buffers = buffers
    this.layerBufs = layerBufs
    this.manifest = M
    this.mode = mode
    this.density = density
    const def = getModePreset(mode).sound
    const levels = { master: def.masterVolume, nature: def.natureLevel, inst: def.instrumentLevel, sp: def.spatialLevel, br: def.brightness }
    const keep = [this._masterVolume, this._natureLevel, this._instrumentLevel, this._spatialLevel, this._brightness] as const
    ;[this._masterVolume, this._natureLevel, this._instrumentLevel, this._spatialLevel, this._brightness] = [levels.master, levels.nature, levels.inst, levels.sp, levels.br]
    try {
      const g = this.buildGraph(ctx, ctx.destination, true)
      g.fade.gain.value = 1
      this.applyEnvelopes(g, plan, 0, 0)
      this.setStaticLevels(g, true)
      if (layers.bed !== false) for (const s of plan.segments) this.scheduleSegment(ctx, g, s, s.at)
      if (layers.events !== false) {
        for (const p of plan.phrases) for (const n of p.notes) this.scheduleQin(ctx, g, n, n.at)
        for (const b of plan.bells) this.scheduleBell(ctx, g, b, b.at)
      }
      const buffer = await ctx.startRendering()
      return { plan, buffer }
    } finally {
      this.buffers = saved.b
      this.layerBufs = saved.lb
      this.manifest = saved.m
      this.mode = saved.mode
      this.density = saved.density
      ;[this._masterVolume, this._natureLevel, this._instrumentLevel, this._spatialLevel, this._brightness] = keep
    }
  }

  // ───────────────────────── 内部：加载

  private async ensureRunning(): Promise<void> {
    enablePlaybackAudioSession()
    if (!this.ctx) this.initContext()
    if (this.isResumable()) await this.ctx!.resume()
  }

  private initContext(): void {
    const Ctor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) throw new Error('当前浏览器不支持 Web Audio API，请尝试使用 Chrome 或 Safari')
    // 'playback'：要大缓冲（桌面 Chrome 实测每次回调 5.3ms → 21ms）。
    // 浏览器进后台、音频线程被降级时，单次回调偶尔超时也不至于掉块；这是冥想底声，多 20ms 延迟听不出来。
    this.ctx = new Ctor({ latencyHint: 'playback' })
    this._diagnostics = new AudioDiagnostics(this.ctx)
    this.ctx.addEventListener('statechange', () => {
      if (!this.ctx || !this._playing) return
      if (this.isResumable()) {
        this.ctx.resume().catch(() => undefined)
      } else if (this.ctx.state === 'running') {
        const wake = this.streamWake
        this.streamWake = null
        wake?.()
      }
    })
  }

  private load(): Promise<void> {
    if (this.buffers && this.manifest) return Promise.resolve()
    if (this.loading) return this.loading
    if (!this.ctx) this.initContext()
    this.loading = (async () => {
      const M = this.manifest ?? (await fetchManifest())
      const files = [
        M.files.bamboo.file,
        M.files.breeze.file,
        M.files.water.file,
        M.files.bell.file,
        ...M.qin.clips.map((c) => c.file),
      ]
      const bufs = await this.pool.ensure(files)
      this.buffers = {
        bamboo: bufs.get(files[0])!,
        breeze: bufs.get(files[1])!,
        water: bufs.get(files[2])!,
        bell: bufs.get(files[3])!,
        qin: M.qin.clips.map((_, i) => bufs.get(files[4 + i])!),
      }
      this.manifest = M
    })().catch((err) => {
      this.loading = null
      throw new Error(`声音素材加载失败：${err instanceof Error ? err.message : String(err)}`)
    })
    return this.loading
  }

  /** 素材按段驻留：离开会话视图时全部释放（≈90MB PCM 当场还给系统）。
   *  manifest（5KB）留下；下次进会话 load() 重新解码。 */
  unloadMaterial(): void {
    this.stopImmediate()
    this.pool.releaseAll()
    this.layerBufs.clear()
    this.buffers = null
    this.loading = null
  }

  // ───────────────────────── 内部：图

  private buildGraph(ctx: BaseAudioContext, dest: AudioNode, offline = false): Graph {
    const M = this.manifest!
    const S = M.bed.space
    const fade = ctx.createGain()
    fade.gain.value = 0
    fade.connect(dest)
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -1
    limiter.knee.value = 0
    limiter.ratio.value = 20
    limiter.attack.value = 0.001
    limiter.release.value = 0.1
    limiter.connect(fade)
    const shelf = ctx.createBiquadFilter()
    shelf.type = 'highshelf'
    shelf.frequency.value = 3000
    shelf.connect(limiter)
    const master = ctx.createGain()
    master.connect(shelf)
    const nature = ctx.createGain()
    nature.connect(master)
    const events = ctx.createGain()
    events.connect(master)

    const bedOut = ctx.createGain()
    bedOut.connect(nature)
    const bedSum = ctx.createGain()
    // 床层低通：混响之后、深静 / 结尾退场之前（Python tv_lowpass 乘在 space 后的 bed 上）
    const lpBed = ctx.createBiquadFilter()
    lpBed.type = 'lowpass'
    lpBed.Q.value = Math.SQRT1_2
    lpBed.frequency.value = 20000
    lpBed.connect(bedOut)
    const bedRev = connectTrueStereo(
      ctx,
      bedSum,
      buildSpaceIR(ctx, { rt60: S.rt60, wet: S.wet, dry: S.dry, predelay: S.predelay, lp: S.lp }, this.plan?.bedIrSeed ?? 1, 'stereo'),
      lpBed,
    )
    const layerGain = {
      bamboo: ctx.createGain(),
      breeze: ctx.createGain(),
      water: ctx.createGain(),
    } as Record<Layer, GainNode>
    for (const k of Object.keys(layerGain) as Layer[]) layerGain[k].connect(bedSum)
    // 一程新层：等功率交叉的片段 → 每类增益 → 汇到 layersSum → 低通 → nature。
    // 新层不走床层混响（Python 里 mix = bed(已混响) + x(干)），但同吃 lpHz 与结尾退场（在 plan.layerEnvDb 里）
    const layersSum = ctx.createGain()
    const lpLayers = ctx.createBiquadFilter()
    lpLayers.type = 'lowpass'
    lpLayers.Q.value = Math.SQRT1_2
    lpLayers.frequency.value = 20000
    layersSum.connect(lpLayers)
    lpLayers.connect(nature)
    const newLayerGain = {} as Record<NewLayer, GainNode>
    for (const cat of NEW_LAYERS) {
      const g2 = ctx.createGain()
      g2.gain.value = 0
      g2.connect(layersSum)
      newLayerGain[cat] = g2
    }

    if (!offline && this._diagnostics) {
      this._diagnostics.attachProbe('master', master)
      this._diagnostics.attachProbe('ambientBus', nature)
      this._diagnostics.attachProbe('eventBus', events)
      this._diagnostics.attachProbe('limiter', limiter)
    }
    return { layerGain, newLayerGain, layersSum, lpBed, lpLayers, bedSum, bedOut, nature, events, master, shelf, limiter, fade, bedRev }
  }

  /** 把各层包络从会话 offset 秒起写成 AudioParam 曲线 */
  private applyEnvelopes(g: Graph, plan: SessionPlan, t0: number, offset: number): void {
    const M = this.manifest!
    const R = plan.ctrlRate
    const i0 = Math.min(plan.envDb.bamboo.length - 2, Math.floor(offset * R))
    const start = t0 + i0 / R
    const len = plan.envDb.bamboo.length - i0
    const dur = (len - 1) / R
    for (const layer of ['bamboo', 'breeze', 'water'] as Layer[]) {
      const restore = M.files[layer].gainDb
      const curve = new Float32Array(len)
      for (let k = 0; k < len; k++) curve[k] = db(plan.envDb[layer][i0 + k] + restore)
      g.layerGain[layer].gain.setValueCurveAtTime(curve, start, dur)
    }
    const out = new Float32Array(len)
    for (let k = 0; k < len; k++) out[k] = db(plan.bedOutDb[i0 + k])
    g.bedOut.gain.setValueCurveAtTime(out, start, dur)
    this.applyLayerEnvelopes(g, plan, start, i0, len)
  }

  /** 新层增益 + 低通频率曲线（与 applyEnvelopes 同一段网格） */
  private applyLayerEnvelopes(g: Graph, plan: SessionPlan, start: number, i0: number, len: number): void {
    const M = this.manifest!
    const dur = (len - 1) / plan.ctrlRate
    for (const cat of NEW_LAYERS) {
      const clipIdx = plan.layerClips[cat]
      if (clipIdx === undefined || clipIdx < 0) continue
      const clips = M.layers?.[cat]?.clips
      if (!clips) continue
      const restore = clips[clipIdx]?.gainDb ?? 0
      const curve = new Float32Array(len)
      for (let k = 0; k < len; k++) curve[k] = db(plan.layerEnvDb[cat][i0 + k] + restore)
      g.newLayerGain[cat].gain.setValueCurveAtTime(curve, start, dur)
    }
    const lp = new Float32Array(len)
    for (let k = 0; k < len; k++) lp[k] = Math.min(plan.lpHz[i0 + k], 20000)
    g.lpBed.frequency.setValueCurveAtTime(lp, start, dur)
    g.lpLayers.frequency.setValueCurveAtTime(lp, start, dur)
  }

  private levels() {
    const def = getModePreset(this.mode).sound
    const ratio = (v: number, d: number) => (d > 0 ? v / d : 1)
    return {
      master: ratio(this._masterVolume, def.masterVolume) * db(MAKEUP_DB),
      nature: this._ambientMuted ? 0 : ratio(this._natureLevel, def.natureLevel),
      events: ratio(this._instrumentLevel, def.instrumentLevel),
      shelfDb: (this._brightness - def.brightness) * 12,
      spread: ratio(this._spatialLevel, def.spatialLevel),
    }
  }

  private setStaticLevels(g: Graph, offline: boolean): void {
    const L = this.levels()
    g.master.gain.value = offline ? 1 : L.master
    g.nature.gain.value = L.nature
    g.events.gain.value = L.events
    g.shelf.gain.value = offline ? 0 : L.shelfDb
  }

  private applyLevels(immediate = false): void {
    const g = this.graph
    const ctx = this.ctx
    if (!g || !ctx) return
    if (immediate) return this.setStaticLevels(g, false)
    const L = this.levels()
    const now = ctx.currentTime
    g.master.gain.setTargetAtTime(L.master, now, 0.08)
    g.nature.gain.setTargetAtTime(L.nature, now, 0.08)
    g.events.gain.setTargetAtTime(L.events, now, 0.08)
    g.shelf.gain.setTargetAtTime(L.shelfDb, now, 0.1)
  }

  // ───────────────────────── 内部：流式预渲染

  private async playStream(): Promise<void> {
    const ctx = this.ctx!
    const plan = this.plan!
    const sr = ctx.sampleRate
    const fade = ctx.createGain()
    fade.gain.value = 0
    fade.connect(ctx.destination)
    this.streamFade = fade
    const token = ++this.streamToken
    this.streamStarted = false
    const st = this.streamStats
    Object.assign(st, { fgWall: 0, fgAudio: 0, bgWall: 0, bgAudio: 0, minLead: Infinity, late: 0 })
    const startF = Math.round(this.offset * sr)
    const durF = Math.floor(plan.dur * sr)
    this.t0 = ctx.currentTime - this.offset // 第一段到之前就暂停时，offset 不至于乱跳
    this._playing = true
    let t0: number | null = null
    let nextF = startF
    const wake = () => {
      const fn = this.streamWake
      this.streamWake = null
      fn?.()
    }
    const sleepOrWake = (ms: number) =>
      new Promise<void>((resolve) => {
        let settled = false
        const done = () => {
          if (settled) return
          settled = true
          clearTimeout(id)
          if (this.streamWake === done) this.streamWake = null
          resolve()
        }
        const id = setTimeout(done, ms)
        this.streamWake = done
      })

    // 第一段等到再返回（和实时引擎一样：play() 返回时已经开始出声）
    const step = async (first: boolean): Promise<boolean> => {
      const pos = t0 === null ? this.offset : ctx.currentTime - t0
      const lead = nextF / sr - pos
      if (t0 !== null) st.minLead = Math.min(st.minLead, lead)
      if (t0 !== null && lead > STREAM_LEAD) return false
      const segSec = first ? STREAM_FIRST : lead < 20 ? 20 : STREAM_SEG
      const endF = Math.min(durF, nextF + Math.round(segSec * sr))
      const hidden = document.visibilityState === 'hidden'
      const w0 = performance.now()
      // 素材按段驻留：这一段（含流式预渲染的提前量）要用的素材先解码驻留，段尾淡出过的释放
      await this.ensureMaterial(nextF / sr - 5, endF / sr + SampleEngine.LAYER_LEAD)
      const buf = await this.renderSpan(nextF, endF, sr)
      if (this.streamToken !== token) return false
      const wall = (performance.now() - w0) / 1000
      const audio = (endF - nextF) / sr
      if (hidden || document.visibilityState === 'hidden') {
        st.bgWall += wall
        st.bgAudio += audio
      } else {
        st.fgWall += wall
        st.fgAudio += audio
      }
      if (t0 === null) {
        t0 = Math.ceil((ctx.currentTime + 0.1) * sr) / sr - startF / sr
        this.t0 = t0
        this.streamStarted = true
        const at = t0 + startF / sr
        fade.gain.setValueAtTime(0, at)
        fade.gain.linearRampToValueAtTime(1, at + (startF > 0 ? 1.5 : 0.5))
      }
      // 画面涟漪：琴 / 钟照常按时记进 recent events
      const a = nextF / sr
      const b = endF / sr
      for (const p of plan.phrases) for (const n of p.notes) if (n.at >= a && n.at < b) this.recordAt(t0 + n.at, 'guqin_harmonic', n.pan)
      for (const x of plan.bells) if (x.at >= a && x.at < b) this.recordAt(t0 + x.at, 'temple_bell', 0)
      const when = t0 + nextF / sr
      const skip = Math.max(0, ctx.currentTime + 0.02 - when)
      if (skip > 0) st.late++
      if (skip < audio) {
        const src = ctx.createBufferSource()
        src.buffer = buf
        src.connect(fade)
        src.start(when + skip, skip)
        src.onended = () => {
          src.disconnect()
          this.streamSrcs = this.streamSrcs.filter((x) => x !== src)
          if (this.streamToken !== token) return
          if (nextF < durF) {
            wake()
          } else if (this.streamSrcs.length === 0 && this._playing && !this._fading) {
            this.finishPlayback()
          }
        }
        this.streamSrcs.push(src)
      }
      nextF = endF
      this.releaseMaterial(t0 === null ? this.offset : ctx.currentTime - t0)
      return true
    }

    await step(true)
    if (this.streamToken !== token) return
    void (async () => {
      while (this.streamToken === token && nextF < durF) {
        const did = await step(false)
        if (this.streamToken !== token) return
        if (!did) await sleepOrWake(1000)
      }
      if (this.streamToken === token && nextF >= durF && this.streamSrcs.length === 0 && this._playing && !this._fading) {
        this.finishPlayback()
      }
    })()
  }

  /**
   * 离线渲染会话里 [aF, bF) 这一段（帧）。前面多渲 STREAM_PREROLL 秒再丢掉，
   * 让之前开始的片段、混响尾巴、限幅器状态都接上——拼起来和整段一次渲染逐样本一致（见 bgtest 的 null test）。
   */
  /** refLevels：按 renderOffline 的验收电平渲（null test 用） */
  async renderSpan(aF: number, bF: number, sr: number, refLevels = false): Promise<AudioBuffer> {
    const plan = this.plan!
    const a = aF / sr
    // 往前补到：至少 STREAM_PREROLL 秒；若有琴 / 钟在 a 之前敲响、到 a 还没响完，补到它的起点
    let from = a - STREAM_PREROLL
    const B = this.buffers!
    for (const p of plan.phrases) {
      for (const n of p.notes) {
        const end = n.at + B.qin[n.clip].duration / Math.pow(2, n.cents / 1200) + n.rt60 + 1.5
        if (n.at < a && end > a) from = Math.min(from, n.at)
      }
    }
    for (const b of plan.bells) {
      const dur = b.clip < 0 ? B.bell.duration : b.durSec
      const end = b.at + dur / Math.pow(2, b.cents / 1200) + b.rt60 + 1.5
      if (b.at < a && end > a) from = Math.min(from, b.at)
    }
    // 底层片段：到 a 还在响（含混响尾巴）的，也从它自己的起点渲——中途切入只能近似它的等功率交叉
    const tail = this.manifest!.bed.space.rt60 + 1.2
    for (const seg of plan.segments) if (seg.at < a && seg.at + seg.len + tail > a) from = Math.min(from, seg.at)
    const sF = Math.max(0, Math.floor(from * sr))
    const preF = aF - sF
    const off = new OfflineAudioContext(2, bF - sF, sr)
    const g = this.buildGraph(off, off.destination, true)
    g.fade.gain.value = 1
    const s0 = sF / sr
    const s1 = bF / sr
    this.applyEnvelopesSpan(g, plan, s0, s1)
    this.setStaticLevels(g, refLevels)
    for (const seg of plan.segments) {
      if (seg.at < s1 && seg.at + seg.len > s0) {
        const when = seg.at - s0
        this.scheduleSegment(off, g, seg, when, Math.max(0, -when))
      }
    }
    for (const p of plan.phrases) for (const n of p.notes) if (n.at >= s0 && n.at < s1) this.scheduleQin(off, g, n, n.at - s0)
    for (const b of plan.bells) if (b.at >= s0 && b.at < s1) this.scheduleBell(off, g, b, b.at - s0)
    const out = await off.startRendering()
    if (preF === 0) return out
    const buf = new AudioBuffer({ numberOfChannels: 2, length: bF - aF, sampleRate: sr })
    for (let c = 0; c < 2; c++) buf.copyToChannel(out.getChannelData(c).subarray(preF), c)
    return buf
  }

  /** applyEnvelopes 的分段版：只写 [s0, s1] 这段的包络点，网格和整段版对齐 */
  private applyEnvelopesSpan(g: Graph, plan: SessionPlan, s0: number, s1: number): void {
    const M = this.manifest!
    const R = plan.ctrlRate
    const N = plan.envDb.bamboo.length
    const i0 = Math.min(N - 2, Math.ceil(s0 * R - 1e-9))
    const i1 = Math.max(i0 + 1, Math.min(N - 1, Math.ceil(s1 * R) + 1))
    const len = i1 - i0 + 1
    const start = i0 / R - s0
    const dur = (len - 1) / R
    const put = (param: AudioParam, at: (k: number) => number) => {
      const curve = new Float32Array(len)
      for (let k = 0; k < len; k++) curve[k] = at(i0 + k)
      param.value = curve[0]
      param.setValueCurveAtTime(curve, start, dur)
    }
    for (const layer of ['bamboo', 'breeze', 'water'] as Layer[]) {
      const restore = M.files[layer].gainDb
      put(g.layerGain[layer].gain, (i) => db(plan.envDb[layer][i] + restore))
    }
    put(g.bedOut.gain, (i) => db(plan.bedOutDb[i]))
    // 新层增益 + 低通（与整段版同一套网格；span 版先写 .value 再上曲线，避免与其它事件共享起点）
    for (const cat of NEW_LAYERS) {
      const clipIdx = plan.layerClips[cat]
      if (clipIdx === undefined || clipIdx < 0) continue
      const clips = M.layers?.[cat]?.clips
      if (!clips) continue
      const restore = clips[clipIdx]?.gainDb ?? 0
      put(g.newLayerGain[cat].gain, (i) => db(plan.layerEnvDb[cat][i] + restore))
    }
    const lpCurve = (i: number) => Math.min(plan.lpHz[i], 20000)
    put(g.lpBed.frequency, lpCurve)
    put(g.lpLayers.frequency, lpCurve)
  }

  // ───────────────────────── 内部：预调度

  private tick(): void {
    if (!this.ctx || !this._playing) return
    const pos = this.ctx.currentTime - this.t0
    if (this.plan && pos >= this.plan.dur) {
      this.finishPlayback()
      return
    }
    this.scheduleUntil(pos + LOOKAHEAD)
    // 素材按段驻留：预取 [pos, pos+lead]，释放段尾淡出过的
    void this.ensureMaterial(pos, pos + SampleEngine.LAYER_LEAD)
      .then(() => this.releaseMaterial(pos))
      .catch(() => undefined)
  }

  private scheduleUntil(until: number): void {
    const ctx = this.ctx!
    const g = this.graph!
    const plan = this.plan!
    const from = this.cursor
    const to = Math.min(until, plan.dur)
    if (to <= from) return
    const at = (t: number) => this.t0 + t
    const now = ctx.currentTime
    for (const s of plan.segments) {
      const end = s.at + s.len
      // 已经开始但还没放完的片段（续播时，或定时器被节流、排程落后时）也要接上：从当前位置切进去
      if ((s.at >= from && s.at < to) || (s.at < from && end > from && from === this.offset)) {
        this.scheduleSegment(ctx, g, s, at(s.at), Math.max(0, now + 0.02 - at(s.at)))
      }
    }
    // 排程落后（标签页长时间被冻结）时，已经错过的钟和琴不补敲，免得一下子全挤在一起
    const late = (t: number) => at(t) < now - 0.25
    for (const p of plan.phrases) {
      for (const n of p.notes) {
        if (n.at >= from && n.at < to && !late(n.at)) {
          this.scheduleQin(ctx, g, n, at(n.at))
          this.recordAt(at(n.at), 'guqin_harmonic', n.pan)
        }
      }
    }
    for (const b of plan.bells) {
      if (b.at >= from && b.at < to && !late(b.at)) {
        this.scheduleBell(ctx, g, b, at(b.at))
        this.recordAt(at(b.at), 'temple_bell', 0)
      }
    }
    this.cursor = to
  }

  private track(nodes: AudioNode[], src: AudioScheduledSourceNode, extraSec: number): void {
    if (!(this.ctx instanceof AudioContext)) return
    this.live.push(nodes)
    src.onended = () => {
      const id = setTimeout(() => {
        disconnectAll(nodes)
        this.live = this.live.filter((x) => x !== nodes)
        this.pending = this.pending.filter((x) => x !== id)
      }, extraSec * 1000)
      this.pending.push(id)
    }
  }

  private scheduleSegment(ctx: BaseAudioContext, g: Graph, s: TextureSegment, when: number, skip = 0): void {
    const buf = s.file !== undefined ? this.layerBufs.get(s.file) : this.buffers![s.layer as Layer]
    if (!buf) return // 新层素材还没驻留（预取窗口 100s，正常到不了这里）；下个 tick 再接上
    const src = ctx.createBufferSource()
    src.buffer = buf
    const env = ctx.createGain()
    const steps = 64
    const fin = new Float32Array(steps)
    const fout = new Float32Array(steps)
    for (let k = 0; k < steps; k++) {
      fin[k] = Math.sin(((k / (steps - 1)) * Math.PI) / 2)
      fout[k] = Math.cos(((k / (steps - 1)) * Math.PI) / 2)
    }
    const xf = Math.min(s.xf, s.len / 2)
    const t = when + skip
    const outAt = when + s.len - xf
    if (skip <= 0) {
      env.gain.value = 0
      env.gain.setValueCurveAtTime(fin, when, xf)
      env.gain.setValueCurveAtTime(fout, outAt, xf)
    } else if (t < outAt) {
      // 从中间切进来（续播 / 排程落后）：先接上当时的淡入值，再照常淡出
      const v = skip < xf ? Math.sin(((skip / xf) * Math.PI) / 2) : 1
      env.gain.setValueAtTime(v, t)
      if (skip < xf) env.gain.linearRampToValueAtTime(1, when + xf)
      env.gain.setValueCurveAtTime(fout, outAt, xf)
    } else {
      // 已在淡出段里
      env.gain.setValueAtTime(Math.cos((((t - outAt) / xf) * Math.PI) / 2), t)
      env.gain.linearRampToValueAtTime(0, when + s.len)
    }
    const nodes: AudioNode[] = [src, env]
    if (s.swapLR) {
      const split = ctx.createChannelSplitter(2)
      const merge = ctx.createChannelMerger(2)
      src.connect(split)
      split.connect(merge, 0, 1)
      split.connect(merge, 1, 0)
      merge.connect(env)
      nodes.push(split, merge)
    } else {
      src.connect(env)
    }
    env.connect(s.file !== undefined ? g.newLayerGain[s.layer as NewLayer] : g.layerGain[s.layer as Layer])
    src.start(t, s.offset + skip, Math.max(0.01, s.len - skip))
    this.track(nodes, src, 0.2)
  }

  private scheduleQin(ctx: BaseAudioContext, g: Graph, n: QinNote, when: number): void {
    const M = this.manifest!
    const src = ctx.createBufferSource()
    src.buffer = this.buffers!.qin[n.clip]
    src.playbackRate.value = Math.pow(2, n.cents / 1200)
    const lp1 = ctx.createBiquadFilter()
    const lp2 = ctx.createBiquadFilter()
    for (const f of [lp1, lp2]) {
      f.type = 'lowpass'
      f.frequency.value = n.airLp
      f.Q.value = Math.SQRT1_2
    }
    const conv = ctx.createConvolver()
    conv.normalize = false
    conv.channelCount = 1
    conv.channelCountMode = 'explicit'
    conv.buffer = buildSpaceIR(ctx, { rt60: n.rt60, wet: n.wet, dry: n.dry, predelay: QIN_PREDELAY, lp: QIN_LP }, n.irSeed, 'mono')
    const gain = ctx.createGain()
    // Python place()：单声道 × cos/sin × √2 → 居中时每声道等于原电平
    gain.gain.value = db(n.gainDb + M.qin.clips[n.clip].gainDb) * Math.SQRT2
    gain.channelCount = 1
    gain.channelCountMode = 'explicit'
    const pan = ctx.createStereoPanner()
    pan.pan.value = Math.max(-1, Math.min(1, n.pan * this.levels().spread))
    src.connect(lp1)
    lp1.connect(lp2)
    lp2.connect(conv)
    conv.connect(gain)
    gain.connect(pan)
    pan.connect(g.events)
    src.start(when)
    this.track([src, lp1, lp2, conv, gain, pan], src, n.rt60 + 1.5)
  }

  private scheduleBell(ctx: BaseAudioContext, g: Graph, b: BellStrike, when: number): void {
    const M = this.manifest!
    const P = presetFor(this.mode, this.density).bell
    // 第二口钟（梵钟应答 / 唤钟 B）：走与主钟同一山谷的远处链，尾巴稍短（jevents.strike）
    if (b.clip >= 0) {
      const clip = M.layers?.bell2.clips[b.clip]
      const src = ctx.createBufferSource()
      const buf = clip ? this.layerBufs.get(clip.file) : undefined
      if (!clip || !buf) return // 素材未驻留（预取 100s，正常到不了）
      src.buffer = buf
      src.playbackRate.value = Math.pow(2, b.cents / 1200)
      const lp1 = ctx.createBiquadFilter()
      const lp2 = ctx.createBiquadFilter()
      for (const f of [lp1, lp2]) {
        f.type = 'lowpass'
        f.frequency.value = b.lp
        f.Q.value = Math.SQRT1_2
      }
      const gain = ctx.createGain()
      gain.gain.value = db(b.gainDb + clip.gainDb)
      src.connect(lp1)
      lp1.connect(lp2)
      const rev = connectTrueStereo(
        ctx,
        lp2,
        buildSpaceIR(
          ctx,
          { rt60: b.rt60, wet: P.bell2.wet, dry: P.bell2.dry, predelay: P.bell2.predelay, lp: P.bell2.rlp },
          b.irSeed,
          'stereo',
        ),
        gain,
      )
      gain.connect(g.events)
      src.start(when)
      this.track([src, lp1, lp2, ...rev, gain], src, b.rt60 + 1.5)
      return
    }
    const src = ctx.createBufferSource()
    src.buffer = this.buffers!.bell
    src.playbackRate.value = Math.pow(2, b.cents / 1200)
    const lp1 = ctx.createBiquadFilter()
    const lp2 = ctx.createBiquadFilter()
    for (const f of [lp1, lp2]) {
      f.type = 'lowpass'
      f.frequency.value = b.lp
      f.Q.value = Math.SQRT1_2
    }
    const gain = ctx.createGain()
    gain.gain.value = db(b.gainDb + M.files.bell.gainDb)
    src.connect(lp1)
    lp1.connect(lp2)
    const rev = connectTrueStereo(ctx, lp2, buildSpaceIR(ctx, { rt60: b.rt60, wet: P.far.wet, dry: P.far.dry, predelay: P.far.predelay, lp: P.far.rlp }, b.irSeed, 'stereo'), gain)
    gain.connect(g.events)
    src.start(when)
    this.track([src, lp1, lp2, ...rev, gain], src, b.rt60 + 1.5)
  }

  private recordAt(when: number, type: RecentEvent['type'], pan: number): void {
    if (!this.ctx) return
    const ms = Math.max(0, (when - this.ctx.currentTime) * 1000)
    const id = setTimeout(() => {
      this.pending = this.pending.filter((x) => x !== id)
      this.record(type, pan, ms)
    }, ms)
    this.pending.push(id)
  }

  private record(type: RecentEvent['type'], pan: number, _delay: number): void {
    void _delay
    this._recent.unshift({ time: performance.now(), type, volume: this._instrumentLevel, pan })
    if (this._recent.length > 20) this._recent.length = 20
  }
}

// ───────────────────────── 工具

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v))
}

function disconnectAll(nodes: AudioNode[]) {
  for (const n of nodes) {
    try {
      if (n instanceof AudioScheduledSourceNode) n.stop()
    } catch {
      /* 已停 */
    }
    try {
      n.disconnect()
    } catch {
      /* 已断 */
    }
  }
}

const BASE = `${import.meta.env.BASE_URL}audio/v2/`

async function fetchManifest(): Promise<SoundscapeManifest> {
  const r = await fetch(`${BASE}soundscape.json`)
  if (!r.ok) throw new Error(`soundscape.json ${r.status}`)
  return (await r.json()) as SoundscapeManifest
}

async function decode(ctx: BaseAudioContext, file: string): Promise<AudioBuffer> {
  const r = await fetch(BASE + file)
  if (!r.ok) throw new Error(`${file} ${r.status}`)
  return ctx.decodeAudioData(await r.arrayBuffer())
}

async function decodeAll(ctx: BaseAudioContext, M: SoundscapeManifest): Promise<Buffers> {
  const [bamboo, breeze, water, bell, ...qin] = await Promise.all([
    decode(ctx, M.files.bamboo.file),
    decode(ctx, M.files.breeze.file),
    decode(ctx, M.files.water.file),
    decode(ctx, M.files.bell.file),
    ...M.qin.clips.map((c) => decode(ctx, c.file)),
  ])
  return { bamboo, breeze, water, bell, qin }
}

/** 离线渲染（验收）用：一程新层 + 第二口钟全部解码（实时播放走 MaterialPool 按段驻留，不用这个） */
async function decodeLayerFiles(ctx: BaseAudioContext, M: SoundscapeManifest): Promise<Map<string, AudioBuffer>> {
  const files: string[] = []
  if (M.layers) {
    for (const cat of NEW_LAYERS) for (const c of M.layers[cat]?.clips ?? []) files.push(c.file)
    for (const c of M.layers.bell2.clips) files.push(c.file)
  }
  const bufs = await Promise.all(files.map((f) => decode(ctx, f)))
  return new Map(files.map((f, i) => [f, bufs[i]]))
}

export const sampleEngine = new SampleEngine()
