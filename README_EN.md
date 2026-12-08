# One Journey · 一程

**[简体中文](README.md) · English**

> Every session is a walk along a mountain path. Sounds arise and pass; thoughts, too.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-online-brightgreen)](https://shadowxx789.github.io/zenscape/)
[![Deploy](https://github.com/shadowxx789/zenscape/actions/workflows/deploy.yml/badge.svg)](https://github.com/shadowxx789/zenscape/actions/workflows/deploy.yml)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript)](https://www.typescriptlang.org/)
[![Web Audio](https://img.shields.io/badge/Web%20Audio%20API-native-FF6F00)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)

## Verse (Bamboo Breath)

```text
Where does the wind come from? Where does the water go?
No need to seek the source of sound; each sound ferries itself across.
A bell falls into the empty mountain's silence;
the qin recedes, leaving ten thousand valleys hollow.
If the mind itself is the Pure Land, why ask the road home?
```

---

## What is One Journey?

**One Journey** (*Yīchéng* · 一程, formerly *BreezeScape*) is a generative meditation soundscape PWA. It is neither a playlist nor a white-noise mixer. Every sound comes from real field and instrument recordings, while code writes a reproducible, seeded score for when each sound appears, where it sits, and how loud it becomes. No two walks unfold in quite the same way.

Under the **One Journey** umbrella, each soundscape is an independent contemplative journey:

- **Bamboo Breath · 竹间息** (Scene 1, ✅ Live): Follows the passage of **time through a mountain day**—bamboo leaves, breeze, mountain stream, distant woodland birds, leaf drips, a close brook, distant temple bells, and guqin (with a single planned distant *Lotus Sutra* chant in the *Bell* stage, see [docs/BAMBOO_CHANT_SPEC.md](docs/BAMBOO_CHANT_SPEC.md)).
- **Wind in Snow · 雪里风** (Scene 2, 🎧 In sourcing & prototyping, reserved slot live on Home): Follows **altitude across a high-mountain kora**—high-plateau breeze and pass gales, prayer flags, glacial river, unintelligible distant self-recorded mantras with yak bells passing by, a vajra bell at the pass, and frozen-lake silence (see [docs/KAILASH_SPEC.md](docs/KAILASH_SPEC.md)).
- **Planned future scenes**: **City in Sand · 沙中城** ([docs/DESERT_SPEC.md](docs/DESERT_SPEC.md)) and **Steps into Clouds · 云中阶** ([docs/YUNZHONGJIE_SPEC.md](docs/YUNZHONGJIE_SPEC.md))—design drafts established.

There is nothing you need to do. Choose a journey and a duration, then close your eyes.

The sound will walk its own path.

**→ [Try it online](https://shadowxx789.github.io/zenscape/)** (phone speakers are enough; headphones are optional; Chinese & English UI)

---

## Minimal choices before you begin

| Choice | Current live state & roadmap |
|---|---|
| Journey | The **One Journey** brand is live with **Bamboo Breath** active and a reserved slot for **Wind in Snow** |
| Stay for | 15 · 30 · 45 minutes (default 15), or +15 up to 90 minutes |
| Density | Currently fixed to *Balanced* on launch; *Sparse* and *Full* are undergoing audition review to return to Home |

There are no sliders. Balance and pacing are shaped through repeated listening sessions; fine-grained controls would only break them. Press play and let the sound move on its own.

In the live first scene **Bamboo Breath** (*竹间息*), every available duration (15–90 minutes) walks the full **six-stage arc**:

- **Six stages**: `Entering → Mist → Stream → Stillness → Bell → Returning` (`入山 → 见雾 → 听涧 → 安住 → 闻钟 → 归途`)

*(Note: the shorter `< 10` min three-stage path `Stream → Stillness → Bell` remains in the audio engine and test suite, though the Home UI no longer exposes sub-15-minute durations.)*

Stages never cut abruptly: they crossfade over 15–40 seconds at equal power, with boundaries jittered ±3% by seed.

---

## Sound design

### Code decides only when, where, and how loud

At the start of each session, the engine uses a random seed to write a complete score (`app/src/audio/v2/stage.ts`, `plan.ts`, `composer.ts`). It is a pure function, so the same seed reproduces the same score.

- **A six-stage arc**: *Entering* rises out of quiet with distant birds and bamboo wind; *Mist* lowers the wind, sweeps a low-pass filter darker, and brings sparse leaf drips; *Stream* opens back up with a close brook; *Stillness* holds the deepest space; *Bell* guarantees a distant temple bell (optionally answered by a second bell); *Returning* warms back up with birds and wind (plus distant crickets in sessions ≥ 20 min) before the closing bell fades everything out.
- **Breathing bed & yielding**: Wind and water breathe using stage-specific lull depths (`−18 dB` in Stillness, `−15 dB` elsewhere, `−6 dB` in Returning). New layers never exceed the current bed, and the bed yields in Entering, Mist, Stream, and Returning.
- **Deep quiet pockets**: Brief pockets of deeper silence appear inside lull plateaus, rising slowly over 9–10 seconds and staying clear of bell and guqin tails.
- **Bells**: Distant main bells, an answering bell, and a calling bell, spaced ≥ 40 seconds from every other instrument event. The final sound is always a closing bell, allowed to decay completely.
- **Guqin**: A 6-note pool with stage-aware phrasing—single low notes in *Mist*, a three-note motif and tail-preserving variations resolving to D3 in *Stream* and *Bell*, sparse notes in *Stillness*, and a distant *echo* recalling the motif in *Returning*—never repeating the same note consecutively or turning into a melody.
- **No sudden return of wind**: Wind rises at a limited rate. Each gust is normalized to a consistent loudness, and the first gust after a long rest is gentler.

The score must pass a set of gates (at least one main bell in *Bell*, ≥ 40% quiet fraction in *Stillness*, *Stream* motif and *Returning* echo present, new layers below the bed, and ≥ 40 s between instrument events). If it fails, the engine derives another seed and tries again, up to 48 times.

### Streamed pre-rendering by default

The v2 engine uses `OfflineAudioContext` to pre-render the soundscape in chunks. The real-time thread then plays the rendered buffers, reducing the cost of live mixing in the background. The system media card provides play / pause controls, and locked-screen playback has been verified on Android. Append `?render=live` to the URL to use real-time rendering instead.

### Bounded material residency

`MaterialPool` manages decoding, deduplicates concurrent loads, and releases audio material. Decoded PCM lives outside the JavaScript heap, so `performance.memory` alone cannot describe its cost.

- The five core material groups remain resident during a session. Leaving the session view releases approximately **90MB of PCM**.
- The 17 Journey recordings use staged residency: prefetched ≥ 110 s ahead of their stage (covering streamed lead + crossfades) and released after fade-out. Point-source event layers (birds, drips, crickets) are mono; ambient layers (close brook, valley air) remain stereo.

### Real recordings

All **22 recordings** (bamboo, breeze, mountain stream, the bell of Zōjō-ji in Tokyo, guqin, plus distant woodland birds, leaf drips, close brook, valley air, second bells, and distant crickets) come from CC0 / CC BY 4.0 material on Freesound, edited, filtered, enveloped, and reverberated for the soundscape. See [CREDITS.md](CREDITS.md) for sources and licences. All 22 credits also appear under "Sound credits" on the home page in both Chinese and English.

### Space

A true-stereo convolution reverb holds the bamboo grove, followed by a slow-sweeping low-pass filter through *Mist* and *Stream*. Bells and guqin take a separate distant path: an air-like low-pass filter, longer pre-delay, and an extended tail—arriving through mist rather than next to the ear.

### Phone speakers first

The primary listening context is a phone speaker at night. Sound-level acceptance uses a phone-speaker simulation—300 Hz 4th-order high-pass plus 9 kHz low-pass—not headphones. The C++6 reference and Journey acceptance scripts live in [`tools/verify/`](tools/verify/README.md) (`run_reference.py`, `verify_journey.py`).

---

## Interface

Ink, mist, and negative space. The scenery recedes; the sound comes forward.

- **Home**: Bamboo on the left, ink spreading slowly from the right, with the faintest movement in the leaves. Phones use a dedicated crop.
- **Session**: One fine ring and one number. The ring breathes roughly every ten seconds; once playback starts, the backdrop recedes.
- **Living backdrops**: three.js / WebGL adds subtle motion to the home bamboo and the night scene. It loads on demand, caps rendering at 30 fps, and pauses while the page is hidden.
- **Static fallback**: If WebGL is unavailable, a shader fails, or reduced motion is requested, the original static scene remains in place.
- **Idle retreat**: After nine seconds without touch, the words disappear, leaving only the ring and timer. Touch once to bring them back.
- **Ending**: During the final twenty seconds, the image darkens with the last bell. Leaving fades sound and image together.
- **Event light**: A bell sends a faint gold ripple beyond the ring; guqin lights a small arc. Two slow orbs drift at the sides.

---

## Features

- **Real recordings + a generative score**: 22 recordings arranged by seed; no repeated session.
- **Six-stage Journey**: All live durations (15–90 min) move through *Entering → Mist → Stream → Stillness → Bell → Returning* (with *Entering* wind/water capped to ≤ 116 s rise), synced to the actual seeded stage boundaries.
- **Restrained durations**: 15 / 30 / 45 minutes (default 15), or tap `+15` to extend to 60 / 75 / 90 minutes.
- **Chinese & English UI**: Gentle browser-language prompt and instant switcher in the header.
- **Streamed pre-rendering and media controls**: Chunked rendering by default with system play / pause, verified on Android locked-screen playback.
- **Offline support**: After the first load, the PWA precaches the app and all 37 audio/manifest files. A build-time assertion fails if any audio asset is omitted.
- **Living backdrops**: Progressive WebGL enhancement with static fallbacks and reduced-motion support.
- **Staged residency & memory cleanup**: Journey layers prefetch and release by stage; leaving the session view releases all decoded material.
- **Local preferences**: Duration and language stay in the browser.
- **No accounts, backend, or tracking**.

---

## Design principles

**Three axioms for a contemplative soundscape**:

1. Sound must serve the act of not noticing sound. The more it demands attention, the more it has failed.
2. Silence is material, not a bug.
3. Sound is a metaphor for impermanence: arising → abiding → dissolving.

> Endel helps you complete the task. **One Journey helps you forget it.**

No streaks. No “minutes this week.” No achievements.

---

## Progress

| Stage | Work | Status |
|---|---|---|
| M0–M7 | MVP: synthesis engine, five sound layers, scheduler, phase rules, preferences, particles, deployment | ✅ 2026-05 |
| Sprint 1 | Pink noise, inharmonic bells, Karplus guqin, convolution reverb | ✅ Completed, later superseded by v2 |
| v2 engine | Real recordings + seeded scores, refined through phone-speaker-simulated auditions | ✅ 2026-10 |
| Three densities | Five sliders replaced by Sparse / Balanced / Full | ✅ 2026-10 |
| Interface rebuild | Ink, mist, negative space, breathing ring, idle retreat, slow fades | ✅ 2026-10 |
| Playback path | Streamed pre-rendering by default + system media card | ✅ 2026-10 |
| Living backdrops | Home bamboo and session night scene, with WebGL enhancement and static fallback | ✅ 2026-11 |
| Offline fix | Precache MP3 files and `soundscape.json`; assert complete audio coverage at build time | ✅ 2026-11 |
| Sound acceptance tools | C++6 reference render and gates for level, deep quiet, and clicks | ✅ 2026-11 |
| Material residency foundation | `MaterialPool`; approximately 90MB of PCM released on leaving a session | ✅ 2026-11 |
| Automatic deployment | Push to `main` triggers build, tests, lint, publication, and live hash verification | ✅ 2026-11 |
| Bilingual UI | Full English translation, browser language prompt, and manual switcher | ✅ 2026-11 |
| Bamboo Breath · prototype & assets | 17 new recordings selected and exported (9.62 MB total audio); three-stage / six-stage arc and guqin C arrangement (with Returning echo) finalized in batch 8 | ✅ 2026-11 |
| Bamboo Breath · engine & UI live | `stage.ts` / `plan.ts` / `composer.ts` / `SampleEngine.ts` port, staged residency, blind-test & 3-tier verification alignment, simplified Home & bilingual 6/3-stage UI shipped | ✅ 2026-12 |
| Real-device validation | Android phone speaker + locked-screen playback verified | ✅ 2026-12 |
| Brand elevation & playback hardening | Switched live brand to **One Journey**, added reserved **Wind in Snow** slot, audio-clock countdown sync, startup fade, iOS audioSession & PWA auto-update | ✅ 2026-12 |
| Duration presets & Entering cap | Updated durations to 15/30/45 + `+15` up to 90 min (removed short presets); capped Entering rise to ≤ 116 s (≤ 68 s gate); extended tests to 45/90 min (157 tests) | ✅ 2026-12 |
| Density return & upcoming scenes | *Bamboo Breath* Sparse/Full audition & return; *Wind in Snow* sourcing & self-recorded mantra prototype; *City in Sand*, *Steps into Clouds* & *Bell* chant specs drafted; global competitive analysis & positioning (v0.2) completed | 🌿 In progress |
| Sprint 2 · 3 · 5 | Responsive inputs, contemplative extensions, personalization | ✖ Closed |

**Scene 1: Bamboo Breath (*Zhújiānxī*) is live as the default soundscape** (see [docs/JOURNEY_SPEC.md](docs/JOURNEY_SPEC.md) and the master plan in [docs/YICHENG_PLAN.md](docs/YICHENG_PLAN.md)).

Append `?engine=v1` to the URL to revisit the original MVP synthesis engine for comparison.

---

## Documentation

| Document | Contents |
|---|---|
| 🌐 [README.md](README.md) | 中文版 README |
| 🏛️ [docs/YICHENG_PLAN.md](docs/YICHENG_PLAN.md) | **One Journey master architecture & roadmap (current)** |
| 🧭 [docs/JOURNEY_SPEC.md](docs/JOURNEY_SPEC.md) · [DURATION_PRESETS_SPEC.md](docs/DURATION_PRESETS_SPEC.md) | Scene 1 *Bamboo Breath* concept/constraints & 15–90 min duration preset spec |
| 📿 [docs/BAMBOO_CHANT_SPEC.md](docs/BAMBOO_CHANT_SPEC.md) | Planned single distant *Lotus Sutra* chant in the *Bell* stage (awaiting recording) |
| 🏔️ [docs/KAILASH_SPEC.md](docs/KAILASH_SPEC.md) · [KAILASH_SOURCING.md](docs/KAILASH_SOURCING.md) | Scene 2 *Wind in Snow*: Kailash kora design (v0.3) & sourcing list |
| 🏜️ [docs/DESERT_SPEC.md](docs/DESERT_SPEC.md) · ⛰️ [docs/YUNZHONGJIE_SPEC.md](docs/YUNZHONGJIE_SPEC.md) | Planned Scene 3 *City in Sand* & Scene 4 *Steps into Clouds* design drafts |
| 🔭 [docs/COMPETITIVE_ANALYSIS.md](docs/COMPETITIVE_ANALYSIS.md) | Global competitive analysis & strategic positioning (v0.2) |
| 🎧 [CREDITS.md](CREDITS.md) | Recording sources and licences |
| ✅ [tools/verify/README.md](tools/verify/README.md) | C++6 reference rendering and sound-level acceptance |
| 🗺️ [docs/ROADMAP.md](docs/ROADMAP.md) | The six-Sprint plan from May 2026, with a current-state preface |
| 🔧 [docs/SPRINT_1_SPEC.md](docs/SPRINT_1_SPEC.md) | Sprint 1 synthesis upgrade specification (historical) |
| 🤖 [docs/CODEX_PROMPTS.md](docs/CODEX_PROMPTS.md) | Sprint 1 Codex prompts (historical) |
| 📏 [docs/AUDIO_BASELINE.md](docs/AUDIO_BASELINE.md) · [docs/PHASE1_EXPERIMENT.md](docs/PHASE1_EXPERIMENT.md) | v1 synthesis level measurements (historical) |
| 📜 [APP_SPEC.md](APP_SPEC.md) · [SOUND_SPEC.md](SOUND_SPEC.md) · [TASKS.md](TASKS.md) | MVP specification and M0–M7 tasks (historical) |

---

## Technology

```text
React 19 + TypeScript 6 + Vite 8
Web Audio API (AudioBufferSourceNode · ConvolverNode · OfflineAudioContext)
three.js / WebGL (lazy-loaded living backdrops)
Canvas 2D (orbs and ripples)
Media Session API (system media card)
vitest (score gates and material-pool tests)
PWA (vite-plugin-pwa + Workbox)
localStorage
No backend or accounts
```

---

## Project structure

```text
zenscape/
  README.md · README_EN.md       ← Chinese and English project guides
  CREDITS.md                     ← Recording sources and licences
  APP_SPEC.md · SOUND_SPEC.md · TASKS.md
                                 ← MVP archive
  docs/                          ← Yicheng concept, roadmap, historical specs
  tools/verify/                  ← C++6 reference and Journey acceptance tools
  .github/workflows/deploy.yml   ← Build, test, lint, deploy, live verification
  app/
    public/audio/v2/             ← 22 recordings + soundscape.json with credits
    scripts/check-precache.mjs   ← Build-time audio precache assertion
    src/
      audio/
        engine.ts                ← v2 (Journey) by default; ?engine=v1 for synthesis
        nowPlaying.ts            ← System media card
        v2/
          stage.ts               ← Six-stage / three-stage definitions & envelopes
          plan.ts                ← Session score, clamping, residency & gates
          plan.test.ts           ← Multi-duration × multi-seed stage & gate tests
          preset.ts              ← Finalized Journey preset
          composer.ts            ← Stage-aware guqin phrasing & Returning echo
          space.ts               ← Large and distant spaces
          SampleEngine.ts        ← Playback, offline/streamed rendering, staged residency
          material.ts            ← Decode, residency, and release
          material.test.ts       ← Material-pool tests
          rng.ts                 ← Reproducible randomness
          bgTest.ts              ← Background playback diagnostics
        AudioEngine.ts …         ← v1 synthesis engine, kept for comparison
      components/
        SessionView.tsx          ← Session view, 6/3-stage display & unmount cleanup
        ParticleCanvas.tsx       ← Orbs and ripples
        livingBackdrop/          ← WebGL backdrops and shaders
        SceneSelector.tsx        ← Scene picker (Bamboo Breath / reserved Wind in Snow)
        DurationSelector.tsx     ← Duration picker (15/30/45 + +15 up to 90)
        SoundCredits.tsx         ← Home-page recording credits (22 bilingual entries)
      i18n/                      ← Chinese / English translations, switcher & prompt
      pwa/usePwaAutoUpdate.ts    ← Silent PWA update while idle on Home
      storage/preferenceStore.ts ← Local preferences (duration)
      App.tsx · App.css · index.css
```

---

## Working principles

- **Leave space.** Silence between sounds is part of the design, not a defect.
- **Do not loop.** Every session is arranged again; no soundscape repeats exactly.
- **No abrupt changes.** Level, filtering, and spatial changes must ramp. Wind, too, returns at a limited rate.
- **Do not interrupt.** Bells are not notifications, guqin does not become a melody, and everything serves the act of not noticing sound.
- **No productivity machinery.** No streaks, weekly minutes, or achievements.
- **Local first.** No accounts, backend, or uploads. Preferences remain in the browser.
- **The browser is the practice room.** No installation is required. AudioContext starts only after a user gesture.

---

## Run and verify

```bash
cd app
npm ci
npm run dev        # Local development under the /zenscape/ base path
npm run build      # Type-check, build, and assert complete audio precaching
npm test           # Score gates and material-pool tests
npm run lint       # ESLint
```

At the time of this update, the build, **157 tests**, and lint all pass on `main`.

Sound-level regression acceptance requires Python 3, NumPy, SciPy, and ffmpeg:

```bash
cd tools/verify
python3 run_reference.py
```

The reference report should return `ALL PASS`, with no drift in its key measurements. See [tools/verify/README.md](tools/verify/README.md).

### Diagnostic URL parameters

- `?engine=v1`: Legacy synthesis engine.
- `?render=live`: Real-time rendering; streamed pre-rendering is the default.
- `?bgtest=1`: Background / locked-screen playback isolation tests.
- `?diag=1`: Diagnostics panel.
- `?motion=0|1|2|3`: Temporarily override backdrop motion strength; defaults are 2 on Home and 1 in Session.

---

## Deployment

Pushing `main` triggers the [Deploy workflow](.github/workflows/deploy.yml):

1. Run a clean build, tests, and lint in `app/`.
2. Replace only build artifacts on `gh-pages`; skip the deployment commit if the output is unchanged.
3. Wait for GitHub Pages, then verify that the asset hashes referenced by the live `index.html` match the local `dist` output.

Live site: [shadowxx789.github.io/zenscape](https://shadowxx789.github.io/zenscape/). On phones that have opened an older version, the PWA may need to be closed and reopened once or twice before updating.

---

## Contributing

The project is led by [@shadowxx789](https://github.com/shadowxx789), with AI-assisted development.

- **Listen** → Open the [live demo](https://shadowxx789.github.io/zenscape/).
- **Suggest** → Open an issue.

Listening and aesthetic defaults are chosen by the creator. Automated gates protect accepted versions; they do not replace human judgement.

---

## Licence

Code: [MIT License](LICENSE). Recordings retain their individual licences (CC0 / CC BY 4.0); see [CREDITS.md](CREDITS.md).

---

*Sounds arise and pass; thoughts, too.*

*Sit and listen as wind crosses bamboo. The bamboo never asks where it came from.*
