import { z } from 'zod'
import { placeName, type Detection, type HomeMap, type Landmark } from '@robos/protocol'

// A position and heading: centimetres, x ahead and y to the right, and degrees to the right.
type Pose = [x: number, y: number, heading: number]
const radians = Math.PI / 180
export const compose = (a: Pose, b: Pose): Pose => {
  const cos = Math.cos(a[2] * radians),
    sin = Math.sin(a[2] * radians)
  return [a[0] + b[0] * cos - b[1] * sin, a[1] + b[0] * sin + b[1] * cos, a[2] + b[2]]
}
// Where b is, as seen from a.
export const from = (a: Pose, b: Pose): Pose => {
  const cos = Math.cos(a[2] * radians),
    sin = Math.sin(a[2] * radians),
    x = b[0] - a[0],
    y = b[1] - a[1]
  return [x * cos + y * sin, y * cos - x * sin, b[2] - a[2]]
}
const wrap = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180
const far = (a: Pose, b: Pose) => Math.hypot(a[0] - b[0], a[1] - b[1])

const tyreCm = 6.4 * Math.PI
// A new spot after this way or turn.
const stepCm = 40,
  stepDegrees = 35
const mostSpots = 1000,
  mostRays = 40
// The distance sensor's readings beyond this say little about where something is.
const reachCm = 200
const squareCm = 10
// Pictures with fewer corners, such as of an empty wall, show no place.
const fewCorners = 60
const furniture = [
  'couch',
  'bed',
  'tv',
  'toilet',
  'sink',
  'refrigerator',
  'oven',
  'microwave',
  'dining table',
  'chair',
  'potted plant',
  'cabinet',
  'desk',
  'coffee table',
  'nightstand',
  'bathtub',
  'washing machine',
  'dishwasher',
  'piano',
]

const number = z.number().finite()
const pose = z.tuple([number, number, number])
const saved = z.object({
  next: z.number().int(),
  // Where the robot measured, what it saw there and the obstacles around: heading and distance
  // from a point near the spot. Distance 0 is open space.
  spots: z.array(
    z.object({
      id: z.number().int(),
      pose,
      view: z.boolean(),
      rays: z.array(z.tuple([number, number, number, number])),
      things: z.array(z.string()),
    }),
  ),
  // How two spots lie to each other, by the wheels and the gyro or by a recognised view.
  links: z.array(z.object({ a: z.number(), b: z.number(), way: pose, seen: z.boolean() })),
  places: z.array(z.object({ id: z.number().int(), name: placeName, spot: z.number().int() })),
  recognised: z.number().int(),
})
type Saved = z.infer<typeof saved>
type Spot = Saved['spots'][number]
export type Report = {
  time: number
  angles: readonly number[] | undefined
  motors: readonly number[]
  heading: number | undefined
  distance: number | 'outOfRange' | undefined
}
export type Sight = {
  view: string
  corners: number
  matches: { id: number; count: number; turn: number; scale: number }[]
}

// Least squares over differences: values such that v[b] - v[a] is near `wanted` on every edge, the
// heavier the edge the nearer. The first value stays. Conjugate gradients, exact after few steps.
export function relax(
  start: number[],
  edges: { a: number; b: number; wanted: number; weight: number }[],
) {
  const n = start.length
  const x = start.slice(),
    rest = new Float64Array(n)
  for (const { a, b, wanted, weight } of edges) {
    const miss = weight * (wanted - (x[b] - x[a]))
    rest[b] += miss
    rest[a] -= miss
  }
  rest[0] = 0
  const step = rest.slice()
  let size = rest.reduce((sum, v) => sum + v * v, 0)
  const enough = size * 1e-14 + 1e-18
  for (let round = 0; round < 2 * n && size > enough; round++) {
    const push = new Float64Array(n)
    for (const { a, b, weight } of edges) {
      const force = weight * (step[b] - step[a])
      push[b] += force
      push[a] -= force
    }
    push[0] = 0
    const along = size / step.reduce((sum, v, i) => sum + v * push[i], 0)
    let next = 0
    for (let i = 0; i < n; i++) {
      x[i] += along * step[i]
      rest[i] -= along * push[i]
      next += rest[i] * rest[i]
    }
    for (let i = 0; i < n; i++) step[i] = rest[i] + (next / size) * step[i]
    size = next
  }
  return x
}

