import { useEffect, useState } from 'react'
import {
  Circle,
  CircleCheck,
  HardDriveDownload,
  MemoryStick,
  Plug,
  Server,
  Square,
  Unlink,
  Video,
} from 'lucide-react'
import {
  cameraLights,
  cameraSizes,
  cardRates,
  firmwareName,
  type CameraLook,
  type CardPlan,
  type RobotLinkInfo,
  type ServerPlan,
  type State,
} from '@robos/protocol'
import { request } from '@robos/sdk'
import { Button } from '@robos/ui'
import { Tag } from './Dashboard'
import { Flag, Pair } from './Fields'
import { UsbProgress } from './RobotUsb'
import { t } from './i18n'
import { attempt, warn } from './store'
import { installCamera, pairCamera, usbSupported, useCameraUsb } from './usb'

export function CameraRows({ s }: { s: State }) {
  const c = s.cam
  const label = c.online
    ? 'online'
    : c.paired && s.power.rest
      ? 'standby'
      : c.connected
        ? 'camNoPicture'
        : c.paired
          ? 'disconnected'
          : c.pending
            ? 'camPending'
            : 'unpaired'
  return (
    <>
      <Pair label="connection">
        <Tag on={c.online || (s.camera && !c.paired)}>{t(s.camera && !c.paired ? 'ready' : label)}</Tag>
      </Pair>
      {c.paired && (
        <>
          <Pair label="camPicture">
            {c.width ? c.width + ' × ' + c.height + (c.fps ? ' · ' + c.fps + ' FPS' : '') : '—'}
          </Pair>
          <Pair label="camSignal">{c.signal === null ? '—' : c.signal + ' dBm'}</Pair>
          <Pair label="robotAddress">
            {c.address ? c.address + (c.connected ? '' : ' · ' + t('lastKnown')) : '—'}
          </Pair>
          <Pair label="firmware">{c.firmware ? firmwareName(c.firmware) : '—'}</Pair>
        </>
      )}
    </>
  )
}

// The picture's size, and which way up it is.
export function CameraLookCard({ s }: { s: State }) {
  const { size, flip, light } = s.cam
  const [look, setLook] = useState<CameraLook>({ size, flip, light })
  // Follows a change made elsewhere, such as in another tab.
  useEffect(() => setLook({ size, flip, light }), [size, flip, light])
  async function save(change: Partial<CameraLook>) {
    const next = { ...look, ...change }
    setLook(next)
    try {
      await request('/camera/settings', next, 'PUT')
    } catch (error) {
      setLook({ size, flip, light })
      warn(error)
    }
  }
  return (
    <section className="panel form">
      <h2>
        <Video />
        {t('camSettings')}
      </h2>
      <label>
        {t('camSize')}
        <select
          value={look.size}
          disabled={!!s.recording && s.serverRecording.state !== 'recording'}
          onChange={(e) => void save({ size: e.target.value as typeof size })}
        >
          {Object.entries(cameraSizes).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('camLight')}
        <select
          value={look.light}
          onChange={(e) => void save({ light: e.target.value as typeof light })}
        >
          {cameraLights.map((key) => (
            <option key={key} value={key}>
              {t('camLight_' + key)}
            </option>
          ))}
        </select>
      </label>
      <Flag label="camFlip" value={look.flip} toggle={(flip) => void save({ flip })} />
      <p>{t('camSizeHelp')}</p>
    </section>
  )
}

