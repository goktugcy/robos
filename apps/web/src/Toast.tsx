import { useLayoutEffect, useRef, type ReactNode } from 'react'
import {
  Camera,
  CircleStop,
  Gauge,
  Lightbulb,
  LogOut,
  Mic,
  OctagonX,
  Ear,
  Eye,
  Volume2,
  Video,
} from 'lucide-react'
import type { PadFunction } from './buttons'
import { t } from './i18n'
import { useLive } from './store'

const icons: Partial<Record<PadFunction, typeof Camera>> = {
  photo: Camera,
  record: Video,
  horn: Volume2,
  stop: CircleStop,
  end: LogOut,
  emergency: OctagonX,
  lights: Lightbulb,
  floor: Lightbulb,
  eyes: Eye,
  talk: Mic,
  listen: Ear,
}
// A popover lies above everything, also above a camera picture that fills the screen.
function Popover({ role, tone, children }: { role: string; tone: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => box.current?.showPopover?.(), [])
  return (
    <div ref={box} popover="manual" role={role} className={'toast ' + tone}>
      {children}
    </div>
  )
}
// One place for what went wrong and for what a button of the controller has done: the newer of the
// two is shown.
export function Toasts({ failed }: { failed: boolean }) {
  const error = useLive((s) => s.error) || (failed ? 'failed' : '')
  const notice = useLive((s) => s.notice)
  if (error)
    return (
      <Popover key={error} role="alert" tone="">
        {t(error)}
      </Popover>
    )
  if (!notice) return null
  const Icon = icons[notice.what] ?? Gauge
  return (
    <Popover key={notice.id} role="status" tone={'done' + (notice.off ? ' off' : '')}>
      <Icon size={22} />
      {notice.text}
    </Popover>
  )
}
