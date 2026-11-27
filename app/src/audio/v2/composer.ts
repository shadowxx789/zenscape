/**
 * 一程 · 古琴编排 C（移植自 ab-demo/journey/jqin_b.py，第 7–8 批，Eric 11-24 定稿）。
 *
 * 按段的句型（散起 → 入调 → 入慢 → 复起 → 截短）：
 *   见雾 = 低音单音碎片（D2/C3，这段最多一句）
 *   听涧 = 第一次出完整三音主题，之后「换头合尾」：保留主题后几个音、换开头，句尾落 D3
 *   安住 = 入慢：单音或两音下行（不连用同一对）
 *   闻钟 = 复起：主题再现，之后换头合尾
 *   归途 = 截短：G4 → D3（高处起，落回家）
 *   跨句也不连弹同一个音。
 * 句前留白随句长：间隔 = 70–140 s × 段倍数 × 句长系数（单音 0.8 / 两音 1.0 / 三音 1.25），系数用下一句的。
 * 余波：听涧主题在归途远处原样再现（湿声更多、直达声更暗、再轻 1 dB）；放不下就替换最后一句。
 *
 * 所有随机走独立的 rng（种子 ×1000 + 77 / +78 的思路），底、段界、钟、小窝的抽取顺序不受影响。
 */
import { clamp, choice, uniform, randInt, type Rng } from './rng'
import { stageAt, stageDefFor, type Stage, type StageName } from './stage'

/** r6.POOL 的下标：D2 C3 D3 E3 G3 G4 */
export const D2 = 0
export const C3 = 1
export const D3 = 2
export const E3 = 3
export const G3 = 4
export const G4 = 5
/** 「家」音：所有多音句都收在 D3（安住收在低八度 D2） */
const HOME = D3
/** 句长系数：句前留白随下一句的长短（先抽好下一句的句长，落在同一段时就用这个句长） */
export const LEN_F: Record<number, number> = { 1: 0.8, 2: 1.0, 3: 1.25 }

/** C++6 的句间基准间隔（jqin_b / jevents 的 QIN_GAP） */
export const QIN_GAP: readonly [number, number] = [70.0, 140.0]
/** 乐器间隔四条规则（第 6 批，11-18）：钟后 45 s 不弹琴；琴句起点离下一口钟 ≥ 48 s；钟与钟 ≥ 60 s */
export const QIN_AFTER_BELL = 45.0
export const QIN_BEFORE_BELL = 48.0
export const SEP_BELL = 60.0

export interface PlannedPhrase {
  /** 句起点（秒） */
  t: number
  stage: StageName
  kind: string
  /** 音高下标（POOL 序） */
  ps: number[]
  /** 音间隔（秒） */
  gaps: number[]
  /** 段增益（见雾 −2 / 安住 −2.5 / 归途 −1，其余 0） */
  gain: number
  /** 余波：听涧主题在归途远处再现 */
  echo: boolean
}

/** 疏密对琴的作用：间隔倍数 + 句长偏移（mid 为恒等；一程的疏/满尚未试听，先按 C++6 的思路平行移植） */
export interface QinTweak {
  gapMul: number
  /** -1 = 少一个音（主题段保底 2 音保住合尾）；+1 = 多一个音 */
  noteShift: number
}

const isMotifStage = (s: StageName) => s === '听涧' || s === '闻钟'

export class JourneyQin {
  private readonly tweak: QinTweak
  private motif: number[] | null = null
  private last: number | null = null
  private lastPs: number[] | null = null
  private readonly count: Partial<Record<StageName, number>> = {}
  private pending: [StageName, number] | null = null
  private fogUsed = 0
  /** 听涧主题硬保证：一次性把跳过听涧的下一句按回听涧开头（C 编排实证缺陷，见 plan() 内注释） */
  private tjIdx: number | null = null
  private tjForced = false
  /** 余波替换掉的那句（诊断用） */
  droppedEchoFor: PlannedPhrase | null = null

  constructor(tweak: QinTweak) {
    this.tweak = tweak
  }

  /** 句长：见雾单音；听涧/闻钟第一句 = 主题三音；听涧 60% 两音 40% 三音；安住 60% 单音 40% 两音；归途两句 */
  private kFor(stage: StageName, nInStage: number, rng: Rng): number {
    let k: number
    if (stage === '见雾') k = 1
    else if (isMotifStage(stage) && nInStage === 0) k = 3
    else if (stage === '听涧') k = choice(rng, [2, 3], [0.6, 0.4])
    else if (stage === '安住') k = choice(rng, [1, 2], [0.6, 0.4])
    else if (stage === '闻钟') k = choice(rng, [2, 3], [0.5, 0.5])
    else k = 2 // 归途
    if (this.tweak.noteShift !== 0 && !(isMotifStage(stage) && nInStage === 0)) {
      k = clamp(k + this.tweak.noteShift, isMotifStage(stage) ? 2 : 1, 3)
    }
    return k
  }

