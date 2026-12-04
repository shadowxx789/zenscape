/**
 * 一程乐谱（plan）验收：与 Python 定稿（ab-demo/journey 第 8 批：琴 C、底让位、新层 +3dB）同一套
 * 段界 / 事件 / 门槛。时长 × 种子：5 分钟（三段）/ 10 / 15 / 30 / 45 / 90 分钟（六段）× 40 个种子。
 *
 * 结构断言跑在 raw build() 之上（不靠种子筛选兜底，任何种子都必须成立）；
 * 门槛类断言（乐器间隔 ≥ 40s、闻钟至少一钟、新层不高于底、安住安静占比）是 planIssues 的四条，
 * 在筛选后的 planSession 结果上验收——这正是线上用户拿到的乐谱。
 * 声音层面的门槛（手机模拟响度、钟 / 琴高出底多少）在 tools/verify/verify_engine.py 里对离线渲染结果测（第 3 步）。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { buildPlan, planIssues, planSession, NEW_LAYERS, type SessionPlan, type SoundscapeManifest } from './plan'
import { presetFor, JOURNEY_PRESET, type Density } from './preset'

const M = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../public/audio/v2/soundscape.json', import.meta.url)), 'utf-8'),
) as SoundscapeManifest
const P = presetFor('meditate') // mid = 第 8 批定稿
const SEEDS = Array.from({ length: 40 }, (_, i) => 1000 + i * 7919)
const DURS = [300, 600, 900, 1800, 2700, 5400] as const
const PITCHES = ['D2', 'C3', 'D3', 'E3', 'G3', 'G4'] as const
const D3 = 2

const nom = (six: boolean) =>
  six
    ? { names: ['入山', '见雾', '听涧', '安住', '闻钟', '归途'], edges: [0.08, 0.2, 0.38, 0.72, 0.88, 1.0] }
    : { names: ['听涧', '安住', '闻钟'], edges: [0.25, 0.75, 1.0] }

/** 乐器事件链（钟按冲击瞬间，琴句到最后一声）：相邻「尾到头」间隔 */
function instrumentGaps(p: SessionPlan): number[] {
  const evs: [number, number][] = [
    ...p.bells.map((b) => [b.at, b.at] as [number, number]),
    ...p.phrases.map((ph) => [ph.at, ph.at + 3.4 * (ph.notes.length - 1)] as [number, number]),
  ].sort((x, y) => x[0] - y[0])
  const gaps: number[] = []
  for (let i = 1; i < evs.length; i++) gaps.push(evs[i][0] - evs[i - 1][1])
  return gaps
}

describe('plan: determinism', () => {
  it('same seed → identical plan; different seed → different plan', () => {
    const a = buildPlan(42, 600, P, M)
    const b = buildPlan(42, 600, P, M)
    const c = buildPlan(43, 600, P, M)
    expect(JSON.stringify(a.phrases)).toBe(JSON.stringify(b.phrases))
    expect(JSON.stringify(a.bells)).toBe(JSON.stringify(b.bells))
    expect(Array.from(a.envDb.bamboo)).toEqual(Array.from(b.envDb.bamboo))
    expect(Array.from(a.layerEnvDb.air)).toEqual(Array.from(b.layerEnvDb.air))
    expect(JSON.stringify(a.phrases)).not.toBe(JSON.stringify(c.phrases))
  })
  it('raw buildPlan is  unchanged by screening (same seed → same plan)', () => {
    expect(JSON.stringify(buildPlan(5, 300, P, M).bells)).toBe(JSON.stringify(buildPlan(5, 300, P, M).bells))
  })
  it('screening is deterministic', () => {
    expect(planSession(77, 600, P, M).seed).toBe(planSession(77, 600, P, M).seed)
    expect(JSON.stringify(planSession(77, 600, P, M).phrases)).toBe(JSON.stringify(planSession(77, 600, P, M).phrases))
  })
})

