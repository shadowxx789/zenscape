/**
 * 一程 · 段落定义与段包络（移植自 ab-demo/journey/jstage.py，第 8 批定稿）。
 *
 * 六段（≥ 10 分钟）：入山 0–8% / 见雾 8–20% / 听涧 20–38% / 安住 38–72% / 闻钟 72–88% / 归途 88–100%
 * 三段（< 10 分钟）：听涧 0–25% / 安住 25–75% / 闻钟 75–100%
 * 段界按种子抖动 ±3%，段间 15–40 s 交叉淡化（见雾→听涧 30–40 s，给近溪留出淡入）。
 *
 * 每层在每段里是一条「段内进度 p∈[0,1] → dB」的函数（相对该层的基准电平；wind/water 相对定稿 C++6）。
 * 交叉淡化在线性幅度上做等功率混合；低通在对数频率上混合。OFF = -60 dB 视为无声。
 * YIELD 是底给新层的让位（第 4 批 1，Eric 11-04 拍板，默认开启）。
 */
import { clamp, uniform, type Rng } from './rng'

export const OFF = -60.0
/** 低通全开（≥ 19 频段直通） */
export const OPEN = 24000.0

export type StageName = '入山' | '见雾' | '听涧' | '安住' | '闻钟' | '归途'
export type ProgressFn = (p: number) => number

export interface Stage {
  name: StageName
  start: number
  end: number
  /** 与下一段的交叉淡化秒数（以边界为中心）；最后一段为 0 */
  xfade: number
}

/** 风歇参数：按「风歇开始时所在的段」取 */
export interface BreathDef {
  depth: number
  /** 平台长（秒）；null = 这段没有风歇 */
  lull: readonly [number, number] | null
  ramp: readonly [number, number]
  gap: readonly [number, number]
  /** 水退的幅度 = 风的 waterExp 倍 */
  waterExp: number
  /** 水最多退到这里（dB） */
  waterFloor: number
  /** 这段的风歇平台里挖深静小窝的概率 */
  pocket: number
}

export interface StageQinDef {
  gapMult: number
  gain: number
  /** 这段最多几句（见雾 = 1） */
  max?: number
  /** 只弹单音（见雾） */
  single?: boolean
}

export interface StageDef {
  wind: ProgressFn
  water: ProgressFn
  air: ProgressFn
  birds: ProgressFn
  drips: ProgressFn
  brook: ProgressFn
  /** 归途虫鸣：由 stageCurves 按时长决定（≥ 20 分钟才出现） */
  insects: ProgressFn | null
  lp: ProgressFn
  breath: BreathDef
  qin: StageQinDef | null
}

// ───────────────────────── 曲线形状（jstage.py 同名函数）

/** p0→p1 之间按线性幅度从 lo 升到 hi（dB 返回）。p1<p0 表示下降。平方上升：从静里起时 dB 上升不陡。 */
export function rampAmp(p0: number, p1: number, lo = OFF, hi = 0.0): ProgressFn {
  return (p: number) => {
    let u: number
    if (p0 <= p1) u = clamp((p - p0) / Math.max(1e-6, p1 - p0), 0, 1)
    else u = 1 - clamp((p - p1) / Math.max(1e-6, p0 - p1), 0, 1)
    const a = Math.pow(10, lo / 20) + (Math.pow(10, hi / 20) - Math.pow(10, lo / 20)) * u * u
    return 20 * Math.log10(Math.max(a, 1e-3))
  }
}

/** dB 域 smootherstep 从 lo 升到 0；p ≤ p0 时为 OFF。从静里起时每 2 s 的上升可控。 */
export function dbRise(p0: number, p1: number, lo: number): ProgressFn {
  return (p: number) => {
    const u = clamp((p - p0) / (p1 - p0), 0, 1)
    if (u <= 0) return OFF
    const sm = u * u * u * (u * (u * 6 - 15) + 10)
    return lo * (1 - sm)
  }
}

export function cst(v: number): ProgressFn {
  return () => v
}

