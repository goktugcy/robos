import type { Sample } from './index'

// Telemetry of the past, by what the robot did. Kept this long.
export const telemetryDays = 90
export const activityKinds = ['drive', 'ai', 'charge', 'standby', 'idle'] as const
export type ActivityKind = (typeof activityKinds)[number]
// These are kept second by second. Of the others one sample a minute stays after a day.
export const closeKinds: readonly ActivityKind[] = ['drive', 'ai']
export type ActivityFacts = {
  // Who drove, or whose permission the assistant drove with.
  who: string | null
  // The first and the last charge in percent.
  battery: [number, number] | null
  // By the wheels' speed, so it includes turning by one wheel and slipping.
  meters: number
  // The highest speed in m/s and the shortest distance in cm.
  top: number | null
  nearest: number | null
  // Obstacle stops and knocks.
  impacts: number
}
export type Activity = ActivityFacts & { id: number; kind: ActivityKind; start: number; end: number }
export type ActivityPage = { activities: Activity[]; more: boolean }
export type ActivityDetail = { activity: Activity; samples: Sample[] }
