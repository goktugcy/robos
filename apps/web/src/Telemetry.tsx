import { useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  BatteryCharging,
  ChevronDown,
  Gamepad2,
  History,
  Moon,
  Pause,
  Sparkles,
  Trash2,
} from 'lucide-react'
import {
  activityKinds,
  telemetryDays,
  type Activity,
  type ActivityKind,
  type State,
} from '@robos/protocol'
import { get, request } from '@robos/sdk'
import { Button } from '@robos/ui'
import i18n, { t } from './i18n'
import { Readings } from './Plot'
import { attempt, client, timeOf } from './store'

const icons = { drive: Gamepad2, ai: Sparkles, charge: BatteryCharging, standby: Moon, idle: Pause }
const names = {
  drive: 'didDrive',
  ai: 'didAi',
  charge: 'charging',
  standby: 'standby',
  idle: 'idle',
} as const
const key = 'telemetry'

function length(ms: number) {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return seconds + ' ' + t('seconds')
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return minutes + ' ' + t('minutes')
  return Math.floor(minutes / 60) + ' ' + t('hours') + ' ' + (minutes % 60) + ' ' + t('minutes')
}
const dayOf = (ms: number) =>
  new Date(ms).toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' })

// What there is to say about it: nothing the robot did not report.
function facts({ battery, meters, top, nearest, impacts, kind }: Activity) {
  const list: [string, string][] = []
  if (battery) {
    const [from, to] = battery
    list.push(['battery', from === to ? to + '%' : from + ' → ' + to + '%'])
  }
  if (kind !== 'drive' && kind !== 'ai') return list
  if (top !== null) {
    list.push(['covered', meters.toFixed(1) + ' m'])
    list.push(['topSpeed', top.toFixed(2) + ' m/s'])
  }
  if (nearest !== null) list.push(['nearest', Math.round(nearest) + ' cm'])
  if (impacts) list.push(['impacts', String(impacts)])
  return list
}

function Charts({ id }: { id: number }) {
  const { data, isError } = useQuery({
    queryKey: [key, 'one', id],
    queryFn: () => get(`/telemetry/${id}`),
  })
  if (!data) return <p className="help">{t(isError ? 'failed' : 'loading')}</p>
  if (!data.samples.length) return <p className="help">{t('noReadings')}</p>
  return <Readings samples={data.samples} past />
}

function Row({ activity, admin }: { activity: Activity; admin: boolean }) {
  const { id, kind, who, start, end } = activity
  const [open, set] = useState(false)
  const Icon = icons[kind]
  async function erase() {
    if (!confirm(t('confirmActivity'))) return
    await attempt(request('/telemetry/' + id, undefined, 'DELETE'))
    await client.invalidateQueries({ queryKey: [key] })
  }
  return (
    <li className={'activity ' + kind}>
      <button aria-expanded={open} onClick={() => set(!open)}>
        <Icon size={18} />
        <strong>
          {t(names[kind])}
          {who && <small>{who}</small>}
        </strong>
        <time dateTime={new Date(start).toISOString()}>
          {timeOf(start).slice(0, 5)} – {timeOf(end).slice(0, 5)}
          <small>{length(end - start)}</small>
        </time>
        <span className="activityFacts">
          {facts(activity).map(([name, value]) => (
            <span key={name}>
              {t(name)} <b>{value}</b>
            </span>
          ))}
        </span>
        <ChevronDown size={17} className={open ? 'open' : ''} />
      </button>
      {open && (
        <div className="activityDetail">
          <Charts id={id} />
          {admin && (
            <Button variant="ghost" onClick={() => void erase()}>
              <Trash2 size={16} />
              {t('delete')}
            </Button>
          )}
        </div>
      )}
    </li>
  )
}

export function TelemetryPage({ s, admin }: { s: State; admin: boolean }) {
  const [kind, choose] = useState<ActivityKind | 'all'>('all')
  const pages = useInfiniteQuery({
    queryKey: [key, 'list', kind],
    queryFn: ({ pageParam }) =>
      get(
        `/telemetry?${new URLSearchParams({
          ...(kind !== 'all' && { kind }),
          ...(pageParam && { before: String(pageParam) }),
        })}`,
      ),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.more ? last.activities.at(-1)!.start : undefined),
    refetchInterval: 15000,
  })
  const activities = pages.data?.pages.flatMap((page) => page.activities) ?? []
  const days = new Map<string, Activity[]>()
  for (const activity of activities) {
    const day = dayOf(activity.start)
    days.set(day, [...(days.get(day) ?? []), activity])
  }
  async function eraseAll() {
    if (!confirm(t('confirmTelemetry'))) return
    await attempt(request('/telemetry', undefined, 'DELETE'))
    await client.invalidateQueries()
  }
  return (
    <section className="panel telemetryLog">
      <div className="panelHead">
        <h2>
          <History />
          {t('pastActivities')}
        </h2>
        {admin && (
          <Button variant="danger" disabled={!activities.length} onClick={() => void eraseAll()}>
            <Trash2 size={16} />
            {t('eraseAll')}
          </Button>
        )}
      </div>
      <p className="help">{t('telemetryHelp').replace('{days}', String(telemetryDays))}</p>
      <div className="keys">
        {(['all', ...activityKinds] as const).map((name) => (
          <button key={name} aria-pressed={kind === name} onClick={() => choose(name)}>
            {t(name === 'all' ? 'allActivities' : names[name])}
          </button>
        ))}
      </div>
      {[...days].map(([day, rows]) => (
        <div key={day}>
          <h3>{day}</h3>
          <ul>
            {rows.map((activity) => (
              <Row key={activity.id} activity={activity} admin={admin} />
            ))}
          </ul>
        </div>
      ))}
      {!activities.length && !pages.isLoading && (
        <p className="help">
          {t(pages.isError ? 'failed' : s.robot.paired ? 'noActivities' : 'noRobot')}
        </p>
      )}
      {pages.hasNextPage && (
        <Button disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>
          {t('older')}
        </Button>
      )}
    </section>
  )
}
