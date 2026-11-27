/**
 * 一段会话的完整「乐谱」：纯函数，不碰 Web Audio，便于测试和复现。
 * 移植自 ab-demo/journey/ 第 8 批定稿（render_journey.py + jstage/jbed/jevents/jqin_b：琴 C、底让位、新层 +3dB）。
 *
 * 程序只决定「何时、何处、多大」；声音全部来自 public/audio/v2 的真实录音。
 * 排程顺序：先段界（±3% 抖动、15–40 s 交叉淡化），再风歇（参数按风歇所在的段取）、
 * 深静小窝（排好事件之后再挖、避开钟和琴的余音）、钟与琴（乐器间隔四条规则），
 * 最后新层（每场每类一条录音，等功率交叉，任何时刻不高于此刻的底）。
 *
 * 电平单位：「手机 dB」——和 Python 参考版一样，在手机外放模拟（HP300 4 阶 + LP9k）下的 RMS dB。
 * 底层与新层的手机响度都用模型估算（能量占比 × 包络 × 素材响度曲线），用于：新层压底（clamp_below）、
 * 每阵风拉平、钟 / 琴按「此刻的底」定头。
 */
import { JourneyQin, type PlannedPhrase } from './composer'
import type { JourneyPreset } from './preset'
import { choice, clamp, derive, normal, randInt, uniform, type Rng } from './rng'
import { CR, OFF, stageAt, stageCurves, stageDefFor, stagesFor, type Stage, type StageName } from './stage'

// ───────────────────────── 素材清单（public/audio/v2/soundscape.json）

export interface TextureFile {
  file: string
  gainDb: number
  durSec: number
  seg: [number, number]
  xf: number
  /** 素材自身的响度起伏（手机模拟，0.5s 窗，相对整条的 dB），loudRate 点/秒 */
  loudRate?: number
  loudDb?: number[]
}

/** 新层录音：窗口表 + 类电平。gainDb 乘回解码音频即得类电平信号（VBR 文件 gainDb = 0） */
export interface LayerClip extends TextureFile {
  /** 该条的手机 dB 类电平（每个窗口都归一到它；brook -52 / air -57 / birds -53（288899 为 -57）…） */
  level?: number | null
  /** 窗口长（秒）与窗口数（导出时按窗口拼接，窗口 k 在 offset = k × windowSec） */
  windowSec?: number
  windows?: number
}

/** 第二口钟：headDb = 远处链（中值参数）后 3 秒头部的手机 dB；运行时敲击目标 = 此刻的底 + 11 dB */
export interface Bell2Clip {
  file: string
  gainDb: number
  durSec: number
  headDb: number
  headSec: number
}

export interface SoundscapeManifest {
  sampleRate: number
  files: {
    bamboo: TextureFile & { windowSec: number; windows: number; driftDb: number; driftPeriod: [number, number] }
    breeze: TextureFile & { windowSec: number; windows: number[] }
    water: TextureFile & { windowSec: number; windowStep: number; fadeInAt: number; fadeInSec: number }
    bell: { file: string; gainDb: number; headDb: number; headSec: number; durSec: number }
  }
  bed: {
    fullPhoneDb: number
    bambooShareOfWind: number
    windShare: number
    waterShare: number
    space: { rt60: number; wet: number; dry: number; predelay: number; lp: number }
  }
  qin: { pitches: string[]; clips: { file: string; pitch: string; take: number; gainDb: number; headDb: number }[] }
  /** 一程新层（第 1 步导出）。事件类（birds/drips/insects）单声道；底类（brook/air）立体声 */
  layers?: {
    birds: { clips: LayerClip[] }
    drips: { clips: LayerClip[] }
    brook: { clips: LayerClip[] }
    air: { clips: LayerClip[] }
    insects: { clips: LayerClip[] }
    bell2: { clips: Bell2Clip[] }
  }
  credits: { role: string; id: string; title: string; author: string; license: string; url: string }[]
}

// ───────────────────────── 乐谱结构

/** 床层：C++6 的竹叶 / 微风 / 山涧（一程的底） */
export type Layer = 'bamboo' | 'breeze' | 'water'
/** 一程新层（第 1 步导出的五类） */
export type NewLayer = 'air' | 'birds' | 'drips' | 'brook' | 'insects'
export const NEW_LAYERS: readonly NewLayer[] = ['air', 'birds', 'drips', 'brook', 'insects']
/** 新层里导出为立体声的（其余是单声道点声源） */
const LAYER_STEREO: readonly NewLayer[] = ['air', 'brook']

/** 纹理里的一段：从素材 offset 处取 len 秒，放在 at 秒，首尾 xf 秒等功率交叉。新层带 file（选中的录音） */
export interface TextureSegment {
  layer: Layer | NewLayer
  at: number
  offset: number
  len: number
  xf: number
  swapLR: boolean
  /** 新层：窗口所在的录音文件（床层为空，用整条素材） */
  file?: string
}

export interface QinNote {
  at: number
  clip: number
  pitch: string
  take: number
  cents: number
  pan: number
  gainDb: number
  airLp: number
  rt60: number
  /** 远处空间的干湿（余波更远：wet 0.95 / dry 0.25） */
  wet: number
  dry: number
  irSeed: number
}

export interface Phrase {
  at: number
  stage: StageName
  kind: string
  echo: boolean
  notes: QinNote[]
}

export type BellKind = 'main' | 'end' | 'answer' | 'call'

export interface BellStrike {
  at: number
  kind: BellKind
  stage: StageName
  cents: number
  lp: number
  rt60: number
  gainDb: number
  irSeed: number
  final: boolean
  /** 第二口钟用的 bell2 clip 下标；主钟 / 收尾钟为 -1（增上寺） */
  clip: number
  /** 敲击素材时长（秒），供流式预渲染的 preroll 与素材驻留计算 */
  durSec: number
}

export interface Lull {
  start: number
  end: number
  len: number
  /** 这一歇抽到的深度（dB，段的 ±2 抖动后）——安住 −18 / 其余 −15 / 归途 −6 */
  depth: number
  plateau: [number, number]
  stage: StageName
}

export interface Pocket {
  start: number
  hold: number
  dn: number
  up: number
  stage: StageName
}

