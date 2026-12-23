import { z } from 'zod'

import { modes, powerProfile, type Mode, type PowerProfile, type EffectivePower } from './power'
export * from './power'
export * from './vision'
import { detectionLabel, type Analysis } from './vision'
import type { DriveTarget, Hardware, RobotStatus } from './devices'
export const robotId = 'mbot2-01'
export const WATCHDOG = 300
export const TTL = 230
export const role = z.enum(['admin', 'pilot', 'viewer'])
// Colours of the fill light under the mBot2, on its quad RGB line sensor.
export const lineLights = ['off', 'white', 'red', 'green', 'blue', 'yellow', 'cyan', 'purple'] as const
// What the CyberPi's screen shows on the mBot2: the link and battery state, the display text or nothing.
export const screens = ['status', 'text', 'off'] as const
export type Screen = (typeof screens)[number]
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
    online: z.boolean(),
    camera: z.boolean(),
    stale: z.boolean(),
    obstacle: z.boolean(),
    battery: z.number().min(0).max(100),
    latency: z.number().int().min(0).max(500),
    threshold: z.number().min(10).max(100),
    mode: z.enum(modes),
    custom: powerProfile,
    lights: z.string().regex(/^#[a-fA-F0-9]{6}$/),
    // Brightness of the ultrasonic sensor's eyes and the fill light colour, on the mBot2.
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
])
export const command = control
export type Command = z.infer<typeof command>
export type Drive = Extract<Command, { messageType: 'drive' }>
export type Kind = Command['messageType']
export type Level = 'ok' | 'info' | 'warning' | 'critical'
export type Event = { id: number; time: number; event: string; detail: string; level: Level }
export const recordingTrigger = z.enum(['manual', 'aiAction', ...automation.shape.trigger.options])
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
  | 'power'
  | 'camera'
  | 'snapshot'
  | 'record'
export type Sample = {
  time: number
  // Absent in rows stored before real sensors and in simulator rows.
  source?: 'cyberpi' | 'mbot2'
  battery: number | null
  distance: number | null
  signal: number | null
  speed: number | null
  light: number | null
  latency: number | null
}
// A stop in front of an obstacle or a knock the robot felt, for the driver's controller.
// Speed is the wheel power at the time and strength how hard it was, both from 0 to 1.
export type Impact = { id: number; kind: 'obstacle' | 'bump'; speed: number; strength: number }
export type Telemetry = Sample & {
  battery: number
  simulated: boolean
  online: boolean
  camera: boolean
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
  runtime: number | null
  capabilities: Capability[]
  lastHeartbeat: number | null
  fps: number
  delay: number
}
export type State = Telemetry & {
  // Whether the drive target accepts a pilot lease now.
  ready: boolean
  target: DriveTarget
  robot: RobotStatus
  hardware: Hardware | null
  vision: Analysis | null
  owner: string | null
  lease: string | null
  benchRecording: boolean
  recording: number | null
  events: Event[]
  ai: boolean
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
