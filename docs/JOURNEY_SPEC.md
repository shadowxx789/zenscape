# 竹间息（Bamboo Breath）：按「入山 → 归途」编排的山林声景（原「一程」构思稿）

> 草案 v0.3 · 2026-10-30 · **状态：已定稿上线**（2026-12-01 合入 `main` 部署，2026-12-03 Android 真机锁屏验收通过；2026-12-04 同步时长改版 15–90 分钟与入山提速）
> **2026-12-03–04 演进说明**：总项目现定名为「**随处（Wherever）**」（曾用名「一程」，旧英文名 `BreezeScape` 退役）；本文所设计的山林声景作为第一场景定名「**竹间息（Bamboo Breath）**」（其余场景见 [`SUICHU_PLAN.md`](SUICHU_PLAN.md)）。2026-12-04 起首页时长改为 `15 · 30 · 45` + `+15` 至 `90` 分钟（默认 15 分钟，已无 < 10 分钟短档入口，线上全部走六段；三段走法仅保留在引擎与测试中），且入山风水上限提速至 `116 s`（开场底 ≤ 68 s 达标）；闻钟段另拍板单次破例预留《药草喻》远诵（见 [`BAMBOO_CHANT_SPEC.md`](BAMBOO_CHANT_SPEC.md)，待录音）。「疏 · 满」两档正在推进试听定稿回归。
> 首发差异：首页首发时暂隐藏了「疏 · 中 · 满」仅留时长；六段英文名定为 `Entering · Mist · Stream · Stillness · Bell · Returning`；`?engine=v1` 合成引擎暂保留；安住段近溪维持 `-6 dB`。下文保留 2026-10 原始构思稿措辞，实现参数以 `app/src/audio/v2/` 为准。
> 来源：ROADMAP 第 7 节 Sprint 4「生成叙事剧本」，按 v2 引擎（真实录音 + 种子乐谱）重新设计。

---

## 1. 为什么改

现在的三个模式（静坐 / 入睡 / 专注）是**同一片竹林换几个参数**：

- 静坐 = 定稿 C++6；入睡 = 琴更稀、钟更疏；专注 = 水 +2dB（`preset.ts`，后两者未试听）。
- 听感差别很小，用户其实是在选一个标签，不是选一种体验。
- 「专注」是功用主义的词，和「Endel 帮你完成任务，竹间息帮你忘掉任务」相抵。

Sprint 4 的思路更好：**一次会话是一段路**。声音不是一个场景放 N 分钟，而是从山门走进去、经过雾和涧、坐下、听钟、再走回来。变化本身就是内容，「无重复」不再只靠种子随机。

## 2. 体验

一次会话 = 一程。六段，每段是一个**地方**，各有自己的声音：

| 段 | 时长占比（基准） | 地方与听感 | 声音 |
|---|---|---|---|
| 入山 | 0–8% | 从静里走进来，林子渐渐出现 | 远处稀疏鸟声、竹林风从无到有（风与水至多 116 s 升完，开场底 ≤ 68 s 升到全场常态 −15 dB；段长不变） |
| 见雾 | 8–20% | 雾起，声音变闷、变近 | 风压低，整体低通慢慢扫暗；叶尖滴水，零星 |
| 听涧 | 20–38% | 走到溪边，水声浮上来 | 山涧前移、变宽；近处石间水声；雾散，亮度回一点 |
| 安住 | 38–72% | 坐下，几乎什么都没有 | 最大留白：可有 60–90 秒近静默；只剩极轻的底和水 |
| 闻钟 | 72–88% | 远处寺里有钟 | **保证至少一次钟**；古琴在这一段最多 |
| 归途 | 88–100% | 往回走，天色亮起来 | 鸟声回来，风回来，亮度缓升；收尾钟后一起淡出 |

### 2.1 短程（< 10 分钟）

> **2026-12-04 现状注记**：首页时长已改为 `15 · 30 · 45` + `+15` 至 `90` 分钟并去掉自定义输入（见 [`DURATION_PRESETS_SPEC.md`](DURATION_PRESETS_SPEC.md)），线上已无 `< 10` 分钟入口、全部走六段全程；下述三段走法仅保留在引擎代码与 `plan.test.ts` 中备留。

5 分钟走六段，每段不到一分钟，交叉淡化就占满了。所以按时长分两种走法：

- **≥ 10 分钟：六段全程**，比例见上表。
- **< 10 分钟（含 5 分钟和小于 10 的自定义时长）：只走三段**，听涧 → 安住 → 闻钟，基准比例 0–25% / 25–75% / 75–100%。开头从静里淡入听涧，结尾是闻钟段的收尾钟后淡出。入山、见雾、归途的素材在短程里不出现。

