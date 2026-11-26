/**
 * 「一程」预设（第 2 步）：三模式（静坐 / 入睡 / 专注）合成一份一程预设。
 * 段落、风歇参数、琴句型都在 stage.ts / composer.ts 的段表里；这里只放跨段的定稿参数与疏密调整。
 * Mode 类型留到第 4 步（界面）再删；presetFor 对任意 mode 返回同一份一程预设。
 *
 * mid = 第 8 批定稿（ab-demo/journey 的 JLEVEL=fixed:3 / JQIN=C / JYIELD=1）。
 * 疏 / 满的段内调整按 C++6 疏密档的思路平行移植（一程的疏/满还没试听，Eric 第 4 步定，HANDOFF §6）。
 */
import type { Mode } from '../../types'

export type Range = readonly [number, number]

export interface JourneyPreset {
  /** 风歇：在段表参数（MID/SPARSE/RETURN/NOLULL）上叠加的疏密调整 */
  breath: {
    /** 平台长倍数（C++6 疏 [60,110]≈×1.5 / 满 [18,35]≈×0.4） */
    lullMul: number
    /** 深度叠加（dB）；depthFloor = 最深只到（满：只是轻一点，不静，最浅 -6 dB） */
    depthAdd: number
    depthFloor: number | null
    /** 风歇间隔倍数 */
    gapMul: number
    /** 水保底叠加（C++6 疏 -10 / 满 -3） */
    waterFloorAdd: number
  }
  /** 深静小窝（安住段风歇更深，上行要比 C++6 慢，否则过不了 2s≤6dB 门槛） */
  pockets: { depthDb: number; hold: Range; dn: Range; up: Range; probMul: number }
  qin: {
    /** 句间基准 70–140 s 的倍数 */
    gapMul: number
    noteShift: number
    /** 琴头部比「此刻的底」高多少（手机模拟 dB） */
    overLocalDb: number
    /** 此刻的底最低按「全场底 - 12dB」算，避免风歇时琴太轻 */
    localFloorBelowBedDb: number
    /** 远处链（C++6 的 QIN_FAR） */
    far: { airLp: Range; rt60: Range; wet: number; dry: number; predelay: number; lp: number }
    /** 余波：更远的链（jqin_b.ECHO） */
    echo: { airLp: Range; wet: number; dry: number; extraDb: number }
  }
  bell: {
    /** 主钟钟头 = max(全场底 + overBedDb, 此刻的底 + overLocalDb)（jevents） */
    overBedDb: number
    overLocalDb: number
    far: { lp: Range; rt60: Range; wet: number; dry: number; predelay: number; rlp: number; headDb: number }
    /** 第二口钟钟头 = 此刻的底 + bell2Over（jevents.BELL2_OVER） */
    bell2Over: number
    /** 第二口钟的远处链（尾比主钟短） */
    bell2: { lp: Range; rt60: Range; wet: number; dry: number; predelay: number; rlp: number }
  }
  /** 新层固定电平 = 段曲线 + up dB（第 4 批 1：第 2 批试听电平 +3），再保证不高于此刻的底 */
  layerUpDb: number
  /** 种子筛选：安住段明显安静占比下限（planIssues） */
  quietMin: number
}

const JOURNEY: JourneyPreset = {
  breath: { lullMul: 1, depthAdd: 0, depthFloor: null, gapMul: 1, waterFloorAdd: 0 },
  pockets: { depthDb: -9, hold: [2.8, 3.6], dn: [2.0, 2.5], up: [9.0, 10.0], probMul: 1 },
  qin: {
    gapMul: 1,
    noteShift: 0,
    overLocalDb: 10,
    localFloorBelowBedDb: 12,
    far: { airLp: [2200, 2800], rt60: [6.5, 8.0], wet: 0.85, dry: 0.4, predelay: 0.09, lp: 3000 },
    echo: { airLp: [1800, 2200], wet: 0.95, dry: 0.25, extraDb: -1.0 },
  },
  bell: {
    overBedDb: 14,
    overLocalDb: 12,
    far: { lp: [2100, 2800], rt60: [7.0, 8.0], wet: 0.75, dry: 0.45, predelay: 0.12, rlp: 2600, headDb: -1 },
    bell2Over: 11,
    bell2: { lp: [2400, 3000], rt60: [5.5, 6.5], wet: 0.7, dry: 0.5, predelay: 0.12, rlp: 2600 },
  },
  layerUpDb: 3,
  quietMin: 0.4,
}

/** 疏密三档：mid = 第 8 批定稿；疏档时安住占比下限提到 0.62（同 C++6 疏的安静门槛） */
const DENSITY_TWEAK: Record<Density, (p: JourneyPreset) => JourneyPreset> = {
  mid: (p) => p,
  // 疏（按 C++6 疏 v2 平行移植）：风歇长且深、水退得更低、小窝每次都有、琴更稀且句更短
  // 一程的疏还没试听（HANDOFF §6）；安住占比门槛 0.60（口径从 C++6 的全场安静换成安住段，更严的域）
  sparse: (p) => ({
    ...p,
    breath: { ...p.breath, lullMul: 1.5, depthAdd: -3, gapMul: 0.72, waterFloorAdd: -2 },
    pockets: { ...p.pockets, probMul: 1.2 },
    qin: { ...p.qin, gapMul: 1.55, noteShift: -1 },
    quietMin: 0.6,
  }),
  // 满（按 C++6 满 v3 平行移植）：风歇短而浅（只是轻一点，不静）、水几乎不退、不留深静、琴更勤
  full: (p) => ({
    ...p,
    breath: { ...p.breath, lullMul: 0.4, depthAdd: 9, depthFloor: -6, gapMul: 1.45, waterFloorAdd: 5 },
    pockets: { ...p.pockets, probMul: 0 },
    qin: { ...p.qin, gapMul: 0.6, noteShift: 1 },
    quietMin: 0,
  }),
}

/** 疏密三档：开始前选，播放中不改。mid = 第 8 批定稿 */
export type Density = 'sparse' | 'mid' | 'full'

/** 三模式合成一份「一程」：mode 参数保留到第 4 步界面换掉 */
export function presetFor(_mode: Mode | string, density: Density = 'mid'): JourneyPreset {
  void _mode
  return DENSITY_TWEAK[density](JOURNEY)
}

export const JOURNEY_PRESET: JourneyPreset = JOURNEY
