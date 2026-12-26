import { request } from '@robos/sdk'
import { lineLights } from '@robos/protocol'
import { toggleVoice } from './voice'
import { attempt, client, configure, emergency, record, useLive } from './store'

// What a button of the controller can do. Gas and reverse follow how far it is pressed; the rest
// happens once for each press.
export const padFunctions = [
  'none',
  'gas',
  'reverse',
  'stop',
  'end',
  'emergency',
  'horn',
  'photo',
  'record',
  'precision',
  'faster',
  'slower',
  'lights',
  'eyes',
  'floor',
  'talk',
  'listen',
] as const
export type PadFunction = (typeof padFunctions)[number]
// The standard layout: × ○ □ △, L1 R1 L2 R2, and up and down on the directional pad.
export const defaultButtons: Record<number, PadFunction> = {
  0: 'horn',
  1: 'stop',
  2: 'photo',
  3: 'record',
  4: 'precision',
  5: 'lights',
  6: 'reverse',
  7: 'gas',
  12: 'faster',
  13: 'slower',
}
// Gas and reverse belong to one button each, so choosing them elsewhere moves them.
export function assign(buttons: Record<number, PadFunction>, index: number, wanted: PadFunction) {
  const next = { ...buttons, [index]: wanted }
  if (wanted === 'gas' || wanted === 'reverse')
    for (const other of Object.keys(next).map(Number))
      if (other !== index && next[other] === wanted) next[other] = 'none'
  return next
}
export function takePhoto() {
  return attempt(request('/photos', {}).then(() => client.invalidateQueries({ queryKey: ['/photos'] })))
}
// The colour the LEDs return to after they were switched off here.
let colour = '#00baff'
// What concerns the robot but not the driver's own controls, which driver.ts handles itself.
export function press(wanted: PadFunction) {
  const { state: s } = useLive.getState()
  if (!s) return
  switch (wanted) {
    case 'emergency':
      return emergency()
    case 'horn':
      return void attempt(request('/robot/sound', { tone: 440 }))
    case 'photo':
      return void takePhoto()
    case 'record':
      return record(!s.recording)
    case 'lights': {
      const on = s.lights !== '#000000'
      if (on) colour = s.lights
      return void configure({ lights: on ? '#000000' : colour })
    }
    case 'eyes':
      return void configure({ eyeLight: s.eyeLight ? 0 : 100 })
    case 'talk':
      return toggleVoice('talk')
    case 'listen':
      return toggleVoice('listen')
    case 'floor':
      return void configure({
        lineLight: lineLights[(lineLights.indexOf(s.lineLight) + 1) % lineLights.length],
      })
  }
}
