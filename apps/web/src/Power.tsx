import { lazy, Suspense, useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  BatteryCharging,
  BatteryMedium,
  Camera,
  Check,
  Gauge,
  History,
  Leaf,
  Moon,
  Radio,
  SlidersHorizontal,
  Zap,
  RotateCcw,
} from 'lucide-react'
import { Button } from '@robos/ui'
import {
  defaultPower,
  modes,
  sensorView,
  type Mode,
  type PowerProfile,
  canRest,
  type State,
} from '@robos/protocol'
import { powerFor } from '@robos/shared'
import { get } from '@robos/sdk'
import { configure, client, timeOf } from './store'
import { SourceTag, chargeText } from './Dashboard'
import i18n, { t } from './i18n'

const Trend = lazy(() => import('./BatteryTrend'))
const icons = {
  performance: Gauge,
  balanced: Zap,
  eco: Leaf,
  standby: Moon,
  cameraOnly: Camera,
  independent: Radio,
  custom: SlidersHorizontal,
}
const historyPath = '/power/history'
function Battery({ s, admin }: { s: State; admin: boolean }) {
  const [warning, set] = useState(s.low)
  const view = sensorView(s)
  const battery = view.battery
  const live = battery !== null
  return (
    <section className="panel form batterySummary">
      <div className="flex items-center justify-between gap-2">
        <h2>
          <BatteryMedium />
          {t('battery')}
        </h2>
        <SourceTag s={s} />
      </div>
      <div className="batteryValues">
        <strong className={live ? (battery <= s.low ? 'amber' : 'green') : 'muted'}>
          {battery ?? '—'}
          <small>%</small>
        </strong>
        {s.charge && (
          <p className={'chargeState ' + s.charge}>
            {s.charge === 'charging' || s.charge === 'full' ? <BatteryCharging /> : <BatteryMedium />}
            {t(chargeText[s.charge])}
          </p>
        )}
        {s.volts !== null && <b>{s.volts.toFixed(2)} V</b>}
      </div>
      <div className={'batteryGauge ' + (live && battery <= s.low ? 'reserve' : '')} aria-hidden>
        {Array.from({ length: 40 }, (_, n) => (
          <i key={n} className={live && n < battery * 0.4 ? 'charged' : ''} />
        ))}
        <span style={{ left: s.low + '%' }} />
      </div>
      <p>{t(!live ? 'noBattery' : s.charge === 'charging' ? 'chargingHelp' : 'realBatteryHelp')}</p>
      {admin ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void configure({ low: warning })
          }}
        >
          <label>
            {t('warning')} (%)
            <input
              type="number"
              value={warning || ''}
              required
              min="6"
              max="50"
              onChange={(e) => set(Number(e.target.value))}
            />
          </label>
          <Button disabled={warning === s.low}>{t('save')}</Button>
        </form>
      ) : (
        <p>
          {t('warning')} · {s.low}%
        </p>
      )}
    </section>
  )
}