/** 对数频率扫：f0 → f1，p∈[p0,p1] 之间按指数插值，两端钳住 */
export function expSweep(f0: number, f1: number, p0 = 0.0, p1 = 1.0): ProgressFn {
  return (p: number) => {
    const u = clamp((p - p0) / (p1 - p0), 0, 1)
    return f0 * Math.pow(f1 / f0, u)
  }
}

/** 入山林鸟：p 0.2 起淡入到 -4（≈ -57），之后慢慢走近到 0（≈ -53）。 */
function farToNear(p: number): number {
  if (p < 0.45) return rampAmp(0.2, 0.45, OFF, -4.0)(p)
  return -4.0 + 4.0 * clamp((p - 0.45) / 0.55, 0, 1)
}

// ───────────────────────── 段表（第 8 批定稿；数值以 jstage.py 为准）

/** MID：−15 dB，长 35–80 s */
const MID: BreathDef = { depth: -15.0, lull: [35, 80], ramp: [6, 10], gap: [12, 25], waterExp: 0.55, waterFloor: -8.0, pocket: 0.85 }
/** SPARSE（安住）：−18 dB，长 60–110 s，每次风歇都有小窝 */
const SPARSE: BreathDef = { depth: -18.0, lull: [60, 110], ramp: [6, 10], gap: [10, 18], waterExp: 0.55, waterFloor: -10.0, pocket: 1.0 }
/** RETURN（归途）：−6 dB */
const RETURN: BreathDef = { depth: -6.0, lull: [18, 35], ramp: [6, 10], gap: [18, 32], waterExp: 0.4, waterFloor: -3.0, pocket: 0.0 }
/** NOLULL（入山）：没有风歇 */
const NOLULL: BreathDef = { ...MID, lull: null, pocket: 0.0 }

const BASE_STAGES: Record<StageName, StageDef> = {
  入山: {
    wind: dbRise(0.0, 1.0, -22.0),
    water: (p) => dbRise(0.15, 1.0, -22.0)(p) - 8.0,
    air: rampAmp(0.0, 0.375),
    birds: farToNear,
    drips: cst(OFF),
    brook: cst(OFF),
    insects: cst(OFF),
    lp: cst(OPEN),
    breath: NOLULL,
    qin: null,
  },
  见雾: {
    wind: cst(-4.0),
    water: cst(-8.0),
    air: cst(0.0),
    birds: rampAmp(0.5, 0.0, OFF, 0.0),
    drips: rampAmp(0.1, 0.35),
    brook: cst(OFF),
    insects: cst(OFF),
    lp: expSweep(9000.0, 2500.0, 0.05, 0.95),
    breath: MID,
    qin: { gapMult: 1.0, gain: -2.0, max: 1, single: true },
  },
  听涧: {
    wind: cst(0.0),
    water: cst(0.0),
    air: cst(0.0),
    birds: cst(OFF),
    drips: rampAmp(0.25, 0.0),
    brook: cst(0.0),
    insects: cst(OFF),
    lp: expSweep(2500.0, 6000.0, 0.0, 0.6),
    breath: MID,
    qin: { gapMult: 1.0, gain: 0.0 },
  },
  安住: {
    wind: cst(0.0),
    water: cst(0.0),
    air: cst(0.0),
    birds: cst(OFF),
    drips: cst(OFF),
    brook: cst(-6.0),
    insects: cst(OFF),
    lp: cst(OPEN),
    breath: SPARSE,
    qin: { gapMult: 1.4, gain: -2.5 },
  },
  闻钟: {
    wind: cst(0.0),
    water: cst(0.0),
    air: cst(0.0),
    birds: cst(OFF),
    drips: cst(OFF),
    brook: cst(OFF),
    insects: cst(OFF),
    lp: cst(OPEN),
    breath: MID,
    qin: { gapMult: 0.75, gain: 0.0 },
  },
  归途: {
    wind: cst(0.0),
    water: cst(0.0),
    air: rampAmp(0.5, 0.0),
    birds: cst(-2.0),
    drips: cst(OFF),
    brook: cst(OFF),
    insects: null, // 由 stageCurves 按时长决定
    lp: cst(OPEN),
    breath: RETURN,
    qin: { gapMult: 1.0, gain: -1.0 },
  },
}

