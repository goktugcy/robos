import {
  moveLimits,
  robotSounds,
  sensorView,
  type Action,
  type Change,
  type RobotSound,
  type State,
} from '@robos/protocol'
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
  // Every use of a tool that does something, for the activity log and the chat.
  done: (who: string, step: string) => void
}
type Tool = {
  description: string
  input: z.ZodObject
  run: (input: never, signal?: AbortSignal) => Promise<ToolResult | string>
}
const text = (value: string, isError = false): ToolResult => ({
  content: [{ type: 'text', text: value }],
  ...(isError && { isError }),
})
const refusal = (why: string) => text(why, true)
const noPermission =
  'Not allowed: the user has to open the driving permission in the RobOS panel first (Start driving, then Let the assistant drive). Ask them to; do not try again until they say so.'
const ends: Record<Moved['end'], string> = {
  done: 'Finished.',
  time: 'Stopped by the time limit before the requested amount.',
  obstacle: 'Stopped by the obstacle brake: something is in front of the robot.',
  bump: 'Stopped because the robot felt a knock.',
  cancelled: 'Stopped: the driver took over or the permission ended.',
}

// Everything an assistant can do with the robot. The panel's chat and Hermes Agent use the same
// list. There is no tool for the emergency latch, pairing, accounts, rules or files.
export function robotTools(host: Host) {
  const tool = <T extends z.ZodObject>(
    description: string,
    input: T,
    run: (input: z.infer<T>, signal?: AbortSignal) => Promise<ToolResult | string>,
  ): Tool => ({ description, input: input.strict() as z.ZodObject, run: run as Tool['run'] })
  async function drive(
    direction: 'forward' | 'back' | 'left' | 'right',
    amount: number,
    signal?: AbortSignal,
  ) {
    const s = host.state()
    if (!s.ready) return refusal('The robot is not ready: it is offline, stopped or nearly empty.')
    if (!host.autopilot.permission) return refusal(noPermission)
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
      z.object({
        direction: z.enum(['forward', 'back']),
        centimeters: z.number().min(1).max(moveLimits.forward),
      }),
      ({ direction, centimeters }, signal) => drive(direction, centimeters, signal),
    ),
    turn: tool(
      `Turn on the spot, at most ${moveLimits.turn} degrees. Needs the user's driving permission.`,
      z.object({
        direction: z.enum(['left', 'right']),
        degrees: z.number().min(5).max(moveLimits.turn),
      }),
      ({ direction, degrees }, signal) => drive(direction, degrees, signal),
    ),
    stop: tool('Stop the wheels at once. Always allowed.', z.object({}), async () => {
      host.autopilot.cancel()
      return 'Stopped.'
    }),
    set_lights: tool(
      "Set the robot's lights. Leave out what should stay as it is. The panel colour also lights the CyberPi's LEDs; #000000 is off.",
      z.object({
        color: z
          .string()
          .regex(/^#[a-fA-F0-9]{6}$/)
          .describe('LED colour such as #ff0000')
          .optional(),
        eyes: z.number().int().min(0).max(100).describe('Brightness of the eyes in percent').optional(),
        floor: z.enum(['off', 'red', 'green', 'blue']).describe('Light under the robot').optional(),
      }),
      async ({ color, eyes, floor }) => {
        await host.configure({
          ...(color && { lights: color }),
          ...(eyes !== undefined && { eyeLight: eyes }),
          ...(floor && { lineLight: floor }),
        })
        return host.state().power.lighting ? 'Set.' : 'Saved, but the power mode keeps the lights off.'
      },
    ),
    play_sound: tool(
      "Play one of the robot's sounds.",
      z.object({ sound: z.enum(robotSounds) }),
      async (sound) => {
        const problem = host.play(sound)
        return problem ? refusal(problem) : 'Playing.'
      },
    ),
    show_text: tool(
      "Show a short text on the robot's small screen: at most 80 characters, about six lines of 16.",
      z.object({ text: z.string().min(1).max(80) }),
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
  const silent = ['get_status', 'look', 'stop']
  return {
    list: Object.entries(tools).map(([name, { description, input }]) => ({
      name,
      description,
      inputSchema: z.toJSONSchema(input, { target: 'draft-7' }),
    })),
    async call(who: string, name: string, args: unknown, signal?: AbortSignal): Promise<ToolResult> {
      const found = Object.hasOwn(tools, name) ? tools[name] : undefined
      if (!found) return refusal('Unknown tool ' + name.slice(0, 60))
      const input = found.input.safeParse(args ?? {})
      if (!input.success) return refusal('Invalid arguments: ' + z.prettifyError(input.error))
      const result = await found.run(input.data as never, signal)
      const answer = typeof result === 'string' ? text(result) : result
      const values = Object.values(input.data).join(' ')
      if (!silent.includes(name) || name === 'look')
        host.done(who, name + (values && ' ' + values) + (answer.isError ? ' ✗' : ''))
      return answer
    },
  }
}
export type RobotTools = ReturnType<typeof robotTools>
