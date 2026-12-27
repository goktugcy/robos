import {
  type ActivityDetail,
  type ActivityPage,
  type AiStatus,
  type HomeMap,
  type Chat,
  robotId,
  TTL,
  type Kind,
  type ServerFrame,
  type State,
  type Change,
  type User,
  type Diagnostics,
  type Event,
  type Clip,
  type Sample,
  type Rule,
  type RuleStatus,
  type Inventory,
  type RobotLinkInfo,
  type PowerHistory,
  type VisionSettings,
  type VisionWorker,
  type WideModel,
  type DetectionEvent,
} from '@robos/protocol'
export type Endpoints = {
  '/devices/registry': Inventory
  '/robot/link': RobotLinkInfo
  '/devices/recordings': Clip[]
  '/devices/storage': Pick<Diagnostics, 'used' | 'free' | 'limit'>
  '/robots': State
  '/diagnostics': Diagnostics
  '/auth/status': { user: User | null; setup: boolean; keyRequired: boolean }
  '/auth/users': User[]
  '/events': Event[]
  '/recordings': Clip[]
  '/sensors': Sample[]
  '/power/history': PowerHistory
  '/automations': Rule[]
  '/automations/status': RuleStatus
  '/ai/vision/history': DetectionEvent[]
  '/ai': {
    settings: VisionSettings
    vision: boolean
    worker: VisionWorker | null
    analyze: boolean
    wide: WideModel
  }
  '/ai/assistant': AiStatus
  '/ai/chat': Chat
  '/map': HomeMap
  [activity: `/telemetry/${number}`]: ActivityDetail
  [page: `/telemetry?${string}`]: ActivityPage
  '/photos': { id: string; time: number }[]
}
export async function request<T = unknown>(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
): Promise<T> {
  const res = await fetch('/api/v1' + path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
  })
  if (res.status === 401 && path !== '/auth/login') location.reload()
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'failed')
  return data
}
// Firmware images, which are plain bytes in either direction.
export async function getBytes(path: string) {
  const res = await fetch('/api/v1' + path)
  if (!res.ok) throw new Error((await res.json()).error || 'failed')
  return new Uint8Array(await res.arrayBuffer())
}
export async function sendBytes<T>(path: string, body: Uint8Array<ArrayBuffer>): Promise<T> {
  const headers = { 'Content-Type': 'application/octet-stream' }
  const res = await fetch('/api/v1' + path, { method: 'POST', body, headers })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'failed')
  return data
}
export const get = <K extends keyof Endpoints>(path: K) => request<Endpoints[K]>(path)
export const patch = (body: Change) => request<State>('/settings', body, 'PATCH')
export class Link {
  private ws?: WebSocket
  private seq = 0
  private offset = 0
  private offsets: number[] = []
  private last = 0
  private closed = false
  private waiting = new Map<string, { time: number; kind: Kind }>()
  private beat?: number
  constructor(
    private receive: (s: State | null) => void,
    private fail: (reason: string) => void,
    private measure: (ms: number, kind: Kind) => void,
  ) {}
  start() {
    if (this.closed) return
    const ws = (this.ws = new WebSocket(
      (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/v1/control',
    ))
    this.seq = 0
    this.offsets = []
    this.waiting.clear()
    this.last = performance.now()
    this.beat = window.setInterval(() => {
      if (performance.now() - this.last > 1600) {
        this.receive(null)
        ws.close()
        return
      }
      this.send('heartbeat')
    }, 400)
    ws.onmessage = ({ data }) => {
      if (this.closed || ws !== this.ws) return
      const frame = JSON.parse(data) as ServerFrame
      if (frame.messageType === 'telemetry') {
        this.last = performance.now()
        // Commands carry the server's time. A frame that waited in a busy tab would make
        // every command look late, so the least delayed recent frame sets the offset.
        this.offsets = [...this.offsets.slice(-29), frame.timestamp - Date.now()]
        this.offset = Math.max(...this.offsets)
        this.receive(frame.payload)
      } else {
        const entry = this.waiting.get(frame.payload.request)
        if (entry && frame.messageType === 'ack')
          this.measure(performance.now() - entry.time, entry.kind)
        if (frame.payload.reason) this.fail(frame.payload.reason)
        this.waiting.delete(frame.payload.request)
      }
    }
    ws.onclose = (event) => {
      clearInterval(this.beat)
      this.receive(null)
      if (event.code === 4001) {
        location.reload()
        return
      }
      if (!this.closed) setTimeout(() => this.start(), 1000)
    }
  }
  send(messageType: Kind, payload: object = {}) {
    const ws = this.ws
    if (!ws || ws.readyState !== 1) return
    if (ws.bufferedAmount > 2048) {
      ws.close()
      return
    }
    const timestamp = Date.now() + this.offset,
      messageId = crypto.randomUUID()
    if (this.waiting.size > 100) this.waiting.clear()
    this.waiting.set(messageId, { time: performance.now(), kind: messageType })
    ws.send(
      JSON.stringify({
        protocolVersion: 1,
        robotId,
        deviceId: 'cyberpi',
        messageId,
        messageType,
        timestamp,
        payload,
        sequence: ++this.seq,
        commandExpiration: messageType === 'drive' ? timestamp + TTL : undefined,
      }),
    )
  }
  close() {
    this.closed = true
    clearInterval(this.beat)
    this.ws?.close()
  }
}
