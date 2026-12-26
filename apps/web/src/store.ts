import { create } from 'zustand'
import { Link, get, patch, request } from '@robos/sdk'
import { recordingProfile, defaultRecording, samplePoint } from '@robos/protocol'
import type { Change, Sample, State, User } from '@robos/protocol'
import type { PadFunction } from './buttons'
import { QueryClient } from '@tanstack/react-query'
export const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
})
type Live = {
  user: User
  state: State | null
  history: Sample[]
  error: string
  // What a button of the controller has just done. `off` when it switched something off.
  notice: { id: number; what: PadFunction; text: string; off: boolean } | null
  beats: number[]
  rtt: number[]
  online: boolean
}
export const useLive = create<Live>(() => ({
  state: null,
  user: { name: '', role: 'viewer' },
  history: [],
  error: '',
  notice: null,
  beats: [],
  rtt: [],
  online: false,
}))
let timeout = 0,
  notices = 0
function show(change: Pick<Live, 'error' | 'notice'>, ms: number) {
  useLive.setState(change)
  clearTimeout(timeout)
  timeout = window.setTimeout(() => useLive.setState({ error: '', notice: null }), ms)
}
export function warn(error: unknown) {
  show({ error: error instanceof Error ? error.message : String(error), notice: null }, 4000)
}
export function notify(what: PadFunction, text: string, off = false) {
  show({ error: '', notice: { id: ++notices, what, text, off } }, 2500)
}
export function attempt<T>(p: Promise<T>) {
  return p.catch((err) => {
    warn(err)
    return undefined
  })
}
export const configure = (body: Change) => attempt(patch(body))
export let link: Link
export function connect(user: User) {
  useLive.setState({ user })
  link = new Link(
    (s) => {
      if (!s) {
        useLive.setState({ state: null, online: false })
        return
      }
      const { history } = useLive.getState()
      const row = samplePoint(s)
      const { time } = row
      useLive.setState({
        state: s,
        online: true,
        history:
          !history.length || time - history[history.length - 1].time >= 480
            ? [...history.slice(-599), row]
            : history,
      })
    },
    warn,
    (ms, kind) => {
      const field = kind === 'heartbeat' ? 'beats' : kind === 'drive' ? 'rtt' : null
      if (field) useLive.setState((s) => ({ [field]: [...s[field].slice(-99), Math.round(ms)] }))
    },
  )
  link.start()
  void attempt(
    get('/sensors').then((rows) =>
      useLive.setState((state) => ({
        history: [
          ...rows.filter((row) => row.time < (state.history[0]?.time ?? Date.now())),
          ...state.history,
        ].slice(-600),
      })),
    ),
  )
  return () => link.close()
}
export function manualProfile(bench = false) {
  try {
    return recordingProfile.parse(
      JSON.parse(localStorage.getItem(bench ? 'benchProfile' : 'clipProfile') || ''),
    )
  } catch {
    return defaultRecording
  }
}
export function record(start: boolean) {
  return attempt(
    request('/recordings', start ? { start, profile: manualProfile() } : { start }).then(() => {
      void client.invalidateQueries({ queryKey: ['/recordings'] })
      return true
    }),
  )
}
export function emergency() {
  link.send('emergency')
  return attempt(request('/control/emergency', {}))
}
export const timeOf = (ms: number) => new Date(ms).toTimeString().slice(0, 8)
export const usable = (s: State) => s.online && !s.stale
export function download(url: string, name: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
}
export const bytes = (n: number) =>
  n < 1024 ** 3 ? (n / 1024 ** 2).toFixed(1) + ' MB' : (n / 1024 ** 3).toFixed(1) + ' GB'
