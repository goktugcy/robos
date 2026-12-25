import { useEffect, useState } from 'react'
import {
  Gamepad2,
  Info,
  RotateCcw,
  SlidersHorizontal,
  SquareMousePointer,
  Timer,
  Vibrate,
} from 'lucide-react'
import { Button } from '@robos/ui'
import { samplePad, usePad, type Controller } from './gamepad'
import { vibrate } from './haptics'
import LivePad, { buttonLabel } from './LivePad'
import { assign, defaultButtons, padFunctions, type PadFunction } from './buttons'
import type { DriveProfile } from './driver'
import { Range } from './Range'
import './gamepad-card.css'
import i18n, { t } from './i18n'

type Preferences = Pick<DriveProfile, 'dead' | 'sensitivity' | 'invert' | 'vibrate' | 'buttons'>

function Duration({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const secs = Math.max(0, Math.floor((now - since) / 1000))
  return (
    <span className="padDuration" title={new Date(since).toLocaleString(i18n.language)}>
      <Timer size={15} />
      {t('padSeen')}
      <b className="mono">
        {[Math.floor(secs / 3600), Math.floor(secs / 60) % 60, secs % 60]
          .map((n) => String(n).padStart(2, '0'))
          .join(':')}
      </b>
    </span>
  )
}

function DeviceInfo({ device }: { device: Controller }) {
  const effects = device.haptics?.map((effect) => {
    if (effect === 'dual-rumble') return t('padDualRumble')
    if (effect === 'trigger-rumble') return t('padTriggerRumble')
    return effect
  })
  const items = [
    [t('padSlot'), '#' + device.index],
    [t('padButtons'), device.buttons],
    [t('padAxes'), device.axes],
    [t('padMapping'), device.standard ? t('standard') : device.mapping || t('padCustom')],
    [t('padHaptics'), effects?.join(' · ') || t(effects ? 'padReported' : 'padNotReported')],
  ]
  return (
    <div className="padFacts">
      <div className="padSectionTitle">
        <h3>
          <Info size={17} />
          {t('padInfo')}
        </h3>
        <Duration since={device.detectedAt} />
      </div>
      <dl className="padSpecs">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <details className="padIdentifiers">
        <summary>{t('padIdDetails')}</summary>
        <dl>
          {device.vendor && (
            <div>
              <dt>{t('padVendor')}</dt>
              <dd>{device.vendor}</dd>
            </div>
          )}
          {device.product && (
            <div>
              <dt>{t('padProduct')}</dt>
              <dd>{device.product}</dd>
            </div>
          )}
          <div>
            <dt>{t('padBrowserId')}</dt>
            <dd>{device.id || t('padNotReported')}</dd>
          </div>
        </dl>
        <p>{t('padPrivacy')}</p>
      </details>
    </div>
  )
}

// What each button does. Kept in this browser, like the other controller settings.
function PadButtons({
  device,
  buttons,
  save,
}: {
  device: Controller | null
  buttons: Preferences['buttons']
  save: (buttons: Preferences['buttons']) => void
}) {
  const missing = (['gas', 'reverse'] as const).filter((f) => !Object.values(buttons).includes(f))
  return (
    <div className="padFacts padButtons">
      <div className="padSectionTitle">
        <h3>
          <SquareMousePointer size={17} />
          {t('padAssign')}
        </h3>
        <Button type="button" onClick={() => save(defaultButtons)}>
          <RotateCcw size={15} />
          {t('defaults')}
        </Button>
      </div>
      <p>{t('padAssignHelp')}</p>
      {missing.map((f) => (
        <p key={f} className="amber" role="status">
          {t('padUnassigned')} {t('pad_' + f)}
        </p>
      ))}
      <div className="padAssign">
        {Array.from({ length: device?.buttons ?? 17 }, (_, i) => (
          <label key={i}>
            <b className="mono">{buttonLabel(device, i)}</b>
            <select
              value={buttons[i] ?? 'none'}
              onChange={(e) => save(assign(buttons, i, e.target.value as PadFunction))}
            >
              {padFunctions.map((f) => (
                <option key={f} value={f}>
                  {t('pad_' + f)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </div>
  )
}

export default function GamepadCard({
  profile,
  update,
  lease,
  armed,
}: {
  profile: Preferences
  update: (patch: Partial<Preferences>) => void
  lease: boolean
  armed: boolean
}) {
  const { device, hint } = usePad()
  const haptics = !!device?.haptics?.length
  return (
    <section className="panel padPilot" aria-labelledby="pad-title">
      <div className="padCardTitle">
        <h2 id="pad-title">
          <Gamepad2 />
          {t('gamepad')}
        </h2>
        <div className="padLabel">
          {device && <strong title={device.id}>{device.name}</strong>}
          <span className={device ? 'green' : 'muted'}>
            <i className={'dot' + (device ? '' : ' inactive')} />
            {t(device ? 'ready' : 'padWaiting')}
          </span>
        </div>
      </div>
      <div className="padColumns">
        <div className="padMonitor">
          {device ? (
            <LivePad key={device.index + device.id} device={device} detailed />
          ) : (
            <div className="padEmpty">
              <Gamepad2 size={40} />
              <p>{t(hint)}</p>
            </div>
          )}
        </div>
        <div className="form padSettings">
          <h3>
            <SlidersHorizontal size={17} />
            {t('padConfig')}
          </h3>
          {device && !device.standard && <p className="amber">{t('padNoTriggers')}</p>}
          {device && lease && (
            <p data-testid="padReady" className={armed ? 'green' : 'amber'}>
              {t(armed ? 'padArmed' : 'releasePad')}
            </p>
          )}
          <Range label={t('dead')} value={profile.dead} max={50} update={(dead) => update({ dead })} />
          <Range
            label={t('sensitivity')}
            value={profile.sensitivity}
            update={(sensitivity) => update({ sensitivity })}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={profile.invert}
              onChange={(e) => update({ invert: e.target.checked })}
            />
            {t('invert')}
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={profile.vibrate}
              onChange={(e) => update({ vibrate: e.target.checked })}
            />
            {t('padVibrate')}
          </label>
          <Button
            type="button"
            disabled={!haptics}
            title={haptics ? undefined : t('padNoVibration')}
            onClick={() => vibrate(samplePad(), { speed: 0.6, strength: 0.6 })}
          >
            <Vibrate size={16} />
            {t('padTestVibration')}
          </Button>
          <p>{t('padInstructions')}</p>
        </div>
      </div>
      <PadButtons device={device} buttons={profile.buttons} save={(buttons) => update({ buttons })} />
      {device && <DeviceInfo key={device.detectedAt} device={device} />}
    </section>
  )
}
