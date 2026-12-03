import { useI18n } from '../i18n/I18nContext'

export type SceneId = 'bamboo' | 'kailash'

type SceneSelectorProps = {
  value: SceneId
}

export function SceneSelector({ value }: SceneSelectorProps) {
  const { t } = useI18n()

  return (
    <section className="selector-block scene-selector" aria-labelledby="scene-heading">
      <div className="selector-heading">
        <h2 id="scene-heading">{t.scenes.heading}</h2>
      </div>
      <div className="option-grid scene-grid" role="radiogroup" aria-label={t.scenes.groupLabel}>
        <button
          type="button"
          className={`option-card scene-option ${value === 'bamboo' ? 'is-selected' : ''}`}
          role="radio"
          aria-checked={value === 'bamboo'}
        >
          <span className="option-label">{t.scenes.bamboo.name}</span>
        </button>
        <button
          type="button"
          className="option-card scene-option is-upcoming"
          role="radio"
          aria-checked={false}
          disabled
          aria-disabled="true"
          aria-label={t.scenes.kailash.ariaLabel}
        >
          <span className="option-label">
            {t.scenes.kailash.name}
            <span className="scene-status" aria-hidden="true">
              {t.scenes.kailash.status}
            </span>
          </span>
        </button>
      </div>
    </section>
  )
}
