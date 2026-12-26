import { useEffect, useState, type PointerEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Gamepad2,
  Maximize2,
  Power,
  Sparkles,
  Square,
} from 'lucide-react'
import { Button } from '@robos/ui'
import { permissionMinutes, type State } from '@robos/protocol'
import { halt, steer, touch, updateProfile, useDrive, type Axes } from './driver'
import { Range } from './Range'
import { VoiceToggles } from './VoiceCard'
import { t } from './i18n'
import { link, useLive } from './store'

const directions: Record<string, Axes> = {
  forward: [1, 0],
  reverse: [-1, 0],
  left: [0, -1],
  right: [0, 1],
}

// Takes control on the current page. Every page can drive.
export function StartDriving({ s }: { s: State }) {
  const viewer = useLive((x) => x.user.role === 'viewer')
  if (viewer) return null
  return (
    <Button
      variant="primary"
      disabled={!s.ready || !s.capabilities.includes('drive') || !!s.owner}
      title={s.owner ? t('owner') + ' · ' + s.owner : s.ready ? undefined : t('notReady')}
      onClick={() => link.send('acquire')}
    >
      <Gamepad2 size={19} />
      {t('startDriving')}
    </Button>
  )
}
export function EndDriving() {
  return (
    <Button onClick={() => link.send('release')}>
      <Power size={17} />
      {t('endDriving')}
    </Button>
  )
}

export function DrivePad({ s }: { s: State }) {
  const { stick, selected, pos } = useDrive()
  const lease = s.lease
  // A page change can remove the button under a finger, and no release event follows.
  useEffect(
    () => () => {
      if (touch.pointer !== null) halt()
    },
    [],
  )
  function press(e: PointerEvent<HTMLButtonElement>, name?: string) {
    if (!lease || (touch.pointer !== null && touch.pointer !== e.pointerId)) return
    if (e.type === 'pointerdown') {
      touch.pointer = e.pointerId
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    if (touch.pointer !== e.pointerId) return
    if (name) {
      useDrive.setState({ selected: name })
      steer(directions[name])
      return
    }
    const rect = e.currentTarget.getBoundingClientRect(),
      radius = rect.width / 2
    const x = (e.clientX - rect.left - radius) / radius,
      y = (e.clientY - rect.top - radius) / radius
    const len = Math.max(1, Math.hypot(x, y))
    useDrive.setState({ pos: [x / len, y / len] })
    steer([-y / len, x / len])
  }
  function up() {
    if (touch.pointer !== null) halt()
  }
  const handlers = {
    onPointerUp: up,
    onPointerCancel: up,
    onLostPointerCapture: up,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    disabled: !lease,
  }
  return (
    <div className="drivePad">
      <div className="tabs">
        {[false, true].map((v) => (
          <button
            key={String(v)}
            aria-pressed={stick === v}
            onClick={() => {
              halt()
              useDrive.setState({ stick: v })
            }}
          >
            {t(v ? 'stick' : 'keys')}
          </button>
        ))}
      </div>
      {stick ? (
        <button
          {...handlers}
          className="stick"
          aria-label={t('stick')}
          onPointerDown={(e) => press(e)}
          onPointerMove={(e) => press(e)}
        >
          <span style={{ left: 50 + pos[0] * 30 + '%', top: 50 + pos[1] * 30 + '%' }} />
        </button>
      ) : (
        <div className="dpad">
          {[ArrowUp, ArrowLeft, Square, ArrowRight, ArrowDown].map((Icon, i) => {
            const name = ['forward', 'left', 'stop', 'right', 'reverse'][i]
            return (
              <button
                key={name}
                {...handlers}
                aria-label={t(name)}
                aria-pressed={name === selected}
                onPointerDown={(e) => (i === 2 ? halt() : press(e, name))}
                onClick={i === 2 ? halt : undefined}
              >
                <Icon />
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function SpeedControls() {
  const profile = useDrive((d) => d.profile)
  return (
    <>
      <Range
        label={t('speed')}
        min={5}
        value={profile.speed}
        update={(speed) => updateProfile({ speed })}
      />
      <label className="check">
        <input
          type="checkbox"
          checked={profile.precision}
          onChange={(e) => updateProfile({ precision: e.target.checked })}
        />
        {t('precision')}
      </label>
    </>
  )
}

// Lets the assistant drive for a few minutes, and shows how long it still may. Touching any drive
// control ends it, so the button to end it only stops the wheels.
export function Delegate({ s }: { s: State }) {
  const until = s.autopilot?.until
  const mapping = useLocation().pathname === '/map'
  const [now, set] = useState(Date.now)
  useEffect(() => {
    if (!until) return
    set(Date.now())
    const timer = setInterval(() => set(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [until])
  // The map lets the robot roam by itself under the same permission, also without an assistant.
  if (!s.lease || (!s.assistant && !until && !mapping)) return null
  if (until) {
    // The server's clock ends the permission; the browser's may differ from it.
    const left = Math.max(0, Math.round((until - now) / 1000))
    return (
      <div className="delegate on" role="status">
        <Sparkles size={17} />
        <span>
          {t(
            s.autopilot!.task
              ? 'aiTask_' + s.autopilot!.task
              : s.autopilot!.moving
                ? 'aiDriving'
                : 'aiMayDrive',
          )}
          <b className="mono">
            {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
          </b>
        </span>
        <Button onClick={halt}>{t('aiDriveEnd')}</Button>
      </div>
    )
  }
  return (
    <div className="delegate" role="group" aria-label={t('aiDrive')} title={t('aiDriveHelp')}>
      <Sparkles size={17} />
      <span>{t('aiDrive')}</span>
      {permissionMinutes.map((minutes) => (
        <Button key={minutes} onClick={() => link.send('delegate', { minutes })}>
          {minutes} {t('minutes')}
        </Button>
      ))}
    </div>
  )
}

// The power of one wheel's motor.
export const wheel = (s: State, side: 'left' | 'right') => {
  const value = s[side]
  if (value === null) return '—'
  return Math.round(value * 100) + '%'
}

// The controls that stay with the driver on every page but Pilot, which has its own.
export function DriveDock({ s }: { s: State }) {
  const [open, set] = useState(localStorage.dock !== 'folded')
  function toggle() {
    localStorage.dock = open ? 'folded' : 'open'
    set(!open)
  }
  return (
    <section className="panel driveDock" aria-label={t('controls')}>
      <div className="dockHead">
        <span className="origin live">
          <Gamepad2 />
          mBot2
        </span>
        <EndDriving />
        <button
          className="dockFold"
          aria-expanded={open}
          aria-label={t('driveDock')}
          title={t('driveDock')}
          onClick={toggle}
        >
          {open ? <ChevronDown size={19} /> : <ChevronUp size={19} />}
        </button>
      </div>
      <dl className="dockValues">
        {(['left', 'right'] as const).map((side) => (
          <div key={side}>
            <dt>{t(side)}</dt>
            <dd data-testid={side}>{wheel(s, side)}</dd>
          </div>
        ))}
        <div>
          <dt>{t('distance')}</dt>
          <dd className={s.distance !== null && s.distance <= s.threshold ? 'amber' : ''}>
            {s.distance ?? '—'} cm
          </dd>
        </div>
      </dl>
      <VoiceToggles />
      <Delegate s={s} />
      {open && (
        <div className="dockBody">
          <DrivePad s={s} />
          <div className="form">
            <SpeedControls />
            <Link className="textlink" to="/pilot">
              <Maximize2 size={15} />
              {t('fullPilot')}
            </Link>
          </div>
        </div>
      )}
    </section>
  )
}
