# 时长选择器改版：15 / 30 / 45 + 「+15」

> 状态：✅ 已实现并合入 `main`（`a3aff11`、`e396883`，2026-12-04，157 项测试全过）；§3 人工长程验收（45 / 90 分钟听感与锁屏稳定性）待 Eric 实测确认。
> 仓库：`~/zenscape`，代码在 `app/`。分支建议 `feat/duration-presets`。
> 本文是给实现对话的完整任务书，不需要再回看讨论记录。

## 1. 决定

| 项 | 旧 | 新 |
|---|---|---|
| 档位 | 5 · 10 · 20 · 30 | **15 · 30 · 45** |
| 默认 | 10 | **15** |
| 自定义 | 弹出数字输入框，1–180，点「确定」 | **一颗「+15」按钮**，只管 45 以上 |
| 上限 | 180 | **90** |

「+15」按钮的行为：

- 未选中（当前值是 15/30/45）时，按钮显示 `+15`。
- 点一下 → 时长变 **60**；再点 → 75 → 90。
- 选中时按钮显示当前值（`60` / `75` / `90`），旁边带一个小 `+`，表示还能再点。
- 到 90 后 `+` 消失，按钮不再响应（`aria-disabled`，不循环回 60——循环会让人以为点错了）。
- 往回退：点 15/30/45 任一档位即可。不做减号。

不用担心老用户（目前没有用户），不做旧值迁移逻辑；读取到不合法的存储值直接回落默认值即可（现有机制）。

## 2. 改动清单

### 2.1 `app/src/components/duration.ts`
```ts
export const DURATIONS = [15, 30, 45] as const
export const DEFAULT_DURATION = 15
export const EXTEND_STEP = 15
export const EXTEND_START = 60   // 第一次点「+15」落到这里
export const MAX_DURATION = 90
```
另导出一个纯函数，供组件和单测共用：
```ts
/** 「+15」按钮的下一个值；已到上限返回 null */
export function nextExtended(current: number): number | null
```
规则：`current < EXTEND_START` → `EXTEND_START`；否则 `current + EXTEND_STEP`，超过 `MAX_DURATION` 返回 `null`。

再导出一个合法值判断 `isValidDuration(n)`：属于 `DURATIONS`，或是 `EXTEND_START..MAX_DURATION` 之间按 `EXTEND_STEP` 对齐的值（60/75/90）。

### 2.2 `app/src/components/DurationSelector.tsx`
- 删掉 `customMode` / `customValue` state、`handleCustomSubmit`、整个 `<form>` 分支和 `<input type="number">`。
- 三颗档位按钮保持现有结构和样式（`duration-pill`、`role="radio"`）。
- 第四颗按钮 `duration-pill duration-pill--extend`：
  - `isExtended = value > 45`（即不在 `DURATIONS` 里）。
  - 选中态 `is-selected` + `aria-checked={isExtended}`。
  - 点击 → `nextExtended(value)`，`null` 时不调用 `onChange`。
  - 内容：未选中 `+15`；选中 `{value}` + 小号 `+`（到 90 不渲染 `+`）。
  - 到上限时 `aria-disabled="true"`，不要用 `disabled` 属性（会丢焦点、键盘用户读不到当前值）。
- 组件自己不存状态，完全由 `value` 推导。

### 2.3 `app/src/storage/preferenceStore.ts`
校验从 `> 0 && <= 180` 改成 `isValidDuration(parsed.duration)`，不合法回落 `DEFAULT_PREFS.duration`。

### 2.4 `app/src/i18n/translations.ts`（中英两份）
- 删：`custom`、`customInput`、`confirm`、`confirmLabel`、`customValue`（若改名后不再用）。
- 加（措辞可微调，结构照此）：
  - `extend: '+15'`（中英同）
  - `extendLabel: '再加 15 分钟'` / `'Add 15 minutes'`
  - `extendValue: (v) => \`${v} 分钟，可再加 15\`` / `` `${v} minutes, tap to add 15` ``
  - `extendMax: (v) => \`${v} 分钟，已到最长\`` / `` `${v} minutes, maximum` ``
- 检查 `translations.ts` 是否有类型约束要求中英键一致，两边同步改。

