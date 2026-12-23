import { useEffect, useRef, useState, lazy, Suspense, type ReactNode } from 'react'
import {
  Activity,
  ArrowUpRight,
  BatteryMedium,
  Camera,
  ChevronDown,
  Circle,
  Clock3,
  Cpu,
  Focus,
  Gauge,
  Maximize,
  Minimize,
  Radio,
  Square,
  Video,
  Wifi,
  VideoOff,
  CircuitBoard,
  ScanLine,
  Power,
  Gamepad2,
  MoveRight,
  LightbulbOff,
  ChartNoAxesColumn,
  Zap,
  ShieldCheck,
} from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { Button } from '@robos/ui'
import { modes, sampleSource, sensorView, type Mode, type State, type Event } from '@robos/protocol'
import { t } from './i18n'
import { useLive, link, configure, record, usable, download, timeOf } from './store'
const Plot = lazy(() => import('./Plot'))
export const Dot = ({ active = true }: { active?: boolean }) => (
  <span className={'dot ' + (active ? '' : 'inactive')} />
)
export function Tag({ children, on }: { children: ReactNode; on: boolean }) {
  return (
    <span className={'tag ' + (on ? 'green' : 'muted')}>
      <Dot active={on} />
      {children}
    </span>
  )
}
// Names the origin of the sensor values next to them.
export function SourceTag({ s }: { s: State }) {
  const { source, live } = sensorView(s)
  return source !== 'simulation' ? (
    <span className="sim real">
      {source === 'mbot2' ? 'mBot2' : 'CyberPi'} · {t(live ? 'online' : 'disconnected')}
    </span>
  ) : (
    <span className="sim">{t('simulation')}</span>
  )
}
export function ModeSelect({ s }: { s: State }) {
  const admin = useLive((x) => x.user.role === 'admin')
  return (
    <label className="mode">
      <Zap size={16} />
      {t(s.mode)}
      {admin && (
        <>
          <ChevronDown size={15} />
          <select
            aria-label={t('profile')}
            value={s.mode}
            onChange={(e) => void configure({ mode: e.target.value as Mode })}
          >
            {modes.map((m) => (
              <option key={m} value={m}>
                {t(m)}
              </option>
            ))}
          </select>
        </>
      )}
    </label>
  )
}
export function PilotButton({ s, pilot = false }: { s: State; pilot?: boolean }) {
  const navigate = useNavigate()
  const user = useLive((x) => x.user)
  const blocked = user.role === 'viewer' || !s.ready || !s.capabilities.includes('drive') || !!s.owner
  if (pilot && s.lease)
    return (
      <Button onClick={() => link.send('release')}>
        <Power size={17} />
        {t('leave')}
      </Button>
    )
  return (
    <Button
      variant="primary"
      disabled={blocked}
      onClick={() => {
        if (!pilot) navigate('/pilot')
        link.send('acquire')
      }}
    >
      <Gamepad2 size={19} />
      {t(pilot ? 'take' : 'enterPilot')}
    </Button>
  )
}
export function Feed({ s, pilot = false }: { s: State; pilot?: boolean }) {
  const frame = useRef<HTMLImageElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false),
    [full, setFull] = useState(false),
    [fps, setFps] = useState<number>()
  const [rate, setRate] = useState(0)
  const admin = useLive((x) => x.user.role === 'admin')
  useEffect(() => {
    function fullscreen() {
      setFull(document.fullscreenElement === box.current)
    }
    document.addEventListener('fullscreenchange', fullscreen)
    return () => document.removeEventListener('fullscreenchange', fullscreen)
  }, [])
  useEffect(() => {
    if (!s.camera) return
    let timer = 0,
      previous = '',
      end = false,
      start = performance.now(),
      count = 0,
      total = 0
    const abort = new AbortController()
    const pull = async () => {
      const now = performance.now()
      try {
        const response = await fetch('/api/v1/camera/frame', { signal: abort.signal })
        if (!response.ok) throw Error()
        const blob = await response.blob()
        if (end || !frame.current) return
        const next = URL.createObjectURL(blob)
        frame.current.src = next
        URL.revokeObjectURL(previous)
        previous = next
        setFailed(false)
        total += blob.size
        count++
        if (now - start >= 2000) {
          setFps(Math.round((count * 1000) / (now - start)))
          setRate((total * 8) / (now - start) / 1000)
          count = total = 0
          start = now
        }
      } catch {
        if (!end) setFailed(true)
      }
      if (!end)
        timer = window.setTimeout(
          pull,
          Math.max(10, (document.hidden ? 1500 : 1000 / s.fps) - (performance.now() - now)),
        )
    }
    void pull()
    return () => {
      end = true
      clearTimeout(timer)
      abort.abort()
      URL.revokeObjectURL(previous)
    }
  }, [s.camera, s.fps])
  function expand() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else if (box.current?.requestFullscreen) void box.current.requestFullscreen()
    else setFull(!full)
  }
  const active = s.camera && !failed
  return (
    <section ref={box} className={'feed ' + (full ? 'full' : '')}>
      <img ref={frame} hidden={!active} alt={t('front')} />
      {active ? (
        <>
          <div className="camLabel">
            <span>
              <Dot />
              {t('live')}
            </span>
            {t('front')}
          </div>
          <div className="frameOverlay">
            <div className="boxes">
              {s.vision?.objects.map((o) => (
                <span
                  key={o.trackId}
                  style={{
                    top: o.y * 100 + '%',
                    left: o.x * 100 + '%',
                    width: o.w * 100 + '%',
                    height: o.h * 100 + '%',
                  }}
                >
                  <b>
                    {o.label} · #{o.trackId.slice(0, 6)} · {Math.round(o.score * 100)}%
                  </b>
                </span>
              ))}
            </div>
          </div>
          <div className="reticle">
            <i />
          </div>
          {pilot && (
            <div className="hud mono">
              {s.speed?.toFixed(2) ?? '—'} m/s　{s.distance ?? '—'} cm　{s.heading ?? '—'}°
            </div>
          )}
        </>
      ) : (
        <div className="lost">
          <VideoOff />
          {t('camOffline')}
        </div>
      )}
      <div className="toolbar">
        {active && (
          <div className="quality">
            <ChartNoAxesColumn size={17} />
            720p <b /> {fps ?? s.fps} FPS{' '}
            {pilot && rate > 0 && (
              <>
                {' '}
                <b />
                {rate.toFixed(1)} Mbps
              </>
            )}
          </div>
        )}
        <div className="flex items-center gap-2 ml-auto">
          {admin && s.recorder && s.capabilities.includes('record') && (
            <button
              className={s.recording ? 'recording' : ''}
              disabled={!active && !s.recording}
              title={t(s.recording ? 'finish' : 'record')}
              aria-label={t(s.recording ? 'finish' : 'record')}
              onClick={() => record(!s.recording)}
            >
              {s.recording ? (
                <>
                  <Square size={13} fill="currentColor" />
                  {new Date(Math.max(0, s.time - s.recording)).toISOString().slice(11, 19)}
                </>
              ) : (
                <Circle size={15} fill="currentColor" />
              )}
            </button>
          )}
          {s.capabilities.includes('snapshot') && (
            <button
              title={t('snapshot')}
              aria-label={t('snapshot')}
              disabled={!active}
              onClick={() => download('/api/v1/camera/frame', 'RobOS-' + Date.now() + '.jpg')}
            >
              <Camera />
            </button>
          )}
          <button title={t('expand')} aria-label={t('expand')} onClick={expand}>
            {full ? <Minimize /> : <Maximize />}
          </button>
        </div>
      </div>
    </section>
  )
}
export function Health({ s }: { s: State }) {
  const motors = s.ready
  return (
    <section className="panel status">
      <div className="panelHead">
        <h2>
          <Cpu />
          {t('status')}
        </h2>
        <Link aria-label={t('hardware')} to="/hardware">
          <ArrowUpRight size={18} />
        </Link>
      </div>
      <div className="rover">
        <img src="/rover.png" alt="mBot2" />
      </div>
      <div className="health">
        <div>
          <span>
            <CircuitBoard /> {s.target === 'mbot2' ? 'mBot2' : 'CyberPi'}
          </span>
          <Tag on={usable(s)}>{t(!s.online ? 'disconnected' : s.stale ? 'stale' : 'ready')}</Tag>
        </div>
        <div>
          <span>
            <Video /> CamS3
          </span>
          <Tag on={s.camera}>{t(s.camera ? 'ready' : 'disconnected')}</Tag>
        </div>
        <div>
          <span>
            <Gauge />
            {t('motors')}
          </span>
          <Tag on={!!(s.left || s.right)}>
            {t(!motors ? 'disabled' : s.left || s.right ? 'moving' : 'idle')}
          </Tag>
        </div>
        <div>
          <span>
            <ScanLine />
            {t('aiService')}
          </span>
          <Tag on={s.ai || !!s.vision}>{t(s.ai || s.vision ? 'online' : 'disabled')}</Tag>
        </div>
      </div>
    </section>
  )
}
function Spark({ values, min, max }: { values: number[]; min: number; max: number }) {
  const data = values.slice(-40)
  if (data.length < 2) return null
  const points = data
    .map((val, i) =>
      [
        (i * 117) / Math.max(data.length - 1, 1),
        38 - 34 * Math.max(0, Math.min(1, (val - min) / (max - min))),
      ].join(','),
    )
    .join(' ')
  return (
    <svg className="spark" viewBox="0 0 118 42" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={'shade' + min} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".26" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon fill={'url(#shade' + min + ')'} points={[0 + ',42', points, '117,42'].join(' ')} />
      <polyline
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        fill="none"
        points={points}
      />
    </svg>
  )
}
export function Metrics({ s }: { s: State }) {
  const history = useLive((x) => x.history)
  const view = sensorView(s)
  const real = view.source !== 'simulation'
  const source = sampleSource(s)
  // The runtime estimate models the simulated load, so it is hidden for a real battery.
  const minutes = s.runtime
  return (
    <div className="metrics">
      <Link
        to="/power"
        className={
          'panel metric ' + (view.battery !== null && view.battery <= s.low ? 'amber' : 'green')
        }
      >
        <h3>
          <BatteryMedium />
          {t('battery')}
        </h3>
        <strong>
          {view.battery ?? '—'}
          <small>%</small>
        </strong>
        <div className="meter">
          {Array.from({ length: 24 }, (_, i) => (
            <i key={i} className={i < (view.battery ?? 0) * 0.24 ? 'filled' : ''} />
          ))}
        </div>
        {real ? (
          <p>
            <SourceTag s={s} />
          </p>
        ) : (
          <p title={t('runtime')}>
            {minutes === null
              ? '—'
              : '≈ ' +
                Math.floor(minutes / 60) +
                ' ' +
                t('hours') +
                ' ' +
                (minutes % 60) +
                ' ' +
                t('minutes')}
          </p>
        )}
      </Link>
      <Link to="/pilot" className="panel metric sky">
        <h3>
          <Gauge />
          {t('speed')}
        </h3>
        <strong>
          {s.speed?.toFixed(2) ?? '—'} <small>m/s</small>
        </strong>
        <svg className="gauge" viewBox="0 0 100 64">
          {Array.from({ length: 29 }, (_, i) => (
            <path
              key={i}
              d="M50 4v9"
              strokeWidth="2.8"
              stroke={i <= Math.round(((s.speed ?? 0) / 0.6) * 28) ? 'currentColor' : '#35404e'}
              transform={'rotate(' + (i * 7.5 - 105) + ' 50 51)'}
            />
          ))}
          <path
            fill="currentColor"
            d="M46 51l4-34 4 34z"
            transform={'rotate(' + (((s.speed ?? 0) / 0.6) * 210 - 105) + ' 50 51)'}
          />
          <circle cx="50" cy="51" r="5" fill="currentColor" />
        </svg>
        <p>{t(s.speed === null ? 'unavailable' : s.left || s.right ? 'moving' : 'idle')}</p>
      </Link>
      <Link to="/sensors" className="panel metric cyan">
        <h3>
          <Radio />
          {t('distance')}
        </h3>
        <strong>
          {view.outOfRange ? t('outOfRange') : (view.distance ?? '—')}{' '}
          {!view.outOfRange && <small>cm</small>}
        </strong>
        <Spark
          values={history.flatMap((p) => (p.source === source && p.distance) || [])}
          min={(view.distance ?? 0) - 4}
          max={(view.distance ?? 0) + 4}
        />
        <p>{real ? <SourceTag s={s} /> : t('range')}</p>
      </Link>
      <Link to="/diagnostics" className="panel metric violet">
        <h3>
          <Activity />
          {t('latency')}
        </h3>
        <strong>
          {view.latency ?? '—'} <small>ms</small>
        </strong>
        <Spark
          values={history.flatMap((p) => p.latency ?? [])}
          min={(view.latency ?? s.delay) - 10}
          max={(view.latency ?? s.delay) + 10}
        />
        <p>
          <Wifi size={14} />
          {view.signal ?? '—'} dBm
        </p>
      </Link>
    </div>
  )
}
export function ActivityLog({ events }: { events: Event[] }) {
  return (
    <div className="eventList">
      {events.map((e) => {
        const Icon =
          (
            {
              connected: CircuitBoard,
              camConnected: Camera,
              started: Power,
              mode: Zap,
              acquired: Gamepad2,
              padConnected: Gamepad2,
              padDisconnected: Gamepad2,
              recordStart: Video,
              lighting: LightbulbOff,
              emergency: ShieldCheck,
              blocked: Focus,
              login: ShieldCheck,
            } as Record<string, typeof Activity>
          )[e.event] || Activity
        return (
          <div className={'entry ' + e.level} key={e.id}>
            <span>
              <Icon size={16} />
            </span>
            <div>
              {t(e.event)}
              {e.detail && <small>{e.event === 'mode' ? t(e.detail) : e.detail}</small>}
            </div>
            <time>{timeOf(e.time)}</time>
          </div>
        )
      })}
    </div>
  )
}
// Plots only rows from the current sensor source so the two never share a line.
export function Telemetry() {
  const history = useLive((x) => x.history)
  const source = useLive((x) => sampleSource(x.state))
  return (
    <Suspense fallback={<div className="panel" />}>
      <Plot samples={history.filter((row) => row.source === source)} />
    </Suspense>
  )
}
export function Overview({ s }: { s: State }) {
  return (
    <>
      <div className="dashboard hero">
        <Feed s={s} />
        <Health s={s} />
      </div>
      <Metrics s={s} />
      <div className="dashboard lower">
        <Telemetry />
        <section className="panel">
          <div className="panelHead">
            <h2>
              <Clock3 />
              {t('activity')}
            </h2>
            <Link className="textlink" to="/events">
              {t('all')}
              <MoveRight size={15} />
            </Link>
          </div>
          <ActivityLog events={s.events.slice(0, 4)} />
        </section>
      </div>
    </>
  )
}
