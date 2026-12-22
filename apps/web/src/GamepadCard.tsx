import { useEffect, useState } from 'react'
import { Gamepad2, Info, SlidersHorizontal, Timer } from 'lucide-react'
import { usePad, type Controller } from './gamepad'
import LivePad, { buttonName } from './LivePad'
import { Range } from './Range'
import './gamepad-card.css'
import i18n, { t } from './i18n'

type Preferences = { button: number; dead: number; sensitivity: number; invert: boolean }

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
  const buttonCount = device?.buttons ?? 17
  const available = profile.button >= 0 && profile.button < buttonCount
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
          <label>
            {t('padDriveButton')}
            <select value={profile.button} onChange={(e) => update({ button: Number(e.target.value) })}>
              {!available && (
                <option value={profile.button} disabled>
                  B{profile.button} · {t('unavailable')}
                </option>
              )}
              {Array.from({ length: buttonCount }, (_, i) => (
                <option key={i} value={i}>
                  {buttonName(device, i)}
                </option>
              ))}
            </select>
          </label>
          {device && !available && <p className="amber">{t('padChooseButton')}</p>}
          {device && lease && available && (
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
          <p>{t('padInstructions')}</p>
        </div>
      </div>
      {device && <DeviceInfo key={device.detectedAt} device={device} />}
    </section>
  )
}
