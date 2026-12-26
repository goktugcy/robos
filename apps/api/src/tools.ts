import {
  moveLimits,
  placeName,
  robotSounds,
  sensorView,
  type Action,
  type Change,
  type HomeMap,
  type RobotSound,
  type State,
} from '@robos/protocol'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import type { Autopilot, Moved } from './autopilot'

export type ToolContent =
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
export type ToolResult = { content: ToolContent[]; isError?: boolean }
type Host = {
  state: () => State
  autopilot: Autopilot
  pictures: () => boolean
  frame: () => Promise<Buffer>
  photo: () => Promise<string>
  configure: (change: Change) => Promise<unknown>
  play: (sound: RobotSound) => string | null
  perform: (action: Action) => boolean
  // What the camera analysis can recognise.
  labels: () => Promise<string[]>
  map: {
    state: () => HomeMap
    record: (on: boolean) => boolean
    name: (name: string) => number | null
  }
  // Every use of a tool that does something, for the activity log and the chat.
  done: (who: string, step: string) => void
}
type Tool = {
  description: string
  input: z.ZodObject
  run: (input: never, signal: AbortSignal | undefined, who: string) => Promise<ToolResult | string>
}
const text = (value: string, isError = false): ToolResult => ({
  content: [{ type: 'text', text: value }],
  ...(isError && { isError }),
})
const refusal = (why: string) => text(why, true)
const noPermission =
  'Not allowed: the user has to open the driving permission in the RobOS panel first (Start driving, then Let the assistant drive). Ask them to; do not try again until they say so.'
const busy = 'The robot is still at its task. Use wait until it ends, or stop first.'
const ends: Record<Moved['end'], string> = {
  done: 'Finished.',
  time: 'Stopped by the time limit before the requested amount.',
  obstacle: 'Stopped by the obstacle brake: something is in front of the robot.',
  stuck: 'Stopped because the wheels were driven but did not turn: something holds the robot.',
  cancelled: 'Stopped: the driver took over or the permission ended.',
}

