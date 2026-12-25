import { createHash, randomBytes } from 'node:crypto'
import { connect, type Socket } from 'node:net'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RobotInvitation, State } from '@robos/protocol'
import { deriveKey, linkVersion, proof } from '../apps/api/src/link'

// Stands in for the mBot2 in tests: a client that speaks the robot link and reports the
// readings a test sets. It is no part of the product. link.test.ts and robot.spec.ts run the
// real robot program instead.
export class TestRobot {
  readings = { light: 40, battery: 84, distance: 120 }
  // Volts and the charger's state, as programs from 29 send them. Null leaves the percentage.
  cell: [number, number] | null = null
  state = 'ok'
  motors: [number, number] = [0, 0]
  // The wheels' turned angles and the direction it faces, followed from its own motors. Only a
  // robot made with these sensors reports them.
  angles = [0, 0]
  heading = 0
  private moved = Date.now()
  private socket?: Socket
  private key?: Buffer
  private sequence = 0
  private timers: NodeJS.Timeout[] = []
  private watchdog?: NodeJS.Timeout
  // The sound connection of RobOS's own firmware: what the server asked for and sent.
  wanted = ''
  spoken = Buffer.alloc(0)
  private sound?: Socket
  private soundReady = false
  private port = 0
  constructor(
    private invite: Pick<RobotInvitation, 'id' | 'token'>,
    private firmware = 'robot28-test',
    private feels = false,
  ) {}
  // Pairs the first time and proves the stored key afterwards.
  async connect(port: number) {
    this.port = port
    const socket = (this.socket = connect(port, '127.0.0.1'))
    // As the firmware does. Otherwise Linux can hold a report back for 40 ms.
    socket.setNoDelay(true)
    const lines = createInterface({ input: socket })[Symbol.asyncIterator]()
    const next = async () => String((await lines.next()).value).split('|')
    socket.on('error', () => {})
    const { id, token } = this.invite
    const dn = randomBytes(16).toString('hex')
    const secret = this.key ?? createHash('sha256').update(token).digest()
    const capabilities =
      'light,battery,distance,' + (this.feels ? 'orientation,encoderAngles,' : '') + 'encoderSpeeds'
    socket.write(
      [this.key ? 'HELLO' : 'ENROLL', linkVersion, id, dn, this.firmware, capabilities].join('|') + '\n',
    )
    const [kind, sn] = await next()
    if (kind !== 'CHAL') throw Error('Refused: ' + sn)
    socket.write('PROOF|' + proof(secret, this.key ? 'auth' : 'enroll', sn, dn) + '\n')
    const [answer] = await next()
    if (answer !== 'OK') throw Error('Refused')
    this.key ??= deriveKey(secret, sn, dn)
    this.sequence = 0
    this.motors = [0, 0]
    void (async () => {
      for await (const line of { [Symbol.asyncIterator]: () => lines }) this.receive(line)
      // A reset connection also ends the reading.
    })().catch(() => {})
    this.report()
    const timer = setInterval(() => this.report(), 100)
    this.timers.push(timer)
    socket.on('close', () => clearInterval(timer))
  }
  private receive(line: string) {
    const [kind, sequence, left, right, ttl] = line.split('|')
    if (kind === 'P') this.report(sequence)
    if (kind === 'M') {
      this.wanted = [left, right, ttl].join('|')
      if (left === '0' && right === '0') this.sound?.destroy()
      else if (!this.sound || this.sound.destroyed) this.openSound()
    }
    if (kind !== 'D' && kind !== 'S') return
    clearTimeout(this.watchdog)
    this.follow()
    this.motors = kind === 'D' ? [Number(left), Number(right)] : [0, 0]
    if (kind === 'D')
      this.watchdog = setTimeout(() => {
        this.follow()
        this.motors = [0, 0]
        this.report()
      }, Number(ttl))
    this.report()
  }
  // Two revolutions a minute for each percent of power, and wheels of 6.4 cm that are 12 cm apart.
  private follow() {
    const seconds = (Date.now() - this.moved) / 1000
    this.moved = Date.now()
    const turned = this.motors.map((power) => power * 12 * seconds)
    this.angles = this.angles.map((angle, i) => angle + turned[i])
    const heading = this.heading + ((turned[0] - turned[1]) * 3.2) / 12
    this.heading = ((((heading + 180) % 360) + 360) % 360) - 180
  }
  private openSound() {
    const sound = (this.sound = connect(this.port, '127.0.0.1'))
    this.soundReady = false
    const dn = randomBytes(16).toString('hex')
    sound.on('error', () => {})
    sound.write(['VOICE', linkVersion, this.invite.id, dn].join('|') + '\n')
    sound.once('data', (challenge) => {
      const sn = challenge.toString().trim().split('|')[1]
      sound.write('PROOF|' + proof(this.key!, 'voice', sn, dn) + '\n')
      // The server speaks first only after its one-line answer.
      sound.once('data', (answer) => {
        this.soundReady = true
        this.spoken = answer.subarray(answer.indexOf('\n') + 1)
        sound.on('data', (part) => (this.spoken = Buffer.concat([this.spoken, part])))
      })
    })
  }
  // Sends a block of the pretend microphone. Like the firmware, only once the server has answered:
  // it closes a connection that sends sound in the middle of the handshake.
  hear(block: Buffer) {
    if (this.soundReady && this.sound?.writable) this.sound.write(block)
  }
  report(ack = '0') {
    if (!this.socket?.writable) return
    const { light, battery, distance } = this.readings
    // Two revolutions a minute for each percent of power, as on the fake board.
    this.follow()
    const speeds = this.motors.map((power) => power * 2).join(',')
    const values = [
      light,
      '-',
      this.cell ? '-' : battery,
      distance,
      '-',
      this.feels ? '0,0,' + Math.round(this.heading) : '-',
      '-',
      '-',
      '-',
      this.feels ? this.angles.map(Math.round).join(',') : '-',
      speeds,
    ]
    if (this.cell) this.socket.write(['B', ++this.sequence, ...this.cell].join('|') + '\n')
    this.socket.write(
      ['T', ++this.sequence, ...values, this.motors.join(','), this.state, ack].join('|') + '\n',
    )
  }
  close() {
    this.timers.forEach(clearInterval)
    clearTimeout(this.watchdog)
    this.sound?.destroy()
    this.socket?.destroy()
  }
}

// A request to the server as an administrator.
type Call = (path: string, body?: unknown) => Promise<unknown>
export async function until(check: () => Promise<boolean>, ms = 5000) {
  for (const end = Date.now() + ms; !(await check()); await sleep(25))
    if (Date.now() > end) throw Error('Timed out')
}
export async function pairRobot(call: Call, firmware?: string, feels?: boolean) {
  const invite = (await call('/robot/invitations', {})) as RobotInvitation
  const robot = new TestRobot(invite, firmware, feels)
  await robot.connect(invite.port)
  await until(async () => ((await call('/robots')) as State).ready)
  return robot
}
