// @vitest-environment jsdom
/**
 * DurationSelector：真实 React 渲染，由父组件持有 value，验证「+15」连点、上限与回退。
 */
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../i18n/I18nProvider'
import { LANGUAGE_STORAGE_KEY } from '../i18n/language'
import { DurationSelector } from './DurationSelector'

let container: HTMLDivElement | null = null
let root: Root | null = null

function Harness({ initial, onChange }: { initial: number; onChange: (n: number) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <DurationSelector
      value={value}
      onChange={(n) => {
        onChange(n)
        setValue(n)
      }}
    />
  )
}

async function render(initial: number, onChange = vi.fn()) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(
      <I18nProvider>
        <Harness initial={initial} onChange={onChange} />
      </I18nProvider>,
    )
  })
  return onChange
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await Promise.resolve()
  })
}

const extend = () => container!.querySelector<HTMLButtonElement>('.duration-pill--extend')!
const plus = () => extend().querySelector('.duration-extend-plus')
const pillWithText = (text: string) =>
  [...container!.querySelectorAll('.duration-pill')].find((b) => b.textContent?.trim() === text)!

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(LANGUAGE_STORAGE_KEY, 'zh')
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  await act(async () => root?.unmount())
  container?.remove()
  container = null
  root = null
})

describe('DurationSelector', () => {
  it('三个档位加一颗「+15」，未选中时显示 +15', async () => {
    await render(15)
    expect(container!.querySelectorAll('.duration-pill')).toHaveLength(4)
    expect(extend().textContent).toBe('+15')
    expect(extend().getAttribute('aria-checked')).toBe('false')
    expect(extend().hasAttribute('aria-disabled')).toBe(false)
    expect(container!.querySelector('input')).toBeNull()
  })

  it('连点「+15」依次 60 / 75 / 90，到 90 后不再调用 onChange', async () => {
    const onChange = await render(15)

    await click(extend())
    expect(onChange).toHaveBeenLastCalledWith(60)
    expect(extend().textContent).toBe('60+')
    expect(plus()).not.toBeNull()
    expect(extend().classList.contains('is-selected')).toBe(true)
    expect(extend().getAttribute('aria-checked')).toBe('true')

    await click(extend())
    expect(onChange).toHaveBeenLastCalledWith(75)

    await click(extend())
    expect(onChange).toHaveBeenLastCalledWith(90)
    expect(extend().textContent).toBe('90')
    expect(plus()).toBeNull()
    expect(extend().getAttribute('aria-disabled')).toBe('true')
    expect(extend().disabled).toBe(false)

    await click(extend())
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([60, 75, 90])
  })

  it('点 30 后「+15」回到未选中文案', async () => {
    const onChange = await render(90)
    await click(pillWithText('30'))
    expect(onChange).toHaveBeenLastCalledWith(30)
    expect(extend().textContent).toBe('+15')
    expect(extend().getAttribute('aria-checked')).toBe('false')
    expect(extend().hasAttribute('aria-disabled')).toBe(false)
    expect(pillWithText('30').getAttribute('aria-checked')).toBe('true')
  })
})