/** 第 4 批 B：底在各段给新层让位（不抬新层、也不改段落顺序） */
const YIELD: Partial<Record<StageName, { wind?: ProgressFn; water?: ProgressFn }>> = {
  入山: {
    wind: (p) => dbRise(0.0, 1.0, -22.0)(p) - 8.0,
    water: (p) => dbRise(0.15, 1.0, -22.0)(p) - 14.0,
  },
  见雾: { wind: cst(-9.0), water: cst(-12.0) },
  听涧: { wind: cst(-5.0), water: cst(-3.0) },
  归途: { wind: cst(-5.0), water: cst(-6.0) },
}

export const STAGES: Record<StageName, StageDef> = { ...BASE_STAGES }
for (const [k, v] of Object.entries(YIELD)) {
  STAGES[k as StageName] = { ...STAGES[k as StageName], ...v }
}

/** 三段走法里的听涧：开头直接带近溪，没有雾后的低通回开，也没有滴水收尾 */
export const TINGJIAN_SHORT: StageDef = {
  ...STAGES.听涧,
  drips: cst(OFF),
  lp: cst(OPEN),
  brook: rampAmp(0.0, 0.12),
}

export const SIX: readonly [StageName, number][] = [
  ['入山', 0.08],
  ['见雾', 0.2],
  ['听涧', 0.38],
  ['安住', 0.72],
  ['闻钟', 0.88],
  ['归途', 1.0],
]
export const THREE: readonly [StageName, number][] = [
  ['听涧', 0.25],
  ['安住', 0.75],
  ['闻钟', 1.0],
]
export const STAGE_LAYERS = ['wind', 'water', 'air', 'birds', 'drips', 'brook', 'insects'] as const

/**
 * 入山的风与水最多用这么多秒按原形状升完，之后停在入山的电平；段长、远鸟、空气层仍按整段进度走。
 * 入山不长于它的场次（15 分钟档入山至多 99 s）曲线与原来一字不差。
 * 门槛（Eric，2026-12-04）：六段走法开场底升到「全场 p90 − 15 dB」不晚于 68 s。
 * 116 s 实测 15–90 分钟 × 40 种子最慢 65 s；118 s 起有场次到 69 s。
 */
export const RUSHAN_RISE_MAX_SEC = 116
export type StageLayer = (typeof STAGE_LAYERS)[number]

/** 该段（在这次走法里）的定义：三段走法的听涧用 TINGJIAN_SHORT */
export function stageDefFor(name: StageName, stages: readonly Stage[]): StageDef {
  if (name === '听涧' && stages[0].name === '听涧') return TINGJIAN_SHORT
  return STAGES[name]
}

/** t 秒所在的段 */
export function stageAt(t: number, stages: readonly Stage[]): Stage {
  for (const s of stages) {
    if (t >= s.start && t < s.end) return s
  }
  return stages[stages.length - 1]
}

/**
 * 段落边界：名义边界 ±3% 种子抖动；交叉淡化 15–40 s（见雾→听涧 30–40 s），
 * 不超过相邻两段较短者的 60%。边界即交叉淡化的中心。
 */
export function stagesFor(dur: number, rng: Rng): Stage[] {
  const seq = dur >= 600 ? SIX : THREE
  const edges = [0.0]
  for (let k = 0; k < seq.length - 1; k++) edges.push(dur * (seq[k][1] + uniform(rng, -0.03, 0.03)))
  edges.push(dur)
  const out: Stage[] = []
  for (let k = 0; k < seq.length; k++) {
    const nxt = k + 1 < seq.length ? seq[k + 1][0] : null
    let xf = nxt === null ? 0.0 : (seq[k][0] === '见雾' && nxt === '听涧') ? uniform(rng, 30, 40) : uniform(rng, 15, 40)
    if (nxt !== null) xf = Math.min(xf, 0.6 * Math.min(edges[k + 1] - edges[k], edges[k + 2] - edges[k + 1]))
    out.push({ name: seq[k][0], start: edges[k], end: edges[k + 1], xfade: xf })
  }
  return out
}

