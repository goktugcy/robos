import { z } from 'zod'

export const placeName = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\p{Cc}]+$/u)
export type Place = { id: number; name: string; x: number; y: number }
// Furniture that tells rooms apart, seen by the camera analysis from about here.
export type Landmark = { label: string; x: number; y: number }
// The home as the robot has measured it. Lengths are in centimetres from where the map began, x to
// where the robot faced then and y to its right; headings are in degrees, to the right positive.
export type HomeMap = {
  // Being made or extended now.
  recording: boolean
  // The robot does not know where on the map it is, for example after it was switched off.
  lost: boolean
  // The map has as many spots as it can hold.
  full: boolean
  spots: number
  // How often a place was recognised and the map set right by it.
  recognised: number
  // Whether the analysis service answers, without which no place is recognised.
  sees: boolean
  // Null without a map, or while the robot does not know it.
  pose: { x: number; y: number; heading: number } | null
  // Rows from the top, one character a square: '#' an obstacle, ' ' free, '.' unknown.
  area: { x: number; y: number; size: number; rows: string[] } | null
  places: Place[]
  things: Landmark[]
}