  /** 句型与音高（jqin_b._notes） */
  private notes(stage: StageName, k: number, nInStage: number, rng: Rng): { kind: string; ps: number[] } {
    const last = this.last
    if (stage === '见雾') {
      const opts = [D2, C3].filter((p) => p !== last)
      return { kind: '散起·低音碎片', ps: [choice(rng, opts.length ? opts : [D2, C3])] }
    }
    if (stage === '安住') {
      if (k === 1) {
        const opts = [D2, C3, D3].filter((p) => p !== last)
        return { kind: '入慢·单音', ps: [choice(rng, opts.length ? opts : [D2, C3, D3])] }
      }
      let opts = [
        [C3, D2],
        [D3, C3],
        [E3, C3],
      ].filter((o) => !sameNotes(o, this.lastPs) && o[0] !== last)
      if (!opts.length) opts = [[D3, D2]]
      return { kind: '入慢·两音下行', ps: [...opts[randInt(rng, opts.length)]] }
    }
    if (stage === '归途') return { kind: '归·截短（高处起，落回家）', ps: [G4, HOME] }
    // 听涧 / 闻钟
    if (this.motif === null) {
      const m = rng() < 0.5 ? [G3, E3, HOME] : [E3, G3, HOME]
      this.motif = m
      return { kind: '入调·主题（第一次完整出现）', ps: [...m] }
    }
    const m = this.motif
    if (stage === '闻钟' && nInStage === 0) return { kind: '复起·主题再现', ps: [...m] }
    const tail = m.slice(m.length - (k - 1))
    const heads = [C3, E3, G3].filter((p) => p !== tail[0] && p !== m[0] && p !== last)
    return { kind: '换头合尾', ps: [choice(rng, heads.length ? heads : [C3, E3, G3]), ...tail] }
  }

  /** 乐句起点：间隔 = 70–140 s × 本段倍数 × 下一句的句长系数；避开钟 ±(48/45) 与深静小窝；见雾至多一句；入山不弹 */
  plan(
    stages: readonly Stage[],
    endBell: number,
    bells: { at: number; kind: string }[],
    pockets: readonly { start: number; dn: number; hold: number }[],
    rng: Rng,
  ): PlannedPhrase[] {
    const pock = pockets.map((p) => [p.start + p.dn - 2.5, p.start + p.dn + p.hold + 7.0] as [number, number])
    const out: PlannedPhrase[] = []
    let tq = stages[0].start + 30.0 + uniform(rng, -4, 6)
    let guard = 0
    while (tq < endBell - QIN_BEFORE_BELL && guard < 300) {
      guard++
      const st = stageAt(tq, stages)
      // 硬保证（第 7 批 C 编排）：听涧必须有主题句。间隔抽样可能整段跳过听涧（10 分 s101 实证：
      // 见雾后一跳进安住，主题拖到闻钟、归途余波被挤掉）。一旦 tq 越过听涧而听涧还没琴，
      // 把下一句按回听涧开头——一次性，避免与钟/小窝的避让循环打架。
      if (this.tjIdx === null) this.tjIdx = stages.findIndex((s) => s.name === '听涧')
      if (
        this.tjIdx >= 0 &&
        !this.tjForced &&
        (this.count['听涧'] ?? 0) === 0 &&
        stages.indexOf(st) > this.tjIdx
      ) {
        this.tjForced = true
        tq = stages[this.tjIdx].start + uniform(rng, 5, 20)
        continue
      }
      const q = stageDefFor(st.name, stages).qin
      if (!q) {
        tq = st.end + uniform(rng, 10, 25)
        continue
      }
      const hit = bells.filter((b) => b.at - QIN_BEFORE_BELL < tq && tq < b.at + QIN_AFTER_BELL)
      if (hit.length) {
        tq = Math.max(...hit.map((b) => b.at)) + QIN_AFTER_BELL + 0.5
        continue
      }
      if (q.max !== undefined && this.fogUsed >= q.max) {
        tq = st.end + uniform(rng, 15, 30)
        continue
      }
      const nIn = this.count[st.name] ?? 0
      const pend = this.pending
      const k = pend && pend[0] === st.name ? pend[1] : this.kFor(st.name, nIn, rng)
      const spanEnd = tq + 14 + 3 * k
      const clash = pock.filter(([a, b]) => a < spanEnd && tq - 3 < b)
      if (clash.length) {
        tq = Math.max(...clash.map(([, b]) => b)) + 3.0
        continue
      }
      const { kind, ps } = this.notes(st.name, k, nIn, rng)
      if (ps[0] === this.last) {
        // 跨句也不连弹同一个音
        const alt = [C3, E3, G3].filter((p) => p !== ps[0] && (ps.length < 2 || p !== ps[1]))
        ps[0] = choice(rng, alt)
      }
      const gaps = Array.from({ length: ps.length - 1 }, () => uniform(rng, 1.8, 3.4))
      out.push({ t: Math.round(tq * 100) / 100, stage: st.name, kind, ps, gaps, gain: q.gain, echo: false })
      this.last = ps[ps.length - 1]
      this.lastPs = [...ps]
      this.count[st.name] = nIn + 1
      if (q.max !== undefined) this.fogUsed++
      // 句前留白随下一句的长短：先估下一句落在哪段、几个音，再定间隔
      const base = uniform(rng, QIN_GAP[0], QIN_GAP[1]) * this.tweak.gapMul
      const st2 = stageAt(tq + base * q.gapMult, stages)
      const q2 = stageDefFor(st2.name, stages).qin ?? q
      const k2 = q2.single ? 1 : this.kFor(st2.name, this.count[st2.name] ?? 0, rng)
      this.pending = [st2.name, k2] // 下一句真的用这个句长（落在同一段时）
      tq += base * q2.gapMult * LEN_F[k2]
    }
    return this.placeEcho(out, stages, endBell, bells, pock, rng)
  }

