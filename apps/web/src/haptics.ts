import { rumble } from '@robos/shared'
import type { Impact } from '@robos/protocol'

// Vibrates the controller for an impact: the low-frequency motor with the level, the
// high-frequency one a little stronger so that light knocks are still felt. Without a
// controller that can vibrate, a phone's own vibration is used where the browser offers it.
export function vibrate(pad: Gamepad | null, hit: Pick<Impact, 'speed' | 'strength'>) {
  const { level, duration } = rumble(hit)
  const actuator = pad?.vibrationActuator
  if (actuator && typeof actuator.playEffect === 'function') {
    actuator
      .playEffect('dual-rumble', {
        startDelay: 0,
        duration,
        strongMagnitude: level,
        weakMagnitude: Math.min(1, 0.3 + 0.7 * level),
      })
      .catch(() => {})
    return true
  }
  if (!pad && typeof navigator.vibrate === 'function') return navigator.vibrate(duration)
  return false
}