/** 素材驻留窗口（JOURNEY_SPEC §5.1）：段前预取 ≥ 100 s，段尾淡出后释放 */
export interface Residency {
  file: string
  from: number
  to: number
}

export interface SessionPlan {
  seed: number
  dur: number
  /** 控制率（Hz）。包络数组每秒 ctrlRate 个点 */
  ctrlRate: number
  stages: Stage[]
  /** 各层包络（dB）。床层已含：段曲线、风歇、余息、拉平、水保底、水入场、竹叶漂移 */
  envDb: Record<Layer, Float32Array>
  /** 床层整体（混响之后）：深静小窝 + 结尾退场 + 开头淡入 + 上升限速（dB） */
  bedOutDb: Float32Array
  /** 模型估算的底层手机响度（不含深静与结尾），dB */
  bedPhoneDb: Float32Array
  bedRefDb: number
  /** 低通段曲线（Hz）：见雾 9k→2.5k 扫暗、听涧 2.5k→6k 回开，其余全开（床与新层共用） */
  lpHz: Float32Array
  /** 新层增益（dB）：段曲线 +3 dB 再压到此刻的底 −1 dB（clamp_below），段外 −120；已含结尾退场与开头淡入 */
  layerEnvDb: Record<NewLayer, Float32Array>
  /** 新层选中的录音下标（layers[cat].clips 序）；−1 = 这场没用这层 */
  layerClips: Record<NewLayer, number>
  /** 模型估算的新层手机响度（含增益、不含结尾退场），dB —— 门槛与定头用 */
  layerPhoneDb: Record<NewLayer, Float32Array>
  /** 新层压底用的参照底：床 + 小窝 + 入山 −54 dB 下限（不含结尾退场） */
  refPhoneDb: Float32Array
  /** 床 + 新层的此刻响度（不含结尾退场）——钟 / 琴定头与安住门槛用 */
  ambPhoneDb: Float32Array
  /** 深静小窝单独的压低曲线（dB，≤0）——新层压底与定头要含它；床的 bedOutDb 也已含它 */
  pocketDb: Float32Array
  segments: TextureSegment[]
  lulls: Lull[]
  pockets: Pocket[]
  bells: BellStrike[]
  phrases: Phrase[]
  residency: Residency[]
  bedIrSeed: number
  endBell: number
  /** 种子筛选：安住段明显安静占比下限 */
  quietMin: number
}

// ───────────────────────── 工具

const FADE_IN = 4
/** 底层模型响度往上最快 dB/s（门槛：2s ≤ 6dB、0.5s ≤ 2dB；留出模型误差） */
const MAX_RISE = 2.2

/** smootherstep 0→1 */
export function smooth(x: number): number {
  const t = clamp(x, 0, 1)
  return t * t * t * (t * (t * 6 - 15) + 10)
}

const dbToPow = (db: number) => Math.pow(10, db / 10)
const powToDb = (p: number) => 10 * Math.log10(Math.max(p, 1e-12))

function percentile(xs: number[], q: number): number {
  if (xs.length === 0) return NaN
  const s = [...xs].sort((a, b) => a - b)
  const pos = (s.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return s[lo] + (s[hi] - s[lo]) * (pos - lo)
}

function median(xs: number[]): number {
  return percentile(xs, 0.5)
}

/** np.interp：两端外推取端点值（xs 需递增） */
function interp(x: number, xs: number[], ys: number[]): number {
  if (x <= xs[0]) return ys[0]
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1]
  let i = 1
  while (xs[i] < x) i++
  const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1])
  return ys[i - 1] + t * (ys[i] - ys[i - 1])
}

/** np.convolve(x, ones(w)/w, 'same')：居中滑窗均值，越界补零 */
function boxSame(x: ArrayLike<number>, w: number): Float64Array {
  const n = x.length
  const fwd = Math.floor((w - 1) / 2)
  const back = w - 1 - fwd
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    const lo = Math.max(0, i - back)
    const hi = Math.min(n - 1, i + fwd)
    for (let j = lo; j <= hi; j++) s += x[j]
    out[i] = s / w
  }
  return out
}

/** scipy.ndimage.minimum_filter1d(x, size)：窗口 [i−size/2, i+size/2)，边界钳位（只在端点附近与 reflect 有别） */
function minFilter(x: ArrayLike<number>, size: number): Float64Array {
  const n = x.length
  const half = Math.floor(size / 2)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let m = Infinity
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half - 1); j++) m = Math.min(m, x[j])
    out[i] = m
  }
  return out
}

/** np.pad(x, k, 'edge') + convolve(ones(k)/k, 'same') 再截回：居中滑窗均值，越界复制端点 */
function boxEdge(x: ArrayLike<number>, k: number): Float64Array {
  const n = x.length
  const back = Math.floor(k / 2)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let j = i - back; j < i - back + k; j++) s += x[clamp(j, 0, n - 1)]
    out[i] = s / k
  }
  return out
}

// ───────────────────────── 纹理：随机起点的片段，等功率交叉，不连续重复同一窗

interface Win {
  offset: number
  len: number
  file?: string
}

function texture(
  layer: Layer | NewLayer,
  rng: Rng,
  dur: number,
  windows: readonly Win[],
  seg: [number, number],
  xf: number,
  stereo: boolean,
): TextureSegment[] {
  const out: TextureSegment[] = []
  let pos = 0
  let last = -1
  while (pos < dur + 1 - xf) {
    let i = randInt(rng, windows.length)
    if (i === last && windows.length > 1) i = (i + 1) % windows.length
    last = i
    const w = windows[i]
    const len = Math.min(uniform(rng, seg[0], seg[1]), w.len - 1 / 48000)
    const st = uniform(rng, 0, Math.max(0, w.len - len))
    out.push({ layer, at: pos, offset: w.offset + st, len, xf, swapLR: stereo && rng() < 0.5, file: w.file })
    pos += len - xf
  }
  return out
}

/** 每场每类选一条录音（一个「地方」）；该条窗口 <3 就按 clips 顺序借同类下一条补足 ≥3（jbed.layer_pool） */
function layerPool(
  clips: readonly LayerClip[],
  rng: Rng,
): { wins: { file: string; offset: number; len: number; clip: number }[]; primary: number } {
  const k = randInt(rng, clips.length)
  const wins: { file: string; offset: number; len: number; clip: number }[] = []
  for (let j = 0; j < clips.length; j++) {
    const ci = (k + j) % clips.length
    const c = clips[ci]
    const windowSec = c.windowSec ?? 20
    for (let w = 0; w < (c.windows ?? Math.floor(c.durSec / windowSec)); w++) {
      wins.push({ file: c.file, offset: w * windowSec, len: windowSec, clip: ci })
    }
    if (wins.length >= 3) break
  }
  return { wins, primary: k }
}

