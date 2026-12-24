import type { WebSocket } from 'ws'
import { hasVoice, voiceBlock, voiceRequest, type Level, type VoiceState } from '@robos/protocol'
import type { Auth } from './auth'
import type { RobotLink } from './link'

type Peer = { account: Auth; listen: boolean; talk: boolean; sent: string }

// Sound between browsers and the robot: the robot's microphone to everyone who listens, and
// one speaking user to the robot's speaker. It runs on its own WebSocket and its own robot
// connection, never on the control channel. Nothing is stored. Both directions are off until a
// pilot or an administrator switches them on, and off again when their page closes.
export class Voice {
  private peers = new Map<WebSocket, Peer>()
  private told = ''
  constructor(
    private link: () => RobotLink | null,
    // The speaker's volume in percent, 0 while the power mode is silent.
    private volume: () => number,
    private log: (event: string, level?: Level, detail?: string) => void,
  ) {}
  private get session() {
    const session = this.link()?.session
    return session && !session.closed && hasVoice(session.firmware) ? session : null
  }
  private get talker() {
    for (const peer of this.peers.values()) if (peer.talk) return peer
    return null
  }
  private drop(ws: WebSocket) {
    if (this.peers.delete(ws)) this.update()
  }
  revoke(digest: string) {
    for (const [ws, { account }] of this.peers)
      if (account.digest === digest) {
        this.drop(ws)
        ws.close(4001)
      }
  }
  // Tells the robot what is wanted now and every page what it has. Runs after each change and
  // regularly, so that a new robot session and an expired sign-in are noticed.
  update() {
    for (const [ws, { account }] of this.peers)
      if (account.expires <= Date.now()) {
        this.peers.delete(ws)
        ws.close(4001)
      }
    const { session, talker } = this
    const volume = this.volume()
    const listening = [...this.peers.values()].some((p) => p.listen)
    session?.voice(listening, !!talker && volume > 0, volume)
    for (const [ws, peer] of this.peers) {
      const state: VoiceState = {
        ready: !!session,
        muted: !volume,
        listen: peer.listen,
        talk: peer.talk,
        talker: talker?.account.name ?? null,
      }
      const text = JSON.stringify(state)
      if (text === peer.sent || ws.readyState !== 1) continue
      peer.sent = text
      ws.send(text)
    }
    const detail = [listening && 'microphone', talker && 'speaker'].filter(Boolean).join(' + ')
    if (detail === this.told) return
    this.told = detail
    const names = [...this.peers.values()].filter((p) => p.listen || p.talk).map((p) => p.account.name)
    this.log(
      detail ? 'voiceOn' : 'voiceOff',
      'info',
      [detail, ...new Set(names)].filter(Boolean).join(' · '),
    )
  }
  // A block from the robot's microphone. A page that cannot keep up misses blocks, so the
  // sound never falls behind.
  heard(block: Buffer) {
    for (const [ws, peer] of this.peers)
      if (peer.listen && ws.readyState === 1 && ws.bufferedAmount < voiceBlock * 10) ws.send(block)
  }
  connect(ws: WebSocket, account: Auth) {
    if (account.role === 'viewer') {
      ws.close(4003)
      return
    }
    const peer: Peer = { account, listen: false, talk: false, sent: '' }
    this.peers.set(ws, peer)
    let count = 0,
      start = Date.now()
    ws.on('close', () => this.drop(ws))
    ws.on('error', () => this.drop(ws))
    ws.on('message', (raw, binary) => {
      if (!this.peers.has(ws)) return
      const now = Date.now()
      if (now - start >= 1000) {
        count = 0
        start = now
      }
      // Fifty blocks make a second. The rest is room for blocks that arrive in a burst.
      if (++count > 120) {
        this.drop(ws)
        ws.close(1008)
        return
      }
      if (binary) {
        const block = raw as Buffer
        if (block.length !== voiceBlock) return ws.close(1008)
        if (peer.talk && account.expires > now && this.volume() > 0) this.link()?.speak(block)
        return
      }
      let body: unknown
      try {
        body = JSON.parse(raw.toString())
      } catch {
        body = null
      }
      const wanted = voiceRequest.safeParse(body)
      if (!wanted.success) return ws.close(1008)
      const { talker } = this
      peer.listen = wanted.data.listen
      // The first to speak keeps the speaker until they stop.
      peer.talk = wanted.data.talk && (!talker || talker === peer)
      // The answer goes out even when nothing changed, so a refused request is seen.
      peer.sent = ''
      this.update()
    })
    this.update()
  }
  close() {
    for (const ws of this.peers.keys()) ws.close(1001)
    this.peers.clear()
  }
}