// Makes a map of the home from what the robot measures while it drives, whoever drives it: the way
// by its wheels and gyro, which drifts, obstacles by the distance sensor, and places the camera
// recognises, which take the drift out again. It never moves the robot.
export class Mapper {
  recording = false
  // Changed since it was last kept.
  changed = false
  lost: boolean
  private data: Saved
  private spots = new Map<number, Spot>()
  // The robot, as seen from the spot it was at last.
  private base: Spot | null
  private way: Pose = [0, 0, 0]
  // The way by wheels and gyro alone, and what it was lately: a picture shows the past.
  private raw: Pose = [0, 0, 0]
  private past: { time: number; raw: Pose }[] = []
  private last: { angles: readonly number[]; heading: number; time: number } | null = null
  private signs = [
    { sign: 1, time: 0 },
    { sign: 1, time: 0 },
  ]
  private rayed: Pose | null = null
  private lookedAt: Pose | null = null
  // How wrong the position and the heading can be by now.
  private doubt = { cm: 0, degrees: 0 }
  // Places recognised where the robot cannot be. Several that agree are right after all.
  private claim: { pose: Pose; raw: Pose; times: number } | null = null
  private unseen = 0
  // Centimetres and turns driven in all, and what they were when the robot left each spot.
  private run = 0
  private visited = new Map<number, number>()
  private drawn: { until: number; area: HomeMap['area']; things: Landmark[] } | null = null
  constructor(kept?: unknown) {
    const found = saved.safeParse(kept)
    this.data = found.success ? found.data : { next: 1, spots: [], links: [], places: [], recognised: 0 }
    for (const spot of this.data.spots) this.spots.set(spot.id, spot)
    this.base = this.data.spots.at(-1) ?? null
    this.lost = !!this.base
  }
  get kept(): Saved {
    return this.data
  }
  get full() {
    return this.data.spots.length >= mostSpots
  }
  get views() {
    return this.data.spots.filter((s) => s.view).map((s) => s.id)
  }
  private get pose(): Pose {
    return this.base ? compose(this.base.pose, this.way) : this.way
  }
  clear() {
    this.data = { next: this.data.next, spots: [], links: [], places: [], recognised: 0 }
    this.spots.clear()
    this.visited.clear()
    this.base = this.claim = this.rayed = this.lookedAt = this.drawn = null
    this.way = [0, 0, 0]
    this.recording = this.lost = false
    this.changed = true
  }
  private touch() {
    this.changed = true
    this.drawn = null
  }
  // One report of the robot. Also while no map is made, to know where the robot is.
  report({ time, angles, motors, heading, distance }: Report) {
    if (!angles || heading === undefined) return
    const { last } = this
    this.last = { angles, heading, time }
    motors.forEach((power, i) => {
      if (power) this.signs[i] = { sign: Math.sign(power), time }
    })
    if (!last) return
    // Switched off and on again, perhaps somewhere else: both counters begin anew.
    if (angles.every((a) => Math.abs(a) < 5) && last.angles.some((a) => Math.abs(a) > 90)) {
      this.lost = !!this.base
      this.claim = null
      return
    }
    // The counters tell no direction that is documented, so it is that of the motors.
    const cm =
      (angles.reduce((sum, angle, i) => {
        const { sign, time: at } = this.signs[i]
        return sum + Math.abs(angle - last.angles[i]) * (time - at < 800 ? sign : 1)
      }, 0) /
        720) *
      tyreCm
    const turned = wrap(heading - last.heading)
    const half = (turned / 2) * radians
    const move: Pose = [cm * Math.cos(half), cm * Math.sin(half), turned]
    this.raw = compose(this.raw, move)
    this.way = compose(this.way, move)
    this.past.push({ time, raw: this.raw })
    if (this.past.length > 30) this.past.shift()
    const drift = Math.abs(cm) * 0.08 + Math.abs(turned) * 0.02
    this.run += drift
    this.doubt.cm += drift
    if (this.base) this.visited.set(this.base.id, this.run)
    this.doubt.degrees += Math.abs(cm) * 0.01 + Math.abs(turned) * 0.02
    if (!this.recording || this.lost || !this.base || distance === undefined) return
    const { rayed, base } = this
    if (rayed && far(rayed, this.raw) < 4 && Math.abs(rayed[2] - this.raw[2]) < 5) return
    this.rayed = this.raw
    const cmAway = distance === 'outOfRange' || distance > reachCm ? 0 : Math.max(1, distance)
    base.rays.push(this.way.concat(cmAway).map(Math.round) as Spot['rays'][number])
    if (base.rays.length > mostRays) base.rays.shift()
    this.touch()
  }
  // Whether a picture is worth looking at now.
  get curious() {
    if (!this.last || (!this.base && !this.recording)) return false
    if (!this.base || !this.lookedAt) return true
    const moved = far(this.lookedAt, this.raw),
      turned = Math.abs(this.lookedAt[2] - this.raw[2])
    return this.lost ? moved > 10 || turned > 15 : moved > stepCm * 0.7 || turned > stepDegrees * 0.8
  }
  // The spots whose views the picture is compared with: those the robot can be near. Undefined for
  // all of them.
  get near() {
    if (this.lost || this.unseen >= 8) return undefined
    const { pose } = this
    const reach = 60 + this.doubt.cm
    return this.data.spots
      .filter((s) => s.view && far(s.pose, pose) < reach)
      .sort((a, b) => far(a.pose, pose) - far(b.pose, pose))
      .slice(0, 24)
      .map((s) => s.id)
  }
  // What a picture taken at `time` showed. Returns the number of the new spot to keep the view by.
  look(time: number, sight: Sight | null, objects: Detection[] = []): number | null {
    const raw = this.past.findLast((p) => p.time <= time)?.raw ?? this.past[0]?.raw ?? this.raw
    // From the robot now to where it was then.
    const back = from(this.raw, raw)
    this.lookedAt = this.raw
    if (!this.base) {
      if (!this.recording) return null
      this.raw = this.way = [0, 0, 0]
      this.past = []
      this.rayed = null
      this.doubt = { cm: 0, degrees: 0 }
      this.lookedAt = this.raw
      return this.add([0, 0, 0], sight, objects)
    }
    const best = this.recognise(back, sight?.matches ?? [], raw)
    this.unseen = best ? 0 : this.unseen >= 8 ? 0 : this.unseen + 1
    if (this.lost || !this.recording) return null
    const then = compose(this.way, back)
    if (far(then, [0, 0, 0]) < stepCm * 0.7 && Math.abs(then[2]) < stepDegrees * 0.8) {
      this.note(this.base, objects)
      return null
    }
    if (this.full) {
      this.recording = false
      return null
    }
    const kept = this.add(then, sight, objects)
    // The robot has gone on since the picture.
    this.way = from(back, [0, 0, 0])
    return kept
  }
  private note(spot: Spot, objects: Detection[]) {
    for (const { label, score } of objects)
      if (score >= 0.6 && furniture.includes(label.toLowerCase()) && !spot.things.includes(label)) {
        spot.things.push(label)
        this.touch()
      }
  }
  private add(way: Pose, sight: Sight | null, objects: Detection[]) {
    const id = this.data.next++
    const view = !!sight && sight.corners >= fewCorners
    const spot: Spot = {
      id,
      pose: this.base ? compose(this.base.pose, way) : [0, 0, 0],
      view,
      rays: [],
      things: [],
    }
    if (this.base) this.data.links.push({ a: this.base.id, b: id, way, seen: false })
    this.data.spots.push(spot)
    this.spots.set(id, spot)
    this.base = spot
    this.way = [0, 0, 0]
    this.note(spot, objects)
    this.touch()
    return view ? id : null
  }
  // Sets the position right by a view that was recognised. True when it was used.
  private recognise(back: Pose, matches: Sight['matches'], raw: Pose) {
    const then = compose(this.pose, back)
    const found = matches.flatMap((m) => {
      const spot = this.spots.get(m.id)
      return spot ? [{ ...m, spot, pose: compose(spot.pose, [0, 0, m.turn]) }] : []
    })
    if (!found.length) return false
    const fits = (pose: Pose) =>
      !this.lost &&
      far(pose, then) < 50 + this.doubt.cm &&
      Math.abs(wrap(pose[2] - then[2])) < 12 + this.doubt.degrees
    // How far off the robot can be from a spot. It knows well where the last ones were, so that
    // seeing them again says nothing new, and an older one is worth more.
    const doubtful = (spot: Spot) =>
      Math.min(this.doubt.cm, this.run - (this.visited.get(spot.id) ?? -Infinity))
    const possible = found.filter((m) => fits(m.pose))
    let best = possible.find((m) => doubtful(m.spot) > 15) ?? possible[0]
    let cm = best ? doubtful(best.spot) : Infinity
    if (best) this.claim = null
    else {
      // Rooms can look alike. A second and a third view have to say the same.
      const { claim } = this
      const [first] = found
      const expected = claim && compose(claim.pose, from(claim.raw, raw))
      const agrees =
        expected && far(expected, first.pose) < 60 && Math.abs(wrap(expected[2] - first.pose[2])) < 20
      const times = agrees ? claim!.times + 1 : 1
      this.claim = { pose: first.pose, raw, times }
      if (times < (this.lost ? 2 : 3)) return false
      best = first
      cm = Infinity
      this.claim = null
    }
    const { spot, pose, turn } = best
    const base = this.base!
    if (this.recording && !this.lost) {
      const way = compose(compose(this.way, back), from([0, 0, turn], [0, 0, 0]))
      const known = this.data.links.some(
        ({ a, b }) => (a === base.id && b === spot.id) || (b === base.id && a === spot.id),
      )
      if (cm > 15 && spot !== base && !known) {
        this.data.links.push({ a: base.id, b: spot.id, way, seen: true })
        this.data.recognised++
        this.solve()
        this.doubt = { cm: 10, degrees: 2 }
        cm = 0
      }
    }
    if (cm > 0) {
      // The view was seen from near its spot, not exactly from it. So the less the robot can be
      // off, the less it is moved there.
      const all = this.lost || cm === Infinity
      const degrees = all ? 1 : (this.doubt.degrees * cm) / this.doubt.cm
      const part = all ? 1 : cm ** 2 / (cm ** 2 + 25 ** 2),
        turnPart = all ? 1 : degrees ** 2 / (degrees ** 2 + 3 ** 2)
      const fixed: Pose = [
        then[0] + (pose[0] - then[0]) * part,
        then[1] + (pose[1] - then[1]) * part,
        then[2] + wrap(pose[2] - then[2]) * turnPart,
      ]
      this.way = from(base.pose, compose(fixed, from(back, [0, 0, 0])))
      this.doubt = all
        ? { cm: 25, degrees: 3 }
        : {
            cm: this.doubt.cm * Math.sqrt(1 - part),
            degrees: this.doubt.degrees * Math.sqrt(1 - turnPart),
          }
      this.lost = false
    }
    const now = this.pose
    // Going on from the spot that was recognised keeps the way short and adds no second one there.
    const near = from(spot.pose, now)
    if (far(near, [0, 0, 0]) < stepCm * 1.5) {
      this.base = spot
      this.way = [near[0], near[1], wrap(near[2])]
    }
    return true
  }
  // Lays all spots so that they agree best with every way between them: first the headings, then
  // the positions.
  private solve() {
    const { spots, links } = this.data
    const index = new Map(spots.map((s, i) => [s.id, i]))
    const ends = links.map(({ a, b, way, seen }) => ({
      a: index.get(a)!,
      b: index.get(b)!,
      way,
      cm: seen ? 25 : 2 + Math.hypot(way[0], way[1]) * 0.06,
      degrees: seen ? 3 : 0.5 + Math.abs(way[2]) * 0.03,
    }))
    const headings = relax(
      spots.map((s) => s.pose[2]),
      ends.map(({ a, b, way, degrees }) => {
        const now = spots[b].pose[2] - spots[a].pose[2]
        return { a, b, wanted: now + wrap(way[2] - now), weight: 1 / degrees ** 2 }
      }),
    )
    const [xs, ys] = [0, 1].map((axis) =>
      relax(
        spots.map((s) => s.pose[axis]),
        ends.map(({ a, b, way, cm }) => ({
          a,
          b,
          wanted: compose([0, 0, headings[a]], way)[axis],
          weight: 1 / cm ** 2,
        })),
      ),
    )
    spots.forEach((s, i) => (s.pose = [xs[i], ys[i], headings[i]]))
    this.touch()
  }
  // The name belongs to the spot, so it moves along when the map is set right.
  name(name: string) {
    if (!this.base || this.lost) return null
    const { places } = this.data
    const place = { id: this.data.next++, name, spot: this.base.id }
    this.data.places = [...places.filter((p) => p.name !== name), place].slice(-50)
    this.touch()
    return place.id
  }
  rename(id: number, name: string | null) {
    const { places } = this.data
    if (!places.some((p) => p.id === id)) return false
    this.data.places = places.flatMap((p) => (p.id !== id ? [p] : name ? [{ ...p, name }] : []))
    this.touch()
    return true
  }
  private draw() {
    const score = new Map<string, number>()
    const mark = (x: number, y: number, by: number) => {
      const key = Math.floor(x / squareCm) + ':' + Math.floor(y / squareCm)
      score.set(key, Math.max(-6, Math.min(8, (score.get(key) ?? 0) + by)))
    }
    for (const spot of this.data.spots) {
      mark(spot.pose[0], spot.pose[1], -4)
      for (const [x, y, heading, cm] of spot.rays) {
        const at = compose(spot.pose, [x, y, heading])
        const cos = Math.cos(at[2] * radians),
          sin = Math.sin(at[2] * radians)
        // The robot itself was here.
        mark(at[0], at[1], -4)
        for (let d = squareCm; d < (cm || reachCm / 2) - squareCm / 2; d += squareCm)
          mark(at[0] + d * cos, at[1] + d * sin, -1)
        if (cm) mark(at[0] + cm * cos, at[1] + cm * sin, 3)
      }
    }
    if (!score.size) return null
    const squares = [...score].map(([key, value]) => [...key.split(':').map(Number), value])
    const left = squares.reduce((least, s) => Math.min(least, s[0]), Infinity),
      top = squares.reduce((least, s) => Math.min(least, s[1]), Infinity),
      right = squares.reduce((most, s) => Math.max(most, s[0]), -Infinity),
      bottom = squares.reduce((most, s) => Math.max(most, s[1]), -Infinity)
    // A home is smaller than this. Anything else is a mistake, and no reason to fill the memory.
    if (right - left > 600 || bottom - top > 600) return null
    const rows = Array.from({ length: bottom - top + 1 }, () => Array(right - left + 1).fill('.'))
    for (const [x, y, value] of squares) if (value) rows[y - top][x - left] = value > 0 ? '#' : ' '
    return {
      x: left * squareCm,
      y: top * squareCm,
      size: squareCm,
      rows: rows.map((r) => r.join('')),
    }
  }
  private landmarks() {
    const groups: { label: string; x: number; y: number; times: number }[] = []
    for (const { pose, things } of this.data.spots)
      for (const label of things) {
        const near = groups.find(
          (g) => g.label === label && Math.hypot(g.x - pose[0], g.y - pose[1]) < 150,
        )
        if (!near) groups.push({ label, x: pose[0], y: pose[1], times: 1 })
        else {
          near.times++
          near.x += (pose[0] - near.x) / near.times
          near.y += (pose[1] - near.y) / near.times
        }
      }
    // Seen once can be a mistake of the analysis.
    return groups
      .filter((g) => g.times > 1)
      .map(({ label, x, y }) => ({ label, x: Math.round(x), y: Math.round(y) }))
  }
  state(sees: boolean, now = Date.now()): HomeMap {
    if (!this.drawn || this.drawn.until < now)
      this.drawn = { until: now + 60000, area: this.draw(), things: this.landmarks() }
    const { pose } = this
    return {
      recording: this.recording,
      lost: this.lost,
      full: this.full,
      spots: this.data.spots.length,
      recognised: this.data.recognised,
      sees,
      pose:
        this.base && !this.lost
          ? { x: Math.round(pose[0]), y: Math.round(pose[1]), heading: Math.round(wrap(pose[2])) }
          : null,
      area: this.drawn.area,
      places: this.data.places.flatMap(({ id, name, spot }) => {
        const at = this.spots.get(spot)?.pose
        return at ? [{ id, name, x: Math.round(at[0]), y: Math.round(at[1]) }] : []
      }),
      things: this.drawn.things,
    }
  }
}