// ───────────────────────── 结构（raw 乐谱：任何种子都必须成立，不靠筛选）

describe('journey regression: s101（盲听 01 对实证的场次）', () => {
  it('修复后 raw buildPlan(101, 600)：听涧主题句在场、余波落在归途（修复前分别缺席 / 落在闻钟 516.8s）', () => {
    const p = buildPlan(101, 600, P, M)
    expect(p.stages.map((s) => s.name)).toContain('归途')
    const tj = p.phrases.filter((x) => x.stage === '听涧' && !x.echo)
    expect(tj.length, '听涧主题句').toBeGreaterThanOrEqual(1)
    expect(tj[0].notes.length).toBe(3)
    const echo = p.phrases.find((x) => x.echo)
    expect(echo, '归途余波').toBeDefined()
    expect(echo!.stage).toBe('归途')
  })
})

describe.each(DURS)('journey structure @ %ss', { timeout: 300_000 }, (dur) => {
  const ps = SEEDS.map((s) => buildPlan(s, dur, P, M))
  const six = dur >= 600

  it('stages: 六段/三段走法、名义边界 ±3.2%、交叉淡化 15–40s（见雾→听涧 ≥30s）且 ≤ 邻段较短者的 60测试', () => {
    const N = nom(six)
    for (const p of ps) {
      expect(p.stages.map((s) => s.name)).toEqual(N.names)
      expect(p.stages[0].start).toBe(0)
      expect(p.stages[p.stages.length - 1].end).toBeCloseTo(dur, 5)
      for (let i = 0; i < p.stages.length; i++) {
        expect(Math.abs(p.stages[i].end / dur - N.edges[i])).toBeLessThanOrEqual(0.032)
        if (i > 0) expect(p.stages[i].start).toBeCloseTo(p.stages[i - 1].end, 5)
      }
      for (let i = 0; i < p.stages.length - 1; i++) {
        const xf = p.stages[i].xfade
        const pair = p.stages[i].name === '见雾' && p.stages[i + 1].name === '听涧'
        const shorter = Math.min(p.stages[i].end - p.stages[i].start, p.stages[i + 1].end - p.stages[i + 1].start)
        // 见雾→听涧 抽 30–40s，但 60% 邻段封顶可以压到 30 以下（Python 同规则，封顶优先）
        expect(xf).toBeGreaterThanOrEqual(Math.min(pair ? 30 : 15, 0.6 * shorter) - 1e-6)
        expect(xf).toBeLessThanOrEqual(40 + 1e-6)
        expect(xf).toBeLessThanOrEqual(0.6 * shorter + 1e-6)
      }
      expect(p.stages[p.stages.length - 1].xfade).toBe(0)
    }
  })

  it('bells: 收尾钟在 dur − 钟长；应答在闻钟主钟后 60–90s 且仍在段内；唤钟离所有钟 > 60s；钟都 > 45s', () => {
    for (const p of ps) {
      expect(p.bells.length).toBeGreaterThan(0)
      const last = p.bells[p.bells.length - 1]
      expect(last.kind).toBe('end')
      expect(last.final).toBe(true)
      expect(last.at).toBeCloseTo(dur - (M.files.bell.durSec + 8.5), 1)
      for (const b of p.bells) expect(b.at).toBeGreaterThan(45)
      const wz = p.stages.find((s) => s.name === '闻钟')!
      for (const b of p.bells) {
        if (b.kind === 'answer') {
          const main = p.bells.find((x) => x.kind === 'main' && x.stage === '闻钟')
          expect(main).toBeDefined()
          expect(b.at - main!.at).toBeGreaterThanOrEqual(60 - 1e-6)
          expect(b.at - main!.at).toBeLessThanOrEqual(90 + 1e-6)
          expect(b.at).toBeLessThan(wz.end - 8 + 1e-6)
          expect(b.at).toBeLessThan(p.endBell - 60 + 1e-6)
        }
        if (b.kind === 'call') {
          expect(b.stage).toBe('闻钟')
          for (const other of p.bells) {
            if (other === b) continue
            expect(Math.abs(b.at - other.at)).toBeGreaterThan(60 - 1e-6)
          }
        }
        if (b.clip >= 0) expect(b.kind === 'answer' || b.kind === 'call').toBe(true)
      }
      // 乐器链：前一事件最后一声 → 后一事件起点 ≥ 40s（含钟与钟）
      expect(Math.min(...instrumentGaps(p))).toBeGreaterThanOrEqual(40 - 1e-6)
    }
  })

  it('qin: 不进钟的 ±48/±45 窗口、止于收尾钟前 48s', () => {
    for (const p of ps) {
      for (const ph of p.phrases) {
        for (const b of p.bells) {
          expect(ph.at <= b.at - 48 + 1e-6 || ph.at >= b.at + 45 - 1e-6).toBe(true)
        }
        expect(ph.at).toBeLessThan(p.endBell - 48 + 1e-6)
      }
    }
  })

  it('qin C: 按段句型（见雾低音单音 / 听涧与闻钟三音主题+换头合尾落 D3 / 安住单音或两音下行 / 归途 G4→D3），跨句不连弹同音', () => {
    for (const p of ps) {
      let motif: number[] | null = null
      let lastPitch = -1
      const seen = new Set<string>()
      for (const ph of p.phrases) {
        const psx = ph.notes.map((n) => PITCHES.indexOf(n.pitch as (typeof PITCHES)[number]))
        for (const v of psx) {
          expect(v).not.toBe(lastPitch)
          lastPitch = v
        }
        if (ph.echo) continue
        if (ph.stage === '见雾') {
          expect(psx.length).toBe(1)
          expect(psx[0] === 0 || psx[0] === 1).toBe(true) // D2 / C3
        } else if (ph.stage === '听涧' || ph.stage === '闻钟') {
          if (!seen.has(ph.stage)) {
            expect(psx.length).toBe(3)
            expect(psx[2]).toBe(D3)
            expect(psx[0] === 4 || psx[0] === 3).toBe(true) // G3 / E3
            expect(psx[1] === 4 || psx[1] === 3).toBe(true)
            expect(psx[0]).not.toBe(psx[1])
            if (motif === null) motif = [...psx]
          } else {
            expect(psx.length).toBeGreaterThanOrEqual(2)
            expect(psx.length).toBeLessThanOrEqual(3)
            expect(psx[psx.length - 1]).toBe(D3) // 合尾落 D3
            if (motif) {
              const take = Math.min(psx.length - 1, motif.length - 1)
              expect(psx.slice(psx.length - take)).toEqual(motif.slice(motif.length - take))
            }
          }
          seen.add(ph.stage)
        } else if (ph.stage === '安住') {
          if (psx.length === 1) expect(psx[0] === 0 || psx[0] === 1 || psx[0] === D3).toBe(true)
          else {
            expect(psx.length).toBe(2)
            expect(psx[1] < psx[0]).toBe(true) // 两音下行
          }
        } else if (ph.stage === '归途') {
          expect(psx).toEqual([5, D3]) // G4 → D3
        }
      }
      expect(p.phrases.filter((x) => x.stage === '见雾' && !x.echo).length).toBeLessThanOrEqual(1)
      // 余波：至多一句；三音、尾是主题的尾（合尾）、间隔 2.6–3.4s；六段时在归途
      const echoes = p.phrases.filter((x) => x.echo)
      expect(echoes.length).toBeLessThanOrEqual(1)
      for (const e of echoes) {
        if (six) {
          // 正常落在归途；归途放不下时退而替换最后一句（Python 同样会落到这一支），位置必然在归途之前
          expect(e.stage === '归途' || e.at < p.stages[p.stages.length - 1].start).toBe(true)
        }
        expect(e.notes.length).toBe(3)
        const psx = e.notes.map((n) => PITCHES.indexOf(n.pitch as (typeof PITCHES)[number]))
        if (motif) {
          expect(psx.slice(1)).toEqual(motif.slice(1)) // 捻头不改尾
        }
        for (let i = 1; i < e.notes.length; i++) {
          const gap = e.notes[i].at - e.notes[i - 1].at
          expect(gap).toBeGreaterThanOrEqual(2.6 - 0.2)
          expect(gap).toBeLessThanOrEqual(3.4 + 0.2)
        }
      }
    }
  })

  it('new layers: 每类选中的录音总窗数 ≥ 3、片段只来自选中录音；residency 覆盖全部新层片段与第二口钟', () => {
    for (const p of ps) {
      const byCat = new Map<string, Set<string>>()
      for (const sg of p.segments) {
        if (sg.layer === 'bamboo' || sg.layer === 'breeze' || sg.layer === 'water') {
          expect(sg.file).toBeUndefined()
          continue
        }
        expect(sg.file).toBeDefined()
        expect(p.residency.some((r) => r.file === sg.file)).toBe(true)
        const set = byCat.get(sg.layer) ?? new Set<string>()
        set.add(sg.file!)
        byCat.set(sg.layer, set)
      }
      for (const cat of NEW_LAYERS) {
        if (p.layerClips[cat] < 0) continue
        const used = byCat.get(cat)!
        expect(used.size).toBeGreaterThan(0)
        let win = 0
        for (const f of used) {
          const clip = M.layers![cat].clips.find((c) => c.file === f)!
          win += clip.windows ?? 0
        }
        expect(win).toBeGreaterThanOrEqual(3)
      }
      for (const b of p.bells) {
        if (b.clip >= 0) {
          const clip = M.layers!.bell2.clips[b.clip]
          expect(p.residency.some((r) => r.file === clip.file)).toBe(true)
        }
      }
      // 段曲线全 OFF 的层没有任何片段与驻留（如 <20 分钟的虫鸣）
      if (dur < 1200) expect(p.layerClips.insects).toBe(-1)
      else expect(p.layerClips.insects).toBeGreaterThanOrEqual(0)
    }
  })

  it('lpHz: 见雾中点 2.5–7kHz、全程最小 ≈ 2.5k、听涧 60% 处已回开到 ≥5k、其余段全开；三段走法全程全开', () => {
    for (const p of ps) {
      const R = p.ctrlRate
      const at = (t: number) => p.lpHz[Math.min(p.lpHz.length - 1, Math.round(t * R))]
      let mn = Infinity
      for (let i = 0; i < p.lpHz.length; i++) mn = Math.min(mn, p.lpHz[i])
      if (six) {
        const jw = p.stages.find((s) => s.name === '见雾')!
        const tj = p.stages.find((s) => s.name === '听涧')!
        const rs = p.stages.find((s) => s.name === '入山')!
        const mid = at((jw.start + jw.end) / 2)
        expect(mid).toBeGreaterThanOrEqual(2500)
        expect(mid).toBeLessThanOrEqual(7000)
        expect(mn).toBeGreaterThanOrEqual(2400)
        expect(mn).toBeLessThanOrEqual(2600)
        expect(at(tj.start + 0.6 * (tj.end - tj.start))).toBeGreaterThanOrEqual(5000)
        expect(at((rs.start + rs.end) / 2)).toBeGreaterThan(19000)
      } else {
        expect(mn).toBeGreaterThan(19000)
      }
    }
  })

  it('bed envelope never swells fast: ≤ 6 dB per 2 s, ≤ 2 dB per 0.5 s (modelled phone loudness)', () => {
    for (const p of ps) {
      const R = p.ctrlRate
      const half = Math.floor((p.endBell - 1) * 2)
      const e: number[] = []
      for (let k = 0; k < half; k++) {
        let s = 0
        for (let j = 0; j < R / 2; j++) {
          const i = k * (R / 2) + j
          s += Math.pow(10, (p.bedPhoneDb[i] + p.bedOutDb[i]) / 10)
        }
        e.push(10 * Math.log10(s / (R / 2)))
      }
      let maxRise = -Infinity
      let maxJump = -Infinity
      for (let k = 10; k < e.length - 4; k++) maxRise = Math.max(maxRise, e[k + 4] - e[k])
      for (let k = 10; k < e.length - 1; k++) maxJump = Math.max(maxJump, e[k + 1] - e[k])
      expect(maxRise).toBeLessThanOrEqual(6)
      expect(maxJump).toBeLessThanOrEqual(2)
    }
  })

  it('deep pockets sit inside lull plateaus, avoid bell/qin tails, and rise slowly (9–10 s)', () => {
    for (const p of ps) {
      for (const k of p.pockets) {
        const end = k.start + k.dn + k.hold + k.up
        expect(p.lulls.some((l) => k.start >= l.plateau[0] - 1e-6 && end <= l.plateau[1] + 1e-6)).toBe(true)
        expect(k.up).toBeGreaterThanOrEqual(9 - 1e-6)
        expect(k.up).toBeLessThanOrEqual(10 + 1e-6)
        for (const b of p.bells) expect(end < b.at - 3 || k.start > b.at + 28).toBe(true)
        // 琴句避让小窝用的是 jqin_b 的窗口（小窝下坡起点 −2.5s 到 Hold 后 +7s，不含 9–10s 的回升尾巴）。
        // 撞上小窝的句会被推到 pockHi+3（jqin_b 的规则），边界处留 0.05s 的浮点余量。
        // 余波走「替换最后一句」这支时不重查小窝（Python 同款）：替换位只保住被替换句自己的窗（单音 = at+17）。
        for (const ph of p.phrases) {
          const pockLo = k.start + k.dn - 2.5
          const pockHi = k.start + k.dn + k.hold + 7
          const spanHi = ph.at + (ph.echo ? 14 + 3 * 1 : 14 + 3 * ph.notes.length)
          expect(ph.at - 3 >= pockHi - 0.05 || pockLo >= spanHi).toBe(true)
        }
      }
    }
  })

  it('lulls draw depth from the stage they start in (安住 −18±2 / 其余 −15±2 / 归途 −6±2)', () => {
    for (const p of ps) {
      for (const l of p.lulls) {
        const d = l.stage === '安住' ? -18 : l.stage === '归途' ? -6 : -15
        expect(l.depth).toBeGreaterThanOrEqual(d - 2 - 1e-6)
        expect(l.depth).toBeLessThanOrEqual(d + 2 + 1e-6)
      }
    }
  })

  it('入山开场不空太久：底升到全场 p90 − 15 dB 不晚于 68 s（六段走法；Eric 2026-12-04）', () => {
    if (!six) return
    for (const p of ps) {
      const R = p.ctrlRate
      const b = Math.max(35 + 60, Math.floor(p.endBell) - 10)
      const e: number[] = []
      for (let s = 0; s < b; s++) {
        let acc = 0
        for (let k = 0; k < R; k++) acc += Math.pow(10, (p.bedPhoneDb[s * R + k] + p.bedOutDb[s * R + k]) / 10)
        e.push(10 * Math.log10(acc / R))
      }
      const s = e.slice(35).sort((x, y) => x - y)
      const p90 = s[Math.floor((s.length - 1) * 0.9)]
      const reach = e.findIndex((v) => v >= p90 - 15)
      expect(reach).toBeGreaterThanOrEqual(0)
      expect(reach).toBeLessThanOrEqual(68)
    }
  })

  it('bed stays sparse but never silent: p3−p90 of modelled loudness in (−24, −12) dB', () => {
    for (const p of ps) {
      const R = p.ctrlRate
      const a = 35
      const b = Math.max(a + 60, Math.floor(p.endBell) - 10)
      const e: number[] = []
      for (let s = a; s < b; s++) {
        let acc = 0
        for (let k = 0; k < R; k++) acc += Math.pow(10, (p.bedPhoneDb[s * R + k] + p.bedOutDb[s * R + k]) / 10)
        e.push(10 * Math.log10(acc / R))
      }
      const s = [...e].sort((x, y) => x - y)
      const p90 = s[Math.floor((s.length - 1) * 0.9)]
      const p3 = s[Math.floor((s.length - 1) * 0.03)]
      expect(p3 - p90).toBeGreaterThan(-24)
      expect(p3 - p90).toBeLessThan(-12)
    }
  })
})

