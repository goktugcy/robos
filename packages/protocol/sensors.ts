import type { Sample, State } from './index'

export type SensorView = {
  source: 'cyberpi' | 'mbot2' | 'simulation'
  live: boolean
  battery: number | null
  distance: number | null
  outOfRange: boolean
  light: number | null
}

// The sensor values shown on the main screens and used by rules and history.
// A paired mBot2 on the robot link, or otherwise a paired bench CyberPi, replaces the
// simulated readings. When it stops reporting, its values are empty instead of falling
// back to the simulator.
export function sensorView(s: State): SensorView {
  const hw = s.hardware
  if (!hw) {
    const live = s.online && !s.stale
    return {
      source: 'simulation',
      live,
      battery: live ? s.battery : null,
      distance: s.distance,
      outOfRange: false,
      light: s.light,
    }
  }
  const r = hw.online ? hw.readings : {}
  return {
    source: hw.source,
    live: hw.online,
    battery: r.battery ?? null,
    distance: typeof r.distance === 'number' ? r.distance : null,
    outOfRange: r.distance === 'outOfRange',
    light: r.light ?? null,
  }
}

// The history marker of the current source. Simulator rows carry none.
export function sampleSource(s: State | null | undefined): Sample['source'] {
  return s?.hardware?.source
}

// One history row from a single source. Real rows carry no simulated link values.
export function samplePoint(s: State): Sample {
  const view = sensorView(s)
  const { time, speed, signal, latency } = s
  const source = sampleSource(s)
  if (source)
    return {
      time,
      source,
      battery: view.battery,
      distance: view.distance,
      light: view.light,
      speed: null,
      signal: null,
      latency: source === 'mbot2' && view.live ? s.robot.rtt : null,
    }
  return {
    time,
    battery: view.battery,
    distance: view.distance,
    light: view.light,
    speed,
    signal,
    latency,
  }
}