const moveInput = z.object({
  direction: z.enum(['forward', 'back']),
  centimeters: z.number().min(1).max(moveLimits.forward),
})
const turnInput = z.object({
  direction: z.enum(['left', 'right']),
  degrees: z.number().min(5).max(moveLimits.turn),
})
const lightsInput = z.object({
  color: z
    .string()
    .regex(/^#[a-fA-F0-9]{6}$/)
    .describe('LED colour such as #ff0000')
    .optional(),
  eyes: z.number().int().min(0).max(100).describe('Brightness of the eyes in percent').optional(),
  floor: z.enum(['off', 'red', 'green', 'blue']).describe('Light under the robot').optional(),
})
const soundInput = z.object({ sound: z.enum(robotSounds) })
const textInput = z.object({ text: z.string().min(1).max(80) })
const minutesInput = z.number().min(0.5).max(15).optional()
// The steps of run_steps are the tools themselves, named by `do`.
const step = <N extends string, T extends z.ZodRawShape>(name: N, input: z.ZodObject<T>) =>
  z.object({ do: z.literal(name), ...input.shape }).strict()
const stepInput = z.discriminatedUnion('do', [
  step('move', moveInput),
  step('turn', turnInput),
  step('set_lights', lightsInput),
  step('play_sound', soundInput),
  step('show_text', textInput),
  step('take_photo', z.object({})),
  step('wait', z.object({ seconds: z.number().min(0.1).max(30) })),
])
// A list of steps ends after this time, well before a client gives up on the call.
const longestListMs = 120000

// Everything an assistant can do with the robot. The panel's chat and Hermes Agent use the same
// list. There is no tool for the emergency latch, pairing, accounts, rules or files.
export function robotTools(host: Host) {
  const tool = <T extends z.ZodObject>(
    description: string,
    input: T,
    run: (
      input: z.infer<T>,
      signal: AbortSignal | undefined,
      who: string,
    ) => Promise<ToolResult | string>,
  ): Tool => ({ description, input: input.strict() as z.ZodObject, run: run as Tool['run'] })
  async function drive(
    direction: 'forward' | 'back' | 'left' | 'right',
    amount: number,
    signal?: AbortSignal,
  ) {
    const s = host.state()
    if (!s.ready) return refusal('The robot is not ready: it is offline, stopped or nearly empty.')
    if (!host.autopilot.permission) return refusal(noPermission)
    if (host.autopilot.permission.task) return refusal(busy)
    const work = host.autopilot.run({ direction, amount }, signal)
    if (!work) return refusal('Another movement is still running.')
    const { end, measured } = await work
    const unit = direction === 'left' || direction === 'right' ? 'degrees' : 'cm'
    const { distance } = sensorView(host.state())
    return text(
      [
        ends[end],
        measured === null ? 'The robot did not measure how far.' : `Measured about ${measured} ${unit}.`,
        distance === null ? '' : `Free space ahead: ${Math.round(distance)} cm.`,
      ]
        .filter(Boolean)
        .join(' '),
      end !== 'done',
    )
  }
  function begin(start: () => boolean, minutes?: number) {
    const s = host.state()
    if (!s.ready) return refusal('The robot is not ready: it is offline, stopped or nearly empty.')
    const { permission } = host.autopilot
    if (!permission) return refusal(noPermission)
    if (permission.task || permission.moving) return refusal(busy)
    if (!start()) return refusal('The robot does not measure the distance ahead now, so it stays.')
    const left = (permission.until - Date.now()) / 60000
    return `Started; it goes on by itself for up to ${Math.max(1, Math.round(Math.min(minutes ?? left, left)))} minutes. It cannot see stairs or edges: remind the user.`
  }
  const tools: Record<string, Tool> = {
    get_status: tool(
      "Read the robot's sensors and state: battery, distance to the next obstacle, heading, light, what the camera analysis sees, power mode, recording, and whether you may drive. Missing values are null: say so, never guess them.",
      z.object({}),
      async () => {
        const s = host.state(),
          view = sensorView(s)
        const permission = host.autopilot.permission
        return JSON.stringify({
          online: s.online && !s.stale,
          emergencyStop: s.emergency,
          batteryPercent: view.battery,
          charging: s.charge,
          obstacleCm: view.outOfRange ? 'nothing in range' : view.distance,
          stopsAtCm: s.threshold,
          headingDegrees: s.heading,
          lightPercent: view.light,
          powerMode: s.mode,
          speedMetersPerSecond: s.speed,
          cameraOnline: s.camera,
          recording: s.recording !== null,
          // Null while the analysis is off or has nothing fresh.
          cameraSees:
            s.vision?.objects.map((o) => ({
              what: o.label,
              surePercent: Math.round(o.score * 100),
              where: ['left', 'middle', 'right'][Math.min(2, Math.floor((o.x + o.w / 2) * 3))],
              heightPercent: Math.round(o.h * 100),
            })) ?? null,
          mayDrive: !!permission,
          task: permission?.task ?? null,
          lastTask: host.autopilot.last,
          mayDriveForSeconds: permission ? Math.round((permission.until - Date.now()) / 1000) : 0,
        })
      },
    ),
    look: tool("Get the current picture of the robot's front camera.", z.object({}), async () => {
      if (!host.pictures())
        return refusal(
          'The user has not allowed assistants to see pictures. get_status lists what the analysis recognises.',
        )
      const picture = await host.frame().catch(() => null)
      if (!picture) return refusal('The camera is offline.')
      return {
        content: [{ type: 'image', data: picture.toString('base64'), mimeType: 'image/jpeg' }],
      }
    }),
    move: tool(
      `Drive straight, slowly and once. At most ${moveLimits.forward} cm forward or ${moveLimits.back} cm back; there is no sensor behind the robot. Needs the user's driving permission. Check obstacleCm in get_status before driving forward, and make several short moves instead of planning far.`,
      moveInput,
      ({ direction, centimeters }, signal) => drive(direction, centimeters, signal),
    ),
    turn: tool(
      `Turn on the spot, at most ${moveLimits.turn} degrees. Needs the user's driving permission.`,
      turnInput,
      ({ direction, degrees }, signal) => drive(direction, degrees, signal),
    ),
    explore: tool(
      "Wander around by itself, for requests such as 'drive around', 'explore' or 'patrol'. Returns at once while the robot goes on: driving without a pause, faster in the open and slower near things, bending away from obstacles, until the time or the user's driving permission is up. Leave out minutes to use the whole permission. get_status, look, wait, lights, sound and photos work meanwhile, and stop ends it. It cannot see stairs or edges.",
      z.object({ minutes: minutesInput }),
      async ({ minutes }) => begin(() => host.autopilot.explore(minutes), minutes),
    ),
    go_to: tool(
      'Find something with the camera analysis, turn to it and drive up to it without stopping; with follow, keep following it. Returns at once while the robot goes on by itself; use wait for the end, and read lastTask in get_status: reached, lost, stuck, time. It searches all around first. object is an English name as the analysis uses it, such as person, dog, cat, cup, bottle, chair or sports ball.',
      z.object({
        object: z.string().trim().toLowerCase().min(1).max(60),
        follow: z.boolean().optional(),
        minutes: minutesInput,
      }),
      async ({ object, follow = false, minutes }) => {
        if (!host.state().vision)
          return refusal(
            'The camera analysis gives nothing now. The user can switch it on in the panel under AI Assistant, Camera analysis; eco mode pauses it.',
          )
        const labels = await host.labels()
        if (labels.length && !labels.some((label) => label.toLowerCase() === object))
          return refusal(`The analysis does not know "${object}". It knows: ${labels.join(', ')}.`)
        return begin(() => host.autopilot.approach(object, follow, minutes), minutes)
      },
    ),
    map_home: tool(
      'Make or extend the map of the home, for requests such as "map the house" or "learn the rooms". Switches the map on, and with drive also wanders around by itself like explore, which needs the driving permission. The robot also maps while the user drives it, which reaches every room sooner: say so. on: false stops mapping; the map stays.',
      z.object({ on: z.boolean(), drive: z.boolean().optional(), minutes: minutesInput }),
      async ({ on, drive = false, minutes }) => {
        if (!host.map.record(on)) return refusal('The map is full. The user can clear it in the panel.')
        if (!on) return 'Mapping ended. The map stays.'
        const { lost } = host.map.state()
        const note = lost
          ? 'Mapping is on, but the robot does not know yet where on the old map it is: it finds out at a place it has seen. '
          : 'Mapping is on. '
        if (!drive) return note
        const started = begin(() => host.autopilot.explore(minutes), minutes)
        return typeof started === 'string'
          ? note + started
          : refusal(note + started.content.map((c) => (c.type === 'text' ? c.text : '')).join(' '))
      },
    ),
    get_map: tool(
      'Read the map of the home: named places and furniture, with how far and in which direction from the robot they are in a straight line, through walls too. The robot cannot drive to a place on the map by itself yet: say so when asked, and offer explore or go_to instead.',
      z.object({}),
      async () => {
        const { pose, places, things, recording, lost, spots } = host.map.state()
        const where = ({ x, y }: { x: number; y: number }) => {
          if (!pose) return {}
          const angle = (Math.atan2(y - pose.y, x - pose.x) * 180) / Math.PI - pose.heading
          return {
            meters: Math.round(Math.hypot(x - pose.x, y - pose.y) / 10) / 10,
            degreesToTheRight: Math.round(((((angle + 180) % 360) + 360) % 360) - 180),
          }
        }
        return JSON.stringify({
          exists: spots > 0,
          mapping: recording,
          robotKnowsWhereItIs: !lost && !!pose,
          places: places.map((p) => ({ name: p.name, ...where(p) })),
          furnitureSeenFrom: things.map((p) => ({ what: p.label, ...where(p) })),
        })
      },
    ),
    name_place: tool(
      'Give the place where the robot stands now a name on the map, when the user says what it is, such as "this is the kitchen". Never guess a name.',
      z.object({ name: placeName }),
      async ({ name }) =>
        host.map.name(name) === null
          ? refusal('There is no map yet, or the robot does not know where on it it is.')
          : 'Named.',
    ),
    run_steps: tool(
      'Carry out a list of steps in order with one call: for figures such as a square, dances, light shows and routines. Each step names a tool in `do` and has its arguments beside it. Movements need the driving permission and keep their limits, so split longer ways. Returns when all is done; a movement that fails ends the list.',
      z.object({
        steps: z.array(stepInput).min(1).max(30),
        repeat: z.number().int().min(1).max(20).optional(),
      }),
      async ({ steps, repeat = 1 }, signal, who) => {
        const { stops } = host.autopilot
        const end = Date.now() + longestListMs
        const total = steps.length * repeat
        for (let i = 0; i < total; i++) {
          const { do: name, ...args } = steps[i % steps.length]
          const at = `Step ${i + 1} of ${total}, ${name}: `
          if (signal?.aborted || host.autopilot.stops !== stops)
            return refusal(at + 'stopped before it.')
          if (Date.now() > end)
            return refusal(at + 'not reached within two minutes. Call again for the rest.')
          const result = await call(who, name, args, signal)
          if (result.isError && (name === 'move' || name === 'turn'))
            return refusal(at + result.content.map((c) => (c.type === 'text' ? c.text : '')).join(' '))
        }
        return `All ${total} steps done.`
      },
    ),
    wait: tool(
      'Wait up to 60 seconds. Returns early when the running explore or go_to ends, when the user stops the robot, or, with until_sees, as soon as the camera analysis sees that (an English name such as person). Use it to combine tasks, for example explore, wait until it sees a dog, take a photo.',
      z.object({
        seconds: z.number().min(0.1).max(60),
        until_sees: z.string().trim().toLowerCase().min(1).max(60).optional(),
      }),
      async ({ seconds, until_sees }, signal) => {
        const { stops, permission } = host.autopilot
        for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
          if (permission?.task && !host.autopilot.permission?.task)
            return 'The task ended: ' + JSON.stringify(host.autopilot.last)
          if (signal?.aborted || host.autopilot.stops !== stops) return 'The robot was stopped.'
          if (
            until_sees &&
            host.state().vision?.objects.some((o) => o.label.toLowerCase() === until_sees)
          )
            return `It sees: ${until_sees}.`
          await sleep(Math.max(0, Math.min(150, end - Date.now())))
        }
        return until_sees ? `It did not see: ${until_sees}.` : 'Waited.'
      },
    ),
    stop: tool('Stop the wheels and every task at once. Always allowed.', z.object({}), async () => {
      host.autopilot.cancel()
      return 'Stopped.'
    }),
    set_lights: tool(
      "Set the robot's lights. Leave out what should stay as it is. The panel colour also lights the CyberPi's LEDs; #000000 is off.",
      lightsInput,
      async ({ color, eyes, floor }) => {
        await host.configure({
          ...(color && { lights: color }),
          ...(eyes !== undefined && { eyeLight: eyes }),
          ...(floor && { lineLight: floor }),
        })
        return host.state().power.lighting ? 'Set.' : 'Saved, but the power mode keeps the lights off.'
      },
    ),
    play_sound: tool("Play one of the robot's sounds.", soundInput, async (sound) => {
      const problem = host.play(sound)
      return problem ? refusal(problem) : 'Playing.'
    }),
    show_text: tool(
      "Show a short text on the robot's small screen: at most 80 characters, about six lines of 16.",
      textInput,
      async ({ text: display }) => {
        await host.configure({ display, screen: 'text' })
        return host.state().power.brightness
          ? 'Shown.'
          : 'Saved, but the power mode keeps the screen off.'
      },
    ),
    take_photo: tool(
      "Save a photo from the camera in the panel's gallery. You do not see it; use look for that.",
      z.object({}),
      async () =>
        host.photo().then(
          () => 'Saved in the gallery under Camera.',
          () => refusal('The camera is offline.'),
        ),
    ),
    record_video: tool(
      'Start or finish a video recording of the camera.',
      z.object({ start: z.boolean() }),
      async ({ start }) =>
        host.perform(start ? 'record' : 'finish')
          ? start
            ? 'Recording.'
            : 'Finished.'
          : refusal('The camera is offline or already recording.'),
    ),
    set_power_mode: tool(
      'Change the power mode. eco saves battery but switches off the lights and the camera analysis. A change ends the driving permission.',
      z.object({ mode: z.enum(['performance', 'balanced', 'eco']) }),
      async ({ mode }) => {
        await host.configure({ mode })
        return 'Set.'
      },
    ),
  }
  // The steps of a list are noted one by one.
  const silent = ['get_status', 'get_map', 'stop', 'wait', 'run_steps']
  async function call(
    who: string,
    name: string,
    args: unknown,
    signal?: AbortSignal,
  ): Promise<ToolResult> {
    const found = Object.hasOwn(tools, name) ? tools[name] : undefined
    if (!found) return refusal('Unknown tool ' + name.slice(0, 60))
    const input = found.input.safeParse(args ?? {})
    if (!input.success) return refusal('Invalid arguments: ' + z.prettifyError(input.error))
    const result = await found.run(input.data as never, signal, who)
    const answer = typeof result === 'string' ? text(result) : result
    const { follow, ...rest } = input.data
    const values = (
      name === 'go_to' ? [rest.object] : name === 'map_home' ? [rest.on] : Object.values(rest)
    ).join(' ')
    if (!silent.includes(name))
      host.done(
        who,
        (follow ? 'follow' : name) + (values && ' ' + values) + (answer.isError ? ' ✗' : ''),
      )
    return answer
  }
  return {
    list: Object.entries(tools).map(([name, { description, input }]) => ({
      name,
      description,
      inputSchema: z.toJSONSchema(input, { target: 'draft-7' }),
    })),
    call,
  }
}
export type RobotTools = ReturnType<typeof robotTools>
