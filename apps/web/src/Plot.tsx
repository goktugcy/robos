import { useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Sample } from '@robos/protocol'
import { ChartSpline } from 'lucide-react'
import { t } from './i18n'
import { timeOf } from './store'
const options = {
  distance: ['cm', '#28d1ef'],
  latency: ['ms', '#a38bff'],
  battery: ['%', '#35dba2'],
  light: ['%', '#fbbf24'],
  speed: ['m/s', '#38bdf8'],
}
export default function Plot({ samples }: { samples: Sample[] }) {
  const [key, select] = useState<keyof typeof options>('distance'),
    [period, set] = useState(60)
  const [unit, color] = options[key]
  const now = samples.at(-1)?.time || Date.now()
  const data = samples.filter((row) => row.time > now - period * 1000)
  const empty = data.every((row) => row[key] === null)
  return (
    <section className="panel plot">
      <div className="panelHead">
        <h2>
          <ChartSpline />
          {t('telemetry')}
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
        {Object.entries(options).map(([name, [u, c]]) => (
          <button
            key={name}
            aria-pressed={key === name}
            onClick={() => select(name as keyof typeof options)}
          >
            <i style={{ background: c }} />
            {t(name)}
            {name === key ? ' (' + u + ')' : ''}
          </button>
        ))}
      </div>
      <div style={{ height: 169 }}>
        {empty ? (
          <p className="plotEmpty">{t('noReadings')}</p>
        ) : (
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <AreaChart data={data} margin={{ left: -16, top: 12, right: 18, bottom: 0 }}>
              <defs>
                <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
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
                tickMargin={9}
              />
              <YAxis
                domain={['dataMin - 2', 'dataMax + 2']}
                width={56}
                tickFormatter={(n) => Number(n.toFixed(2)).toString()}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                contentStyle={{ background: '#161d27', border: '1px solid #354050', borderRadius: 8 }}
                labelFormatter={(n) => timeOf(Number(n))}
              />
              <Area
                type="monotone"
                dataKey={key}
                unit={' ' + unit}
                name={t(key)}
                isAnimationActive={false}
                stroke={color}
                strokeWidth={2}
                fill="url(#fill)"
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  )
}