function ProfileEditor({
  s,
  admin,
  apply,
  busy,
}: {
  s: State
  admin: boolean
  apply: (profile: PowerProfile) => void
  busy: boolean
}) {
  const [draft, set] = useState(s.custom)
  const dirty = JSON.stringify(s.custom) !== JSON.stringify(draft)
  const edit = (patch: Partial<PowerProfile>) => set({ ...draft, ...patch })
  const check = (k: 'lighting' | 'sound' | 'vision') => (
    <label className="powerToggle">
      <input type="checkbox" checked={draft[k]} onChange={(e) => edit({ [k]: e.target.checked })} />
      {t(k)}
    </label>
  )
  const slider = (k: 'maxSpeedCm' | 'brightness', min: number, max: number, unit = '%') => (
    <label className="range">
      {t(k)}
      <b>
        {draft[k]}
        {unit}
      </b>
      <input
        type="range"
        min={min}
        max={max}
        value={draft[k]}
        aria-label={t(k)}
        onChange={(e) => edit({ [k]: e.target.valueAsNumber })}
      />
    </label>
  )
  return (
    <fieldset className="panel form profileEditor" disabled={!admin || busy}>
      <div className="flex gap-2 justify-between items-center">
        <h2>
          <SlidersHorizontal />
          {t('customProfile')}
        </h2>
        {admin && (
          <button className="textlink" type="button" onClick={() => set(defaultPower)}>
            <RotateCcw size={14} />
            {t('defaults')}
          </button>
        )}
      </div>
      <div className="powerFields">
        {slider('maxSpeedCm', 10, 60, ' cm/s')}
        {slider('brightness', 0, 100)}
        <label>
          {t('frameRate')}
          <select
            value={draft.fps}
            onChange={(e) => edit({ fps: Number(e.target.value) as PowerProfile['fps'] })}
          >
            {[2, 4, 8, 15, 30].map((n) => (
              <option value={n} key={n}>
                {n} FPS
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('sampleRate')}
          <select
            value={draft.sampleMs}
            onChange={(e) => edit({ sampleMs: Number(e.target.value) as PowerProfile['sampleMs'] })}
          >
            {[100, 250, 500, 1000].map((n) => (
              <option value={n} key={n}>
                {n} ms
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="powerChecks">
        {check('lighting')}
        {check('sound')}
        {check('vision')}
      </div>
      <p>{t('customHelp')}</p>
      {admin && (
        <div className="powerActions">
          {dirty && <Button onClick={() => set(s.custom)}>{t('cancel')}</Button>}
          <Button
            variant="primary"
            disabled={!dirty && s.mode === 'custom'}
            onClick={() => apply(draft)}
          >
            <Check size={16} />
            {t('applyPower')}
          </Button>
        </div>
      )}
    </fieldset>
  )
}
export function Power({ s, admin }: { s: State; admin: boolean }) {
  const [busy, wait] = useState(false)
  const { data, isError } = useQuery({
    queryKey: [historyPath],
    queryFn: () => get(historyPath),
    refetchInterval: 30000,
  })
  const [expanded, expand] = useState(false)
  useEffect(() => {
    void client.invalidateQueries({ queryKey: [historyPath] })
  }, [s.mode])
  async function useProfile(mode: Mode, custom?: PowerProfile) {
    wait(true)
    try {
      if (await configure({ mode, custom })) await client.invalidateQueries({ queryKey: [historyPath] })
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="powerLayout">
        <Battery key={s.low} s={s} admin={admin} />
        <Suspense fallback={<div className="panel" />}>
          <Trend stored={data?.battery} threshold={s.low} failed={isError} />
        </Suspense>
        <section className="panel profilePanel">
          <div className="panelHead">
            <h2>
              <Zap />
              {t('profile')}
            </h2>
          </div>
          {modes.map((m) => {
            const Icon = icons[m],
              active = m === s.mode
            const power = powerFor(m, s.custom)
            return (
              <button
                key={m}
                aria-label={t(m)}
                aria-pressed={active}
                disabled={!admin || busy}
                onClick={() => {
                  if (!active) void useProfile(m)
                }}
              >
                <Icon size={18} />
                <span>{t(m)}</span>
                <small>
                  {power.rest
                    ? t('restShort')
                    : (power.maxSpeedCm ? power.maxSpeedCm + ' cm/s' : t('idle')) +
                      ' · ' +
                      power.fps +
                      ' FPS'}
                </small>
                {active ? <Check className="sky" size={17} /> : <i />}
              </button>
            )
          })}
          <p>{t('powerStops')}</p>
          <p>{t('restHelp')}</p>
          {((s.robot.firmware && !canRest(s.robot.firmware)) ||
            (s.cam.firmware && !canRest(s.cam.firmware))) && <p className="amber">{t('restOld')}</p>}
        </section>
        <ProfileEditor
          key={JSON.stringify(s.custom)}
          s={s}
          admin={admin}
          busy={busy}
          apply={(v) => void useProfile('custom', v)}
        />
      </div>
      <section className="panel powerLog">
        <div className="panelHead">
          <h2>
            <History />
            {t('profileHistory')}
          </h2>
          {data && data.changes.length > 5 && (
            <button className="textlink" onClick={() => expand(!expanded)}>
              {t(expanded ? 'showLess' : 'all')}
            </button>
          )}
        </div>
        {data?.changes.slice(0, expanded ? 50 : 5).map(({ time, mode }, idx) => {
          const Icon = icons[mode]
          return (
            <div className="profileEntry" key={time + '-' + idx}>
              <Icon size={16} />
              {t(mode)}
              <time dateTime={new Date(time).toISOString()}>
                {new Date(time).toLocaleDateString(i18n.language)} · {timeOf(time)}
              </time>
            </div>
          )
        })}
        {isError || data?.changes.length === 0 ? (
          <p>{t(isError ? 'failed' : 'noProfileChanges')}</p>
        ) : null}
      </section>
    </>
  )
}