// ───────────────────────── 种子筛选

/**
 * 乐谱层面的验收（模型估算，手机 dB）。一程的段落约束（jgates 里可模型化的部分）：
 * 闻钟段至少一口主钟；安住段明显安静占比 ≥ quietMin；新层任何时刻不高于此刻的底；
 * 任意两乐器事件（前一事件最后一声 → 后一事件起点）≥ 40 s。
 */
export function planIssues(p: SessionPlan, quietMin = p.quietMin): string[] {
  const R = p.ctrlRate
  const issues: string[] = []

  // 安住段明显安静占比（1 s 窗，≤ 全场风满 p90 − 10 dB；全场含新层）
  const endS = Math.floor(p.endBell)
  const secDb: number[] = []
  for (let s = 35; s < endS; s++) {
    let acc = 0
    for (let k = 0; k < R; k++) acc += dbToPow(p.ambPhoneDb[s * R + k])
    secDb.push(powToDb(acc / R))
  }
  if (secDb.length) {
    const p90 = percentile(secDb, 0.9)
    const an = p.stages.find((st) => st.name === '安住')
    if (an) {
      const a = Math.max(35, Math.ceil(an.start))
      const b = Math.min(endS, Math.floor(an.end))
      let quiet = 0
      let tot = 0
      for (let s = a; s < b; s++) {
        tot++
        if (secDb[s - 35] <= p90 - 10) quiet++
      }
      if (tot > 0) {
        const frac = quiet / tot
        if (frac < quietMin) issues.push(`安住安静 ${(frac * 100).toFixed(0)}%`)
      }
    }
  }

  // 闻钟段至少一口主钟（main / end）
  if (p.stages.some((st) => st.name === '闻钟') && !p.bells.some((b) => b.stage === '闻钟' && (b.kind === 'main' || b.kind === 'end'))) {
    issues.push('闻钟无主钟')
  }

  // C 编排硬保证（第 7/8 批定稿）：六段走法必须有听涧主题句、归途余波。
  // 2026-11-27 Eric 盲听 01 对实证：缺了这两处的场次「听不出琴」，engine s101 曾整场丢三处招牌时刻。
  if (p.stages.some((st) => st.name === '归途')) {
    if (!p.phrases.some((ph) => ph.stage === '听涧' && !ph.echo)) issues.push('听涧无主题句')
    if (!p.phrases.some((ph) => ph.echo && ph.stage === '归途')) issues.push('归途无余波')
  }

  // 新层任一时刻（5 s 平(见 jgates)不高于此刻的底（入山按 −54 dB 下限的参照）
  const w = 5 * R
  const bs = boxSame(Float64Array.from(p.refPhoneDb, (v) => dbToPow(v)), w)
  for (const cat of NEW_LAYERS) {
    if (p.layerClips[cat] < 0) continue
    const ls = boxSame(Float64Array.from(p.layerPhoneDb[cat], (v) => dbToPow(v)), w)
    let over = -Infinity
    for (let i = 0; i < ls.length; i++) {
      const lDb = powToDb(ls[i])
      if (lDb > -85) over = Math.max(over, lDb - powToDb(bs[i]))
    }
    if (over > 0) issues.push(`${cat} 高出底 ${over.toFixed(1)}dB`)
  }

  // 任意两乐器事件：前一个最后一声 → 后一个起点 ≥ 40 s（钟按冲击瞬间算尾）
  const evs: [number, number, string][] = [
    ...p.bells.map((b) => [b.at, b.at, b.kind] as [number, number, string]),
    ...p.phrases.map((ph) => [ph.at, ph.at + 3.4 * (ph.notes.length - 1), 'qin'] as [number, number, string]),
  ].sort((a, b) => a[0] - b[0])
  for (let i = 1; i < evs.length; i++) {
    const gap = evs[i][0] - evs[i - 1][1]
    if (gap < 40 - 1e-6) {
      issues.push(`乐器间隔 ${gap.toFixed(1)}s ${evs[i - 1][2]}@${evs[i - 1][0].toFixed(0)}→${evs[i][2]}@${evs[i][0].toFixed(0)}`)
      break
    }
  }
  return issues
}

/**
 * 实时引擎没法「多渲几个挑好的」，但乐谱是纯函数、很便宜：同一种子派生最多 48 个候选，取第一个合格的。
 * 同一 seed 永远得到同一段（可复现）。派生法与 screen.py 同思路（名义种子 ×100 + k）。
 */
export function planSession(seed: number, durSec: number, P: JourneyPreset, M: SoundscapeManifest): SessionPlan {
  let first: SessionPlan | null = null
  for (let k = 0; k < 48; k++) {
    const s = k === 0 ? seed >>> 0 : (Math.imul(seed ^ 0x5bd1e995, k + 1) + k * 0x27d4eb2d) >>> 0
    const p = buildPlan(s, durSec, P, M)
    if (!first) first = p
    if (planIssues(p, P.quietMin).length === 0) return p
  }
  return first!
}

// ───────────────────────── 主入口

/** 疏密调整后的段风歇参数（段表 MID/SPARSE/RETURN/NOLULL 上叠加 preset 的调整） */
function breathParams(name: StageName, stages: readonly Stage[], P: JourneyPreset) {
  const B = stageDefFor(name, stages).breath
  const depthFloor = P.breath.depthFloor
  // 疏/满（还没试听）：按倍数放大平台长时，短会话里可能长过段长本身（5 分钟的安住才 150s），
  // 封顶到段长的 60%，免得一场只歇一次、反而比「中」更吵。mid 倍数 = 1，不受影响（定稿不动）。
  const st = stages.find((s) => s.name === name)
  const stageLen = st ? st.end - st.start : Infinity
  const cap = P.breath.lullMul === 1 ? Infinity : 0.6 * stageLen
  return {
    depth: depthFloor === null ? B.depth + P.breath.depthAdd : Math.max(B.depth + P.breath.depthAdd, depthFloor),
    lull: B.lull ? ([Math.min(B.lull[0] * P.breath.lullMul, cap), Math.min(B.lull[1] * P.breath.lullMul, cap)] as const) : null,
    ramp: B.ramp,
    gap: [B.gap[0] * P.breath.gapMul, B.gap[1] * P.breath.gapMul] as const,
    waterExp: B.waterExp,
    waterFloor: B.waterFloor + P.breath.waterFloorAdd,
    pocket: Math.min(1, B.pocket * P.pockets.probMul),
  }
}

