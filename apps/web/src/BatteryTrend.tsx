import { useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ChartSpline } from 'lucide-react'
import { sampleSource, type PowerHistory } from '@robos/protocol'
import { t } from './i18n'
import { useLive, timeOf } from './store'

type Points = PowerHistory['battery']
function series(stored: Points, live: Points, from: number) {
  const out: Points = []
  // Merge live samples with minute history and leave gaps across missing periods.
  const byTime = new Map<number, number | null>()
  for (const p of stored) if (p.time >= from) byTime.set(p.time, p.battery)
  for (const p of live) if (p.time >= from) byTime.set(p.time, p.battery)
  for (const [time, battery] of Array.from(byTime.entries()).sort(([a], [b]) => a - b)) {
    const last = out.at(-1)
    if (last && time - last.time > 90000) out.push({ time: last.time + 60000, battery: null })
    out.push({ time, battery })
  }
  return out
}
export default function BatteryTrend({
  stored,
  threshold,
  failed,
}: {
  stored?: Points
  threshold: number
  failed: boolean
}) {
  const [minutes, choose] = useState(30)
  const live = useLive((x) => x.history)
  const source = useLive((x) => sampleSource(x.state))
  const now = live.at(-1)?.time || Date.now()
  const from = now - minutes * 60000
  // Show one battery at a time: the paired robot, the bench CyberPi or the simulator.
  const data = useMemo(() => {
    const own = (p: Points[number]) => p.source === source
    return series((stored || []).filter(own), live.filter(own), from)
  }, [stored, live, from, source])
  const hasValue = data.some((p) => p.battery !== null)
  return (
    <section className="panel batteryPlot">
      <div className="panelHead">
        <h2>
          <ChartSpline />
          {t('batteryHistory')}
        </h2>
        <div className="tabs">
          {[30, 360, 1440].map((n) => (
            <button key={n} aria-pressed={minutes === n} onClick={() => choose(n)}>
              {n === 30 ? n + ' ' + t('minutes') : n / 60 + ' ' + t('hours')}
            </button>
          ))}
        </div>
      </div>
      {failed || !hasValue ? (
        <p>{t(failed ? 'failed' : 'noBattery')}</p>
      ) : (
        <div className="powerGraph">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <AreaChart data={data} margin={{ left: -10, right: 24, top: 12, bottom: 4 }}>
              <defs>
                <linearGradient id="energyFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor="#39dbac" stopOpacity={0.23} />
                  <stop offset="1" stopColor="#39dbac" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#263141" vertical={false} strokeDasharray="5 4" />
              <XAxis
                dataKey="time"
                type="number"
                scale="time"
                domain={[from, now]}
                ticks={[from, from + (now - from) / 2, now]}
                axisLine={false}
                tickLine={false}
                minTickGap={32}
                stroke="#94a6ba"
                tickMargin={8}
                tickFormatter={(ms) => timeOf(ms).slice(0, 5)}
              />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                unit="%"
                stroke="#94a6ba"
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                labelFormatter={(ms) => timeOf(Number(ms))}
                contentStyle={{ background: '#151d28', border: '1px solid #283647', borderRadius: 9 }}
              />
              <ReferenceLine y={threshold} stroke="#eeb650" strokeDasharray="5 4" />
              <Area
                type="stepAfter"
                name={t('battery')}
                dataKey="battery"
                unit="%"
                isAnimationActive={false}
                stroke="#3adba4"
                strokeWidth={2}
                fill="url(#energyFill)"
                dot={(props) => {
                  const { cx, cy, index } = props
                  return index === data.length - 1 && cy != null ? (
                    <circle key={index} cx={cx} cy={cy} r={3.5} fill="#3adba4" />
                  ) : (
                    <g key={index} />
                  )
                }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      <div className="energyLegend">
        <span>{t('battery')}</span>
        <span>
          {t('warning')} · {threshold}%
        </span>
      </div>
    </section>
  )
}