const sight = z.object({
  view: z.string().max(60000),
  corners: z.number().int().min(0),
  matches: z
    .array(
      z.object({
        id: z.number().int(),
        count: z.number(),
        turn: z.number(),
        scale: z.number().positive(),
      }),
    )
    .max(8),
  known: z.number().int(),
})
type Service = { url?: string; key?: string }
type Views = {
  mapViews: () => Promise<{ id: number; view: string }[]>
  saveMapView: (id: number, view: string) => Promise<void>
  clearMapViews: () => Promise<unknown>
}
// Shows the mapper's pictures to the analysis service, which compares them with the known views. It
// keeps those in memory only, so it is given them again after a restart.
export class MapEyes {
  sees = false
  // How many views the service has been given. Null before that, and when it may have lost them.
  private known: number | null = null
  private busy = false
  private next = 0
  // Counts the maps, so that an answer never lands in the next one.
  private round = 0
  constructor(
    private mapper: Mapper,
    private service: Service,
    private store: Views,
  ) {}
  private async ask(path: string, method: string, body: Uint8Array<ArrayBuffer> | string) {
    const response = await fetch(this.service.url + path, {
      method,
      body,
      redirect: 'error',
      headers: {
        authorization: 'Bearer ' + this.service.key,
        'content-type': typeof body === 'string' ? 'application/json' : 'image/jpeg',
      },
      signal: AbortSignal.timeout(typeof body === 'string' ? 20000 : 5000),
    })
    if (!response.ok) throw Error('map')
    return response.json()
  }
  private async give(path: string, views: Record<number, string>) {
    return z.object({ known: z.number() }).parse(await this.ask(path, 'PUT', JSON.stringify(views)))
      .known
  }
  async clear() {
    this.round++
    this.known = null
    this.mapper.clear()
    await this.store.clearMapViews()
  }
  async tick(
    capture: () => Promise<{ jpeg: Buffer; time: number }>,
    objects: () => Detection[],
    now = Date.now(),
  ) {
    const { mapper } = this
    if (!mapper.curious || this.busy || now < this.next) return
    this.busy = true
    const { round } = this
    let time = now
    try {
      const picture = await capture()
      time = picture.time
      if (!this.service.url || !this.service.key) throw Error('map')
      if (this.known === null) {
        const known = new Set(mapper.views)
        const views = (await this.store.mapViews()).filter(({ id }) => known.has(id))
        const part = (at: number) =>
          Object.fromEntries(views.slice(at, at + 100).map(({ id, view }) => [id, view]))
        let given = await this.give('/views?fresh=true', part(0))
        for (let at = 100; at < views.length; at += 100) given = await this.give('/views', part(at))
        this.known = given
      }
      const { near } = mapper
      const found = sight.parse(
        // Without a number the service compares with every view. No view has the number 0.
        await this.ask(
          '/view' + (near ? '?near=' + (near.join(',') || '0') : ''),
          'POST',
          new Uint8Array(picture.jpeg),
        ),
      )
      this.sees = true
      if (round !== this.round) return
      // The service was started again and knows nothing.
      if (found.known !== this.known) {
        this.known = null
        return
      }
      const id = mapper.look(time, found, objects())
      if (id === null) return
      await this.store.saveMapView(id, found.view)
      this.known = await this.give('/views', { [id]: found.view })
    } catch {
      this.sees = false
      this.known = null
      this.next = now + 5000
      // The way and the obstacles are worth something without the camera too.
      if (round === this.round) mapper.look(time, null)
    } finally {
      this.busy = false
    }
  }
}
