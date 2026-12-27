import type { Activity, ActivityKind, State } from '@robos/protocol'

type Store = {
  saveActivity(activity: Omit<Activity, 'id'> & { id: number | null }): Promise<number>
}
type Open = Omit<Activity, 'id'> & { id: number | null }
// Shorter ones are not worth a line, such as the seconds between two drives. The server looks once
// a second, sometimes a little early, so three looks can span less than two seconds.
const leastMs: Record<ActivityKind, number> = {
  drive: 1500,
  ai: 1500,
  charge: 60000,
  standby: 60000,
  idle: 60000,
}
// A robot that is back this soon goes on with what it did.
const gapMs = 20000
const saveMs = 15000

// What the robot does now, or null while it is away.
export function doing(s: State): ActivityKind | null {
  if (!s.robot.online) return null
  if (s.autopilot) return 'ai'
  if (s.owner) return 'drive'
  if (s.charge === 'charging' || s.charge === 'full') return 'charge'
  return s.power.rest ? 'standby' : 'idle'
}

// Divides the robot's time into activities and sums each one up. The open one is written now and
// then, so a crash costs only its last seconds.
export class Journal {
  private open: Open | null = null
  private savedAt = 0
  private impact = 0
  private speedAt = 0
  private work = Promise.resolve()
  constructor(
    private store: Store,
    private failed: (err: unknown) => void,
  ) {}
  get kind() {
    return this.open?.kind ?? null
  }
  get current() {
    return this.open?.id ?? null
  }
  tick(s: State, now = Date.now()) {
    const kind = doing(s)
    if (!kind) {
      if (this.open && now - this.open.end > gapMs) this.close()
      return
    }
    const who = kind === 'drive' || kind === 'ai' ? s.owner : null
    let { open } = this
    if (open && (open.kind !== kind || open.who !== who || now - open.end > gapMs)) {
      this.close()
      open = null
    }
    if (!open) {
      const facts = { who, battery: null, meters: 0, top: null, nearest: null, impacts: 0 }
      open = this.open = { id: null, kind, start: now, end: now, ...facts }
      this.savedAt = 0
      this.impact = s.impact?.id ?? 0
    }
    open.end = now
    if (s.battery !== null) open.battery = [open.battery?.[0] ?? s.battery, s.battery]
    if (s.distance !== null) open.nearest = Math.min(open.nearest ?? Infinity, s.distance)
    if (s.impact && s.impact.id !== this.impact) {
      this.impact = s.impact.id
      open.impacts++
    }
    if (now - open.start >= leastMs[kind] && now - this.savedAt >= saveMs) this.save(open)
  }
  // Each report of the robot, for the way it covers.
  moved(speed: number | null, time: number) {
    const seconds = Math.min(1, (time - this.speedAt) / 1000)
    this.speedAt = time
    if (!this.open || speed === null) return
    this.open.meters += speed * seconds
    this.open.top = Math.max(this.open.top ?? 0, speed)
  }
  private save(open: Open) {
    this.savedAt = open.end
    this.work = this.work
      .then(async () => {
        open.id = await this.store.saveActivity({ ...open, meters: Math.round(open.meters * 10) / 10 })
      })
      .catch(this.failed)
  }
  private close() {
    const { open } = this
    this.open = null
    if (open && open.end - open.start >= leastMs[open.kind]) this.save(open)
  }
  // Forgets the open activity, whose samples are being deleted. A new one starts at once.
  async restart(erase: () => Promise<unknown>) {
    this.open = null
    const done = this.work.then(erase)
    this.work = done.then(() => {}).catch(() => {})
    await done
  }
  async stop() {
    this.close()
    await this.work
  }
}
