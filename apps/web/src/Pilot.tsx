import { lazy, Suspense } from 'react'
import { Gamepad2, ScanLine } from 'lucide-react'
import type { State } from '@robos/protocol'
import { Feed } from './Dashboard'
import { Delegate, DrivePad, SpeedControls, wheel } from './DriveControls'
import { NumberBox } from './Fields'
import { updateProfile, useDrive } from './driver'
import { t } from './i18n'
import { configure, useLive } from './store'
import { VoiceCard, VoiceToggles } from './VoiceCard'

const GamepadCard = lazy(() => import('./GamepadCard'))
export function Lines({ s }: { s: State }) {
  return (
    <div className="lineSensor">
      <ScanLine size={17} />
      {t('line')}
      <span>{s.line ? s.line.map((v, i) => <i key={i} className={v ? 'lit' : ''} />) : '—'}</span>
    </div>
  )
}
export default function Pilot({ s }: { s: State }) {
  const { profile, armed } = useDrive()
  const admin = useLive((x) => x.user.role === 'admin')
  return (
    <>
      <div className="dashboard drive">
        <div className="stack">
          <Feed s={s} pilot />
          <div className="panel rows">
            <Lines s={s} />
            {(['left', 'right'] as const).map((side) => (
              <div key={side}>
                {t(side)}
                <b className="mono" data-testid={side}>
                  {wheel(s, side)}
                </b>
              </div>
            ))}
          </div>
          <VoiceCard s={s} />
        </div>
        <section className="panel form">
          <h2>
            <Gamepad2 />
            {t('controls')}
          </h2>
          <div className="flex justify-between">
            <span>{t('owner')}</span>
            <b className="green">{s.lease ? t('you') : s.owner || t('free')}</b>
          </div>
          <p className="amber">{t('realDriveWarning')}</p>
          <DrivePad s={s} />
          {s.lease && <VoiceToggles />}
          <Delegate s={s} />
          <p>{t('keyboard')}</p>
          <SpeedControls />
          {admin && (
            <>
              <NumberBox
                label="threshold"
                value={s.threshold}
                min={10}
                max={100}
                unit="cm"
                save={(threshold) => void configure({ threshold })}
              />
              <p>{t('thresholdHelp')}</p>
            </>
          )}
        </section>
      </div>
      <Suspense fallback={<p>{t('loading')}</p>}>
        <GamepadCard profile={profile} update={updateProfile} lease={!!s.lease} armed={armed} />
      </Suspense>
    </>
  )
}
