import { randomUUID } from 'node:crypto'
import { command, validTime, robotId, type Level, type ServerFrame, type State } from '@robos/protocol'
import type { RobotAdapter } from '@robos/shared'
import type { Auth } from './auth'
import type { WebSocket } from 'ws'

export class Control {
  private peers = new Map<WebSocket, Auth>()
  private owner?: WebSocket
  private last = 0
  private sequence = 0
  private send(ws: WebSocket, content: Pick<ServerFrame, 'messageType' | 'payload'>) {
    if (ws.readyState !== 1 || ws.bufferedAmount > 64000) return
    ws.send(
      JSON.stringify({
        protocolVersion: 1,
        deviceId: 'cyberpi',
        robotId,
        messageId: randomUUID(),
        timestamp: Date.now(),
        sequence: ++this.sequence,
        ...content,
      }),
    )
  }
  constructor(
    private bot: RobotAdapter,
    private snapshot: () => State,
    private log: (event: string, level?: Level, detail?: string) => void,
    private emergency: () => void,
  ) {}
  get name() {
    return this.owner ? this.peers.get(this.owner)?.name || null : null
  }
  revoke(digest: string) {
    for (const [socket, account] of this.peers)
      if (account.digest === digest) {
        this.drop(socket)
        socket.close(4001)
      }
  }
  release(event = 'released') {
    if (!this.owner) return
    const old = this.name
    this.bot.disarm()
    this.owner = undefined
    this.log(event, event === 'released' ? 'info' : 'warning', old || '')
  }
  private drop(ws: WebSocket) {
    if (this.owner === ws) this.release('connectionLost')
    this.peers.delete(ws)
  }
  // Control ends when the driver's link goes quiet, the robot becomes unavailable, or on
  // release or emergency. Stopping, by the watchdog or near an obstacle, keeps control, so
  // the driver can carry on, for example by backing away.
  tick(now: number) {
    if (this.owner && (!this.bot.ready || now - this.last > 1200 || this.owner.readyState !== 1))
      this.release('connectionLost')
    const before = this.bot.moving
    this.bot.tick(now)
    if (
      before &&
      !this.bot.moving &&
      this.owner &&
      (this.bot.sample(now).distance ?? Infinity) <= this.bot.threshold + 4
    )
      this.log('blocked', 'warning', this.name || '')
  }
  publish() {
    if (!this.peers.size) return
    const state = this.snapshot()
    for (const [ws, user] of this.peers) {
      if (user.expires <= Date.now()) {
        this.drop(ws)
        ws.close(4001)
        continue
      }
      this.send(ws, {
        messageType: 'telemetry',
        payload: { ...state, lease: this.owner === ws ? this.bot.lease : null },
      })
    }
  }
  connect(ws: WebSocket, user: Auth) {
    this.peers.set(ws, user)
    let seq = 0,
      total = 0,
      start = Date.now()
    ws.on('close', () => this.drop(ws))
    ws.on('error', () => this.drop(ws))
    ws.on('message', (raw) => {
      const now = Date.now()
      if (this.owner === ws) this.tick(now)
      if (!this.peers.has(ws) || user.expires <= now) {
        this.drop(ws)
        ws.close(4001)
        return
      }
      if (now - start >= 1000) {
        total = 0
        start = now
      }
      if (++total > 65) {
        this.drop(ws)
        ws.close(1008)
        return
      }
      let body: unknown
      try {
        body = JSON.parse(raw.toString())
      } catch {
        body = null
      }
      const result = command.safeParse(body)
      if (!result.success) {
        if (this.owner === ws) this.release('invalid')
        this.send(ws, { messageType: 'error', payload: { request: '', reason: 'invalid' } })
        return
      }
      const msg = result.data
      const reply = (reason?: string) =>
        this.send(ws, {
          messageType: reason ? 'error' : 'ack',
          payload: { request: msg.messageId, reason },
        })
      const respond = () => setTimeout(() => reply(), Math.max(0, this.bot.sample(now).latency || 0))
      if (msg.messageType === 'emergency' && user.role !== 'viewer') {
        this.emergency()
        reply()
        this.publish()
        return
      }
      // A late or repeated message never moves the robot. A late command stops the wheels
      // and a late heartbeat is ignored, but neither ends control on its own: a link that
      // stays quiet does, after 1.2 s.
      if (msg.sequence <= seq || !validTime(msg, now)) {
        if (msg.messageType === 'heartbeat') return
        if (this.owner === ws) this.bot.halt()
        reply('expired')
        return
      }
      seq = msg.sequence
      if (this.owner === ws) this.last = now
      if (msg.messageType === 'heartbeat') {
        respond()
        return
      }
      if (user.role === 'viewer') {
        reply('denied')
        return
      }
      if (msg.messageType === 'acquire') {
        if (this.owner || !this.bot.arm(randomUUID())) {
          reply('busy')
          return
        }
        this.owner = ws
        this.last = now
        this.log('acquired', 'ok', user.name)
      } else if (this.owner !== ws) {
        reply('denied')
        return
      } else if (msg.messageType === 'release') this.release()
      else if (msg.messageType === 'stop') this.bot.halt()
      else if (msg.messageType === 'drive') {
        if (!this.bot.drive(msg, now)) {
          // A lease from an earlier session ends control. Any other refusal only stops the
          // wheels, and the reply names the cause so the driver is not misled.
          const { left, right, lease } = msg.payload
          if (lease !== this.bot.lease) {
            this.release('lease')
            reply('lease')
            return
          }
          const distance = this.bot.sample(now).distance ?? Infinity
          reply(
            !this.bot.ready
              ? 'notReady'
              : left + right > 0 && distance <= this.bot.threshold
                ? 'blocked'
                : 'refused',
          )
          return
        }
        respond()
        return
      }
      reply()
      this.publish()
    })
    this.publish()
  }
  shutdown() {
    this.release()
    for (const ws of this.peers.keys()) ws.terminate()
  }
}