界面上阶段名跟着走法显示，短程只出现三个名字。

原则：

- **段与段之间不切换，是走过去的。** 交叉淡化 15–40 秒，边界位置按种子抖动 ±3%，听的人不该察觉「到下一段了」。
- **每段是一组事件概率**，不是固定剧本：鸟叫几声、滴水几下、琴落在哪，都由种子决定。
- **六段名字只在界面上很轻地出现**（沿用现在 9 秒无操作即隐去），不做旁白、不做提示音。
- 「声音服务于不注意声音」仍是第一条：新声音一律远、稀、低于底，不能有一个声音跳出来要人注意。
- 不用任何类人的声音：脚步、人声、诵经、寺内动静都不要。

## 3. 和现在的关系

| 现在 | 改成 | 说明 |
|---|---|---|
| 模式：静坐 / 入睡 / 专注 | **取消，换成「一程」** | 已定：首页不再选模式 |
| 时长 15 / 30 / 45，「+15」至 60 / 75 / 90 | 保留 | 已定：< 10 分钟走三段，≥ 10 分钟走六段，见 2.1；三段走法保留，但现有档位入口不可达（见 `docs/DURATION_PRESETS_SPEC.md`） |
| 疏 · 中 · 满 | **保留** | 疏密作用在每段内部：留白多少、事件多少；不改段落顺序 |
| 四段 渐入 / 安住 / 深境 / 回转 | 由六段取代 | `phaseOf()` 和界面阶段名一起换 |
| C++6 定稿（竹风 + 微风 + 涧 + 钟 + 琴） | 作为「听涧 → 安住 → 闻钟」的底 | 已定稿的听感不推翻，新素材往两头和段间加 |
| `?engine=v1` | 不动 | 仍可回到 MVP 合成引擎对比 |

## 4. 素材

### 4.1 现有（v2，4.2MB）

竹林风、微风、山涧、寺钟、古琴 15 音。来源见 `CREDITS.md`。

### 4.2 需要新找的

| 用于 | 声音 | 要求 | 优先级 |
|---|---|---|---|
| 入山 / 归途 | 远处林鸟 | 远、稀、无明显旋律循环；不要城市鸟（麻雀群、鸽子） | 必须 |
| 见雾 | 叶尖滴水 / 雨后林滴 | 单滴清晰、间隔大、无雨声底 | 必须 |
| 听涧 | 近处石间溪水 | 和现有山涧能分出远近；不要瀑布轰鸣 | 必须 |
| 见雾 / 安住 | 山谷空气（低风、几乎无声的户外底） | 极低电平也不露底噪、无交通/飞机 | 必须 |
| 闻钟 | 第二口钟或磬 | 和现有增上寺钟音高不撞；尾音长 | 可选 |
| 归途（傍晚） | 远处虫鸣 | 只在长会话、只在归途尾部 | 可选 |

### 4.3 选材门槛

- **授权：只用 CC0 或 CC BY**，不用 NC / ND / Sampling+。仓库公开，素材跟着进 `CREDITS.md` 和 `soundscape.json` 的 `credits`。
- **来源**：Freesound 为主；每条记 URL、作者、授权、原始采样率。
- **技术**：原始 ≥ 44.1kHz；纹理类连续可用 ≥ 60 秒；无人声、脚步、交通、飞机、手机、电流哼声；单声道折叠后不塌。
- **听感**：在手机外放模拟下试听；先出 10–20 秒试听片段给 Eric 选，选中后才做正式导出。
- **体积**：新素材合计目标 ≤ 6MB（总量 ≤ 10MB）。移动端首屏不等全部下完：先载入山 + 见雾，其余在播放中后台预取。

### 4.4 第一批定选（2026-10-30，Eric 两轮试听）

试听都叠在定稿 C++6 的风歇底上（约 -51 手机 dB）。下表「电平」是试听里用的手机模拟 RMS（dB），做原型时作为起点，不是定稿。

