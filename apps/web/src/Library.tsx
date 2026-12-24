import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Camera, Download, SlidersHorizontal, Trash2, CalendarDays } from 'lucide-react'
import { get, request } from '@robos/sdk'
import { recordingProfile, type RecordingProfile, type Clip } from '@robos/protocol'
import { Button } from '@robos/ui'
import { attempt, bytes, client, manualProfile, timeOf } from './store'
import i18n, { t } from './i18n'

export function CaptureOptions({
  value,
  change,
}: {
  value: RecordingProfile
  change: (v: RecordingProfile) => void
}) {
  return (
    <div className="captureOptions">
      <label>
        {t('clipLimit')}
        <select
          value={value.seconds}
          onChange={(e) => change({ ...value, seconds: Number(e.target.value) })}
        >
          {[0, 15, 30, 60, 300, 900, 3600].map((n) => (
            <option key={n} value={n}>
              {!n ? t('untilStopped') : n < 60 ? n + ' ' + t('seconds') : n / 60 + ' ' + t('minutes')}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('clipQuality')}
        <select
          value={value.quality}
          onChange={(e) =>
            change({ ...value, quality: recordingProfile.shape.quality.parse(e.target.value) })
          }
        >
          {recordingProfile.shape.quality.options.map((k) => (
            <option key={k} value={k}>
              {t(k)}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
const dateKey = (ts: number) => new Date(ts).toLocaleDateString('sv-SE')
function duration(ms: number) {
  const seconds = Math.ceil(ms / 1000)
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}

export function Clips({ admin, bench = false }: { admin: boolean; bench?: boolean }) {
  const path = bench ? '/devices/recordings' : '/recordings'
  const storage = bench ? '/devices/storage' : '/diagnostics'
  const { data: clips, isError } = useQuery({
    queryKey: [path],
    queryFn: () => get(path),
    refetchInterval: 3000,
  })
  const { data: d } = useQuery({
    queryKey: [storage],
    queryFn: () => get(storage),
    refetchInterval: 5000,
  })
  const [day, setDay] = useState(''),
    [start, from] = useState(''),
    [end, until] = useState(''),
    [reason, filter] = useState('')
  const [limit, show] = useState(12)
  const [profile, set] = useState(() => manualProfile(bench))
  const options = new Set<string>()
  const matches = (clips || []).filter((c) => {
    const trigger = c.info?.trigger || 'unknownTrigger'
    options.add(trigger)
    if (c.info?.interrupted) options.add('interrupted')
    const time = timeOf(c.time).slice(0, 5)
    const fits =
      start && end && end < start
        ? time >= start || time <= end
        : (!start || time >= start) && (!end || time <= end)
    return (
      fits &&
      (!day || dateKey(c.time) === day) &&
      (!reason || (reason === 'interrupted' ? c.info?.interrupted : reason === trigger))
    )
  })
  if (reason) options.add(reason)
  const days: Record<string, Clip[]> = {}
  for (const clip of matches.slice(0, limit)) (days[dateKey(clip.time)] ??= []).push(clip)
  async function remove(c: Clip) {
    if (!confirm(t('confirmDelete'))) return
    await request(path + '/' + c.id, undefined, 'DELETE')
    await Promise.all([path, storage].map((k) => client.invalidateQueries({ queryKey: [k] })))
  }
  return (
    <>
      <section className="panel form library">
        <div className="flex gap-3 flex-wrap justify-between items-center">
          <h2>
            <Camera />
            {t(bench ? 'benchArchive' : 'recordings')} · {clips ? matches.length : '—'}
          </h2>
          {d && (
            <p>
              {bytes(d.used)} / {bytes(d.limit)} · {t('freeSpace')} {bytes(d.free)}
            </p>
          )}
        </div>
        <div className="libraryFilters">
          <label>
            {t('allDates')}
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label>
            {t('clipFrom')}
            <input type="time" value={start} onChange={(e) => from(e.target.value)} />
          </label>
          <label>
            {t('clipTo')}
            <input type="time" value={end} onChange={(e) => until(e.target.value)} />
          </label>
          <label>
            {t('clipEvent')}
            <select value={reason} onChange={(e) => filter(e.target.value)}>
              <option value="">{t('allEvents')}</option>
              {Array.from(options).map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
            </select>
          </label>
          <Button
            disabled={!day && !start && !end && !reason}
            onClick={() => {
              setDay('')
              from('')
              until('')
              filter('')
              show(12)
            }}
          >
            {t('resetFilters')}
          </Button>
        </div>
        {admin && (
          <details>
            <summary>
              <SlidersHorizontal size={16} />
              {t('manualSettings')} ·{' '}
              {profile.seconds ? duration(profile.seconds * 1000) : t('untilStopped')} ·{' '}
              {t(profile.quality)}
            </summary>
            <p>{t('browserSettings')}</p>
            <CaptureOptions
              value={profile}
              change={(v) => {
                localStorage.setItem(bench ? 'benchProfile' : 'clipProfile', JSON.stringify(v))
                set(v)
              }}
            />
          </details>
        )}
        {isError ? <p role="alert">{t('failed')}</p> : clips && !matches.length && <p>{t('noClips')}</p>}
      </section>
      {Object.entries(days).map(([day, items]) => (
        <section className="clipDay" key={day}>
          <h2>
            <CalendarDays size={17} />
            {new Date(items[0].time).toLocaleDateString(i18n.language, { dateStyle: 'long' })}
          </h2>
          <div className="clipGrid">
            {items.map((c) => {
              const url = '/api/v1' + path + '/' + c.id
              return (
                <section className="panel clip" key={c.id}>
                  <video
                    aria-label={t('recording') + ' ' + timeOf(c.time)}
                    playsInline
                    controls
                    poster={c.info?.thumbnail ? url + '/thumbnail' : undefined}
                    preload="metadata"
                    src={url}
                  />
                  <div className="flex gap-3 justify-between flex-wrap">
                    <strong className="mono">{timeOf(c.time)}</strong>
                    <span>
                      {c.info && duration(c.info.durationMs) + ' · '}
                      {bytes(c.bytes)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <span className="sky">{t(c.info?.trigger || 'unknownTrigger')}</span>
                    {c.source && (
                      <span>
                        · {c.source === 'testCamera' ? t('testCamera') : 'CamS3 · ' + t('untested')}
                      </span>
                    )}
                    {c.info?.interrupted && <span className="amber">· {t('interrupted')}</span>}
                  </div>
                  <div className="flex gap-3 mt-auto">
                    <Button asChild>
                      <a href={url} download={c.id}>
                        <Download size={16} />
                        {t('download')}
                      </a>
                    </Button>
                    {admin && (
                      <Button aria-label={t('delete')} onClick={() => void attempt(remove(c))}>
                        <Trash2 size={16} />
                      </Button>
                    )}
                  </div>
                </section>
              )
            })}
          </div>
        </section>
      ))}
      {matches.length > limit && <Button onClick={() => show(limit + 12)}>{t('showMore')}</Button>}
    </>
  )
}
