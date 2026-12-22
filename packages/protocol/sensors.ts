import type { Sample, State } from './index'

export type SensorView = {
  source: 'cyberpi' | 'simulation'
  live: boolean
  battery: number | null
  distance: number | null
  outOfRange: boolean
  light: number | null
}

// The sensor values shown on the main screens and used by rules and history.
// A paired CyberPi replaces the simulated readings. When it stops reporting, its
// values are empty instead of falling back to the simulator. Drive, obstacle stop
// and power estimates stay on the simulator.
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
    source: 'cyberpi',
    live: hw.online,
    battery: r.battery ?? null,
    distance: typeof r.distance === 'number' ? r.distance : null,
    outOfRange: r.distance === 'outOfRange',
    light: r.light ?? null,
  }
}

// One history row from a single source. CyberPi rows carry no simulated link values.
export function samplePoint(s: State): Sample {
  const view = sensorView(s)
  const { time, speed, signal, latency } = s
  if (view.source === 'cyberpi')
    return {
      time,
      source: 'cyberpi',
      battery: view.battery,
      distance: view.distance,
      light: view.light,
      speed: null,
      signal: null,
      latency: null,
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
