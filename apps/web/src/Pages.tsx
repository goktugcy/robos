import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate } from 'react-router-dom'
import { get, request, type Endpoints } from '@robos/sdk'
import { role, sensorView, type Action, type Measurements, type State, type User } from '@robos/protocol'
import { suspended, percentile } from '@robos/shared'
import { Button } from '@robos/ui'
import {
  Activity,
  Bot,
  Clock3,
  Download,
  Languages,
  Plus,
  Radio,
  Server,
  SlidersHorizontal,
  Sparkles,
  TriangleAlert,
  UserPlus,
  Users,
  Video,
} from 'lucide-react'
import { Feed, Telemetry, ActivityLog, Tag, SourceTag } from './Dashboard'
import { Reading } from './CyberPi'
import { Pairing } from './Pairing'
import { Flag, NumberBox, Pair } from './Fields'
import { Outputs } from './Outputs'
import { RobotLink } from './RobotLink'
import { Clips } from './Library'
import { Rules } from './Rules'
import { VisionPanel } from './VisionPanel'
import { Power } from './Power'
import { Lines } from './Pilot'
import i18n, { t } from './i18n'
import { useLive, attempt, configure, bytes, timeOf, client, download, usable } from './store'
type Props = { s: State; user: User; page: string }
// The wire order of sensors.py.
const sensorOrder: (keyof Measurements)[] = [
  'battery',
  'distance',
  'light',
  'loudness',
  'line',
  'orientation',
  'acceleration',
  'gyro',
  'inputs',
  'encoderAngles',
  'encoderSpeeds',
]
function useData<K extends keyof Endpoints>(key: K, interval = 10000) {
  return useQuery({ queryKey: [key], queryFn: () => get(key), refetchInterval: interval }).data
}
function update(key: string, p: Promise<unknown>) {
  return attempt(p.then(() => client.invalidateQueries({ queryKey: [key] })))
}
// Values and faults of the simulator. The stop distance also applies to the mBot2, so it is a
// drive setting on Pilot.
function Simulator({ s }: { s: State }) {
  return (
    <div className="cards">
      <section className="panel form">
        <h2>
          <SlidersHorizontal />
          {t('simValues')}
        </h2>
        <p>{t('unverified')}</p>
        <NumberBox
          label="battery"
          value={s.battery}
          min={0}
          max={100}
          unit="%"
          save={(battery) => void configure({ battery })}
        />
        <NumberBox
          label="latency"
          value={s.delay}
          min={0}
          max={500}
          unit="ms"
          save={(latency) => void configure({ latency })}
        />
      </section>
      <section className="panel form">
        <h2>
          <TriangleAlert />
          {t('simulate')}
        </h2>
        <p>{t('simulateHelp')}</p>
        {s.mode !== 'independent' && (
          <Flag
            label="disconnect"
            value={!s.online}
            toggle={(value) => void configure({ online: !value })}
          />
        )}
        <Flag label="fault" value={!s.camera} toggle={(value) => void configure({ camera: !value })} />
        <Flag label="obstacle" value={s.obstacle} toggle={(obstacle) => void configure({ obstacle })} />
        <Flag label="stale" value={s.stale} toggle={(stale) => void configure({ stale })} />
      </section>
    </div>
  )
}
// The picture beside the state of everything that works on it, with the recordings below.
function CameraPage({ s, admin }: { s: State; admin: boolean }) {
  const states: Record<string, boolean> = {
    camera: s.camera,
    recorder: s.recorder,
    vision: !!s.vision,
  }
  return (
    <>
      <div className="dashboard drive">
        <div>
          <Feed s={s} pilot />
          <p className="help">{t('testFeed')}</p>
        </div>
        <section className="panel rows">
          <h2>
            <Video />
            {t('camStatus')}
          </h2>
          {Object.entries(states).map(([label, on]) => (
            <Pair key={label} label={label}>
              <Tag on={on}>{t(on ? 'ready' : 'disabled')}</Tag>
            </Pair>
          ))}
          <Pair label="frameRate">{s.fps} FPS</Pair>
          <Link to="/power" className="textlink mt-4">
            {t('power')}
          </Link>
        </section>
      </div>
      <Clips admin={admin} />
    </>
  )
}
function Settings({ admin }: { admin: boolean }) {
  return (
    <>
      <section className="panel form">
        <h2>
          <Languages />
          {t('locale')}
        </h2>
        <div className="flex gap-2">
          {['en', 'tr'].map((lang) => (
            <Button
              key={lang}
              variant={i18n.language === lang ? 'primary' : 'secondary'}
              onClick={() => void i18n.changeLanguage(lang)}
            >
              {lang === 'en' ? 'English' : 'Türkçe'}
            </Button>
          ))}
        </div>
      </section>
      {admin && <Accounts />}
    </>
  )
}
function Accounts() {
  const users = useData('/auth/users')
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    void update(
      '/auth/users',
      request('/auth/users', Object.fromEntries(new FormData(form))).then(() => form.reset()),
    )
  }
  return (
    <div className="dashboard">
      <section className="panel rows">
        <h2>
          <Users />
          {t('users')}
        </h2>
        {users?.map((u) => (
          <Pair key={u.name} label={u.name}>
            {t(u.role)}
          </Pair>
        ))}
      </section>
      <form className="panel form" onSubmit={add}>
        <h2>
          <UserPlus />
          {t('addUser')}
        </h2>
        <label>
          {t('name')}
          <input required name="name" minLength={2} maxLength={32} />
        </label>
        <label>
          {t('password')}
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            placeholder={t('passwordHint')}
            required
            minLength={12}
            maxLength={128}
          />
        </label>
        <select aria-label={t('role')} name="role" defaultValue="viewer">
          {role.options.map((r) => (
            <option key={r} value={r}>
              {t(r)}
            </option>
          ))}
        </select>
        <Button>
          <Plus size={16} />
          {t('add')}
        </Button>
      </form>
    </div>
  )
}
function Report({ s }: { s: State }) {
  const data = useData('/diagnostics', 3000),
    events = useData('/events', 3000),
    rtt = useLive((x) => x.rtt),
    beats = useLive((x) => x.beats)
  const exportData = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ data, rtt, beats, telemetry: { ...s, lease: undefined } }, null, 2)], {
        type: 'application/json',
      }),
    )
    download(url, 'diagnostics.json')
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  return (
    <>
      <div className="dashboard">
        <section className="panel rows">
          <h2>
            <Server />
            {t('server')} · {data?.version}
          </h2>
          {data && (
            <>
              <Pair label="CPU">{data.cpu.toFixed(1)}%</Pair>
              <Pair label="memory">{bytes(data.memory)}</Pair>
              <Pair label="freeSpace">{bytes(data.free)}</Pair>
              <Pair label="uptime">{Math.floor(data.uptime)} s</Pair>
            </>
          )}
          <Pair label="heartbeat">{s.lastHeartbeat ? timeOf(s.lastHeartbeat) : '—'}</Pair>
          <Pair label="WebSocket">
            P50 {percentile(beats, 0.5) ?? '—'} ms · P95 {percentile(beats, 0.95) ?? '—'} ms
          </Pair>
          <Pair label="rtt">
            P50 {percentile(rtt, 0.5) ?? '—'} ms · P95 {percentile(rtt, 0.95) ?? '—'} ms
          </Pair>
          <Button className="mt-4" onClick={exportData}>
            <Download size={16} />
            {t('export')}
          </Button>
        </section>
        <section className="panel rows">
          <h2>
            <Activity />
            {t('status')}
          </h2>
          {Object.entries({
            simulation: usable(s),
            ...(s.hardware && { CyberPi: s.hardware.online }),
            CamS3: s.camera,
            MQTT: s.broker,
            recorder: s.recorder,
            aiService: s.ai,
          }).map(([label, active]) => (
            <Pair key={label} label={label}>
              <Tag on={active}>{t(active ? 'online' : 'disconnected')}</Tag>
            </Pair>
          ))}
        </section>
      </div>
      <section className="panel">
        <div className="panelHead">
          <h2>
            <Clock3 />
            {t('events')}
          </h2>
        </div>
        <ActivityLog events={events || []} />
      </section>
    </>
  )
}
function Assistant({ admin, s }: { admin: boolean; s: State }) {
  const ai = useData('/ai', 3000)
  const [result, set] = useState<{ answer: string; suggest: Action | null }>(),
    [busy, wait] = useState(false)
  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    wait(true)
    set(
      await attempt(
        request<{ answer: string; suggest: Action | null }>('/ai', {
          question: new FormData(e.currentTarget).get('q'),
          language: i18n.language,
        }),
      ),
    )
    wait(false)
  }
  return (
    <>
      <div className="dashboard aiWorkspace">
        {ai?.analyze && ai.vision && s.power.vision && !ai.configured ? (
          <Feed s={s} />
        ) : (
          <section className="panel form">
            <h2>
              <Sparkles />
              Ollama · {ai?.model || t('disabled')}
            </h2>
            {!ai?.configured ? (
              <p>{t('aiHelp')}</p>
            ) : admin && !suspended(s.mode) ? (
              <>
                <Flag
                  label="enabled"
                  value={ai.enabled}
                  toggle={(enabled) => void update('/ai', request('/ai', { enabled }))}
                />
                {s.ai ? (
                  <form className="form" onSubmit={ask}>
                    <label>
                      {t('ask')}
                      <textarea name="q" maxLength={1200} required />
                    </label>
                    <Button disabled={busy}>{busy ? '…' : t('send')}</Button>
                  </form>
                ) : (
                  <p>{t('aiOff')}</p>
                )}
                {result && (
                  <>
                    <p>{result.answer}</p>
                    {result.suggest && (
                      <Button
                        onClick={() => {
                          void attempt(request('/ai/confirm', result.suggest))
                          set(undefined)
                        }}
                      >
                        {t('confirm')} · {t(result.suggest)}
                      </Button>
                    )}
                  </>
                )}
              </>
            ) : (
              <p>{t('aiOff')}</p>
            )}
          </section>
        )}
        <section className="panel rows">
          <h2>
            <Bot />
            mBot2-01
          </h2>
          {ai?.vision && <Pair label="OpenCV">{s.vision ? s.vision.ms + ' ms' : t('disabled')}</Pair>}
          {s.vision && (
            <>
              <Pair label="YOLO">{t(s.vision.model ? 'enabled' : 'disabled')}</Pair>
              <Pair label="motion">{t(s.vision.motion ? 'yes' : 'no')}</Pair>
            </>
          )}
          <Pair label="battery">{sensorView(s).battery ?? '—'}%</Pair>
          <Pair label="distance">{s.distance ?? '—'} cm</Pair>
          <Pair label="profile">{t(s.mode)}</Pair>
          {ai?.analyze && ai.vision && s.power.vision && !ai.configured && (
            <Pair label="Ollama">{t('disabled')}</Pair>
          )}
        </section>
      </div>
      <VisionPanel admin={admin} ai={ai} s={s} />
    </>
  )
}
export default function Pages(props: Props) {
  const { page, s, user } = props,
    admin = user.role === 'admin'
  switch (page) {
    case 'hardware':
      return <RobotLink s={s} />
    case 'simulator':
      return admin ? <Simulator s={s} /> : <Navigate to="/" replace />
    case 'devices':
      return admin ? (
        <>
          <Pairing />
          <Clips admin bench />
        </>
      ) : (
        <Navigate to="/" replace />
      )
    case 'settings':
      return <Settings admin={admin} />
    case 'camera':
      return <CameraPage s={s} admin={admin} />
    case 'assistant':
      return <Assistant admin={admin} s={s} />
    case 'automations':
      return <Rules admin={admin} />
    case 'diagnostics':
      return <Report s={s} />
    case 'sensors':
      return (
        <>
          {s.hardware ? (
            <section className="panel rows liveSensors">
              <div>
                <h2>
                  <Radio />
                  {t('sensors')} · {s.hardware.source === 'mbot2' ? 'mBot2' : 'CyberPi'}
                </h2>
                <SourceTag s={s} />
              </div>
              {sensorOrder
                .filter((k) => s.hardware!.capabilities.includes(k))
                .map((k) => (
                  <Reading key={k} name={k} readings={s.hardware!.readings} />
                ))}
              <p className="help">
                {t(
                  s.hardware.source === 'mbot2'
                    ? s.hardware.online
                      ? 'robotSensorsHelp'
                      : 'robotSensorsOffline'
                    : s.hardware.online
                      ? 'realSensorsHelp'
                      : 'realSensorsOffline',
                )}
              </p>
            </section>
          ) : (
            <section className="panel rows">
              <h2>
                <Radio />
                {t('sensors')} · {t('simulation')}
              </h2>
              <Lines s={s} />
              <Pair label="distance">{s.distance ?? '—'} cm</Pair>
              <Pair label="light">{s.light ?? '—'}%</Pair>
              <Pair label="heading">{s.heading ?? '—'}°</Pair>
              <Pair label="signal">{s.signal ?? '—'} dBm</Pair>
            </section>
          )}
          <Telemetry />
        </>
      )
    case 'power':
      return <Power s={s} admin={admin} />
    case 'outputs':
      return (
        <Outputs
          key={s.mode + s.power.brightness + s.power.lighting + s.power.sound}
          s={s}
          user={user}
        />
      )
    // Addresses from before the pages were merged.
    case 'recordings':
      return <Navigate to="/camera" replace />
    case 'events':
      return <Navigate to="/diagnostics" replace />
    case 'lighting':
    case 'audio':
    case 'display':
      return <Navigate to="/outputs" replace />
    default:
      return <Navigate to="/" replace />
  }
}
