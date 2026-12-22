import { useEffect, useState, lazy, Suspense } from 'react'
import { ChevronDown, Gamepad2, Unplug, X } from 'lucide-react'
import { usePad } from './gamepad'
import { t } from './i18n'

const LivePad = lazy(() => import('./LivePad'))

export function PadDetails({ close }: { close?: () => void }) {
  const { device, hint } = usePad()
  return (
    <div className="padDetails">
      <div className="padIdentity">
        <Gamepad2 size={21} className={device ? 'green' : 'muted'} />
        <div>
          <strong title={device?.id}>{device?.name || t('gamepad')}</strong>
          <span className={device ? 'green' : 'muted'}>{t(device ? 'ready' : 'padWaiting')}</span>
        </div>
        {close && (
          <button className="padClose" onClick={close} aria-label={t('close')}>
            <X size={18} />
          </button>
        )}
      </div>
      {device ? (
        <Suspense fallback={<p>{t('loading')}</p>}>
          <LivePad key={device.index + device.id} device={device} />
        </Suspense>
      ) : (
        <p>{t(hint)}</p>
      )}
    </div>
  )
}

export function PadBadge({ open, toggle }: { open: boolean; toggle: () => void }) {
  const device = usePad((s) => s.device)
  const title = device ? device.name + ' · ' + t('ready') : t('padWaiting')
  return (
    <button
      type="button"
      className={'padBadge' + (device ? ' plugged' : '')}
      aria-expanded={open}
      aria-label={title}
      title={title}
      onClick={toggle}
    >
      <Gamepad2 size={19} />
      <i className={'dot' + (device ? '' : ' inactive')} />
      <span>{device?.name || t('padWaiting')}</span>
      <ChevronDown size={14} />
    </button>
  )
}

export function PadToast() {
  const notice = usePad((s) => s.events[0])
  const [visible, set] = useState(false)
  useEffect(() => {
    if (!notice) return
    set(true)
    const timer = window.setTimeout(() => set(false), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])
  if (!visible || !notice) return null
  const joined = notice.event === 'padConnected'
  return (
    <div role="status" className={'padToast ' + (joined ? 'green' : 'amber')}>
      {joined ? <Gamepad2 size={22} /> : <Unplug size={22} />}
      <div>
        <strong>{t(notice.event)}</strong>
        <span>{notice.detail}</span>
      </div>
    </div>
  )
}