export function buildPlan(seed: number, durSec: number, P: JourneyPreset, M: SoundscapeManifest): SessionPlan {
  const dur = Math.max(60, durSec)
  const n = Math.floor(dur * CR) + 2
  const T = (i: number) => i / CR

  // 互不影响的随机子流：改一处参数，不会把整条时间线都挪动（琴走独立 77/78，jqin_b 同思路）
  const rStage = derive(seed, 1)
  const rBreath = derive(seed, 2)
  const rTex = derive(seed, 3)
  const rEvent = derive(seed, 4)
  const rFar = derive(seed, 5)
  const rPocket = derive(seed, 6)
  const rMurmur = derive(seed, 7)
  const rDrift = derive(seed, 8)
  const rQin = derive(seed, 77)
  const rQinFar = derive(seed, 78)
  const rQinEst = derive(seed, 76)

  // ── 段界（先排段：一切参数按「此刻所在的段」取）
  const stages = stagesFor(dur, rStage)
  // 归途起点上限：段界抖动 ±3% 会把归途起点推过「余波最晚起点」（收尾钟硬门槛 41 s + 主题句长 6.8 s），
  // 10 分钟档 s101 实证 541.4 > 531.1——那种抽样里归途整段放不下任何琴。夹回窗内，只动越界的场次，
  // 且仍落在名义边界（88%）± 抖动范围内。交叉淡化随新段长重新封顶。
  {
    const gu = stages[stages.length - 1]
    if (gu.name === '归途') {
      const cap = dur - (M.files.bell.durSec + 8.5) - 48.5
      if (gu.start > cap) {
        const prev = stages[stages.length - 2]
        prev.end = cap
        gu.start = cap
        prev.xfade = Math.min(prev.xfade, 0.6 * Math.min(cap - prev.start, gu.end - cap))
      }
    }
  }
  const sc = stageCurves(dur, stages)
  const short = stages[0].name === '听涧'

  // ── 床层纹理（C++6 的竹叶 / 微风 / 山涧，定稿不动）
  const F = M.files
  const bambooWins = Array.from({ length: F.bamboo.windows }, (_, k) => ({ offset: k * F.bamboo.windowSec, len: F.bamboo.windowSec }))
  const breezeWins = F.breeze.windows.map((o) => ({ offset: o, len: F.breeze.windowSec }))
  const waterWins: Win[] = []
  for (let a = 0; a < F.water.durSec - F.water.windowSec; a += F.water.windowStep) {
    waterWins.push({ offset: a, len: F.water.windowSec })
  }
  const segments: TextureSegment[] = [
    ...texture('bamboo', rTex, dur, bambooWins, F.bamboo.seg, F.bamboo.xf, true),
    ...texture('breeze', rTex, dur, breezeWins, F.breeze.seg, F.breeze.xf, true),
    ...texture('water', rTex, dur, waterWins, F.water.seg, F.water.xf, true),
  ]

  // ── 风歇：参数按「风歇开始时所在的段」取（jbed.breath）
  const breathOf = (name: StageName) => breathParams(name, stages, P)
  const g = new Float64Array(n)
  const lulls: Lull[] = []
  const plates: [number, number, StageName][] = []
  {
    const firstOk = stages.find((st) => breathOf(st.name).lull !== null) ?? stages[stages.length - 1]
    let t = firstOk.start + uniform(rBreath, 26, 36)
    while (t < dur - 20) {
      const st = stageAt(t, stages)
      const B = breathOf(st.name)
      if (!B.lull) {
        // 入山（NOLULL）：跳到段尾再歇
        t = st.end + uniform(rBreath, 5, 15)
        continue
      }
      const L = uniform(rBreath, B.lull[0], B.lull[1])
      const ramp = uniform(rBreath, B.ramp[0], B.ramp[1])
      const depth = B.depth + uniform(rBreath, -2, 2)
      const up = ramp * 2.5
      const a = t
      const b = t + ramp
      const c = b + L
      const d = c + up
      for (let i = Math.floor(a * CR); i < n && T(i) < d; i++) {
        const x = T(i)
        if (x < a) continue
        const v = x < b ? depth * smooth((x - a) / ramp) : x < c ? depth : depth * (1 - smooth((x - c) / up))
        g[i] = Math.min(g[i], v)
      }
      lulls.push({ start: a, end: d, len: L, depth, plateau: [b, c], stage: st.name })
      plates.push([b, c, st.name])
      t = d + uniform(rBreath, B.gap[0], B.gap[1])
    }
  }

  // 水：按此刻所在段的 waterExp / waterFloor（保底 4 s 平滑过渡）；风歇里加很慢的余息（jbed.MURMUR）
  const waterBreath = new Float64Array(n)
  const windBreath = new Float64Array(n)
  {
    const f1 = uniform(rMurmur, 0.035, 0.05)
    const p1 = uniform(rMurmur, 0, 2 * Math.PI)
    const f2 = uniform(rMurmur, 0.06, 0.08)
    const p2 = uniform(rMurmur, 0, 2 * Math.PI)
    const wflRaw = new Float64Array(n)
    for (let i = 0; i < n; i++) wflRaw[i] = breathOf(stageAt(T(i), stages).name).waterFloor
    const wfl = boxEdge(wflRaw, 81)
    for (let i = 0; i < n; i++) {
      const B = breathOf(stageAt(T(i), stages).name)
      waterBreath[i] = Math.min(Math.max(g[i] * B.waterExp, wfl[i]), 0)
      const mur = Math.sin(2 * Math.PI * f1 * T(i) + p1) + Math.sin(2 * Math.PI * f2 * T(i) + p2)
      const w = clamp(-g[i] / 15, 0, 1)
      windBreath[i] = g[i] + 3 * 0.5 * mur * w
    }
  }

  // 竹叶慢漂移（3 条不相关慢正弦；C++6 床的一部分，定稿不动）
  const drift = new Float64Array(n)
  {
    const dps = [0, 1, 2].map(() => [uniform(rDrift, F.bamboo.driftPeriod[0], F.bamboo.driftPeriod[1]), uniform(rDrift, 0, 6.28)])
    for (let i = 0; i < n; i++) {
      let s = 0
      for (const [per, ph] of dps) s += Math.sin((2 * Math.PI * T(i)) / per + ph)
      drift[i] = (s / 3) * F.bamboo.driftDb
    }
  }

  // 水入场（三段走法沿用 C++6 的开头：约 20 s 后 12 s 渐入；六段的入山由段曲线起水）
  const waterIn = new Float64Array(n)
  if (short) {
    for (let i = 0; i < n; i++) {
      const a = clamp((T(i) - F.water.fadeInAt) / F.water.fadeInSec, 0, 1)
      waterIn[i] = a <= 0 ? -120 : 20 * Math.log10(Math.pow(a, 1.5))
    }
  }

  // ── 素材自身的响度起伏（床层；新层在各层自己的段落里算）
  const material: Record<Layer, Float64Array> = { bamboo: new Float64Array(n), breeze: new Float64Array(n), water: new Float64Array(n) }
  computeMaterial(material, segments, M, n)

  // ── 模型：底层手机响度（拉平前）
  const sBam = M.bed.windShare * M.bed.bambooShareOfWind
  const sBrz = M.bed.windShare * (1 - M.bed.bambooShareOfWind)
  const sWat = M.bed.waterShare
  const model = (i: number, lvl = 0) =>
    M.bed.fullPhoneDb +
    lvl +
    powToDb(
      sBam * dbToPow(sc.wind[i] + windBreath[i] + drift[i] + material.bamboo[i]) +
        sBrz * dbToPow(sc.wind[i] + windBreath[i] + material.breeze[i]) +
        sWat * dbToPow(sc.water[i] + waterBreath[i] + waterIn[i] + material.water[i]),
    )

  // ── 每阵风拉平（jbed.level_passes）：各阵（风歇之间）每秒响度的 p75 拉到全部阵的中位；
  //    前面静得越久（前一次风歇平台长）这阵再轻一点，最多 3 dB。入山（风从无到有）不参与。
  const level = new Float64Array(n)
  {
    const sec0: number[] = []
    for (let s = 0; s < Math.floor(dur); s++) {
      let pw = 0
      for (let k = 0; k < CR; k++) pw += dbToPow(model(s * CR + k))
      sec0.push(powToDb(pw / CR))
    }
    const tLev0 = stages[0].name === '入山' ? stages[1].start : 0
    const fl = lulls.filter((l) => l.end > tLev0)
    const bounds = [tLev0, ...fl.map((l) => l.end)]
    const starts = [...fl.map((l) => l.start), dur]
    const prevL = [0, ...fl.map((l) => l.len)]
    const mids: number[] = []
    const p75s: number[] = []
    const pls: number[] = []
    for (let k = 0; k < bounds.length; k++) {
      const i0 = Math.floor(bounds[k]) + 2
      const i1 = Math.floor(starts[k]) - 1
      if (i1 - i0 < 4) continue
      mids.push((bounds[k] + starts[k]) / 2)
      p75s.push(percentile(sec0.slice(i0, i1), 0.75))
      pls.push(k < prevL.length ? prevL[k] : 0)
    }
    if (p75s.length >= 2) {
      const tgt = median(p75s)
      const gains = p75s.map((v, k) => clamp(tgt - v - Math.min(3, Math.max(0, (pls[k] - 30) / 8)), -8, 1))
      for (let i = 0; i < n; i++) level[i] = interp(T(i), mids, gains)
    }
  }

  const envDb: Record<Layer, Float32Array> = { bamboo: new Float32Array(n), breeze: new Float32Array(n), water: new Float32Array(n) }
  const bedPhoneDb = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    envDb.bamboo[i] = sc.wind[i] + windBreath[i] + drift[i] + level[i]
    envDb.breeze[i] = sc.wind[i] + windBreath[i] + level[i]
    envDb.water[i] = sc.water[i] + waterBreath[i] + waterIn[i] + level[i]
    bedPhoneDb[i] = model(i, level[i])
  }
  // 全场底（40s 以后）
  let acc = 0
  let cnt = 0
  for (let i = Math.min(n - 1, 40 * CR); i < n; i++) {
    acc += dbToPow(bedPhoneDb[i])
    cnt++
  }
  const bedRefDb = powToDb(acc / Math.max(1, cnt))

  // ── 钟（jevents.plan_bells）：收尾钟 + 安住 / 闻钟段的主钟、梵钟应答、唤钟 B
  const bellTail = F.bell.durSec + 8.5
  const endBell = dur - bellTail
  interface BellT {
    at: number
    kind: BellKind
    stage: StageName
  }
  const bellTimes: BellT[] = [
    { at: Math.round(endBell * 100) / 100, kind: 'end', stage: stages[stages.length - 1].name },
  ]
  for (const st of stages) {
    const L = st.end - st.start
    if (st.name === '安住') {
      const p = short ? 1.0 : 0.6
      if (rEvent() < p && L > 120) {
        bellTimes.push({ at: Math.round((st.start + L * uniform(rEvent, 0.35, 0.65)) * 100) / 100, kind: 'main', stage: '安住' })
      }
    }
    if (st.name === '闻钟' && !short) {
      const t = Math.round((st.start + L * uniform(rEvent, 0.15, 0.35)) * 100) / 100
      bellTimes.push({ at: t, kind: 'main', stage: '闻钟' })
      const ans = t + uniform(rEvent, 60, 90) // 梵钟应答：至少隔 60 s，放不下就不敲
      if (ans < st.end - 8 && ans < endBell - 60) {
        bellTimes.push({ at: Math.round(ans * 100) / 100, kind: 'answer', stage: '闻钟' })
      }
      if (rEvent() < 0.5) {
        const c = st.start + L * uniform(rEvent, 0.7, 0.95)
        if (bellTimes.every((x) => Math.abs(c - x.at) > 60)) {
          bellTimes.push({ at: Math.round(c * 100) / 100, kind: 'call', stage: '闻钟' })
        }
      }
    }
    if (st.name === '闻钟' && short && rEvent() < 0.5) {
      const c = st.start + L * uniform(rEvent, 0.05, 0.3)
      if (bellTimes.every((x) => Math.abs(c - x.at) > 60)) {
        bellTimes.push({ at: Math.round(c * 100) / 100, kind: 'call', stage: '闻钟' })
        }
    }
  }
  bellTimes.sort((a, b) => a.at - b.at)

  // ── 深静小窝：排好事件之后再挖，避开钟和琴的余音（琴位先估一遍——Python 用 A 版琴的句子当避开集）
  const estPhrases = new JourneyQin({ gapMul: P.qin.gapMul, noteShift: P.qin.noteShift }).plan(
    stages,
    endBell,
    // 传副本：placeEcho 可能为了归途余波删掉可弃的钟（应答/唤钟），估算遍不许动真钟表
    [...bellTimes],
    [],
    rQinEst,
  )
  const pockets: Pocket[] = []
  const pocketDb = new Float64Array(n)
  {
    const PK = P.pockets
    const avoid: [number, number][] = [
      ...bellTimes.map((b) => [b.at - 3, b.at + 28] as [number, number]),
      ...estPhrases.map((ph) => [ph.t - 3, ph.t + 14 + 3 * ph.ps.length] as [number, number]),
    ]
    for (const [a, b, sname] of plates) {
      if (rPocket() > breathOf(sname).pocket) continue
      const hold = uniform(rPocket, PK.hold[0], PK.hold[1])
      const dn = uniform(rPocket, PK.dn[0], PK.dn[1])
      const up = uniform(rPocket, PK.up[0], PK.up[1])
      const need = dn + hold + up
      if (b - a < need + 6 || b > dur - 30) continue
      const ok: number[] = []
      for (let st = a + 3; st < b - 3 - need; st += 0.5) {
        if (avoid.every(([x0, x1]) => st + need < x0 || st > x1)) ok.push(st)
      }
      if (!ok.length) continue
      const s = ok[randInt(rPocket, ok.length)]
      pockets.push({ start: s, hold, dn, up, stage: sname })
      for (let i = Math.floor(s * CR); i < n && T(i) < s + need; i++) {
        const x = T(i) - s
        const v = x < dn ? PK.depthDb * smooth(x / dn) : x < dn + hold ? PK.depthDb : PK.depthDb * (1 - smooth((x - dn - hold) / up))
        pocketDb[i] = Math.min(pocketDb[i], v)
      }
    }
  }

  // ── 琴 C（jqin_b）：句型按段、换头合尾落 D3、句长系数用下一句、归途余波。独立 rng，不动底 / 钟 / 小窝的抽取顺序
  const qin = new JourneyQin({ gapMul: P.qin.gapMul, noteShift: P.qin.noteShift })
  const planned = qin.plan(stages, endBell, bellTimes, pockets, rQin)

  // ── 新层（jbed.build_layer + render_journey 的 JLEVEL=fixed:3）：每场每类一条录音，任何时刻不高于此刻的底
  const layerEnvDb = {} as Record<NewLayer, Float32Array>
  const layerClips = {} as Record<NewLayer, number>
  const layerPhoneDb = {} as Record<NewLayer, Float32Array>
  const layerSegs: TextureSegment[] = []
  for (const cat of NEW_LAYERS) {
    layerEnvDb[cat] = new Float32Array(n)
    layerPhoneDb[cat] = new Float32Array(n).fill(-120)
    layerClips[cat] = -1
  }
  if (M.layers) {
    const catSalt: Record<NewLayer, number> = { air: 21, birds: 22, drips: 23, brook: 24, insects: 25 }
    // 新层压底的参照底：床（含小窝）；入山「从静里起」的这一段取 max(底, −54 dB)，否则空气层和远鸟会被静默的底一起压没
    const eRefPow = new Float64Array(n)
    for (let i = 0; i < n; i++) eRefPow[i] = dbToPow(bedPhoneDb[i] + pocketDb[i])
    if (!short) {
      const m0 = stages[0]
      const lim = m0.end + m0.xfade / 2
      for (let i = 0; i < n && T(i) < lim; i++) eRefPow[i] = Math.max(eRefPow[i], dbToPow(-54))
    }
    const bd = boxSame(eRefPow, 5 * CR)
    for (const cat of NEW_LAYERS) {
      const clips = M.layers[cat]?.clips
      if (!clips || !clips.length) continue
      // 段曲线全程不响：不建这层。注意边界中点上两个 OFF 段等功率混合会得出 OFF+3 dB 的假电平（−56.99），
      // Python 也会因此建层，但整层被压在 −111 dB（纯静音、白费一次解码）——这里按「最大值 ≤ OFF+3.1」跳过。
      // 假电平 ≤ OFF+3.01，真实起层一定冲上 0 dB，两种情况不会混。
      let maxSc = -Infinity
      for (let i = 0; i < n; i++) if (sc[cat][i] > maxSc) maxSc = sc[cat][i]
      if (maxSc <= OFF + 3.1) continue // 这场这层哪一段都不响（如 <20 分钟的虫鸣）
      const lr = derive(seed, catSalt[cat])
      const { wins, primary } = layerPool(clips, lr)
      const c0 = clips[primary]
      const segs = texture(cat, lr, dur, wins, [c0.seg[0], c0.seg[1]], c0.xf, LAYER_STEREO.includes(cat))
      layerClips[cat] = primary
      layerSegs.push(...segs)
      // 模型：新层的素材响度（绝对手机 dB，含等功率交叉权重；loudDb 相对整条，level 是类电平）
      const clipByFile = new Map(clips.map((c) => [c.file, c]))
      const eLayer = new Float64Array(n)
      for (const sg of segs) {
        const clip = clipByFile.get(sg.file!)!
        const curve = clip.loudDb
        const rate = clip.loudRate ?? 10
        const xf = Math.min(sg.xf, sg.len / 2)
        for (let i2 = Math.max(0, Math.ceil(sg.at * CR)); i2 < n && T(i2) < sg.at + sg.len; i2++) {
          const u = T(i2) - sg.at
          const w = u < xf ? Math.sin(((u / xf) * Math.PI) / 2) : u > sg.len - xf ? Math.cos((((u - (sg.len - xf)) / xf) * Math.PI) / 2) : 1
          let m = 0
          if (curve && curve.length) {
            const x = (sg.offset + u) * rate
            const k = Math.min(curve.length - 2, Math.max(0, Math.floor(x)))
            m = curve[k] + (curve[k + 1] - curve[k]) * clamp(x - k, 0, 1)
          }
          eLayer[i2] += w * w * dbToPow((clip.level ?? 0) + m)
        }
      }
      // 压底（jbed.clamp_below，margin 1 dB）：增益 = min(段曲线 + up, 底 − 1 − 此刻层响度)，3 s 最小值前瞻 + 2 s 平滑
      const lSmooth = boxSame(eLayer, 5 * CR)
      const want = new Float64Array(n)
      for (let i = 0; i < n; i++) {
        const L = powToDb(lSmooth[i])
        const Bd = powToDb(bd[i])
        want[i] = Math.min(sc[cat][i] + P.layerUpDb, Bd - 1.0 - L)
      }
      const filtered = minFilter(want, 3 * CR)
      const gainDb = boxEdge(filtered, 2 * CR)
      for (let i = 0; i < n; i++) {
        layerEnvDb[cat][i] = sc[cat][i] > OFF + 1 ? gainDb[i] : -120
        layerPhoneDb[cat][i] = powToDb(eLayer[i]) + layerEnvDb[cat][i]
      }
    }
  }
  segments.push(...layerSegs)

  // ── 此刻的底（床 + 小窝 + 新层）——钟 / 琴定头、安住门槛用（jevents.render 的 local_db：e_bed + layers）
  const ambPhoneDb = new Float32Array(n)
  const refPhoneDb = new Float32Array(n)
  {
    for (let i = 0; i < n; i++) {
      let pw = dbToPow(bedPhoneDb[i] + pocketDb[i])
      for (const cat of NEW_LAYERS) {
        if (layerClips[cat] >= 0) pw += dbToPow(layerPhoneDb[cat][i])
      }
      ambPhoneDb[i] = powToDb(pw)
      const v = bedPhoneDb[i] + pocketDb[i]
      refPhoneDb[i] = !short && T(i) < stages[0].end + stages[0].xfade / 2 ? Math.max(v, -54) : v
    }
  }

  const localAt = (t: number) => {
    const a = clamp(Math.floor((t - 5) * CR), 0, n - 1)
    const b = clamp(Math.max(a + CR, Math.floor(t * CR)), 0, n)
    let pw = 0
    for (let i = a; i < b; i++) pw += dbToPow(ambPhoneDb[i])
    return Math.max(powToDb(pw / Math.max(1, b - a)), bedRefDb - P.qin.localFloorBelowBedDb)
  }

  // ── 钟定头：主钟 / 收尾钟 = max(全场底 + 14, max(钟前 5 s, 钟后 3 s 的底) + 12)；第二口钟 = 此刻的底 + 11
  const bell2Clips = M.layers?.bell2.clips ?? []
  const bell2Idx = (sid: number) => bell2Clips.findIndex((c) => c.file.includes(String(sid)))
  const bells: BellStrike[] = bellTimes.map((b) => {
    const around = Math.max(localAt(b.at), localAt(b.at + 3))
    if (b.kind === 'answer' || b.kind === 'call') {
      const ci = bell2Idx(b.kind === 'answer' ? 668647 : 131348)
      const clip = bell2Clips[ci]
      return {
        at: b.at,
        kind: b.kind,
        stage: b.stage,
        cents: uniform(rEvent, -10, 10),
        lp: uniform(rFar, P.bell.bell2.lp[0], P.bell.bell2.lp[1]),
        rt60: uniform(rFar, P.bell.bell2.rt60[0], P.bell.bell2.rt60[1]),
        gainDb: around + P.bell.bell2Over + uniform(rEvent, -1, 1) - clip.headDb,
        irSeed: Math.floor(rFar() * 2 ** 31),
        final: false,
        clip: ci,
        durSec: clip.durSec,
      }
    }
    const head = Math.max(bedRefDb + P.bell.overBedDb, around + P.bell.overLocalDb)
    return {
      at: b.at,
      kind: b.kind,
      stage: b.stage,
      cents: uniform(rEvent, -14, 14),
      lp: uniform(rFar, P.bell.far.lp[0], P.bell.far.lp[1]),
      rt60: uniform(rFar, P.bell.far.rt60[0], P.bell.far.rt60[1]),
      gainDb: head + P.bell.far.headDb + uniform(rEvent, -1.5, 1.5) - F.bell.headDb,
      irSeed: Math.floor(rFar() * 2 ** 31),
      final: b.kind === 'end',
      clip: -1,
      durSec: F.bell.durSec,
    }
  })

  // ── 琴的发声参数（jqin_b.render_b）：余波用更远的链；句内每音 −1.5 dB；拍点 ±0.04 s
  const pitches = M.qin.pitches
  const clipsBy = pitches.map((p) => M.qin.clips.map((c, k) => ({ ...c, k })).filter((c) => c.pitch === p))
  const takeLast = new Map<number, number>()
  const phrases: Phrase[] = planned.map((ph: PlannedPhrase) => {
    const pan = uniform(rQin, -0.2, 0.2)
    let tt = ph.t + normal(rQin, 0, 0.04)
    const notes: QinNote[] = []
    ph.ps.forEach((pi, i) => {
      const takes = clipsBy[pi]
      const opts = takes.filter((c) => c.take !== takeLast.get(pi))
      const c = choice(rQin, opts.length ? opts : takes)
      takeLast.set(pi, c.take)
      const lvl = localAt(tt) + P.qin.overLocalDb + ph.gain - 1.5 * i + uniform(rQin, -1.5, 1.5)
      notes.push({
        at: tt,
        clip: c.k,
        pitch: c.pitch,
        take: c.take,
        cents: uniform(rQin, -5, 5),
        pan: clamp(pan + normal(rQin, 0, 0.05), -0.5, 0.5),
        gainDb: lvl - c.headDb,
        airLp: ph.echo
          ? uniform(rQinFar, P.qin.echo.airLp[0], P.qin.echo.airLp[1])
          : uniform(rQinFar, P.qin.far.airLp[0], P.qin.far.airLp[1]),
        rt60: uniform(rQinFar, P.qin.far.rt60[0], P.qin.far.rt60[1]),
        wet: ph.echo ? P.qin.echo.wet : P.qin.far.wet,
        dry: ph.echo ? P.qin.echo.dry : P.qin.far.dry,
        irSeed: Math.floor(rQinFar() * 2 ** 31),
      })
      if (i < ph.gaps.length) tt += ph.gaps[i] + normal(rQin, 0, 0.04)
    })
    return { at: ph.t, stage: ph.stage, kind: ph.kind, echo: ph.echo, notes }
  })

  // ── 床层整体：深静 + 结尾（最后一声钟敲下 2 s 后底层 10 s 线性退掉）+ 开头淡入
  const bedOutDb = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = T(i)
    const a = clamp(1 - (x - (endBell + 2)) / 10, 0, 1)
    const fi = clamp(x / FADE_IN, 0, 1)
    bedOutDb[i] = pocketDb[i] + (a <= 0 ? -120 : 20 * Math.log10(a)) + (fi <= 0 ? -120 : 20 * Math.log10(fi))
  }
  // 新层也走结尾退场与开头淡入（Python 的 out_db 乘在整个 mix 上），但小窝与上升限速不作用（Python 同）
  for (const cat of NEW_LAYERS) {
    if (layerClips[cat] < 0) continue
    for (let i = 0; i < n; i++) {
      const x = T(i)
      const a = clamp(1 - (x - (endBell + 2)) / 10, 0, 1)
      const fi = clamp(x / FADE_IN, 0, 1)
      layerEnvDb[cat][i] += (a <= 0 ? -120 : 20 * Math.log10(a)) + (fi <= 0 ? -120 : 20 * Math.log10(fi))
    }
  }

  // ── 床层抬升限速：模型响度（含深静）往上走最快 MAX_RISE dB/s；往下不限。
  //    素材里竹叶一阵亮起、深静回来、风回来叠在一起时，会比「2s ≤ 6dB」更陡（实测 6.0–7.0dB）。
  //    做法：y = min(x, y_prev + slope·dt)，差值（≤0）记进床层整体增益
  {
    const x = new Float64Array(n)
    for (let i = 0; i < n; i++) x[i] = bedPhoneDb[i] + bedOutDb[i]
    const corr = new Float64Array(n)
    const i0 = Math.ceil(FADE_IN * CR)
    let y = x[Math.min(i0, n - 1)]
    const step = MAX_RISE / CR
    const stop = Math.floor((endBell + 1.5) * CR)
    for (let i = i0; i < Math.min(n, stop); i++) {
      y = Math.min(x[i], y + step)
      corr[i] = y - x[i]
    }
    // 不再额外平滑：修正量本身就是连续的（素材响度曲线是 0.5s 窗），控制点之间由 setValueCurveAtTime 线性插值。
    // 做过「最小值滤波」平滑，会把修正的回弹挪到 x 已经不降的地方，反而造出 2dB/0.5s 的跳（30 分钟测试实测）
    for (let i = 0; i < n; i++) bedOutDb[i] += corr[i]
  }

  // ── 素材驻留窗口（引擎按段预取 / 释放，JOURNEY_SPEC §5.1）
  const residency: Residency[] = []
  {
    const seen = new Map<string, Residency>()
    for (const sg of layerSegs) {
      const r = seen.get(sg.file!)
      if (!r) seen.set(sg.file!, { file: sg.file!, from: sg.at, to: sg.at + sg.len })
      else {
        r.from = Math.min(r.from, sg.at)
        r.to = Math.max(r.to, sg.at + sg.len)
      }
    }
    for (const b of bells) {
      if (b.clip < 0) continue
      const file = bell2Clips[b.clip].file
      const r = seen.get(file)
      if (!r) seen.set(file, { file, from: b.at, to: b.at + b.durSec })
      else {
        r.from = Math.min(r.from, b.at)
        r.to = Math.max(r.to, b.at + b.durSec)
      }
    }
    residency.push(...seen.values())
  }

  return {
    seed,
    dur,
    ctrlRate: CR,
    stages,
    envDb,
    bedOutDb,
    bedPhoneDb,
    bedRefDb,
    lpHz: sc.lp,
    layerEnvDb,
    layerClips,
    layerPhoneDb,
    refPhoneDb,
    ambPhoneDb,
    pocketDb: Float32Array.from(pocketDb),
    segments,
    lulls,
    pockets,
    bells,
    phrases,
    residency,
    bedIrSeed: Math.floor(rFar() * 2 ** 31),
    endBell,
    quietMin: P.quietMin,
  }
}

