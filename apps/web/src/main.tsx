import { useEffect, useState, lazy, Suspense, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, NavLink, Link, useLocation } from 'react-router-dom'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import {
  Activity,
  LayoutGrid,
  MapPinned,
  Gamepad2,
  UserRound,
  Video,
  Sparkles,
  Workflow,
  Radio,
  Lightbulb,
  Cpu,
  Zap,
  Settings,
  PanelLeft,
  ChevronDown,
  BatteryCharging,
  BatteryFull,
  Bell,
  OctagonX,
  Menu,
  Bot,
  LogOut,
  ChevronRight,
  Languages,
  LoaderCircle,
  AlertTriangle,
  ChevronUp,
  History,
} from 'lucide-react'
import { Button } from '@robos/ui'
import { sensorView, type State, type User } from '@robos/protocol'
import { request, get, type Endpoints } from '@robos/sdk'
import { useTranslation } from 'react-i18next'
import { suspended } from '@robos/shared'
import i18n, { t } from './i18n'
import { client, useLive, connect, emergency, attempt, warn, usable } from './store'
import { ModeSelect, Overview, Tag, ActivityLog, chargeText } from './Dashboard'
import { DriveDock, EndDriving, StartDriving } from './DriveControls'
import { useDriver } from './driver'
import Pilot from './Pilot'
import { PadBadge, PadDetails, PadToast } from './GamepadStatus'
import { usePad, watchPads } from './gamepad'
import { Toasts } from './Toast'
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import './style.css'
const Pages = lazy(() => import('./Pages'))
// Pages by what they are for: using the robot, setting it up, and the system around it.
const groups = [
  {
    name: 'workspace',
    sections: {
      overview: LayoutGrid,
      pilot: Gamepad2,
      camera: Video,
      map: MapPinned,
      automations: Workflow,
      assistant: Sparkles,
    },
  },
  {
    name: 'robot',
    sections: { hardware: Bot, sensors: Radio, telemetry: History, outputs: Lightbulb, power: Zap },
  },
  {
    name: 'system',
    sections: { devices: Cpu, diagnostics: Activity, settings: Settings },
  },
]
const adminOnly = ['devices']
function Logo() {
  return (
    <span className="logo">
      <img src="/mark.svg" alt="" />
      <span>
        Rob<b>OS</b>
        <small>Rasta{__RELEASE__ && ' v' + __RELEASE__}</small>
      </span>
    </span>
  )
}
function Language() {
  return (
    <Button
      variant="ghost"
      aria-label={t('locale')}
      onClick={() => void i18n.changeLanguage(i18n.language === 'en' ? 'tr' : 'en')}
    >
      <Languages size={17} />
      {i18n.language === 'en' ? 'Türkçe' : 'English'}
    </Button>
  )
}
function Auth({ data }: { data: Endpoints['/auth/status'] }) {
  const [busy, set] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    set(true)
    try {
      await request(
        '/auth/' + (data.setup ? 'register' : 'login'),
        Object.fromEntries(new FormData(e.currentTarget)),
      )
      await client.invalidateQueries({ queryKey: ['auth'] })
    } catch (e) {
      warn(e)
    } finally {
      set(false)
    }
  }
  return (
    <div className="auth">
      <div className="authCard panel">
        <div className="flex items-center justify-between">
          <Logo />
          <Language />
        </div>
        <div className="rover">
          <img src="/rover.png" alt="mBot2" />
        </div>
        <h1>{t(data.setup ? 'first' : 'welcome')}</h1>
        <form onSubmit={submit}>
          <label>
            {t('name')}
            <input required minLength={2} maxLength={32} name="name" autoComplete="username" />
          </label>
          <label>
            {t('password')}
            <input
              required
              type="password"
              minLength={12}
              maxLength={128}
              placeholder={t('passwordHint')}
              name="password"
              autoComplete={data.setup ? 'new-password' : 'current-password'}
            />
          </label>
          {data.setup && data.keyRequired && (
            <label>
              {t('setupKey')}
              <input required name="key" type="password" />
            </label>
          )}
          <Button variant="primary" disabled={busy}>
            {busy ? <LoaderCircle className="animate-spin" /> : t(data.setup ? 'create' : 'login')}
            <ChevronRight size={16} />
          </Button>
        </form>
      </div>
    </div>
  )
}
function Sidebar({ user, toggle, close }: { user: User; toggle: () => void; close: () => void }) {
  const [opened, set] = useState(false)
  return (
    <aside>
      <div className="brand">
        <Link to="/" onClick={close}>
          <Logo />
        </Link>
        <button className="menuIcon" title={t('menu')} aria-label={t('menu')} onClick={toggle}>
          <PanelLeft size={18} />
        </button>
      </div>
      <nav>
        {groups.map((g) => (
          <div className="navgroup" key={g.name}>
            <h4>{t(g.name)}</h4>
            {Object.entries(g.sections)
              .filter(([key]) => user.role === 'admin' || !adminOnly.includes(key))
              .map(([key, Icon]) => (
                <NavLink
                  onClick={close}
                  key={key}
                  title={t(key)}
                  to={key === 'overview' ? '/' : '/' + key}
                >
                  <Icon />
                  <span>{t(key)}</span>
                </NavLink>
              ))}
          </div>
        ))}
      </nav>
      <div className="account">
        {opened && (
          <div className="popover">
            <Language />
            <Button
              variant="ghost"
              onClick={() => void attempt(request('/auth/logout', {}).then(() => location.reload()))}
            >
              <LogOut size={17} />
              {t('logout')}
            </Button>
          </div>
        )}
        <button aria-expanded={opened} onClick={() => set(!opened)}>
          <b>{user.name.slice(0, 2).toUpperCase()}</b>
          <span>
            {user.name}
            <small>{t(user.role)}</small>
          </span>
          <ChevronUp size={16} />
        </button>
      </div>
    </aside>
  )
}
function Top({ s, user, toggle }: { s: State; user: User; toggle: () => void }) {
  const [popup, set] = useState('')
  const padEvents = usePad((p) => p.events)
  const padUnread = usePad((p) => p.unread)
  const [read, mark] = useState(+(localStorage.lastSeen || 0))
  const location = useLocation()
  const battery = sensorView(s)
  useEffect(() => {
    set('')
  }, [location])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') set('')
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [])
  return (
    <header>
      <button onClick={toggle} className="mobile" aria-label={t('menu')}>
        <Menu />
      </button>
      {popup && <div className="backdrop" onClick={() => set('')} />}
      <div className="robotSelect">
        <button onClick={() => set('robot')} aria-expanded={popup === 'robot'}>
          <Bot size={19} />
          mBot2-01
          <ChevronDown size={15} />
        </button>
        {popup === 'robot' && (
          <div className="popover">
            <strong>mBot2-01</strong>
            <span>
              {t('owner')} · {s.owner || t('free')}
            </span>
            <span>
              {t(s.mode)} · {t(s.camera ? 'camConnected' : s.power.rest ? 'camRest' : 'camOffline')}
            </span>
            <Link to="/hardware">
              <Bot size={15} />
              {t('hardware')}
            </Link>
          </div>
        )}
      </div>
      <div className="connection">
        <Tag on={usable(s)}>{t(usable(s) ? 'online' : 'disconnected')}</Tag>
      </div>
      <PadBadge open={popup === 'pad'} toggle={() => set(popup === 'pad' ? '' : 'pad')} />
      {popup === 'pad' && (
        <section className="popover padPopover" aria-label={t('padDrawing')}>
          <PadDetails close={() => set('')} />
        </section>
      )}
      <div className="indicators">
        {s.benchRecording && user.role === 'admin' && (
          <Link className="benchRec" to="/devices">
            ● REC · Bench
          </Link>
        )}
        {s.recording && (
          <Link to="/camera" className="rec">
            ● REC
          </Link>
        )}
        {s.owner && (
          <span title={t('owner')}>
            <UserRound />
            {s.owner}
          </span>
        )}
        <span title={t('latency')}>
          <Activity />
          {battery.latency ?? '—'} ms
        </span>
        <span
          title={
            t('battery') +
            ' · ' +
            (!battery.source ? t('unpaired') : battery.source === 'mbot2' ? 'mBot2' : 'CyberPi') +
            (s.charge ? ' · ' + t(chargeText[s.charge]) : '')
          }
        >
          {s.charge === 'charging' || s.charge === 'full' ? (
            <BatteryCharging className="green" />
          ) : (
            <BatteryFull
              className={battery.battery !== null && battery.battery <= s.low ? 'amber' : 'green'}
            />
          )}
          {battery.battery ?? '—'}%
        </span>
      </div>
      <button
        className="bell"
        aria-label={t('notifications')}
        onClick={() => {
          set('alerts')
          usePad.setState({ unread: false })
          mark(s.time)
          localStorage.lastSeen = String(s.time)
        }}
      >
        <Bell size={19} />
        {(padUnread || s.events.some((e) => e.time > read)) && <i />}
      </button>
      {popup === 'alerts' && (
        <div className="popover notices">
          <h2>{t('notifications')}</h2>
          <ActivityLog events={[...padEvents, ...s.events].sort((a, b) => b.time - a.time)} />
          <Link to="/diagnostics">
            {t('all')}
            <ChevronRight size={15} />
          </Link>
        </div>
      )}
      {user.role !== 'viewer' && (
        <Button aria-label={t('stopAll')} className="estop" variant="danger" onClick={emergency}>
          <OctagonX size={18} />
          <span>{t('stopAll')}</span>
        </Button>
      )}
    </header>
  )
}
function Shell({ user }: { user: User }) {
  const [collapsed, set] = useState(localStorage.compact === 'true'),
    [drawer, show] = useState(false)
  useEffect(() => connect(user), [user])
  const s = useLive((x) => x.state)
  const page = useLocation().pathname.slice(1) || 'overview'
  function toggle() {
    if (innerWidth <= 920) show(!drawer)
    else {
      localStorage.compact = String(!collapsed)
      set(!collapsed)
    }
  }
  useEffect(() => {
    window.scrollTo(0, 0)
    show(false)
  }, [page])
  // Beside the pages, so the driver keeps control and moving while the page changes.
  useDriver(s)
  if (!s) return <Loading />
  // A battery the robot has not read yet is unknown, not empty.
  const charge = sensorView(s).battery
  const low = charge !== null && charge <= s.low && s.charge !== 'charging'
  const docked = !!s.lease && page !== 'pilot'
  return (
    <div
      className={
        'shell' + (collapsed ? ' compact' : '') + (drawer ? ' drawer' : '') + (docked ? ' docked' : '')
      }
    >
      {drawer && <div className="shade" onClick={() => show(false)} />}
      <Sidebar user={user} toggle={toggle} close={() => show(false)} />
      <main>
        <Top s={s} user={user} toggle={toggle} />
        <article>
          {s.emergency ? (
            <div className="banner alert">
              <OctagonX />
              {t('emergency')}
              {user.role === 'admin' && (
                <Button onClick={() => void attempt(request('/control/reset', {}))}>
                  {t('resume')}
                </Button>
              )}
            </div>
          ) : !s.robot.paired ? (
            !['devices', 'hardware'].includes(page) && (
              <div className="banner">
                <AlertTriangle size={18} />
                {t('noRobot')}
                {user.role === 'admin' && (
                  <Link className="textlink" to="/hardware">
                    {t('hardware')}
                  </Link>
                )}
              </div>
            )
          ) : (
            page !== 'devices' &&
            (!usable(s) || low || suspended(s.mode) || s.obstacle) && (
              <div className="banner">
                <AlertTriangle size={18} />
                {t(
                  !s.online
                    ? 'offline'
                    : s.stale
                      ? 'stale'
                      : charge !== null && charge <= 5
                        ? 'critical'
                        : low
                          ? 'low'
                          : s.obstacle
                            ? 'blocked'
                            : s.power.rest
                              ? 'restBanner'
                              : 'quiet',
                )}
              </div>
            )
          )}
          <div className="title">
            <h1>{t(page)}</h1>
            <div>
              {page === 'devices' && <span className="origin">Bench-01 · {t('readOnly')}</span>}
              {['overview', 'pilot', 'camera', 'outputs'].includes(page) && <ModeSelect s={s} />}
              {!s.lease ? <StartDriving s={s} /> : page === 'pilot' && <EndDriving />}
            </div>
          </div>
          {page === 'overview' ? (
            <Overview s={s} />
          ) : page === 'pilot' ? (
            <Pilot s={s} />
          ) : (
            <Suspense fallback={<LoaderCircle className="animate-spin" />}>
              <Pages page={page} s={s} user={user} />
            </Suspense>
          )}
        </article>
      </main>
      {docked && <DriveDock s={s} />}
    </div>
  )
}
function Loading() {
  return (
    <div className="loading">
      <Logo />
      <LoaderCircle className="animate-spin" />
      {t('reconnecting')}
    </div>
  )
}
function App() {
  useTranslation()
  useEffect(watchPads, [])
  const { data, isError } = useQuery({
    queryKey: ['auth'],
    queryFn: () => get('/auth/status'),
    staleTime: Infinity,
    refetchInterval: (query) => (query.state.error ? 2000 : false),
  })
  return (
    <>
      <PadToast />
      <Toasts failed={isError} />
      {!data ? <Loading /> : data.user ? <Shell user={data.user} /> : <Auth data={data} />}
    </>
  )
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
)
