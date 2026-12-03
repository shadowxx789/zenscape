import { useCallback, useEffect, useRef, useState } from 'react'
import { engine as audioEngine } from '../audio/engine'
import { SIX, THREE, stageAt, type StageName } from '../audio/v2/stage'
import { ParticleCanvas } from './ParticleCanvas'
import { LivingBackdrop } from './livingBackdrop/LivingBackdrop'
import { pauseNowPlaying, startNowPlaying, stopNowPlaying, updateNowPlaying } from '../audio/nowPlaying'
import sessionImage from '../assets/zen-night-valley.jpg'
import sessionImageAvif from '../assets/zen-night-valley.avif'
import { useI18n } from '../i18n/I18nContext'
import { LanguageSwitcher } from '../i18n/LanguageSwitcher'

const getRecentEvents = () => audioEngine.getRecentEvents()

/** 播放中无操作多久后文字渐隐 */
const IDLE_MS = 9000
/** 离开计时页的淡出时长（与引擎淡出同节奏） */
const LEAVE_MS = 1400
/** 末尾这几秒里，画面跟着最后一声钟一起慢慢暗下去（引擎此时已在收尾） */
const ENDING_S = 20
/** 画面光的亮度（沿用一程定稿中档） */
const SESSION_LIGHT = 0.44
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

const SIX_NAMES: readonly StageName[] = SIX.map(([name]) => name)
const THREE_NAMES: readonly StageName[] = THREE.map(([name]) => name)

function nominalStage(progress: number, isSix: boolean): StageName {
  const seq = isSix ? SIX : THREE
  for (const [name, edge] of seq) {
    if (progress < edge) return name
  }
  return seq[seq.length - 1][0]
}

type SessionViewProps = {
  duration: number
  onReturn: () => void
}