// ───────────────────────── 门槛（planIssues 四条，在筛选后的乐谱上验收）

describe.each(DURS)('journey gates @ %ss', { timeout: 300_000 }, (dur) => {
  const ps = SEEDS.map((s) => planSession(s, dur, P, M))

  it('闻钟段至少一口主钟', () => {
    for (const p of ps) {
      expect(p.bells.some((b) => b.stage === '闻钟' && (b.kind === 'main' || b.kind === 'end'))).toBe(true)
    }
  })

  it('planIssues 四条全绿（5 分钟三段走法还没听过——第 3 步补听——只放宽到 ≥90% 场次，其余时长全绿）', () => {
    const bad = ps.filter((p) => planIssues(p, P.quietMin).length > 0)
    if (dur === 300) {
      expect(bad.length / SEEDS.length).toBeLessThanOrEqual(0.1)
      // 未达标的场次，问题只能是「安住安静」这一条刀刃上的量，其余三条（钟/间隔/新层压底）不许破
      for (const p of bad) {
        for (const issue of planIssues(p, P.quietMin)) expect(issue.startsWith('安住安静')).toBe(true)
      }
    } else {
      expect(bad).toHaveLength(0)
    }
  })

  it('C 编排硬保证：六段走法（≥ 10 分钟）场场有听涧主题句、归途余波（第 7/8 批定稿；2026-11-27 盲听 01 对实证缺场）', () => {
    if (dur === 300) return // 三段走法：无归途，余波按「替换最后一句」落位（已有断言覆盖）
    for (const p of ps) {
      const gu = p.stages.find((s) => s.name === '归途')!
      const theme = p.phrases.find((x) => x.stage === '听涧' && !x.echo)
      expect(theme, '听涧必须有主题句').toBeDefined()
      const echo = p.phrases.find((x) => x.echo)
      expect(echo, '必须有归途余波').toBeDefined()
      expect(echo!.stage).toBe('归途')
      expect(echo!.at).toBeGreaterThanOrEqual(gu.start - 0.05) // 句起点保留两位小数，边界处有 ±0.005 舍入
      expect(echo!.at).toBeLessThan(p.endBell - 48 + 1e-6)
    }
  })

  it('可弃钟让位：删过应答/唤钟的场次，闻钟主钟仍在、乐器间隔门槛不破', () => {
    for (const p of ps) {
      expect(p.bells.some((b) => b.stage === '闻钟' && (b.kind === 'main' || b.kind === 'end'))).toBe(true)
      for (const g of instrumentGaps(p)) expect(g).toBeGreaterThanOrEqual(40 - 1e-6)
    }
  })
})

