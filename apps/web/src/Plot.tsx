import { useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Sample } from '@robos/protocol'
import { ChartSpline } from 'lucide-react'
import { t } from './i18n'
import { timeOf } from './store'

// Unit, colour and the room above and below the line.
const options = {
  distance: ['cm', '#28d1ef', 2],
  latency: ['ms', '#a38bff', 2],
  battery: ['%', '#35dba2', 2],
  light: ['%', '#fbbf24', 2],
  speed: ['m/s', '#38bdf8', 0.05],
} as const
type Name = keyof typeof options
const names = Object.keys(options) as Name[]
const short = (n: number) => Number(n.toFixed(2)).toString()

// One reading over time. Small ones stand side by side, each on its own scale, and show the same
// moment under the pointer.
function Line({ name, data, small }: { name: Name; data: Sample[]; small?: boolean }) {
  const [unit, color, room] = options[name]
  if (data.every((row) => row[name] === null)) return <p className="plotEmpty">{t('noReadings')}</p>
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <AreaChart
        data={data}
        syncId="telemetry"
        margin={
          small
            ? { left: -14, top: 6, right: 6, bottom: 0 }
            : { left: -16, top: 12, right: 18, bottom: 0 }
        }
      >
        <defs>
          <linearGradient id={'fill-' + name} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor={color} stopOpacity=".23" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="#28313d" strokeDasharray="4 4" />
        <XAxis
          dataKey="time"
          type="number"
          domain={['dataMin', 'dataMax']}
          scale="time"
          tickFormatter={timeOf}
          minTickGap={42}
          axisLine={false}
          tickLine={false}
          tickMargin={small ? 4 : 9}
          height={small ? 20 : 30}
        />
        <YAxis
          domain={[(least: number) => least - room, (most: number) => most + room]}
          width={56}
          tickCount={small ? 3 : 5}
          tickFormatter={short}
          tickLine={false}
          axisLine={false}
        />
        <Tooltip
          contentStyle={{ background: '#161d27', border: '1px solid #354050', borderRadius: 8 }}
          labelFormatter={(n) => timeOf(Number(n))}
        />
        <Area
          type="monotone"
          dataKey={name}
          unit={' ' + unit}
          name={t(name)}
          isAnimationActive={false}
          stroke={color}
          strokeWidth={2}
          fill={'url(#fill-' + name + ')'}
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}

// Every reading side by side: with its last value, or for the past with its least and its most.
export function Readings({
  samples,
  data = samples,
  past,
}: {
  samples: Sample[]
  data?: Sample[]
  past?: boolean
}) {
  function value(name: Name) {
    const values = past
      ? data.flatMap((row) => row[name] ?? [])
      : samples.slice(-1).flatMap((row) => row[name] ?? [])
    if (!values.length) return '—'
    const least = short(values.reduce((a, b) => Math.min(a, b))),
      most = short(values.reduce((a, b) => Math.max(a, b)))
    return (least === most ? most : least + ' – ' + most) + ' ' + options[name][0]
  }
  return (
    <div className="plots">
      {names.map((name) => (
        <figure key={name}>
          <figcaption>
            <i style={{ background: options[name][1] }} />
            {t(name)}
            <b className="mono">{value(name)}</b>
          </figcaption>
          <div style={{ height: 96 }}>
            <Line name={name} data={data} small />
          </div>
        </figure>
      ))}
    </div>
  )
}

export default function Plot({ samples }: { samples: Sample[] }) {
  const [key, select] = useState<Name | 'all'>(() =>
      localStorage.telemetry === 'all' ? 'all' : 'distance',
    ),
    [period, set] = useState(60)
  const now = samples.at(-1)?.time || Date.now()
  const data = samples.filter((row) => row.time > now - period * 1000)
  return (
    <section className="panel plot">
      <div className="panelHead">
        <h2>
          <ChartSpline />
          {t('liveTelemetry')}
        </h2>
        <select value={period} aria-label={t('history')} onChange={(e) => set(+e.target.value)}>
          {[30, 60, 300].map((n) => (
            <option value={n} key={n}>
              {n < 60 ? n + ' ' + t('seconds') : n / 60 + ' ' + t('minutes')}
            </option>
          ))}
        </select>
      </div>
      <div className="keys">
        {(['all', ...names] as const).map((name) => (
          <button
            key={name}
            aria-pressed={key === name}
            onClick={() => {
              localStorage.telemetry = name
              select(name)
            }}
          >
            {name === 'all' ? (
              t('allReadings')
            ) : (
              <>
                <i style={{ background: options[name][1] }} />
                {t(name)}
                {name === key ? ' (' + options[name][0] + ')' : ''}
              </>
            )}
          </button>
        ))}
      </div>
      {key === 'all' ? (
        <Readings samples={samples} data={data} />
      ) : (
        <div style={{ height: 169 }}>
          <Line name={key} data={data} />
        </div>
      )}
    </section>
  )
}
