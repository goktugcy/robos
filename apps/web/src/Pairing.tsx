import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Camera,
  Check,
  ChevronRight,
  CircuitBoard,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  LoaderCircle,
  Maximize,
  Plug,
  ShieldCheck,
  Square,
  Unlink,
  Video,
  VideoOff,
} from 'lucide-react'
import {
  deviceSlot,
  models,
  simulatedSource,
  type DeviceModel,
  type DeviceSlot,
  type Inventory,
  type Invitation,
  type PairedDevice,
} from '@robos/protocol'
import { Button } from '@robos/ui'
import { get, request } from '@robos/sdk'
import { Tag } from './Dashboard'
import { CyberPiSetup, CyberPiMonitor, Reading } from './CyberPi'
import i18n, { t } from './i18n'
import { attempt, client, download, warn, manualProfile } from './store'
const registry = '/devices/registry'
const archive = '/devices/recordings'
function modelName(m: DeviceModel) {
  return m === 'cams3' ? 'CamS3 5MP · U174-B' : m === 'cyberpi' ? 'CyberPi · mBot2' : t(m)
}
function reload() {
  return Promise.all([registry, archive].map((k) => client.invalidateQueries({ queryKey: [k] })))
}
export function PairingLink() {
  return (
    <Link className="panel benchLink" to="/devices">
      <div className="benchIcon">
        <Link2 />
      </div>
      <div>
        <h2>{t('devices')}</h2>
        <p>{t('devicesHelp')}</p>
      </div>
      <span className="textlink ml-auto">
        {t('manageDevices')} <ArrowRight size={16} />
      </span>
    </Link>
  )
}
function Ticket({ ticket, model }: { ticket: Invitation; model: DeviceModel }) {
  const [visible, show] = useState(false),
    [copied, set] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(ticket.token)
      set(true)
    } catch {
      show(true)
      requestAnimationFrame(() => field.current?.select())
    }
  }
  return (
    <div className="ticket">
      <p>{t('privateToken')}</p>
      <div>
        <input
          ref={field}
          autoComplete="off"
          aria-label={t('pairCode')}
          className="mono"
          readOnly
          type={visible ? 'text' : 'password'}
          value={ticket.token}
          onFocus={(e) => e.target.select()}
        />
        <Button aria-label={t(visible ? 'hideKey' : 'revealKey')} onClick={() => show(!visible)}>
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </Button>
        <Button onClick={copy}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {t(copied ? 'copied' : 'copy')}
        </Button>
      </div>
      {simulatedSource(model) ? (
        <>
          <p>{t('demoHelp')}</p>
          <code>
            pnpm device:demo {model} {location.origin}
          </code>
        </>
      ) : model === 'cyberpi' ? (
        <>
          <p>{t('bridgeRun')}</p>
          <code>uv run firmware/cyberpi/bridge.py {location.origin}</code>
        </>
      ) : (
        <p>{t('camProvision')}</p>
      )}
    </div>
  )
}
function Slot({ slot, device, now }: { slot: DeviceSlot; device?: PairedDevice; now: number }) {
  const options = models.filter((model) => deviceSlot(model) === slot)
  const [choice, choose] = useState<DeviceModel>(slot === 'camera' ? 'testCamera' : 'testController')
  const [ticket, save] = useState<Invitation>()
  const [busy, setBusy] = useState(false)
  const model = device?.model || choice
  const Icon = slot === 'camera' ? Video : CircuitBoard
  const valid = !!device?.pairedAt
  useEffect(() => {
    if (valid || (device && device.id !== ticket?.id) || (ticket && now >= ticket.expires))
      save(undefined)
  }, [valid, device?.id, ticket?.id, now])
  async function change() {
    if (device && valid && !confirm(t('confirmUnpair'))) return
    setBusy(true)
    try {
      if (device) {
        await request(registry + '/' + device.id, undefined, 'DELETE')
        save(undefined)
      } else {
        const result = await request<Invitation>('/devices/invitations', { model })
        save(result)
      }
    } catch (e) {
      warn(e)
    } finally {
      await reload()
      setBusy(false)
    }
  }
  const ttl = device?.expires ? Math.max(0, Math.ceil((device.expires - now) / 1000)) : 0
  return (
    <section className={'panel form benchSlot' + (valid ? ' joined' : '')} aria-label={t(slot)}>
      <div className="flex items-center gap-3">
        <div className="benchIcon">
          <Icon />
        </div>
        <h2>{t(slot)}</h2>
        <div className="ml-auto">
          {device?.expires ? (
            <span className="mono amber">
              {String(Math.floor(ttl / 60)).padStart(2, '0')}:{String(ttl % 60).padStart(2, '0')}
            </span>
          ) : (
            <Tag on={!!device?.online}>
              {t(!device ? 'unpaired' : device.online ? 'online' : 'disconnected')}
            </Tag>
          )}
        </div>
      </div>
      {!device && (
        <label>
          {t('sourceType')}
          <select
            aria-label={t(slot) + ' · ' + t('sourceType')}
            value={choice}
            onChange={(e) => choose(e.target.value as DeviceModel)}
          >
            {options.map((m) => (
              <option key={m} value={m}>
                {modelName(m)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex gap-2 items-center flex-wrap">
        {device && <strong>{modelName(model)}</strong>}
        <span className={'sourceTag ' + (simulatedSource(model) ? 'sky' : 'amber')}>
          {t(simulatedSource(model) ? 'simulation' : 'untested')}
        </span>
      </div>
      {!device &&
        (model === 'cyberpi' ? (
          <CyberPiSetup />
        ) : (
          <p>{t(simulatedSource(model) ? 'demoInfo' : 'camInfo')}</p>
        ))}
      {device?.expires &&
        (ticket?.id === device.id ? (
          <Ticket ticket={ticket} model={model} />
        ) : (
          <p>{t('inviteHidden')}</p>
        ))}
      {device && valid && model === 'cyberpi' && <CyberPiMonitor device={device} now={now} />}
      {device && valid && (
        <div className="rows p-0">
          <div>
            {t('firmware')}
            <span className="mono">{device.firmware}</span>
          </div>
          <div>
            {t('heartbeat')}
            <span>
              {device.lastSeen ? new Date(device.lastSeen).toLocaleTimeString(i18n.language) : '—'}
            </span>
          </div>
          {device.capabilities.map((k) => {
            if (k === 'jpeg')
              return (
                <div key={k}>
                  JPEG
                  <span>{device.frame ? device.frame.width + ' × ' + device.frame.height : '—'}</span>
                </div>
              )
            if (model === 'cyberpi' && (k === 'distance' || k === 'light' || k === 'loudness'))
              return null
            return <Reading key={k} name={k} readings={device.readings} />
          })}
        </div>
      )}
      <Button
        variant={device ? 'secondary' : 'primary'}
        disabled={busy}
        className="mt-auto"
        onClick={() => void change()}
      >
        {busy ? (
          <LoaderCircle className="animate-spin" size={17} />
        ) : device ? (
          <Unlink size={16} />
        ) : (
          <KeyRound size={17} />
        )}
        {t(!device ? 'issueInvite' : valid ? 'unpair' : 'cancelInvite')}
      </Button>
    </section>
  )
}
function Preview({ camera, data }: { camera: PairedDevice; data: Inventory }) {
  const url = '/api/v1' + registry + '/' + camera.id + '/frame'
  const [image, set] = useState('')
  const [saving, wait] = useState(false)
  const view = useRef<HTMLDivElement>(null)
  const ready = !!camera.frame
  useEffect(() => {
    if (!ready) {
      set('')
      return
    }
    let timer = 0,
      last = '',
      done = false
    const abort = new AbortController()
    const refresh = async () => {
      try {
        const r = await fetch(url, { signal: abort.signal })
        if (!r.ok) throw Error()
        const b = await r.blob()
        if (done) return
        if (last) URL.revokeObjectURL(last)
        last = URL.createObjectURL(b)
        set(last)
      } catch {
        if (!done) set('')
      }
      if (!done) timer = window.setTimeout(refresh, document.hidden ? 2000 : 250)
    }
    void refresh()
    return () => {
      done = true
      abort.abort()
      window.clearTimeout(timer)
      if (last) URL.revokeObjectURL(last)
    }
  }, [url, ready])
  async function capture() {
    wait(true)
    await attempt(
      request(
        archive,
        data.recording ? { start: false } : { start: true, id: camera.id, profile: manualProfile(true) },
      ),
    )
    await reload()
    wait(false)
  }
  return (
    <div className="panel benchPreview" ref={view}>
      <div className="panelHead">
        <h2>
          <Video />
          {modelName(camera.model)}
        </h2>
        {data.recording && <span className="rec mono">● REC</span>}
      </div>
      <div className="benchFrame">
        {ready && image ? (
          <>
            <img src={image} alt={t('pairedFeed')} />
            <span>
              {t(simulatedSource(camera.model) ? 'simulation' : 'untested')} · {camera.frame?.fps} FPS
            </span>
          </>
        ) : (
          <div>
            <VideoOff />
            {t('waitingFrames')}
          </div>
        )}
      </div>
      <div className="flex gap-2 items-center flex-wrap p-3">
        {data.canRecord && (
          <Button disabled={saving || (!data.recording && !image)} onClick={() => void capture()}>
            {data.recording ? <Square size={15} className="critical" /> : <Video size={16} />}
            {t(data.recording ? 'finish' : 'record')}
          </Button>
        )}
        <Button
          disabled={!image}
          aria-label={t('snapshot')}
          onClick={() => download(url, 'bench-' + Date.now() + '.jpg')}
        >
          <Camera size={17} />
        </Button>
        {document.fullscreenEnabled && (
          <Button
            className="ml-auto"
            aria-label={t('expand')}
            onClick={() =>
              void attempt(
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : view.current!.requestFullscreen(),
              )
            }
          >
            <Maximize size={17} />
          </Button>
        )}
      </div>
    </div>
  )
}
export function Pairing() {
  const { data, isError } = useQuery({
    queryKey: [registry],
    queryFn: () => get(registry),
    refetchInterval: (query) =>
      query.state.data?.devices.some((d) => d.model === 'cyberpi' && d.online) ? 350 : 1000,
    gcTime: 0,
  })
  if (isError) return <div className="banner">{t('failed')}</div>
  if (!data) return <LoaderCircle className="animate-spin" />
  const cam = data.devices.find((d) => d.slot === 'camera')
  return (
    <>
      <div className="panel benchIntro">
        <ShieldCheck size={22} />
        <div>
          <h2>{t('readOnly')}</h2>
          <p>{t('separateDevices')}</p>
        </div>
        <Link to="/hardware" className="textlink">
          {t('simControls')}
          <ChevronRight size={16} />
        </Link>
      </div>
      <div className={cam?.pairedAt ? 'benchLive' : ''}>
        {cam?.pairedAt && <Preview key={cam.id} camera={cam} data={data} />}
        <div className="benchSlots">
          {(['controller', 'camera'] as const).map((slot) => (
            <Slot
              key={slot}
              slot={slot}
              device={data.devices.find((d) => d.slot === slot)}
              now={data.serverTime}
            />
          ))}
        </div>
      </div>
      {!cam?.pairedAt && (
        <div className="benchHint">
          <Plug size={16} />
          {t('pairHint')}
        </div>
      )}
    </>
  )
}