| 类 | 录音 | 作者 | 授权 | 电平 | 处理 |
|---|---|---|---|---|---|
| 远处林鸟 | [Morning in swiss mountain](https://freesound.org/people/xkeril/sounds/757868/) | xkeril | CC0 1.0 | -53 | — |
| 远处林鸟 | [Forest, Woods, Few birds and insects, Soft breez](https://freesound.org/people/fran_marenco/sounds/796150/) | fran_marenco | CC0 1.0 | -53 | — |
| 远处林鸟 | [Rocky Mountain Outdoors:  wind and birds](https://freesound.org/people/petebuchwald/sounds/288899/) | petebuchwald | CC0 1.0 | -57 | 比其他鸟再轻 4 dB |
| 远处林鸟 | [Forest_Summer_Day_Quiet_Calm_Birds_Insects_Atmo_](https://freesound.org/people/Villehardt/sounds/613995/) | Villehardt | CC0 1.0 | -53 | — |
| 叶尖滴水 | [Rain_Water_Drop_Drizzle_Forest_Leaves_Leaf_Fall_](https://freesound.org/people/Sahand.Zangeneh/sounds/736280/) | Sahand.Zangeneh | CC0 1.0 | -56 | — |
| 叶尖滴水 | [Rain Water Dripping Softly](https://freesound.org/people/florianreichelt/sounds/459983/) | florianreichelt | CC0 1.0 | -56 | — |
| 近处溪水 | [Stream River Water Up Close](https://freesound.org/people/jackthemurray/sounds/433589/) | jackthemurray | CC0 1.0 | -52 | — |
| 近处溪水 | [River - Light stream, daytime](https://freesound.org/people/Vrymaa/sounds/734931/) | Vrymaa | CC0 1.0 | -52 | — |
| 近处溪水 | [heb_brook_water_bubbles_rocks_Close_perspective.](https://freesound.org/people/bradst/sounds/74448/) | bradst | CC0 1.0 | -52 | — |
| 近处溪水 | [Clean cold babbling brook](https://freesound.org/people/gregwht/sounds/833142/) | gregwht | CC BY 4.0 | -52 | — |
| 山谷空气底 | [Ambiance_ColdesMosses_Middle mountain_Switzerlan](https://freesound.org/people/Bruceosonhadordeverdade/sounds/707609/) | Bruceosonhadordeverdade | CC0 1.0 | -57 | B 稀一点 |
| 山谷空气底 | [Chimborazo Volcano First Base Camp Mountain Outd](https://freesound.org/people/RobertWedderburn/sounds/613628/) | RobertWedderburn | CC0 1.0 | -57 | B 稀一点 |
| 山谷空气底 | [EXT Blustery quiet 1.wav](https://freesound.org/people/deleted_user_2104797/sounds/324493/) | deleted_user_2104797 | CC0 1.0 | -57 | B 稀一点 |
| 第二口钟 / 磬 | [Bell at Daitokuji temple,kyoto.wav](https://freesound.org/people/nahmandub/sounds/131348/) | nahmandub | CC0 1.0 | 钟头 -40 | B 高音重削：2.2k 低通 + 700Hz 以上 -12 dB；钟头 -40 |
| 第二口钟 / 磬 | [temple_bell_002.wav](https://freesound.org/people/tec_studio/sounds/668647/) | tec_studio | CC0 1.0 | 钟头 -40 | 原样；钟头 -40 |
| 远处虫鸣 | [Quiet Night Atmosphere – Soft Crickets (Eagle Mo](https://freesound.org/people/Goldenboy76/sounds/857163/) | Goldenboy76 | CC0 1.0 | -57 | — |
| 远处虫鸣 | [Night Woods](https://freesound.org/people/widgetstudios/sounds/532301/) | widgetstudios | CC0 1.0 | -57 | — |

试听意见：林鸟 4「要小声，不然破坏氛围」；滴水、溪水都「注意音量不要太大」；空气底「稍微有一点点密」，选了稀一点的 B 版；唤钟「把高音削弱」，选了重削的 B 版。

未选：林鸟 3、滴水 1/2/4、溪水 5、钟磬 3–5（颂钵三个）、虫鸣 2/4。

待办：试听用的是 Freesound 公开预览版 mp3。正式导出前要登录 Freesound 下载原始文件，按同样的处理重做一遍；CC BY 的几条要写进 `CREDITS.md` 和 `soundscape.json` 的 `credits`。

## 5. 引擎改动（大致）

都在 `app/src/audio/v2/`，沿用「开始时按种子排好整场，播放中不改」：

- **`stage.ts`（新）**：六段的定义——时长占比、各层目标电平、低通/混响参数、事件表（类型、概率、间隔、电平相对底）。取代 `phaseOf()` 的四段。
- **`plan.ts`**：
  - 先按时长选走法（≥ 10 分钟六段、< 10 分钟三段），再排段落边界（带抖动），再在每段内排风歇、深静、事件；段间做包络交叉淡化。
  - 新的层（鸟、滴、近涧、空气）按「层 × 段」开关和电平。
  - 「闻钟保证一钟」改为显式约束，不再只靠每 180 秒一次。
  - `planIssues()` 增加段落约束：安住段静默占比下限、闻钟段至少一钟、任意 2 秒上升 ≤ 6dB 仍然成立。
- **`preset.ts`**：三模式预设合成一份「一程」预设 + 疏中满的调整。
- **`SampleEngine.ts`**：新层的播放、按段预取；整体低通/混响的慢扫（见雾）。
- **测试**：`plan.test.ts` 按种子固定的段落约束；离线渲染出整程音频做电平曲线检查。

### 5.1 素材驻留（2026-11-22 实测定稿；2026-11-23 量测校正）

内存实测（桌面 headless Chrome，分相位量 renderer **进程组** RSS；首读等 Chrome 冷启动 spare renderer 退出，至少 45 秒。只比较同一浏览器的相位增量；组值含 helper / service worker，不等于单 tab 或手机内存）：

- 现有素材解码后共 **90.3MB PCM**（竹风 30.7 + 微风 38.4 + 涧 11.1 + 钟 4.8 + 琴 5.4），全在 JS 堆外，`performance.memory` 看不见，只有进程 RSS 看得见。
- **6MB 新素材若全量常驻的相位增量 = +126MB**（110MB PCM + 解码器工作内存）。这个增量保留，但不与旧绝对值相加；手机后台能否存活仍由真机锁屏验收决定。
- 2026-11-23 复查推翻旧 `~680MB / ~690MB` 绝对值：全新 `about:blank` 冷启动也到 583.6MB，40 秒回落 262.5MB；首页静态 / 动态 renderer 组为 346.8 / 361.5MB。无图与 JPEG 对照也有同类冷启动峰，不能归因为图片解码或 three.js 常驻。播放中会话的绝对内存待按校正方法重测。

规则：

- **素材按段驻留**：每段开始前预取（预取窗口 ≥ 渲染 lead 60s + 交叉淡化 40s），段尾过完淡出即释放；床类素材跨段常驻。宿主常驻部分目标 ≤ 40MB。
- **事件类新素材一律单声道**（鸟、滴水、虫鸣本来就是点声源）；底类保留立体声。
- 实现载体：`app/src/audio/v2/material.ts` 的 `MaterialPool`（解码缓存：同 key 并发去重、release/releaseAll）。现有五类素材全程在用，属「常驻段」：进会话一次 ensure，**离开会话视图即 releaseAll**——这条已上线（`SessionView` 卸载清理 + `engine.unloadMaterial`，实测释放 90MB）。「一程」新层按上面的窗口接入同一池。

## 6. 界面改动（大致）

- 首页：去掉模式选择，只剩时长和疏中满两项。
- 计时页：阶段名改为六段（短程三段）；呼吸圆环、隐去、淡出都不变。
- 背景：可以按段慢慢换（见雾时更灰、归途时更亮），**本期不做**，先把声音做对。

## 7. 分步

| 步 | 内容 | 产出 | 谁定 |
|---|---|---|---|
| 0 | 本文定稿 | 回答第 8 节问题 | Eric |
| 1 | 找素材 | 每类 3–5 个候选，10–20 秒试听片段 + 授权表 | Eric 选（✅ 第一批已定，见 4.4） |
| 2 | 段落编排原型 | `stage.ts` + `plan.ts`，先用现有素材 + 选中的新素材渲染整程 | — |
| 3 | 整程试听 | 中档 5 / 10 / 20 分钟各 2 个种子，手机外放模拟 | Eric 逐轮定 |
| 4 | 疏 / 满 | 在定稿中档上调两档，再试听 | Eric 定 |
| 5 | 界面 + 部署 | 换模式选择与阶段名，按 `zenscape-deploy` 流程上线 | — |

每一步单独一个分支或一组提交，可回滚。

## 8. 待决问题

已定（2026-10-29，Eric）：

- **Q1 三个模式**：不要了，由一程取代，首页不再选模式。
- **Q2 时长**：初版曾定 5 分钟走三段、≥ 10 分钟走六段；**2026-12-04 更新为 `15 · 30 · 45` + `+15` 至 `90` 分钟（取消短档与自定义输入，线上全走六段，见 [`DURATION_PRESETS_SPEC.md`](DURATION_PRESETS_SPEC.md)）**。
- **Q3 人的痕迹**：不要。不用脚步、人声、诵经、寺内动静等任何类人的声音；钟作为远处的声景保留。（**2026-12-04 单次破例**：仅允许在闻钟段加入一段远处模糊《药草喻》偈颂远诵，见 [`BAMBOO_CHANT_SPEC.md`](BAMBOO_CHANT_SPEC.md)，不作后续先例。）
- **Q4 名字**：就叫「一程」。

仍待定：

- **Q5 段落比例**：先按第 2 节和 2.1 的基准做原型，整程试听后再调。