### 2.5 `app/src/App.css`
- `.duration-grid`：`repeat(5, 1fr)` → `repeat(4, 1fr)`。
- 删 `.duration-grid:has(.custom-duration-form)`、`.custom-duration-form`、`.custom-duration-input*`、`.custom-duration-submit*` 全部规则，以及约第 1174–1181 行 focus-visible 组里的 `.custom-duration-submit`。
- `.duration-pill--custom` 改名 `.duration-pill--extend`；小 `+` 用一个 span（如 `.duration-extend-plus`），字号比数字小、颜色用 `var(--text)`，不要抢数字。
- 下划线（`.is-selected .duration-value::after`）只画在数字下，不含 `+`。
- 不改未选中选项的文字颜色/对比度（Eric 已验收过，见 skill 约束）。
- 媒体查询里（约 1268、1313 行）的 `.duration-pill` 规则保留，确认四列在 360px 宽下不溢出。

### 2.6 声音规划不需要改代码
`app/src/audio/v2/` 的三段走法（< 10 分钟）从此入口不可达，**保留不删**（有测试，将来可能做短档）。

### 2.7 测试
- `app/src/audio/v2/plan.test.ts:21`：
  `const DURS = [300, 600, 1200, 1800] as const`
  → `[300, 600, 900, 1800, 2700, 3600, 4500, 5400] as const`
  （保留 300/600 继续覆盖三段走法；900/2700 是新档；3600–5400 是 +15 档。）
  加完先跑一次看耗时，若整套 `npm test` 明显变慢（> 2 倍），报告数字再决定是否只抽 2700/5400，不要擅自删已有时长。
- 新增 `app/src/components/duration.test.ts`：`nextExtended` 的 15/30/45→60、60→75、75→90、90→null；`isValidDuration` 正反例（14、20、59、61、105、180 为 false）。
- 新增或扩展组件测试（参照 `SessionView.test.tsx` 的 jsdom + `createRoot`/`act` 写法）：渲染 `DurationSelector`，模拟连点「+15」三次，断言 `onChange` 依次收到 60/75/90，第四次不再调用；点 30 后按钮回到 `+15` 文案。
- `preferenceStore` 若无测试，可顺手加一条：存 `10` 读回 `15`，存 `75` 读回 `75`。

**测试 FAIL：贴完整报错，停下等 Eric 指令。不改代码绕过，不放宽断言。** 尤其是 `plan.test.ts` 在 2700–5400 秒上若有 gate 不过，那是长程声音的真实问题，不是测试问题。

### 2.8 文档同步
- `docs/JOURNEY_SPEC.md:55`：`时长 5 / 10 / 20 / 30 | 保留 | 已定…` → 改成 15/30/45 + 60–90，注明三段走法保留但入口不可达。
- `README.md:47` 与 `README.md:119`：`5 · 10 · 20 · 30 分钟，或自定 1–180 分钟` → `15 · 30 · 45 分钟，或每次 +15 至 90 分钟`。
- `docs/YICHENG_PLAN.md:39` 同上。第 71、86 行讲的是远期「60–180 分钟伴眠」规划，不改。
- `AGENTS.md` 若提到时长，**改动需 Eric 单独同意**，单独提，不随代码提交。

## 3. 验收

### 自动（实现对话负责）
在 `app/`：`rm -rf dist && npm run build && npm test && npm run lint` 全过。

### 页面（实现对话负责，附截图）
用独立 headless Chrome（见 `zenscape-deploy` skill 的 `references/visual-repro.md`），390×844 与 360×640 各截：
1. 默认首页（15 选中，第四颗显示 `+15`）。
2. 点一次后（60 选中，带 `+`）。
3. 点到 90（无 `+`）。
4. 再点 30（回到 `+15`）。
断言：`document.documentElement.scrollWidth === innerWidth`；四颗按钮在同一行；控制台无报错。

### 人工（只有 Eric 能做，实现对话只列出、不代判）
- 戴耳机听 45 分钟和 90 分钟各一程：后段钟/琴/虫鸣是否太稀、是否发腻或断档。
- 手机锁屏放 90 分钟不中断（此前锁屏只验到 20 分钟）。
- 90 不行就把 `MAX_DURATION` 退回 75 或 60，按钮逻辑不变。

## 4. 已知风险
- 45–90 分钟的声景从未被人听过，`plan.test.ts` 只能保证结构与 gate，不保证好听。
- 远期规划提到「超长排谱移入 Web Worker」。90 分钟的 `plan` 生成若在手机上让点「进入」明显卡顿（> 300ms），记录数字报告，不在本次改。
- 连点容易点过头（想要 75 到了 90），只能回 45 重来。上限 90、最多三下，接受。

## 5. 流程约束
- 在特性分支上改，不碰 `main`。
- **push `main` 即自动部署，必须先问 Eric。**
- 声音、审美上的取舍（`+` 的样式、文案措辞若有多种）给 2–3 个截图选项，由 Eric 选。
- 附件代码段落照抄，不顺手优化无关代码。
