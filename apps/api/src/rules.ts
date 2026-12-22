import type { Rule, State, Action } from '@robos/protocol'
export class Rules {
  private memory = new Map<string, { matching: boolean; last: number; due: number }>()
  constructor(
    public rows: Rule[],
    private perform: (action: Action, trigger: Rule['trigger'], profile: Rule['recording']) => boolean,
    private log: (ok: boolean) => void,
  ) {}
  tick(s: State) {
    const date = new Date(s.time)
    for (const rule of this.rows) {
      if (!rule.enabled) {
        this.memory.delete(rule.id)
        continue
      }
      const state = this.memory.get(rule.id) || { matching: false, last: 0, due: 0 }
      const match = {
        battery: s.online && !s.stale && s.battery <= rule.value,
        distance: s.distance !== null && s.distance <= rule.value,
        motion: s.vision?.motion || false,
        object:
          s.vision?.objects.some((o) => o.label.toLowerCase() === rule.label?.toLowerCase()) || false,
        person: s.vision?.objects.some((o) => o.label.toLowerCase() === 'person') || false,
        offline: !s.online,
        time: date.getHours() * 60 + date.getMinutes() === rule.value,
        recording: s.recording !== null,
      }[rule.trigger]
      if (
        match &&
        !state.matching &&
        s.time - state.last >= rule.cooldown * 1000 &&
        !state.due &&
        (!rule.mode || s.mode === rule.mode)
      ) {
        state.due = s.time + rule.delay * 1000
      }
      state.matching = match
      if (state.due && s.time >= state.due) {
        state.due = 0
        state.last = s.time
        if (!rule.mode || s.mode === rule.mode)
          this.log(
            rule.actions
              .map((action) => this.perform(action, rule.trigger, rule.recording))
              .every(Boolean),
          )
      }
      this.memory.set(rule.id, state)
    }
  }
}
