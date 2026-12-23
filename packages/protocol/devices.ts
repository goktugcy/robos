import { z } from 'zod'

// Ingress only. These identities are outside the simulated pilot namespace.
export const benchId = 'bench-01'
export const models = ['cyberpi', 'cams3', 'testController', 'testCamera'] as const
export const deviceModel = z.enum(models)
export type DeviceModel = z.infer<typeof deviceModel>
export const deviceSlot = (model: DeviceModel) =>
  model === 'cams3' || model === 'testCamera' ? 'camera' : 'controller'
export const simulatedSource = (model: DeviceModel) =>
  model === 'testController' || model === 'testCamera'
const bounded = (limit: number) => z.number().min(-limit).max(limit)
const triple = (limit: number) => z.tuple([bounded(limit), bounded(limit), bounded(limit)])
const button = z.boolean()
export const measurements = z
  .object({
    battery: z.number().min(0).max(100),
    distance: z.union([z.number().min(0).max(1000), z.literal('outOfRange')]),
    light: z.number().min(0).max(100),
    loudness: z.number().min(0).max(100),
    line: z.tuple([z.boolean(), z.boolean(), z.boolean(), z.boolean()]),
    orientation: z.tuple([bounded(90), bounded(180), bounded(180)]),
    acceleration: triple(200),
    gyro: triple(500),
    inputs: z.tuple([button, button, button, button, button, button, button]),
    encoderAngles: z.tuple([bounded(2147483647), bounded(2147483647)]),
    encoderSpeeds: z.tuple([bounded(500), bounded(500)]),
    signal: z.number().int().min(-127).max(0),
  })
  .partial()
  .strict()
export type Measurements = z.infer<typeof measurements>
const capability = measurements.keyof().or(z.literal('jpeg'))
export const registration = z
  .object({
    protocolVersion: z.literal(1),
    model: deviceModel,
    firmware: z.string().regex(/^[A-Za-z0-9_.+-]{1,48}$/),
    capabilities: z.array(capability).min(1).max(measurements.keyof().options.length),
  })
  .strict()
  .refine(({ capabilities: c, model }) => {
    if (new Set(c).size !== c.length) return false
    return deviceSlot(model) === 'camera'
      ? c.includes('jpeg') && c.every((k) => k === 'jpeg' || k === 'signal')
      : !c.includes('jpeg')
  })
export type Registration = z.infer<typeof registration>
export type DeviceSlot = ReturnType<typeof deviceSlot>
export type SensorPoint = Pick<Measurements, 'distance' | 'light' | 'loudness'> & { time: number }
export type PairedDevice = {
  id: string
  model: DeviceModel
  slot: DeviceSlot
  pairedAt: number | null
  expires: number | null
  firmware: string | null
  capabilities: Registration['capabilities']
  lastSeen: number | null
  online: boolean
  readings: Measurements
  monitor?: { hz: number | null; history: SensorPoint[] }
  frame: { width: number; height: number; time: number; fps: number } | null
}
// The physical drive robot is enrolled in the main robot group, never in the bench.
export const robotModel = 'mbot2'
export const driveTargets = ['simulator', 'mbot2'] as const
export type DriveTarget = (typeof driveTargets)[number]
// What the robot reports about its own safety loop.
export const linkStates = ['ok', 'watchdog', 'obstacle', 'latch'] as const
export type LinkState = (typeof linkStates)[number]
// From version 22 the robot program installs a newer version of itself sent over the link,
// and from version 23 it plays sounds on the CyberPi's speaker.
export const updatableFrom = 22
export const soundFrom = 23
// Makeblock's preset sounds for cyberpi.audio.play, without the names that hold a space.
export const robotSounds = [
  'hello',
  'hi',
  'bye',
  'yeah',
  'wow',
  'laugh',
  'hum',
  'sad',
  'sigh',
  'annoyed',
  'angry',
  'surprised',
  'yummy',
  'curious',
  'embarrassed',
  'ready',
  'sprint',
  'sleepy',
  'meow',
  'start',
  'switch',
  'beeps',
  'buzzing',
  'explosion',
  'jump',
  'laser',
  'level-up',
  'low-energy',
  'prompt-tone',
  'right',
  'wrong',
  'ring',
  'score',
  'wake',
  'warning',
  'metal-clash',
  'shot',
  'glass-clink',
  'inflator',
  'clockwork',
  'click',
  'current',
  'wood-hit',
  'iron',
  'drop',
  'bubble',
  'wave',
  'magic',
  'spitfire',
  'heartbeat',
  'load',
] as const
export type RobotSound = { sound: (typeof robotSounds)[number] } | { tone: number }
export const updateStates = ['sending', 'restarting', 'installed', 'failed'] as const
export type RobotUpdate = {
  version: number
  // The share of the program the robot has written, 0 to 1.
  progress: number
  state: (typeof updateStates)[number]
  // Why it failed: the robot's reason, such as denied or digest, or the server's: stalled,
  // disconnected, or fallback when the robot came back with its previous program.
  reason: string | null
  time: number
}
export type RobotStatus = {
  paired: boolean
  pending: boolean
  online: boolean
  firmware: string | null
  state: LinkState | null
  rtt: number | null
  lastSeen: number | null
  // The robot's local IP address, the last known one while it is offline.
  address: string | null
  // The robot's latest timing note and why the last session ended.
  info: string | null
  drop: { time: number; reason: string } | null
  // The latest program update sent over the link since the server started.
  update: RobotUpdate | null
}
// The real sensor source of the main views: the paired mBot2 on the robot link, otherwise
// a paired bench CyberPi. The bench CyberPi never becomes a drive target.
export type Hardware = Pick<PairedDevice, 'online' | 'lastSeen' | 'readings' | 'capabilities'> & {
  source: 'cyberpi' | typeof robotModel
}
export type Inventory = {
  robotId: typeof benchId
  devices: PairedDevice[]
  recording: number | null
  canRecord: boolean
  serverTime: number
}
export type Invitation = { id: string; token: string; expires: number }
// The robot program is generated in the browser. Wi-Fi details never reach the server.
export type RobotInvitation = Invitation & { port: number; addresses: string[] }
export type RobotLinkInfo = {
  enabled: boolean
  port: number | null
  addresses: string[]
  // Set while a robot is paired, so its program can be updated without pairing again.
  robotId: string | null
  // The version of the robot program this server installs over the link.
  program: number | null
}
export const expiryMs = 300_000
export const staleMs = 8000
