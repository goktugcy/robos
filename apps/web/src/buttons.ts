import { request } from '@robos/sdk'
import { lineLights, type Change, type State } from '@robos/protocol'
import { t } from './i18n'
import { toggleVoice } from './voice'
import { attempt, client, configure, emergency, notify, record, useLive, warn } from './store'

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
  return attempt(
    request('/photos', {}).then(() => {
      void client.invalidateQueries({ queryKey: ['/photos'] })
      return true
    }),
  )
}
// The colour the LEDs return to after they were switched off here.
let colour = '#00baff'
// The driver looks at the picture or the robot, so every button says what it did, once it is done.
// What fails says so instead.
function tell(wanted: PadFunction, name: string, on: boolean) {
  notify(wanted, name + ': ' + t(on ? 'enabled' : 'disabled'), !on)
}
// What concerns the robot but not the driver's own controls, which driver.ts handles itself.
export async function press(wanted: PadFunction) {
  const { state: s } = useLive.getState()
  if (!s) return
  const light = async (change: Change, done: (now: State) => void) => {
    const now = await configure(change)
    if (!now) return
    if (now.power.lighting) done(now)
    else warn('noticeNoLight')
  }
  switch (wanted) {
    case 'emergency':
      return void ((await emergency()) && notify(wanted, t('emergency')))
    case 'horn':
      return void (
        (await attempt(request('/robot/sound', { tone: 440 }))) && notify(wanted, t('pad_horn'))
      )
    case 'photo':
      return void ((await takePhoto()) && notify(wanted, t('photoTaken')))
    case 'record': {
      const on = !s.recording
      return void ((await record(on)) && notify(wanted, t(on ? 'recordStart' : 'recordEnd'), !on))
    }
    case 'lights': {
      const on = s.lights !== '#000000'
      if (on) colour = s.lights
      return light({ lights: on ? '#000000' : colour }, () => tell(wanted, t('lights'), !on))
    }
    case 'eyes': {
      const on = !s.eyeLight
      return light({ eyeLight: on ? 100 : 0 }, () => tell(wanted, t('eyeLight'), on))
    }
    case 'talk':
    case 'listen': {
      const on = await toggleVoice(wanted)
      if (on !== null) tell(wanted, t(wanted === 'talk' ? 'myMicrophone' : 'robotMicrophone'), on)
      return
    }
    case 'floor': {
      const next = lineLights[(lineLights.indexOf(s.lineLight) + 1) % lineLights.length]
      return light({ lineLight: next }, () =>
        notify(wanted, t('lineLight') + ': ' + t(next), next === 'off'),
      )
    }
  }
}
