import { z } from 'zod'

export const modes = [
  'performance',
  'balanced',
  'eco',
  'standby',
  'cameraOnly',
  'independent',
  'custom',
] as const
export type Mode = (typeof modes)[number]

export const powerProfile = z
  .object({
    maxSpeedCm: z.number().int().min(10).max(60),
    fps: z.literal([2, 4, 8, 15, 30]),
    jpegQuality: z.number().int().min(50).max(95),
    sampleMs: z.literal([100, 250, 500, 1000]),
    brightness: z.number().int().min(0).max(100),
    lighting: z.boolean(),
    sound: z.boolean(),
    vision: z.boolean(),
  })
  .strict()
export type PowerProfile = z.infer<typeof powerProfile>
// At rest, in standby, the camera and the robot's sensors are off as well.
export type EffectivePower = Omit<PowerProfile, 'fps'> & { fps: number; rest?: true }
export const defaultPower: PowerProfile = {
  maxSpeedCm: 60,
  fps: 15,
  jpegQuality: 88,
  sampleMs: 250,
  brightness: 75,
  lighting: true,
  sound: true,
  vision: true,
}
export type PowerHistory = {
  battery: { time: number; battery: number | null; source?: 'cyberpi' | 'mbot2' }[]
  changes: { time: number; mode: Mode }[]
}