  /** 余波：归途里把听涧的动机原样再弹一次（更远）。放不下就替换最后一句（第 7/8 批规则） */
  private placeEcho(
    out: PlannedPhrase[],
    stages: readonly Stage[],
    endBell: number,
    bells: { at: number; kind: string }[],
    pock: readonly [number, number][],
    rng: Rng,
  ): PlannedPhrase[] {
    const m = this.motif
    if (!m) return out
    const gu = stages.find((s) => s.name === '归途')
    const kept = gu ? out.filter((p) => p.stage !== '归途') : [...out]
    const span = 3.4 * (m.length - 1) // 门槛按每音 3.4 s 估句长

    const slots = (relaxed: boolean): number[] => {
      // relaxed=false：第 7 批原规则（收尾钟前 48 s 不起句）。
      // relaxed=true（第 8 批，Eric 11-24「还是要排进琴」）：对收尾钟只守硬门槛「最后一声 → 钟 ≥ 40 s（+1 s 余量）」——
      // 但句起点仍封顶在收尾钟前 48 s（与 plan.test 的「止于收尾钟前 48s」契约一致：48 ≥ 40 + 主题句长 6.8 + 余量）。
      const lo = gu ? gu.start : 0
      const hi = relaxed ? Math.min(endBell - 41.0 - span, endBell - QIN_BEFORE_BELL) : endBell - QIN_BEFORE_BELL
      const cand: number[] = []
      for (let t = lo; t < hi; t += 0.5) {
        if (bells.some((b) => !(relaxed && b.kind === 'end') && b.at - QIN_BEFORE_BELL < t && t < b.at + QIN_AFTER_BELL)) continue
        if (pock.some(([a, b]) => a < t + 23 && t - 3 < b)) continue
        const prev = kept.filter((p) => p.t < t).pop()
        if (prev && t - (prev.t + 3.4 * (prev.ps.length - 1)) < 45) continue
        cand.push(t)
      }
      return cand
    }

    let cand: number[] = []
    let dropped: PlannedPhrase | null = null
    if (gu) {
      cand = slots(false)
      if (!cand.length) cand = slots(true) // 第 7 批能放下的场次位置不变
      if (!cand.length) {
        // 可弃的钟（第 6 批：应答 / 唤钟「放不下就不敲」）挡了归途的窗——去掉再试。
        // 归途余波是第 8 批 Eric 定的硬要求，优先级高于这两口装饰钟；主钟 / 收尾钟不动。
        const hiT = endBell - QIN_BEFORE_BELL
        let droppedBell = false
        for (let i = bells.length - 1; i >= 0; i--) {
          const b = bells[i]
          if (b.kind !== 'answer' && b.kind !== 'call') continue
          if (b.at + QIN_AFTER_BELL > gu.start && b.at - QIN_BEFORE_BELL < hiT) {
            bells.splice(i, 1)
            droppedBell = true
          }
        }
        if (droppedBell) cand = slots(true)
      }
      if (!cand.length && kept.length) {
        // 前一句挡住了：拿掉它，把位置让给归途的余波（10 分钟时那句常是闻钟的）
        dropped = kept.pop() ?? null
        cand = slots(true)
        if (!cand.length && dropped) {
          kept.push(dropped)
          dropped = null
        }
      }
    }
    let t: number
    let stg: StageName
    let gain: number
    if (cand.length) {
      t = cand[Math.floor(cand.length / 3)]
      stg = '归途'
      gain = stageDefFor('归途', stages).qin!.gain
    } else {
      if (!kept.length) return out // 没有归途也没有可替换的句子（极短会话）
      const last = kept.pop()!
      t = last.t
      stg = last.stage
      gain = last.gain
    }
    this.droppedEchoFor = dropped
    const ps = [...m]
    if (kept.length && ps[0] === kept[kept.length - 1].ps[kept[kept.length - 1].ps.length - 1]) {
      const alt = [C3, E3, G3].filter((p) => p !== ps[1])
      ps.splice(0, 1, alt[0])
    }
    const gaps = Array.from({ length: ps.length - 1 }, () => uniform(rng, 2.6, 3.4)) // 回声稍慢
    kept.push({ t: Math.round(t * 100) / 100, stage: stg, kind: '余波·听涧主题远处再现', ps, gaps, gain: gain - 1.0, echo: true })
    return kept.sort((a, b) => a.t - b.t)
  }
}

function sameNotes(a: readonly number[], b: readonly number[] | null): boolean {
  if (!b || a.length !== b.length) return false
  return a.every((v, i) => v === b[i])
}
