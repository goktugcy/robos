import { z } from 'zod'

// Ingress only. These identities are outside the drive robot's namespace.
export const benchId = 'bench-01'
export const models = ['cyberpi', 'cams3'] as const
export const deviceModel = z.enum(models)
export type DeviceModel = z.infer<typeof deviceModel>
export const deviceSlot = (model: DeviceModel) => (model === 'cams3' ? 'camera' : 'controller')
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
// The camera of the main views, on the robot link's port with a key of its own.
export const cameraModel = 'cams3'
export const cameraSizes = { vga: '640 × 480', hd: '1280 × 720', fhd: '1920 × 1080' } as const
export type CameraSize = keyof typeof cameraSizes
// Longer exposure for darker places, at the cost of frame rate.
export const cameraLights = ['day', 'room', 'dim', 'dark'] as const
export type CameraLight = (typeof cameraLights)[number]
export const cameraLook = z
  .object({
    size: z.enum(Object.keys(cameraSizes) as [CameraSize, ...CameraSize[]]).default('hd'),
    // Turns the picture by half a turn, for a camera mounted upside down.
    flip: z.boolean().default(false),
    light: z.enum(cameraLights).default('room'),
  })
  .strict()
export type CameraLook = z.infer<typeof cameraLook>
// Recording to the camera's own microSD card. It goes on without the server.
export const cardRates = [1, 2, 5, 10] as const
export const cardPlan = z
  .object({
    record: z.boolean().default(false),
    // On a full card: delete the oldest recording and go on, or stop.
    full: z.enum(['delete', 'stop']).default('delete'),
    fps: z.literal(cardRates).default(5),
  })
  .strict()
export type CardPlan = z.infer<typeof cardPlan>
export const cardStates = ['none', 'unreadable', 'ready', 'recording', 'full', 'error'] as const
export type CardState = (typeof cardStates)[number]
export type CameraStatus = CameraLook & {
  // What is wanted, and what the camera last reported while connected. Sizes are in MB.
  cardPlan: CardPlan
  card: { state: CardState; total: number; free: number; files: number } | null
  paired: boolean
  pending: boolean
  // Its connection stands, and pictures arrive on it.
  connected: boolean
  online: boolean
  firmware: string | null
  address: string | null
  // Wi-Fi strength in dBm.
  signal: number | null
  width: number | null
  height: number | null
  fps: number | null
}
// What the robot reports about its own safety loop.
export const linkStates = ['ok', 'watchdog', 'obstacle', 'latch'] as const
export type LinkState = (typeof linkStates)[number]
// From version 23 the robot program plays sounds on the CyberPi's speaker.
export const soundFrom = 23
// From version 28 it reads the wheel speeds often enough while driving to show them live.
export const speedFrom = 28
// RobOS's own CyberPi firmware, from version 31, sends its microphone's sound and plays a
// voice on its speaker. robot.py on CyberOS cannot, whatever its version.
export const hasVoice = (firmware: string | null) =>
  Number(/^robot(\d+)-rasta/.exec(firmware ?? '')?.[1] ?? 0) >= 31
// From RobOS Rasta v4 and Rasta Cam v4 on, a board can switch itself off in standby. Rasta v3
// (robot32) tried to and restarted over and over, so it is never told to.
export const canRest = (firmware: string | null) =>
  Number(/^robot(\d+)-rasta/.exec(firmware ?? '')?.[1] ?? 0) >= 33 ||
  Number(/^cams3-rasta\.(\d+)$/.exec(firmware ?? '')?.[1] ?? 0) >= 4
// From Rasta Cam v5 on the camera stays connected in standby, so it is back at once.
export const staysInRest = (firmware: string | null) =>
  Number(/^cams3-rasta\.(\d+)$/.exec(firmware ?? '')?.[1] ?? 0) >= 5
// How long Rasta Cam v4 sleeps in standby before it asks again. Leaving standby takes that long too.
export const restSeconds = 30
// The name people see for a firmware string: robot31-rasta.1 is RobOS Rasta v1.
export const firmwareName = (firmware: string) =>
  firmware
    .replace(/^robot\d+-rasta\.(\d+)$/, 'RobOS Rasta v$1')
    .replace(/^cams3-rasta\.(\d+)$/, 'RobOS Rasta Cam v$1')
// Sound travels in both directions as blocks of 20 ms: 320 bytes of 8-bit mu-law, 16 kHz, mono.
export const voiceRate = 16000
export const voiceBlock = 320
export const voiceRequest = z.object({ listen: z.boolean(), talk: z.boolean() }).strict()
export type VoiceState = z.infer<typeof voiceRequest> & {
  // Whether a robot that can do this is connected, and whether its speaker is off.
  ready: boolean
  muted: boolean
  // Who speaks through the robot now.
  talker: string | null
}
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
}
// The real sensor source of the main views: the paired mBot2 on the robot link, otherwise
// a paired bench CyberPi. The bench CyberPi never drives.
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
// The Wi-Fi network the robot program joins. An SSID has at most 32 bytes. An empty password
// means an open network.
export const robotNetwork = z
  .object({
    ssid: z
      .string()
      .min(1)
      .refine((ssid) => new TextEncoder().encode(ssid).length <= 32),
    password: z.string().max(63),
  })
  .strict()
export type RobotNetwork = z.infer<typeof robotNetwork>
export type RobotInvitation = Invitation & { port: number; addresses: string[] }
export type RobotLinkInfo = {
  enabled: boolean
  port: number | null
  addresses: string[]
  // Set while a robot is paired, so its program can be updated without pairing again.
  robotId: string | null
  // The name of the saved Wi-Fi network. Its password is sent only when a program is made.
  network: string | null
  // A robot that asks to pair over the network, with the code that its screen shows too.
  join: { code: string; firmware: string; confirmed: boolean } | null
  // RobOS's CyberPi firmware that this server can install over USB.
  firmware: string | null
  // The same for the camera.
  cameraFirmware: string | null
}
// The CyberPi's whole flash, 8 MB: what a backup of Makeblock's firmware holds.
export const flashSize = 0x800000
export const firmwareParts = { bootloader: 0x1000, partitions: 0x8000, firmware: 0x10000 } as const
export type FirmwarePart = keyof typeof firmwareParts
// The camera's chip, an ESP32-S3, keeps its bootloader at the very start.
export const cameraParts: Record<FirmwarePart, number> = { ...firmwareParts, bootloader: 0 }
export type FirmwareBackup = {
  id: string
  time: number
  // The board it was read from. Null for a file added by hand.
  mac: string | null
  sha256: string
}
export const expiryMs = 300_000
export const staleMs = 8000
