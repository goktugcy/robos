import { create } from 'zustand'
import { hasVoice, voiceBlock, type VoiceState } from '@robos/protocol'
import { useLive, warn } from './store'

type Store = {
  // What the user switched on here.
  listen: boolean
  talk: boolean
  // Who speaks through the robot, from the server.
  talker: string | null
  // Loudness from 0 to 1.
  mine: number
  robot: number
}
const off = { listen: false, talk: false, talker: null, mine: 0, robot: 0 }
export const useVoice = create<Store>(() => off)

type Sound = { context: AudioContext; socket: WebSocket; player: AudioWorkletNode }
let sound: Sound | null = null
let mic: { stream: MediaStream; source: AudioNode; node: AudioWorkletNode } | null = null

function closeMic() {
  mic?.stream.getTracks().forEach((track) => track.stop())
  mic?.source.disconnect()
  mic?.node.disconnect()
  mic = null
  useVoice.setState({ mine: 0 })
}
// Losing the connection closes the microphone too. It never opens again by itself.
function end() {
  closeMic()
  const old = sound
  sound = null
  old?.socket.close()
  void old?.context.close()
  useVoice.setState(off)
}
async function open(): Promise<Sound> {
  const context = new AudioContext({ latencyHint: 'interactive' })
  try {
    void context.resume()
    await context.audioWorklet.addModule('/voice.js')
    const player = new AudioWorkletNode(context, 'robos-playback', { outputChannelCount: [1] })
    player.connect(context.destination)
    player.port.onmessage = ({ data }) => useVoice.setState({ robot: data })
    const socket = new WebSocket(location.origin.replace('http', 'ws') + '/api/v1/voice')
    socket.binaryType = 'arraybuffer'
    await new Promise((done, fail) => {
      socket.onopen = done
      socket.onclose = () => fail(Error('voiceLost'))
    })
    const mine = { context, socket, player }
    socket.onclose = () => {
      if (sound !== mine) return
      end()
      warn('voiceLost')
    }
    socket.onmessage = ({ data }: MessageEvent<ArrayBuffer | string>) => {
      if (typeof data !== 'string') return player.port.postMessage(data, [data])
      const state = JSON.parse(data) as VoiceState
      useVoice.setState({ talker: state.talk ? null : state.talker })
      // Somebody else already speaks through the robot.
      if (!state.talk && state.talker && useVoice.getState().talk) setVoice({ talk: false })
    }
    return mine
  } catch (error) {
    void context.close()
    throw error
  }
}
async function openMic({ context, socket }: Sound) {
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
  } catch (error) {
    const denied = error instanceof DOMException && error.name === 'NotAllowedError'
    throw Error(denied ? 'microphoneDenied' : 'microphoneMissing', { cause: error })
  }
  const source = context.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(context, 'robos-capture', {
    channelCount: 1,
    channelCountMode: 'explicit',
  })
  node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer | number>) => {
    if (typeof data === 'number') useVoice.setState({ mine: mic ? data : 0 })
    // On a slow network blocks are left out rather than sent late.
    else if (mic && socket.readyState === 1 && socket.bufferedAmount < voiceBlock * 10) socket.send(data)
  }
  // Unplugging the microphone ends it.
  stream.getAudioTracks()[0].onended = () => setVoice({ talk: false })
  // The node gives silence. Browsers only run what leads to the output.
  source.connect(node).connect(context.destination)
  mic = { stream, source, node }
}
async function apply() {
  const wanted = useVoice.getState()
  if (!wanted.listen && !wanted.talk) return end()
  sound ??= await open()
  if (wanted.talk && !mic)
    await openMic(sound).catch((error) => {
      useVoice.setState({ talk: false })
      warn(error)
    })
  // The user may have changed their mind while the browser asked for permission.
  const { listen, talk } = useVoice.getState()
  if (!talk) closeMic()
  if (!listen && !talk) return end()
  sound?.socket.send(JSON.stringify({ listen, talk }))
}
let work = Promise.resolve()
export function setVoice(change: { listen?: boolean; talk?: boolean }) {
  useVoice.setState(change)
  work = work.then(apply).catch((error) => {
    end()
    warn(error)
  })
  return work
}
// The controller's buttons for the two. Nothing can be switched on without a robot that has sound,
// or while another user speaks.
export async function toggleVoice(which: 'listen' | 'talk') {
  const on = useVoice.getState()[which]
  const missing = on ? null : voiceMissing(which)
  if (missing) warn(missing)
  else await setVoice({ [which]: !on })
  // Whether it is on now, or null when that failed.
  return useVoice.getState()[which] === on ? null : !on
}
// Why sound cannot be switched on now, or null.
export function voiceMissing(which: 'listen' | 'talk') {
  const { state: s, user } = useLive.getState()
  // Browsers give the microphone and audio worklets only to secure pages.
  if (!window.isSecureContext) return 'voiceNeedsHttps'
  if (!s?.robot.online) return 'robotOffline'
  if (!hasVoice(s.robot.firmware)) return 'voiceNeedsFirmware'
  if (user.role === 'viewer') return 'denied'
  if (which === 'listen') return null
  if (!s.power.sound) return 'voicePower'
  if (!s.volume) return 'voiceMuted'
  return useVoice.getState().talker ? 'voiceBusy' : null
}

// Sound stays on while a page with the voice card is open, and everywhere while driving. Changing
// from one such page to another takes a moment, so it ends a second after the last has gone.
let cards = 0
export function holdVoice() {
  cards++
  return () => {
    cards--
    setTimeout(() => {
      const { listen, talk } = useVoice.getState()
      if (!cards && (listen || talk)) setVoice({ listen: false, talk: false })
    }, 1000)
  }
}
