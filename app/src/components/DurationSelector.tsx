import { DURATIONS, nextExtended } from './duration'
import { useI18n } from '../i18n/I18nContext'

export type DurationMinutes = number

type DurationSelectorProps = {
  value: number
  onChange: (duration: number) => void
}

export function DurationSelector({ value, onChange }: DurationSelectorProps) {
  const { t } = useI18n()

  const isExtended = !(DURATIONS as readonly number[]).includes(value)
  const next = nextExtended(value)
  const atMax = next === null

  const extendLabel = !isExtended
    ? t.duration.extendLabel
    : atMax
      ? t.duration.extendMax(value)
      : t.duration.extendValue(value)

  return (
    <section className="selector-block duration-selector" aria-labelledby="duration-heading">
      <div className="selector-heading">
        <h2 id="duration-heading">{t.duration.heading}</h2>
        <span className="selector-note">{t.duration.unit}</span>
      </div>
      <div className="option-grid duration-grid" role="radiogroup" aria-label={t.duration.groupLabel}>
        {DURATIONS.map((duration) => (
          <button
            key={duration}
            type="button"
            className={`duration-pill ${value === duration ? 'is-selected' : ''}`}
            onClick={() => onChange(duration)}
            role="radio"
            aria-checked={value === duration}
            aria-label={t.duration.minutes(duration)}
          >
            <span className="duration-value">{duration}</span>
          </button>
        ))}
        <button
          type="button"
          className={`duration-pill duration-pill--extend ${isExtended ? 'is-selected' : ''}`}
          onClick={() => {
            if (next !== null) onChange(next)
          }}
          role="radio"
          aria-checked={isExtended}
          aria-disabled={atMax ? 'true' : undefined}
          aria-label={extendLabel}
        >
          {isExtended ? (
            <span className="duration-value">
              {value}
              {!atMax && <span className="duration-extend-plus" aria-hidden="true">+</span>}
            </span>
          ) : (
            <span className="duration-value">{t.duration.extend}</span>
          )}
        </button>
      </div>
    </section>
  )
}