// ───────────────────────── 疏密三档（一程的疏/满还没试听，HANDOFF §6 留给 Eric 定；机制先按 C++6 思路接上）

describe('density: 疏 / 中 / 满', { timeout: 300_000 }, () => {
  const DSEEDS = SEEDS.slice(0, 24)
  const cache = new Map<string, SessionPlan[]>()
  const byDensity = (d: Density, dur: number) => {
    const key = `${d}:${dur}`
    if (!cache.has(key)) cache.set(key, DSEEDS.map((s) => planSession(s, dur, presetFor('meditate', d), M)))
    return cache.get(key)!
  }

  it('三模式合成一份「一程」：任意 mode 的预设相同，mid 即定稿', () => {
    expect(presetFor('meditate', 'mid')).toBe(JOURNEY_PRESET)
    expect(presetFor('meditate')).toBe(JOURNEY_PRESET)
    expect(presetFor('sleep', 'mid')).toBe(JOURNEY_PRESET)
    expect(presetFor('focus', 'mid')).toBe(JOURNEY_PRESET)
  })

  it.each(DURS)('%ss: 疏 ≥ 1 深静小窝且过自己的 planIssues；满 无小窝、几乎不安静', (dur) => {
    for (const p of byDensity('sparse', dur)) {
      expect(p.pockets.length).toBeGreaterThanOrEqual(1)
      expect(planIssues(p, presetFor('meditate', 'sparse').quietMin)).toHaveLength(0)
    }
    for (const p of byDensity('full', dur)) {
      expect(p.pockets.length).toBe(0)
      const R = p.ctrlRate
      const endS = Math.floor(p.endBell)
      const sec: number[] = []
      for (let s = 35; s < endS; s++) {
        let acc = 0
        for (let k = 0; k < R; k++) acc += Math.pow(10, p.ambPhoneDb[s * R + k] / 10)
        sec.push(10 * Math.log10(acc / R))
      }
      const srt = [...sec].sort((x, y) => x - y)
      const p90 = srt[Math.floor((srt.length - 1) * 0.9)]
      const an = p.stages.find((x) => x.name === '安住')!
      const a = Math.max(35, Math.ceil(an.start))
      const b = Math.min(endS, Math.floor(an.end))
      let q = 0
      for (let s = a; s < b; s++) if (sec[s - 35] <= p90 - 10) q++
      expect(q / (b - a)).toBeLessThan(0.05) // 满 = 一直有声音，没有一秒落到「明显安静」线
      expect(planIssues(p, 0)).toHaveLength(0)
    }
  })

  it.each(DURS)('%ss: ordering holds — 安住安静占比 疏 > 中 > 满，琴句数 疏 < 中 < 满', (dur) => {
    const mean = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length
    const quietOf = (p: SessionPlan) => {
      const R = p.ctrlRate
      const endS = Math.floor(p.endBell)
      const sec: number[] = []
      for (let s = 35; s < endS; s++) {
        let acc = 0
        for (let k = 0; k < R; k++) acc += Math.pow(10, p.ambPhoneDb[s * R + k] / 10)
        sec.push(10 * Math.log10(acc / R))
      }
      const srt = [...sec].sort((x, y) => x - y)
      const p90 = srt[Math.floor((srt.length - 1) * 0.9)]
      const an = p.stages.find((x) => x.name === '安住')!
      const a = Math.max(35, Math.ceil(an.start))
      const b = Math.min(endS, Math.floor(an.end))
      let q = 0
      for (let s = a; s < b; s++) if (sec[s - 35] <= p90 - 10) q++
      return q / (b - a)
    }
    const q = (['sparse', 'mid', 'full'] as Density[]).map((d) => mean(byDensity(d, dur).map(quietOf)))
    const n = (['sparse', 'mid', 'full'] as Density[]).map((d) => mean(byDensity(d, dur).map((p) => p.phrases.length)))
    expect(q[0]).toBeGreaterThan(q[1])
    expect(q[1]).toBeGreaterThan(q[2])
    expect(n[0]).toBeLessThan(n[1])
    expect(n[1]).toBeLessThan(n[2])
  })

  it.each(DURS)('%ss: every density keeps the instrument spacing rules', (dur) => {
    for (const d of ['sparse', 'mid', 'full'] as Density[]) {
      for (const p of byDensity(d, dur)) {
        expect(Math.min(...instrumentGaps(p))).toBeGreaterThanOrEqual(40 - 1e-6)
      }
    }
  })
})
