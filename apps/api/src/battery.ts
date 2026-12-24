import type { Charge } from '@robos/protocol'

// Charge of a resting lithium-ion cell by its voltage: a common approximation, not a
// measurement of the mBot2's own cell.
const curve = [
  [3.27, 0],
  [3.61, 5],
  [3.69, 10],
  [3.71, 15],
  [3.73, 20],
  [3.75, 25],
  [3.77, 30],
  [3.79, 35],
  [3.8, 40],
  [3.82, 45],
  [3.84, 50],
  [3.85, 55],
  [3.87, 60],
  [3.91, 65],
  [3.95, 70],
  [3.98, 75],
  [4.02, 80],
  [4.08, 85],
  [4.11, 90],
  [4.15, 95],
  [4.2, 100],
] as const
export function chargeOf(volts: number) {
  const next = curve.findIndex(([v]) => v > volts)
  if (next === 0) return 0
  if (next < 0) return 100
  const [low, from] = curve[next - 1],
    [high, to] = curve[next]
  return Math.round(from + ((volts - low) / (high - low)) * (to - from))
}

// CyberOS turns the voltage into steps of 10 % that read far too high near the end: it says
// 30 % from 3.51 V and 10 % from 3.37 V. Programs before 29 send only that step, so take the
// middle of the voltages behind it. The limits come from the firmware, version 44.01.011.
const steps = new Map([
  [100, 4.16],
  [90, 4.065],
  [80, 3.94],
  [70, 3.825],
  [60, 3.72],
  [50, 3.635],
  [40, 3.575],
  [30, 3.53],
  [20, 3.485],
  [10, 3.415],
  [1, 3.2],
])
export const chargeOfStep = (percent: number) => {
  const volts = steps.get(percent)
  return volts === undefined ? percent : chargeOf(volts)
}

// The values of the shield's charge state, in the firmware's own order.
export const charges: readonly Charge[] = ['idle', 'charging', 'full', 'error']
// Turning motors pull the voltage down, so readings count only this long after they stop.
const settleMs = 3000
// Readings are averaged over about this time.
const smoothMs = 10000

// Follows the battery of one robot session.
export class Battery {
  volts: number | null = null
  charge: Charge | null = null
  private at = 0
  private idles = 0
  private moved = -Infinity
  motion(motors: readonly number[], now: number) {
    if (motors.some(Boolean)) this.moved = now
  }
  read(volts: number | null, charge: Charge | null, now: number) {
    if (volts !== null) {
      if (this.volts === null) this.volts = volts
      else if (now - this.moved >= settleMs)
        this.volts += (volts - this.volts) * (1 - Math.exp(-(now - this.at) / smoothMs))
      this.at = now
    }
    // A failed reading also gives 0, so only the second one in a row ends charging.
    this.idles = charge === 'idle' ? this.idles + 1 : 0
    if (charge && (charge !== 'idle' || this.charge === null || this.idles > 1)) this.charge = charge
  }
  // The charger lifts the voltage, so only the charger itself decides when the battery is full.
  get percent() {
    if (this.volts === null) return null
    if (this.charge === 'full') return 100
    const percent = chargeOf(this.volts)
    return this.charge === 'charging' ? Math.min(99, percent) : percent
  }
}