/** 每段在每个控制帧上的等功率权重（平方和 = 1）。tc 为控制帧时刻数组。 */
export function stageWeights(tc: ArrayLike<number>, stages: readonly Stage[]): Float32Array[] {
  const W = stages.map(() => new Float32Array(tc.length))
  for (let k = 0; k < stages.length; k++) {
    for (let i = 0; i < tc.length; i++) {
      W[k][i] = tc[i] >= stages[k].start && tc[i] < stages[k].end ? 1 : 0
    }
  }
  for (let k = 0; k < stages.length - 1; k++) {
    const b = stages[k].end
    const xf = stages[k].xfade
    for (let i = 0; i < tc.length; i++) {
      const t = tc[i]
      if (t >= b - xf / 2 && t < b + xf / 2) {
        const u = clamp((t - (b - xf / 2)) / xf, 0, 1)
        for (let j = 0; j < stages.length; j++) W[j][i] = 0
        W[k][i] = Math.cos((u * Math.PI) / 2)
        W[k + 1][i] = Math.sin((u * Math.PI) / 2)
      }
    }
  }
  if (tc.length) {
    const last = stages[stages.length - 1]
    for (let i = 0; i < tc.length; i++) if (tc[i] >= last.end) W[stages.length - 1][i] = 1
  }
  return W
}

/**
 * 各层 dB 曲线 + 低通 Hz 曲线（控制率 CR）。层在线性幅度上等功率混合，低通在对数频率上混合。
 * 归途虫鸣只在 ≥ 20 分钟的归途后半段出现。
 */
export const CR = 20

export interface StageCurves {
  wind: Float32Array
  water: Float32Array
  air: Float32Array
  birds: Float32Array
  drips: Float32Array
  brook: Float32Array
  insects: Float32Array
  lp: Float32Array
}

export function stageCurves(dur: number, stages: readonly Stage[]): StageCurves {
  const nc = Math.floor(dur * CR) + 2
  const tc = new Float64Array(nc)
  for (let i = 0; i < nc; i++) tc[i] = i / CR
  const W = stageWeights(tc, stages)
  const out = {} as Record<StageLayer | 'lp', Float32Array>
  for (const layer of [...STAGE_LAYERS, 'lp'] as const) {
    const acc = new Float64Array(nc)
    for (let k = 0; k < stages.length; k++) {
      const st = stages[k]
      const d = stageDefFor(st.name, stages)
      let f = d[layer]
      if (f === null || f === undefined) {
        // 归途虫鸣：仅 ≥ 20 分钟，在归途后半淡入
        f = dur >= 1200 ? rampAmp(0.5, 0.75) : cst(OFF)
      }
      const a = st.start
      const b = st.end
      // 入山风水：段比上限长时按比例压快进度，升完即停在 p = 1 的电平
      const speed = st.name === '入山' && (layer === 'wind' || layer === 'water') ? Math.max(1, (b - a) / RUSHAN_RISE_MAX_SEC) : 1
      for (let i = 0; i < nc; i++) {
        const p = clamp((tc[i] - a) / (b - a), 0, 1)
        const v = f(Math.min(1, p * speed))
        if (layer === 'lp') acc[i] += W[k][i] * W[k][i] * Math.log(v)
        else acc[i] += W[k][i] * Math.pow(10, v / 20)
      }
    }
    const curve = new Float32Array(nc)
    for (let i = 0; i < nc; i++) curve[i] = layer === 'lp' ? Math.exp(acc[i]) : 20 * Math.log10(Math.max(acc[i], 1e-3))
    out[layer] = curve
  }
  return out as unknown as StageCurves
}
