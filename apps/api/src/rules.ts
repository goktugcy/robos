import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  ruleSet,
  sensorView,
  type Rule,
  type State,
  type Action,
  type RuleStatus,
} from '@robos/protocol'

const timestamp = z.number().int().nonnegative()
const clock = z.object({ matching: z.boolean(), last: timestamp, due: timestamp, next: timestamp })
const schedule = z.object({ rows: ruleSet, clocks: z.record(z.uuid(), clock) })
type Schedule = z.infer<typeof schedule>
type Clock = z.infer<typeof clock>

// Existing installations stored the rule array without any runtime state.
export const savedRules = z.union([
  schedule,
  ruleSet.transform((rows): Schedule => ({ rows, clocks: {} })),
])

function initial(rule: Rule, now: number): Clock {
  return {
    matching: false,
    last: 0,
    due: 0,
    next: rule.trigger === 'interval' ? now + rule.value * 1000 : 0,
  }
}
function advance(next: number, now: number, period: number) {
  return next + (Math.floor((now - next) / period) + 1) * period
}

// Sensor triggers follow the paired robot, or otherwise the bench CyberPi.
function matches(rule: Rule, s: State) {
  const { live, battery, distance, light, source } = sensorView(s)
  switch (rule.trigger) {
    case 'battery':
      return live && battery !== null && battery <= rule.value
    case 'distance':
      return live && distance !== null && distance <= rule.value
    case 'light':
      return live && light !== null && light <= rule.value
    case 'offline':
      // Without a paired device there is no connection to lose.
      return source !== null && !live
    case 'time': {
      const date = new Date(s.time)
      return date.getHours() * 60 + date.getMinutes() === rule.value
    }
    case 'recording':
      return s.recording !== null
    case 'motion':
      return !!s.vision?.motion
    case 'person':
    case 'object': {
      const label = rule.trigger === 'person' ? 'person' : rule.label?.toLowerCase()
      return !!s.vision?.objects.some((o) => o.label.toLowerCase() === label)
    }
    case 'interval':
      return false // A timer fires independently of sensor transitions.
  }
}

export class Rules {
  private clocks: Schedule['clocks'] = {}
  private pending = Promise.resolve()
  constructor(
    private current: Rule[],
    private perform: (action: Action, trigger: Rule['trigger'], profile: Rule['recording']) => boolean,
    private log: (ok: boolean, id: string) => void,
    private save: (snapshot: Schedule) => Promise<void> = async () => {},
  ) {}
  get rows() {
    return this.current
  }
  status(): RuleStatus {
    return Object.fromEntries(
      Object.entries(this.clocks).map(([id, { last, due, next }]) => [id, { last, due, next }]),
    )
  }
  async restore(saved: Schedule['clocks'], now = Date.now()) {
    let skipped = 0
    for (const r of this.rows) {
      if (!r.enabled) continue
      const state = saved[r.id] ? { ...saved[r.id] } : initial(r, now)
      if (state.due && state.due <= now) {
        state.due = 0
        skipped++
      }
      if (r.trigger === 'interval' && state.next <= now)
        state.next = advance(state.next, now, r.value * 1000)
      this.clocks[r.id] = state
    }
    if (!isDeepStrictEqual(saved, this.clocks)) await this.save({ rows: this.rows, clocks: this.clocks })
    return skipped
  }
  // Serialize edits with ticks so a deleted or edited rule cannot inherit an older job.
  private enqueue(work: () => Promise<void>) {
    const result = this.pending.then(work)
    this.pending = result.catch(() => {})
    return result
  }
  flush() {
    return this.pending
  }
  replace(rows: Rule[], now = Date.now()) {
    return this.enqueue(async () => {
      const clocks: Schedule['clocks'] = {}
      for (const rule of rows) {
        if (!rule.enabled) continue
        const prior = this.rows.find((r) => r.id === rule.id)
        clocks[rule.id] =
          this.clocks[rule.id] && isDeepStrictEqual(prior, rule)
            ? this.clocks[rule.id]
            : initial(rule, now)
      }
      await this.save({ rows, clocks })
      this.current = rows
      this.clocks = clocks
    })
  }
  tick(s: State) {
    return this.enqueue(async () => {
      const clocks = { ...this.clocks }
      const ready: Rule[] = []
      let changed = false
      for (const rule of this.rows) {
        if (!rule.enabled) continue
        const prior = this.clocks[rule.id]
        const state = prior ? { ...prior } : initial(rule, s.time)
        const permitted = !rule.mode || s.mode === rule.mode
        const match = matches(rule, s)
        let triggered = match && !state.matching
        state.matching = match
        if (state.next && s.time >= state.next) {
          state.next = advance(state.next, s.time, rule.value * 1000)
          triggered = true
        }
        if (
          triggered &&
          permitted &&
          !state.due &&
          (!state.last || s.time - state.last >= rule.cooldown * 1000)
        ) {
          state.due = s.time + rule.delay * 1000
        }
        if (state.due && s.time >= state.due) {
          state.due = 0
          if (permitted) {
            state.last = s.time
            ready.push(rule)
          }
        }
        if (!isDeepStrictEqual(state, prior)) {
          clocks[rule.id] = state
          changed = true
        }
      }
      if (!changed) return
      // Commit consumption before dispatch. A crash may skip work, but never replay it.
      await this.save({ rows: this.rows, clocks })
      this.clocks = clocks
      for (const rule of ready) {
        const ok = rule.actions.map((a) => this.perform(a, rule.trigger, rule.recording)).every(Boolean)
        this.log(ok, rule.id)
      }
    })
  }
}
