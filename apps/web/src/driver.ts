import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { wheels } from '@robos/shared'
import type { State } from '@robos/protocol'
import { samplePad, usePad } from './gamepad'
import { defaultButtons, press, type PadFunction } from './buttons'
import { vibrate } from './haptics'
import { t } from './i18n'
import { link, notify, useLive } from './store'

export type Axes = [number, number]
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
const defaults = {
  speed: 50,
  precision: false,
  dead: 15,
  sensitivity: 85,
  invert: false,
  vibrate: true,
  // What each button of the controller does, by its number.
  buttons: defaultButtons,
}
export type DriveProfile = typeof defaults
const load = (): DriveProfile => {
  const saved = JSON.parse(localStorage.pad || '{}')
  // The drive button of earlier versions is no longer used.
  delete saved.button
  return { ...defaults, ...saved }
}
type Drive = {
  profile: DriveProfile
  // The virtual stick instead of the direction buttons.
  stick: boolean
  selected: string
  pos: Axes
  armed: boolean
}
export const useDrive = create<Drive>(() => ({
  profile: load(),
  stick: false,
  selected: '',
  pos: [0, 0],
  armed: false,
}))
export function updateProfile(change: Partial<DriveProfile>) {
  const profile = { ...useDrive.getState().profile, ...change }
  useDrive.setState({ profile })
  localStorage.pad = JSON.stringify(profile)
}
// The finger or mouse button on the direction buttons or the stick. A stop lets go of it.
export const touch = { pointer: null as number | null }
type Actions = { drive: (v: Axes) => void; stop: () => void }
const idle: Actions = { drive: () => {}, stop: () => {} }
let actions = idle
export const steer = (v: Axes) => actions.drive(v)
export const halt = () => actions.stop()

// Trigger travel below this counts as released, so a resting trigger never drives.
const triggerDead = 0.04
// How much one press of the faster or slower button changes the speed, in percent.
const speedStep = 10
// The share of the stick's turn that still turns the robot on the spot without throttle.
const pivot = 0.5

// Keys that belong to the focused field and never drive.
function editing({ target, key }: KeyboardEvent) {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  if (!(target instanceof HTMLInputElement))
    return target instanceof HTMLElement && target.isContentEditable
  if (target.type === 'range') return key.startsWith('Arrow')
  if (target.type === 'checkbox' || target.type === 'radio') return key === ' '
  return true
}

