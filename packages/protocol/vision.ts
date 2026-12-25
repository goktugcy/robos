import { z } from 'zod'
export const detectionLabel = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^,\p{Cc}]+$/u)
export const visionSettings = z
  .object({
    fps: z.literal([0.5, 1, 2, 4]),
    confidence: z.number().min(0.1).max(1),
    classes: z.array(detectionLabel).max(32),
  })
  .strict()
export type VisionSettings = z.infer<typeof visionSettings>
export const visionDefaults: VisionSettings = { fps: 2, confidence: 0.45, classes: [] }
export const visionUpdate = z
  .object({ enabled: z.boolean().optional(), settings: visionSettings.optional() })
  .strict()
  .refine((v) => v.enabled !== undefined || v.settings !== undefined)
// The analysis service: its model, null for motion only, and what that can recognise.
export type VisionWorker = { model: string | null; labels: string[] }
export type DetectionEvent = {
  id: string
  time: number
  kind: 'motion' | 'object'
  label: string | null
  score: number | null
}
export type Detection = {
  label: string
  score: number
  x: number
  y: number
  w: number
  h: number
  trackId: string
}
export type Analysis = {
  motion: boolean
  ms: number
  model: boolean
  objects: Detection[]
  time: number
}
