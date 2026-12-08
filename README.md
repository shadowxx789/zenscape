# 一程 One Journey

**简体中文 · [English](README_EN.md)**

> 一次会话，就是走一段路。风过竹林，声声不住，念念不停。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-online-brightgreen)](https://shadowxx789.github.io/zenscape/)
[![Deploy](https://github.com/shadowxx789/zenscape/actions/workflows/deploy.yml/badge.svg)](https://github.com/shadowxx789/zenscape/actions/workflows/deploy.yml)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript)](https://www.typescriptlang.org/)
[![Web Audio](https://img.shields.io/badge/Web%20Audio%20API-native-FF6F00)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)

## 偈（竹间息）

```text
风从何处来，水向何处去。
不觅声来处，声声皆自渡。
钟落空山寂，琴收万壑虚。
即心是净土，何须问归途。
```

---

## 什么是一程

**一程（One Journey）** 是一个生成式冥想声景 PWA（原名「竹间息 BreezeScape」，现「竹间息」沉淀为第一卷场景名）。它不是播放列表，也不是白噪声合集：每一境的声音全部来自真实录音，但什么时候响、从哪边来、多大声，每一次都由程序按随机种子重新编排。同一段路不会走第二次。

项目以「一段路」为母体，下设独立的自然声景子项目：

- **竹间息 · Bamboo Breath**（第一场景，✅ 已上线）：写山中一日的**时间流转**——竹叶、微风、山涧、远鸟、叶尖滴水、近溪、远寺的钟与古琴（闻钟段另规划一段远处模糊《药草喻》远诵，见 [docs/BAMBOO_CHANT_SPEC.md](docs/BAMBOO_CHANT_SPEC.md)）。
- **雪里风 · Wind in Snow**（第二场景，🎧 选材与试听筹备中，首页已预留栏位）：写高原转山的**海拔起落**——高原轻风与山口阵风、经幡、雪水河、远处听不清字的自录六字真言与牦牛铃路过、金刚铃与冰湖寒空（见 [docs/KAILASH_SPEC.md](docs/KAILASH_SPEC.md)）。
- **规划中的后续场景**：**沙中城 · City in Sand**（[docs/DESERT_SPEC.md](docs/DESERT_SPEC.md)）、**云中阶 · Steps into Clouds**（[docs/YUNZHONGJIE_SPEC.md](docs/YUNZHONGJIE_SPEC.md)），设计稿已立项。

你不需要做任何事。选定场景与时长，闭上眼睛。

声音会自己走完一程。

**→ [在线体验](https://shadowxx789.github.io/zenscape/)**（手机外放即可，不必戴耳机；支持中 / 英文界面）

---

## 开始前的极简选择

| 选择 | 当前线上状态与演进 |
|---|---|
| 去哪一程 | 总品牌已切换为 **一程（One Journey）**，当前可选 **竹间息（Bamboo Breath）**，首页已预留 **雪里风（Wind in Snow）** 筹备栏位 |
| 留多久 | 15 · 30 · 45 分钟（默认 15 分钟），或每次 +15 至 90 分钟 |
| 声音几分 | 线上首发固定「中」档；「竹间息」的 **疏 · 满** 两档正在推进试听定稿后放回首页 |

没有滑杆。声音的平衡与段落起伏是一轮轮试听调出来的，交给用户细调只会把它调坏；进入后只需按下播放，剩下的交给声音。

在当前上线的第一场景 **「竹间息」** 中，现行全部时长（15–90 分钟）均走**六段全程**：

- **六段全程**：`入山 → 见雾 → 听涧 → 安住 → 闻钟 → 归途`（英文：`Entering · Mist · Stream · Stillness · Bell · Returning`）

*(注：引擎与单测仍保留 `< 10` 分钟的短程三段 `听涧 → 安住 → 闻钟` 逻辑，现行首页已无短档入口。)*

段与段之间没有生硬切换，而是 15–40 秒等功率交叉淡化走过去，边界按种子抖动 ±3%。

---

## 声音设计

### 程序只决定「何时、何处、多大」

每次进入声景，引擎用一个随机种子写出整段会话的「乐谱」（`app/src/audio/v2/stage.ts`、`plan.ts`、`composer.ts`，纯函数，同一种子可复现）：

- **六段旅程**：入山从静里起，远鸟与林风渐入；见雾压低风并扫暗低通、叶尖滴水；听涧水声前移、近溪浮起；安住留出最大静默；闻钟必有一口远钟（并可带第二口钟应答）；归途鸟风回暖、收尾钟后一起淡出（≥ 20 分钟归途后半带远处虫鸣）。
- **底层呼吸与让位**：竹叶与微风按所在段的参数慢慢呼吸（安住 −18 dB、其余 −15 dB、归途 −6 dB）；新层任何时刻都不高于此刻的底，底在入山/见雾/听涧/归途主动让位。
- **深静小窝**：风歇平台里偶现几秒更深的寂静，缓升 9–10 秒回来，避开钟和琴的尾音。
- **钟**：安住与闻钟段的主钟、梵钟应答与唤钟，远沉不突兀；任意两乐器事件间隔 ≥ 40 秒；会话最后一声总是收尾钟，尾音散尽才停。
- **古琴**：6 音小音池，按段编排句型（见雾低音单音、听涧三音主题与换头合尾落 D3、安住稀疏单/双音、闻钟主题再现、归途远处「余波」再现主题），跨句不连弹同音，不形成旋律。
- **风回来不涌**：风从静处回来有限速；每一阵风拉平到同一响度，长静之后的那一阵再轻一点。

乐谱写好后要过一组门槛（闻钟至少一钟、安住安静占比 ≥ 40%、听涧主题与归途余波在场、新层不高于底、乐器间隔 ≥ 40 s）。不过就换派生种子重写，最多 48 次。

### 默认流式预渲染

v2 引擎默认用 `OfflineAudioContext` 分段预渲染，再由实时线程播放已经渲好的片段，降低后台实时混音的压力；系统媒体卡片提供播放 / 暂停控制。已在 Android 真机完成锁屏播放验收。在线地址后加 `?render=live` 可回到实时渲染。

### 素材驻留有边界

`MaterialPool` 统一管理素材解码、并发去重与释放。解码后的 PCM 住在 JS 堆外，不能只看 `performance.memory`。

- 基础五类素材（竹风、微风、山涧、主钟、古琴）在会话期间常驻，离开会话视图即释放约 **90MB PCM**。
- 「一程」17 条新素材已接入按段驻留：段前预取（提前量 ≥ 110 s，覆盖流式渲染 lead 与交叉淡化），段尾淡出后立即释放；点声源事件类（鸟、滴水、虫鸣）导出为单声道，底类（近溪、空气底）保留立体声。

### 声音来自真实录音

全部 **22 条**素材（竹叶、微风、山涧、东京增上寺钟、古琴，加上远处林鸟、叶尖滴水、近处溪水、山谷空气底、第二口钟、远处虫鸣）均来自 Freesound 的 CC0 / CC BY 4.0 录音，经剪辑、滤波、混响与包络处理。来源与授权见 [CREDITS.md](CREDITS.md)，首页底部「声音来源」也会完整展示（支持中 / 英文）。

### 空间

一条大空间卷积混响托住竹林（真立体声）；见雾与听涧段在床与新层之后叠加慢扫低通。主钟、第二口钟与古琴另走「远处」链：先过空气低通，再加长预延迟与长尾，像隔着雾传过来，而不是贴在耳边。

### 以手机外放为准

主要的收听场景是夜里、手机外放。声音层验收统一以手机外放模拟（300 Hz 四阶高通 + 9 kHz 低通）为准，而不是以耳机为准。C++6 参考与一程自动验收脚本收在 [`tools/verify/`](tools/verify/README.md)（`run_reference.py`、`verify_journey.py`）。

---

## 界面

墨、雾、留白；景退，声前。

- **首页**：竹林在左，墨色从右侧慢慢洇开；竹影极轻地摇。手机有独立构图。
- **计时页**：一只细圆环、一个数字。圆环约 10 秒呼吸一次；按下播放，背景退到一半。
- **动态背景**：首页竹林与计时页夜景由 three.js / WebGL 做轻微动态；按需加载、限制 30 fps，页面隐藏时暂停。
- **静态兜底**：WebGL 不可用、着色器失败或系统开启「减少动态效果」时，保留原来的静态画面。
- **无操作隐去**：九秒不碰屏幕，文字全部隐去，只留一环一数；碰一下再浮现。
- **结束**：结束前约 20 秒，画面随最后一声钟一起暗下去；离开时声音和画面一起淡出。
- **事件微光**：钟响时圆环外散开一圈极淡的金线，古琴在圆环上亮起一小段弧；两侧各有一颗很慢的光斑。

---

## 功能

- **真实录音 + 生成式乐谱**：22 条真实录音按种子编排，不重复。
- **六段旅程**：现行时长（15–90 分钟）全部走六段（入山 → 见雾 → 听涧 → 安住 → 闻钟 → 归途），入山风水至多 116 秒升完，计时页右上角同步显示实际段界与进度刻度。
- **克制时长**：15 · 30 · 45 分钟（默认 15 分钟），或每次 +15 延至 60 · 75 · 90 分钟。
- **中英双语界面**：按浏览器语言轻提示切换，顶部可随时切中 / 英文。
- **流式预渲染与媒体控制**：默认分段预渲染，支持系统播放 / 暂停，已过 Android 锁屏实测。
- **离线可用**：首次加载后，页面与全部 37 个音频/清单文件进入 PWA 预缓存；构建时自动断言没有漏配。
- **动态背景**：WebGL 渐进增强，静态图兜底，支持减少动态效果。
- **按段驻留与内存清理**：新层按段预取与释放，离开会话即释放全部解码素材。
- **本地偏好**：时长与语言偏好保存在浏览器里。
- **无账号、无后端、无追踪**。

---

## 设计纲领

**禅声三公理**：

1. 声音必须服务于「不注意声音」。越被注意越是失败。
2. 留白是材料，不是 bug。
3. 声音是无常的隐喻：升起 → 安住 → 消散。

> Endel 帮你完成任务，**一程帮你忘掉任务**。

不做 streak，不做 minutes this week，不做 achievement。

---

## 进展

| 阶段 | 内容 | 状态 |
|---|---|---|
| M0–M7 | MVP：合成引擎、五层声音、调度器、阶段规则、偏好、粒子、部署 | ✅ 2026-05 |
| Sprint 1 | 粉红噪声、非谐钟、Karplus 古琴、卷积混响 | ✅ 完成后被 v2 取代 |
| v2 引擎 | 真实录音 + 种子乐谱；以手机外放模拟逐轮试听定稿 | ✅ 2026-10 |
| 疏 · 中 · 满 | 五个滑杆退场，换成开始前选的三档疏密 | ✅ 2026-10 |
| 界面重做 | 墨、雾、留白；呼吸圆环、无操作隐去、慢淡入淡出 | ✅ 2026-10 |
| 播放链路 | 默认流式预渲染 + 系统媒体卡片 | ✅ 2026-10 |
| 动态背景 | 首页竹林与计时页夜景；WebGL 渐进增强与静态兜底 | ✅ 2026-11 |
| 离线修复 | 预缓存 MP3 与 `soundscape.json`；构建断言覆盖全部音频 | ✅ 2026-11 |
| 声音验收工具 | C++6 参考渲染与电平 / 深静 / 爆音门槛进入仓库 | ✅ 2026-11 |
| 素材驻留基础 | `MaterialPool`；离开会话释放约 90MB PCM | ✅ 2026-11 |
| 自动部署 | 推送 `main` 后构建、测试、lint、发布并校验线上 hash | ✅ 2026-11 |
| 中英双语界面 | 完整英文翻译、浏览器语言轻提示与手动切换 | ✅ 2026-11 |
| 竹间息 · 原型与素材 | 17 条新素材筛选与导出（全站 9.62 MB）；三段 / 六段、琴 C 编排（含归途余波）第 8 批试听定稿 | ✅ 2026-11 |
| 竹间息 · 引擎与界面上线 | `stage.ts` / `plan.ts` / `composer.ts` / `SampleEngine.ts` 移植、按段驻留、盲听与三档自动验收对齐、首页与六段/三段双语 UI 上线 | ✅ 2026-12 |
| 真机验收 | Android 手机外放 + 锁屏播放验证通过 | ✅ 2026-12 |
| 品牌升格与播放加固 | 总品牌切换「一程 One Journey」、首页预留「雪里风」栏位、计时对齐音频时钟、首播声醒、iOS 音频会话与 PWA 静默更新 | ✅ 2026-12 |
| 时长改版与入山提速 | 时长改为 15/30/45 +「+15」至 90 分钟（取消短档）；入山风水至多 116 s 升完（≤ 68 s 达标）；长程测试扩至 45/90 分钟（157 项） | ✅ 2026-12 |
| 疏 · 满回归与新卷研发 | 「竹间息」疏 · 满试听定稿回归；「雪里风」选材与自录真言原型；沙中城 / 云中阶 / 竹间息远诵设计稿已立项；完成全球竞品分析与「东方禅意 × 自生成」定位梳理 | 🌿 进行中 |
| Sprint 2 · 3 · 5 | 响应式输入、禅式扩展、个性化 | ✖ 关闭 |

**第一场景「竹间息（Bamboo Breath）」已作为线上默认版本运行**（构思见 [docs/JOURNEY_SPEC.md](docs/JOURNEY_SPEC.md)，整体演进规划见 [docs/YICHENG_PLAN.md](docs/YICHENG_PLAN.md)）。

在线地址后加 `?engine=v1` 仍可回到 MVP 时期的合成引擎，作对比用。

---

## 文档

| 文档 | 内容 |
|---|---|
| 🌐 [README_EN.md](README_EN.md) | 英文版 README |
| 🏛️ [docs/YICHENG_PLAN.md](docs/YICHENG_PLAN.md) | **一程（One Journey）项目升格与整体演进规划（现行总纲）** |
| 🧭 [docs/JOURNEY_SPEC.md](docs/JOURNEY_SPEC.md) · [DURATION_PRESETS_SPEC.md](docs/DURATION_PRESETS_SPEC.md) | 第一场景「竹间息」构思约束与 15–90 分钟时长选择器规格 |
| 📿 [docs/BAMBOO_CHANT_SPEC.md](docs/BAMBOO_CHANT_SPEC.md) | 「竹间息」闻钟段《药草喻》远诵方案（Q3 单次破例，待录音） |
| 🏔️ [docs/KAILASH_SPEC.md](docs/KAILASH_SPEC.md) · [KAILASH_SOURCING.md](docs/KAILASH_SOURCING.md) | 第二场景「雪里风」：冈仁波齐转山声景设计稿（v0.3）与选材表 |
| 🏜️ [docs/DESERT_SPEC.md](docs/DESERT_SPEC.md) · ⛰️ [docs/YUNZHONGJIE_SPEC.md](docs/YUNZHONGJIE_SPEC.md) | 规划中的第三场景「沙中城 · City in Sand」与第四场景「云中阶 · Steps into Clouds」设计稿 |
| 🔭 [docs/COMPETITIVE_ANALYSIS.md](docs/COMPETITIVE_ANALYSIS.md) | 全球竞品深度调查与「东方禅意 × 自生成声景」演进战略分析（v0.2） |
| 🎧 [CREDITS.md](CREDITS.md) | 声音素材来源与授权 |
| ✅ [tools/verify/README.md](tools/verify/README.md) | C++6 参考渲染与声音层验收方法 |
| 🗺️ [docs/ROADMAP.md](docs/ROADMAP.md) | 2026-05 的六个 Sprint 规划（顶部有现状说明） |
| 🔧 [docs/SPRINT_1_SPEC.md](docs/SPRINT_1_SPEC.md) | Sprint 1 施工图：合成声音升级（历史档案） |
| 🤖 [docs/CODEX_PROMPTS.md](docs/CODEX_PROMPTS.md) | Sprint 1 的 Codex 提示词（历史档案） |
| 📏 [docs/AUDIO_BASELINE.md](docs/AUDIO_BASELINE.md) · [docs/PHASE1_EXPERIMENT.md](docs/PHASE1_EXPERIMENT.md) | v1 合成引擎的电平测量（历史档案） |
| 📜 [APP_SPEC.md](APP_SPEC.md) · [SOUND_SPEC.md](SOUND_SPEC.md) · [TASKS.md](TASKS.md) | MVP 规格与 M0–M7 任务（历史档案） |

---

## 技术栈

```text
React 19 + TypeScript 6 + Vite 8
Web Audio API（AudioBufferSourceNode · ConvolverNode · OfflineAudioContext）
three.js / WebGL（动态背景，按需加载）
Canvas 2D（光斑与涟漪）
Media Session API（系统媒体卡片）
vitest（乐谱门槛与素材池测试）
PWA（vite-plugin-pwa + Workbox）
localStorage
无后端、无账号
```

---

## 项目结构

```text
zenscape/
  README.md · README_EN.md       ← 中英文项目说明
  CREDITS.md                     ← 声音素材来源与授权
  APP_SPEC.md · SOUND_SPEC.md · TASKS.md
                                 ← MVP 历史档案
  docs/                          ← 一程构思、路线图与历史规格
  tools/verify/                  ← C++6 参考渲染与一程声音层验收工具
  .github/workflows/deploy.yml   ← 构建、测试、lint、自动部署与线上校验
  app/
    public/audio/v2/             ← 22 条录音素材 + soundscape.json（含署名）
    scripts/check-precache.mjs   ← 构建时检查全部音频进入预缓存
    src/
      audio/
        engine.ts                ← 默认 v2（一程）；?engine=v1 回到合成版
        nowPlaying.ts            ← 系统媒体卡片
        v2/
          stage.ts               ← 六段 / 三段定义与包络
          plan.ts                ← 会话乐谱、新层压底、驻留窗口与门槛
          plan.test.ts           ← 多时长 × 多种子段落与门槛测试
          preset.ts              ← 一程定稿预设
          composer.ts            ← 按段句型与归途余波的古琴编排
          space.ts               ← 大空间 / 远处空间
          SampleEngine.ts        ← 播放、离线与流式预渲染、按段驻留
          material.ts            ← 素材解码、驻留与释放
          material.test.ts       ← 素材池测试
          rng.ts                 ← 可复现随机数
          bgTest.ts              ← 后台播放诊断
        AudioEngine.ts …         ← v1 合成引擎（保留作对比）
      components/
        SessionView.tsx          ← 计时页、六段/三段显示与卸载清理
        ParticleCanvas.tsx       ← 光斑与涟漪
        livingBackdrop/          ← WebGL 动态背景与着色器
        SceneSelector.tsx        ← 场景选择栏（竹间息 / 预留雪里风）
        DurationSelector.tsx     ← 时长选择（15/30/45 + 「+15」至 90）
        SoundCredits.tsx         ← 首页「声音来源」（22 条中英双语）
      i18n/                      ← 中英双语翻译、语言切换与轻提示
      pwa/usePwaAutoUpdate.ts    ← 首页空闲静默更新 PWA
      storage/preferenceStore.ts ← 本地偏好（时长）
      App.tsx · App.css · index.css
```

---

## 设计原则

- **留白。** 声音之间的沉默是设计的一部分，不是 bug。
- **不循环。** 每次会话重新编排，同一段声景不会重复出现。
- **不突然。** 所有音量、滤波、空间变化必须渐变；风回来也要限速。
- **不打扰。** 钟声不提示，古琴不旋律化，一切声音服务于「不注意声音」。
- **不功用。** 不要 streak，不要 minutes this week，不要 achievement。
- **本地优先。** 无账号、无后端、无上传，所有偏好留在浏览器。
- **浏览器即道场。** 无需安装，点击即用，AudioContext 在用户手势后才激活。

---

## 运行与验证

```bash
cd app
npm ci
npm run dev        # 本地开发，地址带 /zenscape/ 前缀
npm run build      # 类型检查、构建，并断言全部音频已预缓存
npm test           # 乐谱门槛与素材池测试
npm run lint       # ESLint
```

本页更新时，`main` 的构建、**157 项测试**和 lint 均通过。

声音层回归验收需要 Python 3、NumPy、SciPy 和 ffmpeg：

```bash
cd tools/verify
python3 run_reference.py
```

参考报告应为 `ALL PASS`，且关键数值不应漂移。详见 [tools/verify/README.md](tools/verify/README.md)。

### 调试用 URL 参数

- `?engine=v1`：旧合成引擎。
- `?render=live`：实时渲染；默认是流式预渲染。
- `?bgtest=1`：手机后台 / 锁屏播放隔离测试。
- `?diag=1`：诊断面板。
- `?motion=0|1|2|3`：临时覆盖动态背景强度；默认首页 2、计时页 1。

---

## 部署

推送 `main` 会自动触发 [Deploy workflow](.github/workflows/deploy.yml)：

1. 在 `app/` 下执行干净构建、测试与 lint。
2. 只替换 `gh-pages` 的构建产物；产物没有变化时跳过部署提交。
3. 等待 GitHub Pages 构建，并校验线上 `index.html` 引用的资源 hash 与本地 `dist` 一致。

已部署：[shadowxx789.github.io/zenscape](https://shadowxx789.github.io/zenscape/)。手机若打开过旧版，PWA 缓存可能要关掉页面重开一两次才会更新。

---

## 贡献

本项目由 [@shadowxx789](https://github.com/shadowxx789) 主导开发，借助 AI 协作。

- **听听声音** → 打开[在线 demo](https://shadowxx789.github.io/zenscape/)
- **提建议** → 开 Issue

听感与审美默认值由创作者试听选定；自动化门槛用于守住已经认可的版本，不代替人的判断。

---

## 开源协议

代码：[MIT License](LICENSE)。声音素材各自遵循其授权（CC0 / CC BY 4.0），见 [CREDITS.md](CREDITS.md)。

---

*声声不住，念念不停。*

*坐听风过竹，竹不知风来。*