// Drives with the keyboard, the gamepad and the on-screen controls while this tab holds
// control. It runs once beside the pages, so changing the page neither stops the robot nor
// gives control back.
export function useDriver(s: State | null) {
  const lease = s?.lease
  // A new impact vibrates the driver's controller.
  const impact = s?.impact
  const felt = useRef(0)
  useEffect(() => {
    if (!impact || impact.id === felt.current) return
    felt.current = impact.id
    if (lease && useDrive.getState().profile.vibrate) vibrate(samplePad(), impact)
  }, [impact, lease])
  useEffect(() => {
    if (!lease) return
    const held = new Set<string>()
    let vector: Axes = [0, 0],
      source = '',
      neutral = false,
      last = 0
    const arm = (armed: boolean) => {
      if (useDrive.getState().armed !== armed) useDrive.setState({ armed })
    }
    function reset() {
      vector = [0, 0]
      source = ''
      neutral = false
      touch.pointer = null
      held.clear()
      useDrive.setState({ armed: false, selected: '', pos: [0, 0] })
    }
    function stop() {
      reset()
      link.send('stop')
    }
    function release() {
      stop()
      link.send('release')
    }
    function send() {
      if (!source || document.hidden) return
      const p = useDrive.getState().profile
      const { left, right } = wheels(...vector, (p.speed / 100) * (p.precision ? 0.25 : 1))
      link.send('drive', { left, right, lease })
      last = performance.now()
    }
    function drive(v: Axes, from: string) {
      if (document.hidden || (source && source !== from)) return
      const immediate = !source
      source = from
      vector = v
      if (immediate) send()
    }
    actions = { drive: (v) => drive(v, 'touch'), stop }
    function key(e: KeyboardEvent) {
      if (e.repeat) {
        // A held arrow key would otherwise scroll the page while driving.
        if (source === 'keyboard' && keys[e.key.toLowerCase()] && !editing(e)) e.preventDefault()
        return
      }
      const dir = keys[e.key.toLowerCase()]
      if (e.type === 'keyup' && dir && source === 'keyboard') {
        stop()
        return
      }
      // Escape stops from anywhere, also while typing.
      if (e.key === 'Escape') {
        stop()
        return
      }
      if (e.altKey || e.metaKey || e.ctrlKey || editing(e)) return
      if (e.code === 'Space') {
        e.preventDefault()
        stop()
        return
      }
      if (!dir || e.type === 'keyup' || (source && source !== 'keyboard')) return
      e.preventDefault()
      held.add(dir)
      useDrive.setState({ selected: dir })
      drive(
        [
          Number(held.has('forward')) - Number(held.has('reverse')),
          Number(held.has('right')) - Number(held.has('left')),
        ],
        'keyboard',
      )
    }
    // Buttons held from before control do nothing until they are pressed again.
    let down: boolean[] | null = null
    function buttons(gamepad: Gamepad, functions: Record<number, PadFunction>) {
      const now = gamepad.buttons.map((b) => b.pressed)
      const before = down ?? now
      down = now
      now.forEach((pressed, i) => {
        if (!pressed || before[i]) return
        const wanted = functions[i]
        const { speed, precision } = useDrive.getState().profile
        if (wanted === 'stop') {
          stop()
          notify(wanted, t('noticeStop'))
        } else if (wanted === 'end') {
          release()
          notify(wanted, t('released'), true)
        } else if (wanted === 'precision') {
          updateProfile({ precision: !precision })
          notify(wanted, t('precision') + ': ' + t(precision ? 'disabled' : 'enabled'), precision)
        } else if (wanted === 'faster' || wanted === 'slower') {
          const step = wanted === 'faster' ? speedStep : -speedStep
          const next = Math.min(100, Math.max(speedStep, speed + step))
          updateProfile({ speed: next })
          notify(wanted, t('speed') + ': ' + next + '%')
        } else if (wanted) void press(wanted)
      })
    }
    // The gas button drives forward and the reverse button backward, as far as they are pressed,
    // up to the speed setting: R2 and L2 unless the user chose others. The left stick steers: the further it leans, the tighter the turn, at the
    // same arc whatever the speed. Without throttle it turns the robot on the spot.
    const poll = setInterval(() => {
      const gamepad = samplePad()
      if (gamepad) {
        const p = useDrive.getState().profile
        const axis = (n: number) =>
          (((Math.sign(n) * Math.max(0, Math.abs(n) - p.dead / 100)) / (1 - p.dead / 100)) *
            p.sensitivity) /
          100
        const trigger = (wanted: PadFunction) =>
          Math.max(
            0,
            ...gamepad.buttons.map((b, i) =>
              p.buttons[i] === wanted ? (b.value - triggerDead) / (1 - triggerDead) : 0,
            ),
          )
        const forward = trigger('gas'),
          back = trigger('reverse')
        const throttle = forward - back,
          turn = axis(gamepad.axes[0] || 0) * (p.invert ? -1 : 1)
        // Input held from before control, a reconnect or a stop must be let go first.
        // Letting go stops the wheels and leaves the controller ready at once. Both
        // triggers pressed together brake.
        if (!forward && !back && !turn) {
          if (source === 'pad') stop()
          neutral = true
          arm(true)
        } else if (neutral && (!source || source === 'pad')) {
          const speed = Math.abs(throttle)
          vector = [throttle, turn * (speed + pivot * (1 - speed))]
          source = 'pad'
        }
        buttons(gamepad, p.buttons)
      }
      if (performance.now() - last >= 60) send()
    }, 32)
    // While the assistant may drive, the user can use another window: nothing is held here.
    function blur() {
      if (source || !useLive.getState().state?.autopilot) stop()
    }
    function hide() {
      if (document.hidden) release()
    }
    // Invalidate held input synchronously, including same-model replacements.
    const unwatch = usePad.subscribe((next, previous) => {
      if (next.device === previous.device) return
      if (previous.device) stop()
      neutral = false
      down = null
      arm(false)
    })
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', key)
    // Keys released in another window never reach this one, so losing focus stops the
    // wheels. Control stays until the tab is hidden or closed.
    window.addEventListener('blur', blur)
    window.addEventListener('pagehide', release)
    document.addEventListener('visibilitychange', hide)
    return () => {
      actions = idle
      clearInterval(poll)
      reset()
      window.removeEventListener('keydown', key)
      window.removeEventListener('keyup', key)
      unwatch()
      window.removeEventListener('blur', blur)
      window.removeEventListener('pagehide', release)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [lease])
}
