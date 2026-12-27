import { z } from 'zod'

import { modes, powerProfile, type Mode, type PowerProfile, type EffectivePower } from './power'
export * from './power'
export * from './vision'
export * from './assistant'
export * from './map'
import { permissionMinutes, type Permission } from './assistant'
import { detectionLabel, type Analysis } from './vision'
import type { CameraStatus, Hardware, RobotStatus } from './devices'
export const robotId = 'mbot2-01'
export const WATCHDOG = 300
export const TTL = 230
export const role = z.enum(['admin', 'pilot', 'viewer'])
// What the CyberPi's screen shows on the mBot2: the link and battery state, the display text or nothing.
export const screens = ['status', 'text', 'off'] as const
export type Screen = (typeof screens)[number]
// The fill light under the mBot2, on the quad RGB line sensor. Makeblock documents red, green
// and blue for it.
export const lineLights = ['off', 'red', 'green', 'blue'] as const
export type LineLight = (typeof lineLights)[number]
export type Role = z.infer<typeof role>
export type User = { name: string; role: Role }
export const credentials = z
  .object({
    name: z
      .string()
      .trim()
      .regex(/^[\p{L}0-9_-]{2,32}$/u),
    password: z.string().min(12).max(128),
  })
  .strict()
export const deviceChange = z
  .object({
    threshold: z.number().min(10).max(100),
    mode: z.enum(modes),
    custom: powerProfile,
    lights: z.string().regex(/^#[a-fA-F0-9]{6}$/),
    // Brightness of the ultrasonic sensor's eyes on the mBot2.
    eyeLight: z.number().int().min(0).max(100),
    lineLight: z.enum(lineLights),
    display: z.string().max(80),
    screen: z.enum(screens),
    volume: z.number().int().min(0).max(100),
    low: z.number().int().min(6).max(50),
  })
  .partial()
  .strict()
export type Change = z.infer<typeof deviceChange>
export const action = z.enum(['eco', 'cameraOnly', 'lightsOff', 'stop', 'record', 'finish', 'notify'])
export const recordingProfile = z
  .object({
    seconds: z.number().int().min(0).max(86400),
    quality: z.enum(['compact', 'standard', 'high']),
  })
  .strict()
export type RecordingProfile = z.infer<typeof recordingProfile>
export const defaultRecording: RecordingProfile = { seconds: 0, quality: 'standard' }
export const automation = z
  .object({
    recording: recordingProfile.optional(),
    label: detectionLabel.optional(),
    trigger: z.enum([
      'battery',
      'distance',
      'light',
      'offline',
      'time',
      'interval',
      'recording',
      'motion',
      'person',
      'object',
    ]),
    value: z.number().int().min(0).max(86400),
    actions: z.array(action).min(1).max(5),
    cooldown: z.number().int().min(5).max(86400),
    delay: z.number().int().min(0).max(3600),
    enabled: z.boolean(),
    mode: z.enum(modes).optional(),
  })
  .strict()
export const ruleSet = z
  .array(
    automation.extend({ id: z.uuid() }).refine((r) => {
      if ((r.trigger === 'object') !== (r.label !== undefined)) return false
      switch (r.trigger) {
        case 'interval':
          return r.value >= 5
        case 'light':
          return r.value <= 100
        default:
          return r.value <= 1439
      }
    }),
  )
  .max(50)
  .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length)
export type Rule = z.infer<typeof ruleSet>[number]
export type RuleStatus = Record<string, { last: number; due: number; next: number }>
export type Action = z.infer<typeof action>
const axis = z.number().min(-1).max(1)
const base = z.object({
  protocolVersion: z.literal(1),
  messageId: z.uuid(),
  robotId: z.literal(robotId),
  deviceId: z.literal('cyberpi'),
  timestamp: z.int().nonnegative(),
  sequence: z.int().positive(),
})
const control = z.discriminatedUnion('messageType', [
  base
    .extend({
      messageType: z.enum(['acquire', 'release', 'stop', 'emergency', 'heartbeat']),
      payload: z.object({}).strict(),
    })
    .strict(),
  base
    .extend({
      messageType: z.literal('drive'),
      commandExpiration: z.int().positive(),
      payload: z.object({ left: axis, right: axis, lease: z.uuid() }).strict(),
    })
    .strict(),
  // The driver lets the assistant make short movements for this many minutes.
  base
    .extend({
      messageType: z.literal('delegate'),
      payload: z.object({ minutes: z.literal(permissionMinutes) }).strict(),
    })
    .strict(),
])
export const command = control
export type Command = z.infer<typeof command>
export type Drive = Extract<Command, { messageType: 'drive' }>
export type Kind = Command['messageType']
export type Level = 'ok' | 'info' | 'warning' | 'critical'
export type Event = { id: number; time: number; event: string; detail: string; level: Level }
// Recording on the server without an end, in files of ten minutes.
export const serverPlan = z
  .object({
    record: z.boolean().default(false),
    // Without room: delete the oldest continuous recording and go on, or stop.
    full: z.enum(['delete', 'stop']).default('delete'),
  })
  .strict()
