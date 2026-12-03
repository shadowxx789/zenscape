/**
 * 当前使用的发声引擎。
 * 默认 v2（真实录音采样，定稿 C++6）；URL 带 ?engine=v1 时回到旧的合成引擎，便于对比。
 */
import { audioEngine as legacyEngine, type RecentEvent } from './AudioEngine'
import type { AudioDiagnostics } from './AudioDiagnostics'
import type { SchedulerParams } from './scheduler'
import type { Mode } from '../types'
import { sampleEngine } from './v2/SampleEngine'
import type { SessionPlan } from './v2/plan'
import type { Density } from './v2/preset'

export type { Density }

export interface Engine {
  readonly playing: boolean
  readonly diagnostics: AudioDiagnostics | null
  readonly ambientMuted: boolean
  readonly eventsSolo: boolean
  /** true：阶段变化已写进乐谱，界面不要再按阶段改参数 */
  readonly ownsDynamics?: boolean
  /** v2 当前会话乐谱（含按种子抖动后的实际段落边界，用于计时页阶段显示） */
  readonly currentPlan?: SessionPlan | null
  /** density：疏 / 中 / 满，开始前选；缺省 = 中（定稿 C++6） */
  prepareSession?(mode: Mode, durationSec: number, density?: Density): void
  /** 素材按段驻留（仅 v2）：离开会话视图时释放解码 PCM，≈90MB 还给系统 */
  unloadMaterial?(): void
  /** 当前会话真实已播放秒数（以音频时钟为准；暂停时返回冻结位置） */
  getElapsedSec?(): number
  /** 会话自然播完时的回调（即使后台 / 锁屏定时器被节流也能由音频 onended 触发） */
  setOnEnded?(cb: (() => void) | null): void
  play(): Promise<void>
  stop(): void
  stopImmediate(): void
  resumeContext(): void
  setMode(mode: Mode): void
  setMasterVolume(v: number): void
  setNatureLevel(v: number): void
  setInstrumentLevel(v: number): void
  setSpatialLevel(v: number): void
  setBrightness(v: number): void
  setSchedulerParams(p: Partial<SchedulerParams>): void
  muteAmbient(muted: boolean): void
  soloEvents(solo: boolean): void
  getRecentEvents(): RecentEvent[]
  triggerEvent(type: 'temple_bell' | 'guqin_harmonic'): void
}

function pick(): Engine {
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('engine') === 'v1') {
    return legacyEngine
  }
  return sampleEngine
}

export const engine: Engine = pick()

if (typeof window !== 'undefined') {
  const w = window as unknown as { audioEngine: Engine; sampleEngine: typeof sampleEngine }
  w.audioEngine = engine
  w.sampleEngine = sampleEngine
  if (new URLSearchParams(window.location.search).get('bgtest') === '1') {
    const go = () => void import('./v2/bgTest').then((m) => m.startBgTest())
    if (document.body) go()
    else window.addEventListener('DOMContentLoaded', go)
  }
}
