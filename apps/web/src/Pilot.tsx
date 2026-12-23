import { useState, useEffect, useRef, lazy, Suspense, type PointerEvent } from 'react'
import { ArrowUp, ArrowLeft, ArrowRight, ArrowDown, Square, Gamepad2, ScanLine } from 'lucide-react'
import { wheels } from '@robos/shared'
import type { State } from '@robos/protocol'
import { Feed } from './Dashboard'
import { Range } from './Range'
import { TargetSwitch } from './RobotLink'
import { samplePad, usePad } from './gamepad'
import { vibrate } from './haptics'
import { t } from './i18n'
import { link, useLive } from './store'

type Axes = [number, number]
const directions: Record<string, Axes> = {
  forward: [1, 0],
  reverse: [-1, 0],
  left: [0, -1],
  right: [0, 1],
}
const keys: Record<string, string> = {
  w: 'forward',
  arrowup: 'forward',
  s: 'reverse',
  arrowdown: 'reverse',
  a: 'left',
  arrowleft: 'left',
  d: 'right',
  arrowright: 'right',
}
const defaults = { speed: 50, precision: false, dead: 15, sensitivity: 85, invert: false, vibrate: true }
const load = (): typeof defaults => {
  const saved = JSON.parse(localStorage.pad || '{}')
  // The drive button of earlier versions is no longer used.
  delete saved.button
  return { ...defaults, ...saved }
}
// Trigger travel below this counts as released, so a resting trigger never drives.
const triggerDead = 0.04
// The share of the stick's turn that still turns the robot on the spot without throttle.
const pivot = 0.5
const GamepadCard = lazy(() => import('./GamepadCard'))
export function Lines({ s }: { s: State }) {
  return (
    <div className="lineSensor">
      <ScanLine size={17} />
      {t('line')}
      <span>{s.line ? s.line.map((v, i) => <i key={i} className={v ? 'lit' : ''} />) : '—'}</span>
    </div>
  )
}
export default function Pilot({ s }: { s: State }) {
  const [profile, set] = useState(load),
    [stick, toggle] = useState(false),
    [selected, select] = useState(''),
    [pos, move] = useState<Axes>([0, 0])
  const [armed, arm] = useState(false)
  const config = useRef(profile),
    pointer = useRef<number | null>(null)
  const actions = useRef<{ drive: (v: Axes) => void; stop: () => void }>({
    drive: () => {},
    stop: () => {},
  })
  const lease = s.lease
  // A new impact vibrates the driver's controller. One seen before this page opened does not.
  const impact = s.impact
  const felt = useRef(impact?.id ?? 0)
  useEffect(() => {
    if (!impact || impact.id === felt.current) return
    felt.current = impact.id
    if (lease && config.current.vibrate) vibrate(samplePad(), impact)
  }, [impact, lease])
  function update(change: Partial<typeof profile>) {
    const next = { ...profile, ...change }
    set(next)
    config.current = next
    localStorage.pad = JSON.stringify(next)
  }
  useEffect(() => {
    const held = new Set<string>()
    let vector: Axes = [0, 0],
      source = '',
      neutral = false,
      last = 0
    function stop() {
      vector = [0, 0]
      source = ''
      neutral = false
      arm(false)
      pointer.current = null
      held.clear()
      select('')
      move([0, 0])
      if (lease) link.send('stop')
    }
    function release() {
      stop()
      if (lease) link.send('release')
    }
    function send() {
      if (!lease || !source || document.hidden) return
      const p = config.current
      const { left, right } = wheels(...vector, (p.speed / 100) * (p.precision ? 0.25 : 1))
      link.send('drive', { left, right, lease })
      last = performance.now()
    }
    function drive(v: Axes, from: string) {
      if (!lease || document.hidden || (source && source !== from)) return
      const immediate = !source
      source = from
      vector = v
      if (immediate) send()
    }
    actions.current = { drive: (v) => drive(v, 'touch'), stop }
    function key(e: KeyboardEvent) {
      if (!lease || e.repeat) return
      if (e.type === 'keyup' && keys[e.key.toLowerCase()] && source === 'keyboard') {
        stop()
        return
      }
      if (
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      )
        return
      const dir = keys[e.key.toLowerCase()]
      if (e.key === 'Escape' || e.code === 'Space') {
        e.preventDefault()
        stop()
        return
      }
      if (!dir || (source && source !== 'keyboard')) return
      e.preventDefault()
      if (e.type === 'keyup') {
        stop()
        return
      }
      held.add(dir)
      select(dir)
      drive(
        [
          Number(held.has('forward')) - Number(held.has('reverse')),
          Number(held.has('right')) - Number(held.has('left')),
        ],
        'keyboard',
      )
    }
    // R2 drives forward and L2 backward, as far as they are pressed, up to the speed
    // setting. The left stick steers: the further it leans, the tighter the turn, at the
    // same arc whatever the speed. Without throttle it turns the robot on the spot.
    const poll = setInterval(() => {
      const gamepad = samplePad()
      if (gamepad && lease) {
        const p = config.current
        const axis = (n: number) =>
          (((Math.sign(n) * Math.max(0, Math.abs(n) - p.dead / 100)) / (1 - p.dead / 100)) *
            p.sensitivity) /
          100
        const trigger = (i: number) =>
          Math.max(0, ((gamepad.buttons[i]?.value || 0) - triggerDead) / (1 - triggerDead))
        const forward = trigger(7),
          back = trigger(6)
        const throttle = forward - back,
          steer = axis(gamepad.axes[0] || 0) * (p.invert ? -1 : 1)
        // Input held from before control, a reconnect or a stop must be let go first.
        // Letting go stops the wheels and leaves the controller ready at once. Both
        // triggers pressed together brake.
        if (!forward && !back && !steer) {
          if (source === 'pad') stop()
          neutral = true
          arm(true)
        } else if (neutral && (!source || source === 'pad')) {
          const speed = Math.abs(throttle)
          vector = [throttle, steer * (speed + pivot * (1 - speed))]
          source = 'pad'
        }
      }
      if (performance.now() - last >= 60) send()
    }, 32)
    function hide() {
      if (document.hidden) release()
    }
    // Invalidate held input synchronously, including same-model replacements.
    const unwatch = usePad.subscribe((next, previous) => {
      if (next.device === previous.device) return
      if (previous.device) stop()
      neutral = false
      arm(false)
    })
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', key)
    // Keys released in another window never reach this one, so losing focus stops the
    // wheels. Control stays until the tab is hidden or left.
    window.addEventListener('blur', stop)
    window.addEventListener('pagehide', release)
    document.addEventListener('visibilitychange', hide)
    return () => {
      clearInterval(poll)
      if (lease && useLive.getState().state?.lease === lease) release()
      else {
        pointer.current = null
        select('')
        move([0, 0])
        arm(false)
      }
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', key)
      unwatch()
      window.removeEventListener('blur', stop)
      window.removeEventListener('pagehide', release)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [lease])
  function press(e: PointerEvent<HTMLButtonElement>, name?: string) {
    if (!lease || (pointer.current !== null && pointer.current !== e.pointerId)) return
    if (e.type === 'pointerdown') {
      pointer.current = e.pointerId
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    if (pointer.current !== e.pointerId) return
    if (name) {
      select(name)
      actions.current.drive(directions[name])
      return
    }
    const rect = e.currentTarget.getBoundingClientRect(),
      radius = rect.width / 2
    const x = (e.clientX - rect.left - radius) / radius,
      y = (e.clientY - rect.top - radius) / radius
    const len = Math.max(1, Math.hypot(x, y))
    move([x / len, y / len])
    actions.current.drive([-y / len, x / len])
  }
  function up() {
    if (pointer.current !== null) actions.current.stop()
  }
  const handlers = {
    onPointerUp: up,
    onPointerCancel: up,
    onLostPointerCapture: up,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    disabled: !lease,
  }
  return (
    <>
      <div className="dashboard drive">
        <div>
          <Feed s={s} pilot />
          <p className="help">{t('testFeed')}</p>
          <div className="panel rows">
            <Lines s={s} />
            {(['left', 'right'] as const).map((k) => (
              <div key={k}>
                {t(k)}
                <b className="mono" data-testid={k}>
                  {s[k] === null
                    ? '—'
                    : s.simulated
                      ? s[k].toFixed(2) + ' m/s'
                      : Math.round(s[k] * 100) + '%'}
                </b>
              </div>
            ))}
          </div>
        </div>
        <section className="panel form">
          <h2>
            <Gamepad2 />
            {t('controls')}
          </h2>
          <div className="flex justify-between">
            <span>{t('owner')}</span>
            <b className="green">{lease ? t('you') : s.owner || t('free')}</b>
          </div>
          <TargetSwitch s={s} />
          <div className="tabs">
            {[false, true].map((v) => (
              <button
                key={String(v)}
                aria-pressed={stick === v}
                onClick={() => {
                  actions.current.stop()
                  toggle(v)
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
              <span style={{ transform: 'translate(' + pos[0] * 55 + 'px,' + pos[1] * 55 + 'px)' }} />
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
                    onPointerDown={(e) => (i === 2 ? actions.current.stop() : press(e, name))}
                    onClick={i === 2 ? actions.current.stop : undefined}
                  >
                    <Icon />
                  </button>
                )
              })}
            </div>
          )}
          <p>{t('keyboard')}</p>
          <Range
            label={t('speed')}
            min={5}
            value={profile.speed}
            update={(speed) => update({ speed })}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={profile.precision}
              onChange={(e) => update({ precision: e.target.checked })}
            />
            {t('precision')}
          </label>
        </section>
      </div>
      <Suspense fallback={<p>{t('loading')}</p>}>
        <GamepadCard profile={profile} update={update} lease={!!lease} armed={armed} />
      </Suspense>
    </>
  )
}
