import type { Sample, State } from './index'

export type SensorView = {
  // Null while no device is paired.
  source: 'cyberpi' | 'mbot2' | null
  live: boolean
  battery: number | null
  distance: number | null
  outOfRange: boolean
  light: number | null
  // The robot link's measured round trip in ms.
  latency: number | null
}

// The sensor values shown on the main screens and used by rules and history: those of the
// paired mBot2 on the robot link, or otherwise of a paired bench CyberPi. A device that is
// missing or stopped reporting leaves them empty.
export function sensorView(s: State): SensorView {
  const hw = s.hardware
  const r = hw?.online ? hw.readings : {}
  return {
    source: hw?.source ?? null,
    live: !!hw?.online,
    battery: r.battery ?? null,
    distance: typeof r.distance === 'number' ? r.distance : null,
    outOfRange: r.distance === 'outOfRange',
    light: r.light ?? null,
    latency: hw?.source === 'mbot2' && hw.online ? s.robot.rtt : null,
  }
}

// The history marker of the current source.
export function sampleSource(s: State | null | undefined): Sample['source'] {
  return s?.hardware?.source
}
// Whether a history row belongs to this source. Rows without one never do.
export const fromSource = (source: Sample['source']) => (row: Pick<Sample, 'source'>) =>
  !!source && row.source === source

// One history row from a single source.
export function samplePoint(s: State): Sample {
  const { battery, distance, light, latency } = sensorView(s)
  const source = sampleSource(s)
  return {
    time: s.time,
    ...(source && { source }),
    battery,
    distance,
    light,
    // Only the mBot2 reports a speed over ground.
    speed: source === 'mbot2' ? s.speed : null,
    latency,
  }
}