function formatTime(totalSeconds: number) {
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function SessionView({ duration, onReturn }: SessionViewProps) {
  const { language, t } = useI18n()
  const totalSeconds = duration * 60
  const [remaining, setRemaining] = useState(totalSeconds)
  const [isStarting, setIsStarting] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [hasStarted, setHasStarted] = useState(false)
  const [isFinished, setIsFinished] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isIdle, setIsIdle] = useState(false)
  const [isClosing, setIsClosing] = useState(false)
  const [isLive, setIsLive] = useState(false)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const orbRef = useRef<HTMLDivElement>(null)
  const playRequestIdRef = useRef(0)
  const closingRef = useRef(false)
  const finishedRef = useRef(false)
  const fallbackStartMsRef = useRef(0)
  const fallbackBaseElapsedRef = useRef(0)

  const clearTimer = useCallback(() => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
  }, [])

  const invalidatePlay = useCallback(() => {
    playRequestIdRef.current += 1
  }, [])

  const finishSession = useCallback(() => {
    if (finishedRef.current) return
    finishedRef.current = true
    clearTimer()
    setIsStarting(false)
    setIsPlaying(false)
    setIsIdle(false)
    setIsFinished(true)
    setRemaining(0)
    if (audioEngine.playing) audioEngine.stop()
    stopNowPlaying()
  }, [clearTimer])

  const finishSessionRef = useRef(finishSession)
  useEffect(() => { finishSessionRef.current = finishSession })

  const readElapsed = useCallback(() => {
    if (typeof audioEngine.getElapsedSec === 'function') {
      const sec = audioEngine.getElapsedSec()
      if (Number.isFinite(sec)) return sec
    }
    return fallbackBaseElapsedRef.current + (Date.now() - fallbackStartMsRef.current) / 1000
  }, [])

  const syncClock = useCallback(() => {
    const elapsedSec = readElapsed()
    const next = Math.max(0, Math.ceil(totalSeconds - elapsedSec))
    if (next <= 0 || elapsedSec >= totalSeconds) {
      finishSession()
      return
    }
    setRemaining((prev) => (prev === next ? prev : next))
  }, [finishSession, readElapsed, totalSeconds])

  // 倒计时：对齐音频引擎真实播放时钟，避免锁屏 setInterval 节流漂移
  useEffect(() => {
    if (!isPlaying) return
    intervalRef.current = setInterval(syncClock, 250)
    return clearTimer
  }, [isPlaying, syncClock, clearTimer])

  // 新会话：新种子、从头开始（竹间息定稿中档）。卸载清理
  useEffect(() => {
    finishedRef.current = false
    closingRef.current = false
    fallbackBaseElapsedRef.current = 0
    audioEngine.setOnEnded?.(() => finishSessionRef.current())
    if (audioEngine.prepareSession) audioEngine.prepareSession('meditate', totalSeconds, 'mid')
    else audioEngine.setMode('meditate')
    return () => {
      invalidatePlay()
      audioEngine.setOnEnded?.(null)
      audioEngine.stopImmediate()
      audioEngine.unloadMaterial?.() // 素材按段驻留：离开会话视图即释放（≈90MB PCM）
      stopNowPlaying()
    }
  }, [totalSeconds, invalidatePlay])

  // 播放中一段时间无操作：文字渐隐，只留圆环；任何触碰再浮现
  useEffect(() => {
    if (!isPlaying) return
    let timer = setTimeout(() => setIsIdle(true), IDLE_MS)
    const wake = () => {
      setIsIdle(false)
      clearTimeout(timer)
      timer = setTimeout(() => setIsIdle(true), IDLE_MS)
    }
    const events = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel'] as const
    events.forEach((e) => window.addEventListener(e, wake, { passive: true }))
    return () => {
      clearTimeout(timer)
      events.forEach((e) => window.removeEventListener(e, wake))
    }
  }, [isPlaying])

  // 页面回到前台时恢复 AudioContext（含 WebKit interrupted）并立刻对齐倒计时
  useEffect(() => {
    const handleWake = () => {
      if (document.visibilityState !== 'visible') return
      if (isPlaying) {
        audioEngine.resumeContext()
        syncClock()
      }
    }
    document.addEventListener('visibilitychange', handleWake)
    window.addEventListener('pageshow', handleWake)
    return () => {
      document.removeEventListener('visibilitychange', handleWake)
      window.removeEventListener('pageshow', handleWake)
    }
  }, [isPlaying, syncClock])

  const nowPlayingTitle = `${t.scenes.bamboo.name} · ${t.duration.minutes(duration)}`

  const handlePlayPause = async () => {
    if (isFinished || isClosing || isStarting) return
    if (isPlaying) {
      if (typeof audioEngine.getElapsedSec !== 'function') {
        fallbackBaseElapsedRef.current += (Date.now() - fallbackStartMsRef.current) / 1000
      }
      setIsPlaying(false)
      setIsIdle(false)
      audioEngine.stop()
      pauseNowPlaying()
      return
    }
    // 等首段就绪真正出声后再扣秒；加载期保持极轻「声醒」过渡
    const reqId = ++playRequestIdRef.current
    const wasStarted = hasStarted
    try {
      setIsStarting(true)
      setErrorMessage(null)
      // 状态栏 / 锁屏卡片；它的播放 / 暂停按钮走同一个入口（需在用户手势中启动）
      void startNowPlaying(nowPlayingTitle, {
        onPlay: () => void playPauseRef.current(),
        onPause: () => void playPauseRef.current(),
      }, t.brand.name)
      await audioEngine.play()
      if (playRequestIdRef.current !== reqId || closingRef.current) {
        audioEngine.stopImmediate()
        stopNowPlaying()
        return
      }
      fallbackStartMsRef.current = Date.now()
      setIsStarting(false)
      setIsPlaying(true)
      setHasStarted(true)
    } catch (err) {
      if (playRequestIdRef.current !== reqId) return
      stopNowPlaying()
      setIsStarting(false)
      setIsPlaying(false)
      setHasStarted(wasStarted)
      const message = err instanceof Error ? err.message : ''
      if (message.includes('Web Audio API')) {
        setErrorMessage(t.session.audioUnsupported)
      } else if (message.includes('声音素材加载失败')) {
        setErrorMessage(t.session.audioLoadFailed)
      } else {
        setErrorMessage(language === 'zh' && message ? message : t.session.audioError)
      }
    }
  }

  const playPauseRef = useRef(handlePlayPause)
  useEffect(() => { playPauseRef.current = handlePlayPause })

  // 播放中切换语言时，只更新系统媒体卡片，不重排或重启声音。
  useEffect(() => {
    if (isPlaying) {
      updateNowPlaying(nowPlayingTitle, t.brand.name)
    }
  }, [isPlaying, nowPlayingTitle, t.brand.name])

  const handleReturn = () => {
    if (isClosing) return
    playRequestIdRef.current++
    closingRef.current = true
    setIsStarting(false)
    setIsPlaying(false)
    setIsClosing(true)
    if (audioEngine.playing) audioEngine.stop()
    else audioEngine.stopImmediate()
    stopNowPlaying()
    window.setTimeout(() => {
      audioEngine.stopImmediate()
      onReturn()
    }, reducedMotion() ? 0 : LEAVE_MS)
  }

  const handleRestart = () => {
    playRequestIdRef.current++
    finishedRef.current = false
    fallbackBaseElapsedRef.current = 0
    audioEngine.stopImmediate()
    stopNowPlaying()
    audioEngine.setOnEnded?.(() => finishSessionRef.current())
    if (audioEngine.prepareSession) audioEngine.prepareSession('meditate', totalSeconds, 'mid')
    else audioEngine.setMode('meditate')
    setRemaining(totalSeconds)
    setIsFinished(false)
    setIsStarting(false)
    setIsPlaying(false)
    setHasStarted(false)
    setErrorMessage(null)
  }

  const isSix = totalSeconds >= 600
  const stageNames = isSix ? SIX_NAMES : THREE_NAMES
  const elapsed = totalSeconds - remaining
  const progress = 1 - remaining / totalSeconds
  const planStages = audioEngine.currentPlan?.stages
  const currentStage: StageName =
    planStages && planStages.length > 0 ? stageAt(elapsed, planStages).name : nominalStage(progress, isSix)
  const stageLabel: Record<StageName, string> = t.session.stages

  return (
    <main
      className={[
        'session-view',
        isStarting && 'is-starting',
        isPlaying && 'is-playing',
        hasStarted && 'has-started',
        isFinished && 'is-finished',
        isPlaying && isIdle && 'is-idle',
        hasStarted && !isFinished && remaining <= ENDING_S && 'is-ending',
        isClosing && 'is-closing',
        isLive && 'has-living',
      ].filter(Boolean).join(' ')}
      aria-label={t.session.label}
      style={{
        '--session-bg': `url(${sessionImage})`,
        '--session-bg-set': `image-set(url(${sessionImageAvif}) type("image/avif"), url(${sessionImage}) type("image/jpeg"))`,
      } as React.CSSProperties}
    >
      <LivingBackdrop
        scene="night"
        className="session-living"
        getSrc={() => sessionImage}
        onReady={setIsLive}
      />
      <div className="grain" aria-hidden="true" />
      <ParticleCanvas
        isPlaying={isPlaying}
        brightness={SESSION_LIGHT}
        getEvents={getRecentEvents}
        anchorRef={orbRef}
      />

      <header className="session-header">
        <button type="button" className="session-return" onClick={handleReturn}>
          <span aria-hidden="true">←</span> {t.session.leave}
        </button>
        <span className="session-wordmark">{t.brand.name}</span>
        <div className="session-header-end">
          <span
            className="session-phase"
            role="status"
            title={t.session.stageTitle(isSix)}
            aria-label={t.session.currentStage(isFinished ? t.session.finishedPhase : stageLabel[currentStage], isSix)}
          >
            <span className="session-phase-steps" aria-hidden="true">
              {stageNames.map((s) => (
                <i key={s} className={s === currentStage || (isFinished && s === stageNames[stageNames.length - 1]) ? 'is-now' : ''} />
              ))}
            </span>
            {isFinished ? t.session.finishedPhase : stageLabel[currentStage]}
          </span>
          <LanguageSwitcher />
        </div>
      </header>

      <section className="session-stage" aria-labelledby="session-title">
        <h1 id="session-title" className="session-title">
          {t.scenes.bamboo.name}
        </h1>

        <div className="session-orb" ref={orbRef}>
          <svg viewBox="0 0 184 184" className="orb-ring orb-breath" aria-hidden="true">
            <circle className="orb-track" cx="92" cy="92" r="88" fill="none" />
            <circle
              className="orb-progress"
              cx="92"
              cy="92"
              r="88"
              fill="none"
              strokeDasharray={`${progress * 552.92} 552.92`}
              transform="rotate(-90 92 92)"
            />
            {progress > 0 && (
              <circle
                className="orb-head"
                cx={92 + 88 * Math.cos(progress * 2 * Math.PI - Math.PI / 2)}
                cy={92 + 88 * Math.sin(progress * 2 * Math.PI - Math.PI / 2)}
                r="2.4"
              />
            )}
          </svg>
          <div className="orb-inner">
            <div className="countdown" role="timer" aria-label={t.session.remaining(formatTime(remaining))}>
              {formatTime(remaining)}
            </div>
          </div>
        </div>

        {isFinished ? (
          <p className="session-copy">{t.session.finishedCopy}</p>
        ) : isStarting ? (
          <p className="session-copy">{t.session.startingCopy}</p>
        ) : isPlaying ? (
          <p className="session-copy">{t.session.playingCopy}</p>
        ) : (
          <p className="session-copy">{t.session.pausedCopy}</p>
        )}

        {errorMessage && (
          <p className="session-copy error-message" role="alert">
            {errorMessage}
          </p>
        )}

        {isFinished ? (
          <div className="session-actions">
            <button type="button" className="primary-action" onClick={handleRestart}>{t.session.restart}</button>
            <button type="button" className="ghost-action" onClick={handleReturn}>{t.session.returnHome}</button>
          </div>
        ) : (
          <div className="session-playback">
            <button
              type="button"
              className="session-play-button"
              onClick={handlePlayPause}
              disabled={isStarting}
              aria-busy={isStarting}
              aria-pressed={isPlaying}
              aria-label={isStarting ? t.session.startingLabel : isPlaying ? t.session.pauseLabel : t.session.playLabel}
            >
              {isStarting ? (
                <span className="session-wake-dot" aria-hidden="true" />
              ) : isPlaying ? (
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6v12M16 6v12" /></svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 9 6-9 6Z" /></svg>
              )}
            </button>
            <span className="session-play-label">
              {isStarting ? t.session.starting : isPlaying ? t.session.pause : t.session.play}
            </span>
          </div>
        )}
      </section>

      <div className="session-bottom">
        <p className="zen-quote" aria-hidden={hasStarted && !isFinished}>{t.session.quote}</p>
      </div>
    </main>
  )
}
