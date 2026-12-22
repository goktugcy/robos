import { create } from 'zustand'
import type { Event as Activity } from '@robos/protocol'

export type Controller = {
  name: string
  id: string
  index: number
  dualSense: boolean
  standard: boolean
  mapping: string
  buttons: number
  axes: number
  detectedAt: number
  vendor?: string
  product?: string
  haptics: string[] | null
}
type Issue = 'padHint' | 'padUnsupported' | 'padInsecure' | 'padBlocked'
type Status = {
  device: Controller | null
  hint: Issue
  events: Activity[]
  unread: boolean
}

// This tab owns the connection and its notifications. No gamepad IDs or raw input go to the API.
export const usePad = create<Status>(() => ({
  device: null,
  hint: 'padHint',
  events: [],
  unread: false,
}))

// Some engines expose multiple actuators, others only vibrationActuator.
// Read capabilities without requesting permission or starting a vibration.
type Haptics = { effects?: readonly string[] }
function effects(p: Gamepad) {
  const pad = p as Gamepad & { hapticActuators?: readonly Haptics[] }
  const actuators: Haptics[] = [...(pad.hapticActuators ?? [])]
  if (pad.vibrationActuator) actuators.push(pad.vibrationActuator as Haptics)
  if (!actuators.length) return null
  return [...new Set(actuators.flatMap((a) => a.effects ?? []))]
}
function describe(p: Gamepad, detectedAt: number): Controller {
  const dualSense = /dualsense|054c.*0ce6/i.test(p.id)
  const label = p.id.replace(/\s*\((?:standard gamepad )?vendor:.*\)$/i, '').trim()
  const name =
    dualSense && !/dualsense/i.test(label)
      ? 'DualSense Wireless Controller'
      : label || 'Gamepad ' + (p.index + 1)
  const ids =
    p.id.match(/vendor:\s*([0-9a-f]{1,4})\s+product:\s*([0-9a-f]{1,4})/i) ??
    p.id.match(/^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i)
  return {
    id: p.id,
    index: p.index,
    name,
    dualSense,
    standard: p.mapping === 'standard',
    mapping: p.mapping,
    buttons: p.buttons.length,
    axes: p.axes.length,
    detectedAt,
    haptics: effects(p),
    vendor: ids?.[1].toUpperCase().padStart(4, '0'),
    product: ids?.[2].toUpperCase().padStart(4, '0'),
  }
}

let eventId = 0
function change(p: Gamepad | null, hint: Issue = 'padHint') {
  const { device, events, unread, hint: previous } = usePad.getState()
  if (device && p && p.index === device.index && p.id === device.id) {
    if (
      device.buttons !== p.buttons.length ||
      device.axes !== p.axes.length ||
      device.mapping !== p.mapping
    )
      usePad.setState({ device: describe(p, device.detectedAt) })
    return
  }
  if (!device && !p && previous === hint) return
  const time = Date.now()
  const next = p ? describe(p, time) : null
  const updates: Activity[] = []
  if (next) updates.push({ id: --eventId, event: 'padConnected', time, detail: next.name, level: 'ok' })
  if (device)
    updates.push({
      id: --eventId,
      event: 'padDisconnected',
      time,
      detail: device.name,
      level: 'warning',
    })
  usePad.setState({
    device: next,
    hint,
    unread: unread || !!updates.length,
    events: [...updates, ...events].slice(0, 4),
  })
}

// Keep using the displayed controller even if a lower numbered USB port becomes occupied.
export function samplePad(): Gamepad | null {
  if (!window.isSecureContext) {
    change(null, 'padInsecure')
    return null
  }
  if (typeof navigator.getGamepads !== 'function') {
    change(null, 'padUnsupported')
    return null
  }
  let pads: (Gamepad | null)[]
  try {
    pads = navigator.getGamepads()
  } catch {
    change(null, 'padBlocked')
    return null
  }
  const { device } = usePad.getState()
  const current = device && pads[device.index]
  const pad =
    current?.connected && current.id === device?.id ? current : (pads.find((p) => p?.connected) ?? null)
  change(pad)
  return pad
}

export function watchPads() {
  const disconnect = (event: GamepadEvent) => {
    const { device } = usePad.getState()
    if (device && (!event.gamepad || event.gamepad.index === device.index)) change(null)
  }
  const check = () => {
    if (!document.hidden) samplePad()
  }
  window.addEventListener('gamepadconnected', check)
  window.addEventListener('gamepaddisconnected', disconnect)
  window.addEventListener('focus', check)
  document.addEventListener('visibilitychange', check)
  check()
  // Some browsers expose an already connected pad only after the first button press.
  const timer = window.setInterval(check, 600)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener('gamepadconnected', check)
    window.removeEventListener('gamepaddisconnected', disconnect)
    window.removeEventListener('focus', check)
    document.removeEventListener('visibilitychange', check)
  }
}
