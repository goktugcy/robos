export function Range({
  label,
  value,
  update,
  min = 0,
  max = 100,
  unit = '%',
}: {
  label: string
  value: number
  update: (n: number) => void
  min?: number
  max?: number
  unit?: string
}) {
  return (
    <label className="range">
      {label}
      <b>
        {value}
        {unit}
      </b>
      <input type="range" min={min} max={max} value={value} onChange={(e) => update(+e.target.value)} />
    </label>
  )
}