/** 素材本身的响度起伏：按实际排出的片段与交叉淡化权重算（窗口之间亮暗差可达 ±6dB） */
function computeMaterial(material: Record<Layer, Float64Array>, segments: readonly TextureSegment[], M: SoundscapeManifest, n: number): void {
  const T = (i: number) => i / CR
  for (const layer of ['bamboo', 'breeze', 'water'] as Layer[]) {
    const tf = M.files[layer] as TextureFile
    const curve = tf.loudDb
    const rate = tf.loudRate ?? 10
    const pw = new Float64Array(n)
    for (const sg of segments) {
      if (sg.layer !== layer) continue
      const xf = Math.min(sg.xf, sg.len / 2)
      for (let i = Math.max(0, Math.ceil(sg.at * CR)); i < n && T(i) < sg.at + sg.len; i++) {
        const u = T(i) - sg.at
        const w = u < xf ? Math.sin(((u / xf) * Math.PI) / 2) : u > sg.len - xf ? Math.cos((((u - (sg.len - xf)) / xf) * Math.PI) / 2) : 1
        let m = 0
        if (curve && curve.length) {
          const x = (sg.offset + u) * rate
          const k = Math.min(curve.length - 2, Math.max(0, Math.floor(x)))
          m = curve[k] + (curve[k + 1] - curve[k]) * clamp(x - k, 0, 1)
        }
        pw[i] += w * w * dbToPow(m)
      }
    }
    // 交叉处 Σw² 不恒为 1（实际电平也会跟着变），所以直接用 pw，不÷ wsum
    for (let i = 0; i < n; i++) material[layer][i] = powToDb(pw[i])
  }
}
