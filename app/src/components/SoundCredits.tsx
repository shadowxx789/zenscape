import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/I18nContext'

type Credit = { role: string; title: string; author: string; license: string; url: string }
type CreditRole =
  | 'bamboo'
  | 'breeze'
  | 'water'
  | 'bell'
  | 'guqin'
  | 'birds'
  | 'drips'
  | 'brook'
  | 'air'
  | 'bell2'
  | 'insects'

const LICENSE_LABEL: Record<string, { label: string; url: string }> = {
  'by 4.0': { label: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  'CC BY 4.0': { label: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  'zero 1.0': { label: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'CC0 1.0': { label: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
}

const ZH_ROLE_TO_KEY: Record<string, CreditRole> = {
  竹林风: 'bamboo',
  微风: 'breeze',
  山涧: 'water',
  钟: 'bell',
  古琴: 'guqin',
  远处林鸟: 'birds',
  叶尖滴水: 'drips',
  近处溪水: 'brook',
  山谷空气底: 'air',
  第二口钟: 'bell2',
  远处虫鸣: 'insects',
}

const isCreditRole = (value: string | undefined): value is CreditRole =>
  value !== undefined &&
  ['bamboo', 'breeze', 'water', 'bell', 'guqin', 'birds', 'drips', 'brook', 'air', 'bell2', 'insects'].includes(value)

/** 首页底部的「声音来源」：CC BY 素材要求署名，清单来自 public/audio/v2/soundscape.json */
export function SoundCredits() {
  const { language, t } = useI18n()
  const [credits, setCredits] = useState<Credit[]>([])

  useEffect(() => {
    let alive = true
    fetch(`${import.meta.env.BASE_URL}audio/v2/soundscape.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((m: { credits?: Credit[] } | null) => {
        if (alive && m?.credits) setCredits(m.credits)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  if (credits.length === 0) return null

  return (
    <details className="sound-credits">
      <summary>{t.credits.summary}</summary>
      <p>{t.credits.intro}</p>
      <ul>
        {credits.map((c) => {
          const lic = LICENSE_LABEL[c.license] ?? { label: c.license, url: '' }
          const [zhRole, rawKey] = c.role.split(' ')
          const roleKey = isCreditRole(rawKey) ? rawKey : ZH_ROLE_TO_KEY[zhRole]
          const role = language === 'en' && roleKey ? t.credits.roles[roleKey] : zhRole
          return (
            <li key={c.url}>
              {role}{language === 'zh' ? '：' : ': '}
              <a href={c.url} target="_blank" rel="noreferrer noopener">
                {c.title}
              </a>
              {' — '}
              {c.author}{language === 'zh' ? '，' : ', '}
              {lic.url ? (
                <a href={lic.url} target="_blank" rel="noreferrer noopener">
                  {lic.label}
                </a>
              ) : (
                lic.label
              )}
            </li>
          )
        })}
      </ul>
    </details>
  )
}
