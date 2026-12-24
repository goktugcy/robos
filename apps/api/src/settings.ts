import {
  defaultPower,
  deviceChange,
  lineLights,
  type Change,
  type LineLight,
  type Mode,
  type Screen,
} from '@robos/protocol'
import { powerFor } from '@robos/shared'

// What an administrator has set for the robot, and the emergency latch. The choices stay as
// they are while the power mode holds an output back.
export class RobotSettings {
  mode: Mode = 'balanced'
  custom = { ...defaultPower }
  threshold = 20
  low = 20
  lights = '#00baff'
  eyeLight = 100
  lineLight: LineLight = 'off'
  display = 'RobOS'
  screen: Screen = 'status'
  volume = 25
  emergency = false
  // Loads a stored profile. Earlier versions may have stored values that no longer exist.
  constructor(stored: Record<string, unknown> = {}) {
    const known = Object.entries(stored).filter(([key]) => key in deviceChange.shape)
    const profile = Object.fromEntries(known)
    if (!lineLights.includes(profile.lineLight as LineLight)) delete profile.lineLight
    this.apply(deviceChange.parse(profile))
  }
  get power() {
    return powerFor(this.mode, this.custom)
  }
  apply(change: Change) {
    Object.assign(this, change)
  }
  // The values to store. The latch has its own file.
  get stored(): Required<Change> {
    const { mode, custom, lights, eyeLight, lineLight, display, screen, volume, threshold, low } = this
    return { mode, custom, lights, eyeLight, lineLight, display, screen, volume, threshold, low }
  }
}