export type ServerPlan = z.infer<typeof serverPlan>
export const recordingTrigger = z.enum([
  'manual',
  'aiAction',
  'continuous',
  ...automation.shape.trigger.options,
])
export type RecordingTrigger = z.infer<typeof recordingTrigger>
export const clipInfo = z
  .object({
    trigger: recordingTrigger,
    durationMs: z.number().int().positive(),
    interrupted: z.boolean(),
    thumbnail: z.boolean(),
    quality: recordingProfile.shape.quality,
  })
  .strict()
export type ClipInfo = z.infer<typeof clipInfo>
export type Clip = {
  info?: ClipInfo
  // Clips of the former test camera stay playable.
  source?: 'cams3' | 'testCamera'
  id: string
  bytes: number
  time: number
}
export type Capability =
  | 'drive'
  | 'range'
  | 'line'
  | 'lights'
  | 'display'
  | 'audio'
  | 'battery'
  | 'camera'
  | 'snapshot'
  | 'record'
export type Sample = {
  time: number
  // Absent while no device is paired, and in rows of the former simulator.
  source?: 'cyberpi' | 'mbot2'
  battery: number | null
  distance: number | null
  speed: number | null
  light: number | null
  latency: number | null
}
// A stop in front of an obstacle or a knock the robot felt, for the driver's controller.
// Speed is the wheel power at the time and strength how hard it was, both from 0 to 1.
export type Impact = { id: number; kind: 'obstacle' | 'bump'; speed: number; strength: number }
// What the mBot2's charger does. Null when the robot does not report it.
export type Charge = 'idle' | 'charging' | 'full' | 'error'
export type Telemetry = Sample & {
  charge: Charge | null
  volts: number | null
  online: boolean
  obstacle: boolean
  stale: boolean
  threshold: number
  low: number
  mode: Mode
  custom: PowerProfile
  power: EffectivePower
  lights: string
  eyeLight: number
  lineLight: LineLight
  impact: Impact | null
  display: string
  screen: Screen
  volume: number
  emergency: boolean
  left: number | null
  right: number | null
  heading: number | null
  line: boolean[] | null
  capabilities: Capability[]
  lastHeartbeat: number | null
  fps: number
}
export type State = Telemetry & {
  // Whether the robot accepts a pilot lease now.
  ready: boolean
  camera: boolean
  cam: CameraStatus
  serverRecording: ServerPlan & { state: 'off' | 'recording' | 'waiting' | 'full' }
  robot: RobotStatus
  hardware: Hardware | null
  vision: Analysis | null
  owner: string | null
  lease: string | null
  benchRecording: boolean
  recording: number | null
  events: Event[]
  // Whether an assistant is switched on, and its permission to drive.
  assistant: boolean
  autopilot: Permission | null
  broker: boolean
  recorder: boolean
}
export type ServerFrame = {
  protocolVersion: 1
  messageId: string
  sequence: number
  timestamp: number
  deviceId: string
  robotId: string
} & (
  | { messageType: 'telemetry'; payload: State }
  | { messageType: 'ack' | 'error'; payload: { request: string; reason?: string } }
)
export const validTime = (msg: Command, now: number) =>
  msg.timestamp <= now + 50 &&
  now - msg.timestamp <= TTL &&
  (msg.messageType !== 'drive' ||
    (msg.commandExpiration > now &&
      msg.commandExpiration - msg.timestamp <= TTL &&
      msg.commandExpiration > msg.timestamp))
export type Diagnostics = {
  uptime: number
  memory: number
  free: number
  version: string
  cpu: number
  used: number
  limit: number
}
export * from './devices'
export * from './sensors'
export * from './activity'
