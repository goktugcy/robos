import { useState, useEffect, useRef, type PointerEvent } from 'react'
import {
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  ArrowDown,
  Square,
  Gamepad2,
  SlidersHorizontal,
  ScanLine,
} from 'lucide-react'
import { wheels } from '@robos/shared'
import type { State } from '@robos/protocol'
import { Button } from '@robos/ui'
import { Feed } from './Dashboard'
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
const defaults = { speed: 50, precision: false, dead: 15, sensitivity: 85, invert: false, button: 4 }
const load = (): typeof defaults => ({ ...defaults, ...JSON.parse(localStorage.pad || '{}') })
export function Range({
  label,
  value,
  update,
  min = 0,
  max = 100,
  unit = '%',
}: {
  label: string
  value: number
  update: (n: number) => void
  min?: number
  max?: number
  unit?: string
}) {
  return (
    <label className="range">
      {label}
      <b>
        {value}
        {unit}
      </b>
      <input type="range" min={min} max={max} value={value} onChange={(e) => update(+e.target.value)} />
    </label>
  )
}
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
    [pad, setPad] = useState(''),
    [stick, toggle] = useState(false),
    [selected, select] = useState(''),
    [pos, move] = useState<Axes>([0, 0])
  const [armed, arm] = useState(false),
    [axes, showAxes] = useState('')
  const config = useRef(profile),
    pointer = useRef<number | null>(null)
  const actions = useRef<{ drive: (v: Axes) => void; stop: () => void }>({
    drive: () => {},
    stop: () => {},
  })
  const lease = s.lease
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
      padId = '',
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
    const poll = setInterval(() => {
      const gamepad = Array.from(navigator.getGamepads?.() || []).find((p) => p?.connected)
      if (padId !== (gamepad?.id || '')) {
        if (padId) stop()
        neutral = false
        padId = gamepad?.id || ''
        setPad(padId)
      }
      if (gamepad && lease) {
        const p = config.current
        const axis = (n: number) =>
          (((Math.sign(n) * Math.max(0, Math.abs(n) - p.dead / 100)) / (1 - p.dead / 100)) *
            p.sensitivity) /
          100
        const x = axis(gamepad.axes[0] || 0) * (p.invert ? -1 : 1),
          y = axis(gamepad.axes[1] || 0)
        const pressed = gamepad.buttons[p.button]?.pressed
        if (!pressed) {
          neutral = true
          arm(true)
        }
        showAxes(
          'X ' +
            x.toFixed(2) +
            ' · Y ' +
            y.toFixed(2) +
            ' · R2 ' +
            (gamepad.buttons[7]?.value || 0).toFixed(2),
        )
        if (neutral && pressed && (x || y)) {
          const gain = 0.25 + 0.75 * (gamepad.buttons[7]?.value || 0)
          if (!source || source === 'pad') {
            vector = [-y * gain, x * gain]
            source = 'pad'
          }
        } else if (source === 'pad') stop()
      }
      if (performance.now() - last >= 60) send()
    }, 32)
    function hide() {
      if (document.hidden) release()
    }
    function disconnection() {
      // Consume this transition once. The next poll must not stop a fresh keyboard command.
      if (!padId) return
      padId = ''
      setPad('')
      stop()
    }
    window.addEventListener('gamepaddisconnected', disconnection)
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', key)
    window.addEventListener('blur', release)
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
      window.removeEventListener('gamepaddisconnected', disconnection)
      window.removeEventListener('blur', release)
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
                  {s[k]?.toFixed(2) ?? '—'} m/s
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
      <section className="panel form">
        <h2>
          <SlidersHorizontal />
          {t('gamepad')}
        </h2>
        <p>
          {pad || t('padHint')} {t('padInstructions')}
        </p>
        {pad && lease && (
          <div className="flex flex-wrap gap-4">
            <span className="mono">{axes}</span>
            <span data-testid="padReady" className={armed ? 'green' : 'amber'}>
              {t(armed ? 'ready' : 'releasePad')}
            </span>
          </div>
        )}
        <div className="grid gap-5 md:grid-cols-2">
          <Range label={t('dead')} value={profile.dead} max={50} update={(dead) => update({ dead })} />
          <Range
            label={t('sensitivity')}
            value={profile.sensitivity}
            min={10}
            update={(sensitivity) => update({ sensitivity })}
          />
          <Range
            label={t('button')}
            value={profile.button}
            max={16}
            unit=""
            update={(button) => update({ button })}
          />
          <Button
            aria-pressed={profile.invert}
            variant={profile.invert ? 'primary' : 'secondary'}
            onClick={() => update({ invert: !profile.invert })}
          >
            {t('invert')} · {t(profile.invert ? 'enabled' : 'disabled')}
          </Button>
        </div>
      </section>
    </>
  )
}