// Recording to the camera's own card, which goes on without the panel.
export function CardCard({ s, admin }: { s: State; admin: boolean }) {
  const { card, cardPlan: plan } = s.cam
  const [busy, setBusy] = useState(false)
  async function send(work: Promise<unknown>) {
    setBusy(true)
    await attempt(work)
    setBusy(false)
  }
  const save = (change: Partial<CardPlan>) =>
    void send(request('/camera/card', { ...plan, ...change }, 'PUT'))
  const gb = (mb: number) => (mb / 1024).toFixed(1)
  return (
    <section className="panel form cameraSetup" aria-labelledby="camera-card">
      <h2 id="camera-card">
        <MemoryStick />
        {t('card')}
      </h2>
      <div className="rows">
        <Pair label="cardState">
          <Tag on={card?.state === 'recording'}>
            {t(card ? 'card_' + card.state : s.cam.connected ? 'loading' : 'cardWaiting')}
          </Tag>
        </Pair>
        {!!card?.total && (
          <>
            <Pair label="cardSpace">{gb(card.free) + ' / ' + gb(card.total) + ' GB'}</Pair>
            <Pair label="cardFiles">{card.files}</Pair>
          </>
        )}
      </div>
      {admin && (
        <>
          <Button
            variant={plan.record ? 'secondary' : 'primary'}
            disabled={busy}
            onClick={() => save({ record: !plan.record })}
          >
            {plan.record ? <Square size={14} /> : <Circle size={14} fill="currentColor" />}
            {t(plan.record ? 'cardStopNow' : 'cardRecord')}
          </Button>
          <label>
            {t('cardWhenFull')}
            <select
              value={plan.full}
              disabled={busy}
              onChange={(e) => save({ full: e.target.value as CardPlan['full'] })}
            >
              {(['delete', 'stop'] as const).map((key) => (
                <option key={key} value={key}>
                  {t('card_' + key)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('cardRate')}
            <select
              value={plan.fps}
              disabled={busy}
              onChange={(e) => save({ fps: Number(e.target.value) as CardPlan['fps'] })}
            >
              {cardRates.map((n) => (
                <option key={n} value={n}>
                  {n} FPS
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {card?.state === 'unreadable' && (
        <>
          <p className="amber">{t('cardFormatHelp')}</p>
          {admin && (
            <Button
              disabled={busy}
              onClick={() => {
                if (confirm(t('confirmCardFormat'))) void send(request('/camera/card/format', {}))
              }}
            >
              {t('cardFormatNow')}
            </Button>
          )}
        </>
      )}
      <p>{t('cardHelp')}</p>
    </section>
  )
}

// Recording on the server without an end. The button on the picture is for single recordings.
export function ServerCard({ s, admin }: { s: State; admin: boolean }) {
  const { state, ...plan } = s.serverRecording
  const [busy, setBusy] = useState(false)
  async function save(change: Partial<ServerPlan>) {
    setBusy(true)
    await attempt(request('/recordings/continuous', { ...plan, ...change }, 'PUT'))
    setBusy(false)
  }
  return (
    <section className="panel form cameraSetup" aria-labelledby="server-recording">
      <h2 id="server-recording">
        <Server />
        {t('serverRecording')}
      </h2>
      <div className="rows">
        <Pair label="cardState">
          <Tag on={state === 'recording'}>{t('server_' + state)}</Tag>
        </Pair>
      </div>
      {admin && (
        <>
          <Button
            variant={plan.record ? 'secondary' : 'primary'}
            disabled={busy || !s.recorder}
            onClick={() => void save({ record: !plan.record })}
          >
            {plan.record ? <Square size={14} /> : <Circle size={14} fill="currentColor" />}
            {t(plan.record ? 'serverStopNow' : 'serverRecord')}
          </Button>
          <label>
            {t('serverWhenFull')}
            <select
              value={plan.full}
              disabled={busy}
              onChange={(e) => void save({ full: e.target.value as ServerPlan['full'] })}
            >
              {(['delete', 'stop'] as const).map((key) => (
                <option key={key} value={key}>
                  {t('card_' + key)}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <p>{t('serverHelp')}</p>
    </section>
  )
}

const errors: Record<string, string> = {
  usbBusy: 'camBusy',
  usbSilent: 'camSilent',
  usbLost: 'camLost',
  usbWrongBoard: 'camWrongBoard',
  usbNoRobos: 'camNoRobos',
}
// Installs the camera's firmware over USB and hands over the network and the pairing.
export function CameraCard({ s, info, host }: { s: State; info: RobotLinkInfo; host: string }) {
  const { step, share, error, done } = useCameraUsb()
  const { paired } = s.cam
  const busy = !!step,
    ready = !!info.network && !!host
  // The next thing to do stands out.
  const installed = done === 'camInstalled' || done === 'camSent'
  async function unpair() {
    if (!confirm(t('confirmUnpairCamera'))) return
    await attempt(request('/camera', undefined, 'DELETE'))
  }
  const install = () => {
    if (confirm(t(paired ? 'confirmCamUpdate' : 'confirmCamInstall') + '\n\n' + t('usbStay')))
      void installCamera(paired)
  }
  return (
    <section className="panel form cameraSetup" aria-labelledby="camera-setup">
      <h2 id="camera-setup">
        <Video />
        {t('camera')}
      </h2>
      <div className="rows">
        <CameraRows s={s} />
        {info.cameraFirmware && <Pair label="usbNewest">{firmwareName(info.cameraFirmware)}</Pair>}
      </div>
      {!usbSupported() ? (
        <p className="amber">{t('usbUnsupported')}</p>
      ) : (
        <>
          {!paired && (
            <ol className="steps">
              <li>{t('camStep1')}</li>
              <li>{t('camStep2')}</li>
              <li>{t('camStep3')}</li>
              <li>{t('camStep4')}</li>
            </ol>
          )}
          {!paired && !ready && <p className="amber">{t('noNetwork')}</p>}
          {!info.cameraFirmware && <p className="amber">{t('noCameraFirmware')}</p>}
          <div className="robotActions">
            <Button
              variant={paired || installed ? 'secondary' : 'primary'}
              disabled={busy || !info.cameraFirmware}
              onClick={install}
            >
              <HardDriveDownload size={16} />
              {t(paired ? 'camUpdate' : 'camInstall')}
            </Button>
            {!paired && (
              <Button
                variant={installed ? 'primary' : 'secondary'}
                disabled={busy || !ready}
                onClick={() => void pairCamera(host)}
              >
                <Plug size={16} />
                {t('camPair')}
              </Button>
            )}
          </div>
        </>
      )}
      {paired && (
        <div className="robotActions">
          <Button disabled={busy} onClick={() => void unpair()}>
            <Unlink size={16} />
            {t('unpairCamera')}
          </Button>
        </div>
      )}
      <div role="status">
        {step && <UsbProgress label={'cam_' + step} share={share} />}
        {done && !(done === 'camSent' && paired) && (
          <p className="green">
            <CircleCheck size={16} /> {t(done)}
          </p>
        )}
      </div>
      {error && (
        <p className="red" role="alert">
          {t(errors[error] ?? error)}
        </p>
      )}
    </section>
  )
}
