import { useEffect, useState, type ReactNode } from 'react'
import { Save } from 'lucide-react'
import { Button } from '@robos/ui'
import { t } from './i18n'

export function Pair({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <span>{t(label)}</span>
      <b className="font-medium text-right">{children}</b>
    </div>
  )
}
export function Flag({
  label,
  value,
  toggle,
}: {
  label: string
  value: boolean
  toggle: (value: boolean) => void
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={value} onChange={(e) => toggle(e.target.checked)} />
      {t(label)}
    </label>
  )
}
export function NumberBox({
  label,
  value,
  min,
  max,
  unit,
  save,
}: {
  label: string
  value: number
  min: number
  max: number
  unit: string
  save: (n: number) => void
}) {
  const [v, set] = useState(value)
  // Follows a change made elsewhere, such as in another tab.
  useEffect(() => set(value), [value])
  return (
    <form
      className="flex items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        save(v)
      }}
    >
      <label className="flex-1 min-w-0">
        {t(label)} ({unit})
        <input
          min={min}
          max={max}
          type="number"
          required
          value={v}
          onChange={(e) => set(Number(e.target.value))}
        />
      </label>
      <Button aria-label={t('save') + ' ' + t(label)} disabled={value === v}>
        <Save size={17} />
      </Button>
    </form>
  )
}
