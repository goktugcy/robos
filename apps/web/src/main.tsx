import { useEffect, useState, lazy, Suspense, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, NavLink, Link, useLocation } from 'react-router-dom'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import {
  Activity,
  LayoutGrid,
  Gamepad2,
  UserRound,
  Video,
  Clapperboard,
  Sparkles,
  Workflow,
  Radio,
  Lightbulb,
  Volume2,
  Monitor,
  Cpu,
  Zap,
  Settings,
  PanelLeft,
  ChevronDown,
  BatteryFull,
  Wifi,
  Bell,
  OctagonX,
  Menu,
  Box,
  Bot,
  LogOut,
  ChevronRight,
  Languages,
  LoaderCircle,
  AlertTriangle,
  SlidersHorizontal,
  ChevronUp,
} from 'lucide-react'
import { Button } from '@robos/ui'
import { sensorView, type State, type User } from '@robos/protocol'
import { request, get, type Endpoints } from '@robos/sdk'
import { useTranslation } from 'react-i18next'
import { suspended } from '@robos/shared'
import i18n, { t } from './i18n'
import { client, useLive, connect, emergency, attempt, warn, usable, link } from './store'
import { ModeSelect, Overview, PilotButton, Tag, ActivityLog } from './Dashboard'
import Pilot from './Pilot'
import { PadBadge, PadDetails, PadToast } from './GamepadStatus'
import { usePad, watchPads } from './gamepad'
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import './style.css'
const Pages = lazy(() => import('./Pages'))
const groups = [
  {
    name: 'workspace',
    sections: {
      overview: LayoutGrid,
      pilot: Gamepad2,
      camera: Video,
      recordings: Clapperboard,
      assistant: Sparkles,
      automations: Workflow,
    },
  },
  {
    name: 'robot',
    sections: {
      sensors: Radio,
      lighting: Lightbulb,
      audio: Volume2,
      display: Monitor,
      hardware: Cpu,
      power: Zap,
    },
  },
  { name: 'system', sections: { diagnostics: Activity, settings: Settings } },
]
function Logo() {
  return (
    <span className="logo">
      <img src="/mark.svg" alt="" />
      <span>
        Rob<b>OS</b>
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
  const bench = useLocation().pathname === '/devices'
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
            {Object.entries(g.sections).map(([key, Icon]) => (
              <NavLink
                onClick={close}
                key={key}
                title={t(key)}
                className={({ isActive }) =>
                  isActive || (bench && key === 'hardware') ? 'active' : undefined
                }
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
  if (location.pathname === '/devices' && user.role === 'admin')
    return (
      <header className="benchHeader">
        <button onClick={toggle} className="mobile" aria-label={t('menu')}>
          <Menu />
        </button>
        <span className="flex items-center gap-2 font-semibold">
          <Cpu size={18} />
          Bench-01
        </span>
        <span className="sim">{t('readOnly')}</span>
        {s.benchRecording && <span className="rec mono">● REC</span>}
        <Link to="/" aria-label={t('overview')} className="textlink ml-auto">
          <span>{t('overview')}</span> <LayoutGrid size={17} />
        </Link>
      </header>
    )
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
              {t(s.mode)} · {t(s.camera ? 'camConnected' : 'camOffline')}
            </span>
            {user.role === 'admin' && (
              <Link to="/devices">
                <Cpu size={15} />
                {t('devices')}
              </Link>
            )}
            <Link to="/hardware">
              <SlidersHorizontal size={15} />
              {t('simControls')}
            </Link>
          </div>
        )}
      </div>
      <div className="connection">
        <Tag on={usable(s)}>{t(usable(s) ? 'online' : 'disconnected')}</Tag>
      </div>
      <Link
        to="/hardware"
        className={'sim' + (s.target === 'mbot2' ? ' realTarget' : '')}
        title={t('driveTarget')}
      >
        {s.target === 'mbot2' ? <Bot /> : <Box />}
        {s.target === 'mbot2' ? 'mBot2' : t('simulation')}
      </Link>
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
          <Link to="/recordings" className="rec">
            ● REC
          </Link>
        )}
        {s.owner && (
          <span title={t('owner')}>
            <UserRound />
            {s.owner}
          </span>
        )}
        <span title={t('signal')}>
          <Wifi />
          {battery.signal ?? '—'} dBm
        </span>
        <span title={t('latency')}>
          <Activity />
          {battery.latency ?? '—'} ms
        </span>
        <span
          title={
            t('battery') +
            ' · ' +
            (battery.source === 'simulation'
              ? t('simulation')
              : battery.source === 'mbot2'
                ? 'mBot2'
                : 'CyberPi')
          }
        >
          <BatteryFull
            className={battery.battery !== null && battery.battery <= s.low ? 'amber' : 'green'}
          />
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
          <Link to="/events">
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
  // Control is held only on Pilot. React Router renders a new page in a transition, after
  // the address has already changed: a lease that arrives in between, as after
  // **Start pilot** on a slow device, belongs to Pilot and is kept.
  useEffect(() => {
    if (s?.lease && page !== 'pilot' && window.location.pathname !== '/pilot') link.send('release')
  }, [s?.lease, page])
  if (!s) return <Loading />
  // A battery the robot has not read yet is unknown, not empty.
  const charge = sensorView(s).battery
  const low = charge !== null && charge <= s.low
  return (
    <div className={'shell ' + (collapsed ? 'compact ' : '') + (drawer ? 'drawer' : '')}>
      {drawer && <div className="shade" onClick={() => show(false)} />}
      <Sidebar user={user} toggle={toggle} close={() => show(false)} />
      <main>
        <Top s={s} user={user} toggle={toggle} />
        <article>
          {page === 'devices' ? null : s.emergency ? (
            <div className="banner alert">
              <OctagonX />
              {t('emergency')}
              {user.role === 'admin' && (
                <Button onClick={() => void attempt(request('/control/reset', {}))}>
                  {t('resume')}
                </Button>
              )}
            </div>
          ) : (
            (!usable(s) || low || !s.camera || suspended(s.mode) || s.obstacle) && (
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
                          : !s.camera
                            ? 'camOffline'
                            : s.obstacle
                              ? 'blocked'
                              : 'quiet',
                )}
              </div>
            )
          )}
          <div className="title">
            <h1>{t(page)}</h1>
            <div>
              {page !== 'devices' && <ModeSelect s={s} />}
              {['overview', 'pilot', 'camera'].includes(page) && user.role !== 'viewer' && (
                <PilotButton s={s} pilot={page === 'pilot'} />
              )}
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
  const error = useLive((s) => s.error)
  return (
    <>
      <PadToast />
      {(error || isError) && (
        <div role="alert" className="toast">
          {t(error || 'failed')}
        </div>
      )}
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
