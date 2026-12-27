import { z } from 'zod'
export const detectionLabel = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^,\p{Cc}]+$/u)
// The bundled models, from the quickest to the one that finds small and distant things, and the wide
// one, which knows 365 kinds of things and which an administrator downloads first.
export const visionModels = ['fast', 'balanced', 'accurate', 'wide'] as const
export type WideModel = {
  state: 'none' | 'loading' | 'ready' | 'failed'
  // While it downloads.
  percent: number | null
}
export const visionRates = [0.5, 1, 2, 4, 8] as const
export const visionSettings = z
  .object({
    model: z.enum(visionModels).default('balanced'),
    fps: z.literal(visionRates),
    confidence: z.number().min(0.1).max(1),
    classes: z.array(detectionLabel).max(32),
  })
  .strict()
export type VisionSettings = z.infer<typeof visionSettings>
export const visionDefaults: VisionSettings = {
  model: 'balanced',
  fps: 4,
  confidence: 0.45,
  classes: [],
}
export const visionUpdate = z
  .object({ enabled: z.boolean().optional(), settings: visionSettings.optional() })
  .strict()
  .refine((v) => v.enabled !== undefined || v.settings !== undefined)
// The analysis service: its model, null for motion only, and what that can recognise.
export type VisionWorker = {
  model: string | null
  labels: string[]
  // The models it can use. Empty with a detector of the user's own.
  models: (typeof visionModels)[number][]
}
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
