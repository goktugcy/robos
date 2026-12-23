import { useState, type FormEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate } from 'react-router-dom'
import { get, request, type Endpoints } from '@robos/sdk'
import {
  lineLights,
  robotSounds,
  role,
  sensorView,
  screens,
  soundFrom,
  type Action,
  type LineLight,
  type RobotSound,
  type Change,
  type Measurements,
  type State,
  type User,
} from '@robos/protocol'
import { suspended, percentile, screenLines } from '@robos/shared'
import { Button } from '@robos/ui'
import {
  Activity,
  Bot,
  Cpu,
  Download,
  Languages,
  Lightbulb,
  Monitor,
  Plus,
  Radio,
  Save,
  Server,
  Sparkles,
  Users,
  Volume2,
  Speaker,
} from 'lucide-react'
import { Feed, Health, Telemetry, ActivityLog, Tag, SourceTag } from './Dashboard'
import { Reading } from './CyberPi'
import { Pairing, PairingLink } from './Pairing'
import { RobotLink } from './RobotLink'
import { Clips } from './Library'
import { Rules } from './Rules'
import { VisionPanel } from './VisionPanel'
import { Power } from './Power'
import { Lines } from './Pilot'
import { Range } from './Range'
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
function Pair({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <span>{t(label)}</span>
      <b className="font-medium text-right">{children}</b>
    </div>
  )
}
function Flag({
  label,
  value,
  toggle,
}: {
  label: string
  value: boolean
  toggle: (value: boolean) => void
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={value} onChange={(e) => toggle(e.target.checked)} />
      {t(label)}
    </label>
  )
}
function NumberBox({
  label,
  value,
  min,
  max,
  unit,
  save,
}: {
  label: string
  value: number
  min: number
  max: number
  unit: string
  save: (n: number) => void
}) {
  const [v, set] = useState(value)
  return (
    <form
      className="flex items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        save(v)
      }}
    >
      <label className="flex-1 min-w-0">
        {t(label)} ({unit})
        <input
          min={min}
          max={max}
          type="number"
          required
          value={v}
          onChange={(e) => set(Number(e.target.value))}
        />
      </label>
      <Button aria-label={t('save') + ' ' + t(label)} disabled={value === v}>
        <Save size={17} />
      </Button>
    </form>
  )
}
function Hardware({ s, user }: { s: State; user: User }) {
  return (
    <div className="dashboard">
      <section className="panel form">
        <h2>
          <Cpu />
          {t('simControls')}
        </h2>
        <p>{t('unverified')}</p>
        {user.role === 'admin' && (
          <>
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
            <NumberBox
              label="threshold"
              value={s.threshold}
              min={10}
              max={100}
              unit="cm"
              save={(threshold) => void configure({ threshold })}
            />
            <h2>{t('simulate')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {s.mode !== 'independent' && (
                <Flag
                  label="disconnect"
                  value={!s.online}
                  toggle={(value) => void configure({ online: !value })}
                />
              )}
              <Flag
                label="fault"
                value={!s.camera}
                toggle={(value) => void configure({ camera: !value })}
              />
              <Flag
                label="obstacle"
                value={s.obstacle}
                toggle={(obstacle) => void configure({ obstacle })}
              />
              <Flag label="stale" value={s.stale} toggle={(stale) => void configure({ stale })} />
            </div>
          </>
        )}
      </section>
      <Health s={s} />
    </div>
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
        <select aria-label={t('users')} name="role" defaultValue="viewer">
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
// The quad RGB sensor's fill light under the mBot2 has red, green and blue LEDs.
const lineSwatch: Record<LineLight, string> = {
  off: '#273444',
  red: '#ef4444',
  green: '#22c55e',
  blue: '#3b82f6',
}
function RobotLights({ s, disabled }: { s: State; disabled: boolean }) {
  const [eyes, setEyes] = useState(s.eyeLight),
    [line, setLine] = useState(s.lineLight)
  return (
    <fieldset className="panel form" disabled={disabled} aria-labelledby="robot-lights">
      <h2 id="robot-lights">
        <Lightbulb />
        {t('robotLights')}
      </h2>
      <p>{t('robotLightsHelp')}</p>
      <div className="robotLights" aria-hidden="true">
        <span className="robotEyes">
          {[0, 1].map((i) => (
            <i key={i} style={{ opacity: 0.12 + (0.88 * s.eyeLight) / 100 }} />
          ))}
        </span>
        <span
          className="underglow"
          style={{
            background: lineSwatch[s.lineLight],
            boxShadow: s.lineLight === 'off' ? 'none' : '0 0 16px ' + lineSwatch[s.lineLight],
          }}
        />
      </div>
      <Range label={t('eyeLight')} value={eyes} update={setEyes} />
      <div role="radiogroup" aria-label={t('lineLight')} className="swatches">
        <span>{t('lineLight')}</span>
        {lineLights.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={line === c}
            onClick={() => setLine(c)}
          >
            <i style={{ background: lineSwatch[c] }} />
            {t('line' + c[0]!.toUpperCase() + c.slice(1))}
          </button>
        ))}
      </div>
      <Button variant="primary" onClick={() => void configure({ eyeLight: eyes, lineLight: line })}>
        {t('save')}
      </Button>
    </fieldset>
  )
}
// The CyberPi's speaker on the paired mBot2, from robot program version 23. It plays at the
// saved volume once the wheels stand still.
function RobotSpeaker({ s, disabled }: { s: State; disabled: boolean }) {
  const [sound, setSound] = useState<(typeof robotSounds)[number]>('hello')
  const running = Number(/^robot(\d+)-/.exec(s.robot.firmware ?? '')?.[1] ?? 0)
  const ready = s.robot.online && running >= soundFrom && !!s.volume
  const help = !s.robot.online
    ? 'robotOffline'
    : running < soundFrom
      ? 'soundNeedsProgram'
      : s.volume
        ? 'robotSpeakerHelp'
        : 'muted'
  const play = (body: RobotSound) => void attempt(request('/robot/sound', body))
  return (
    <fieldset className="panel form" disabled={disabled} aria-labelledby="robot-speaker">
      <h2 id="robot-speaker">
        <Speaker />
        {t('robotSpeaker')}
      </h2>
      <p>{t(help)}</p>
      <label>
        {t('robotSound')}
        <select value={sound} onChange={(e) => setSound(e.target.value as (typeof robotSounds)[number])}>
          {robotSounds.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <Button variant="primary" disabled={!ready} onClick={() => play({ sound })}>
        <Volume2 size={16} />
        {t('playOnRobot')}
      </Button>
      <Button disabled={!ready} onClick={() => play({ tone: 880 })}>
        {t('toneOnRobot')}
      </Button>
    </fieldset>
  )
}
function Devices({ page, s, user }: Props) {
  const [color, setColor] = useState(s.lights),
    [text, setText] = useState(s.display),
    [screen, setScreen] = useState(s.screen)
  const blocked =
    page === 'lighting' ? !s.power.lighting : page === 'audio' ? !s.power.sound : !s.power.brightness
  const disabled = user.role !== 'admin' || blocked || !usable(s)
  const controls = (body: Change) => (
    <Button disabled={disabled} variant="primary" onClick={() => void configure(body)}>
      {t('save')}
    </Button>
  )
  function play() {
    const audio = new AudioContext(),
      tone = audio.createOscillator(),
      gain = audio.createGain()
    gain.gain.value = s.volume / 800
    tone.connect(gain)
    gain.connect(audio.destination)
    tone.start()
    tone.stop(audio.currentTime + 0.24)
    tone.onended = () => void audio.close()
  }
  return (
    <div className="dashboard">
      <fieldset className="panel form" disabled={disabled}>
        {blocked && <p>{t('powerBlocked')}</p>}
        {page === 'lighting' && (
          <>
            <h2>
              <Lightbulb />
              {t('lights')}
            </h2>
            <p>{t('lightsHelp')}</p>
            <div className="flex gap-4 py-4 justify-center">
              {[1, 2, 3, 4, 5].map((n) => (
                <div
                  key={n}
                  className="led"
                  style={{ background: s.lights, boxShadow: '0 0 15px ' + s.lights }}
                />
              ))}
            </div>
            <label>
              {t('color')} · {color}
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            </label>
            {controls({ lights: color })}
            <Button
              onClick={() => {
                setColor('#000000')
                void configure({ lights: '#000000' })
              }}
            >
              {t('lightsOff')}
            </Button>
          </>
        )}
        {page === 'audio' && (
          <>
            <h2>
              <Volume2 />
              {t('audio')}
            </h2>
            <NumberBox
              label="volume"
              min={0}
              max={100}
              unit="%"
              value={s.volume}
              save={(volume) => void configure({ volume })}
            />
            <Button disabled={!s.volume} onClick={play}>
              {t('tone')}
            </Button>
          </>
        )}
        {page === 'display' && (
          <>
            <h2>
              <Monitor />
              CyberPi
            </h2>
            <p>{t('screenHelp')}</p>
            <div className="screen" style={{ filter: 'brightness(' + s.power.brightness + '%)' }}>
              <div>
                {screenLines(screen, text, { battery: sensorView(s).battery, mode: s.mode }).map(
                  (line, i) => (
                    <div key={i}>{line}</div>
                  ),
                )}
              </div>
            </div>
            <div role="radiogroup" aria-label={t('screenShows')} className="swatches">
              <span>{t('screenShows')}</span>
              {screens.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={screen === m}
                  onClick={() => setScreen(m)}
                >
                  {t('screen' + m[0].toUpperCase() + m.slice(1))}
                </button>
              ))}
            </div>
            <label>
              {t('text')}
              <input
                value={text}
                maxLength={80}
                disabled={screen !== 'text'}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            {controls({ screen, display: text })}
            <Button
              onClick={() => {
                setText('')
                void configure({ display: '' })
              }}
            >
              {t('clear')}
            </Button>
          </>
        )}
      </fieldset>
      {page === 'lighting' && <RobotLights s={s} disabled={disabled} />}
      {page === 'audio' && s.robot.paired && <RobotSpeaker s={s} disabled={disabled} />}
      <Health s={s} />
    </div>
  )
}
function Report({ s }: { s: State }) {
  const data = useData('/diagnostics', 3000),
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
          <Link to="/events" className="textlink mt-4">
            {t('events')}
          </Link>
        </section>
      </div>
      <Telemetry />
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
function Events() {
  const events = useData('/events', 2000)
  return (
    <section className="panel">
      <ActivityLog events={events || []} />
    </section>
  )
}
export default function Pages(props: Props) {
  const { page, s, user } = props,
    admin = user.role === 'admin'
  switch (page) {
    case 'hardware':
      return (
        <>
          <RobotLink s={s} />
          {admin && <PairingLink />}
          <Hardware {...props} />
        </>
      )
    case 'devices':
      return admin ? (
        <>
          <Pairing />
          <Clips admin bench />
        </>
      ) : (
        <Navigate to="/hardware" replace />
      )
    case 'settings':
      return <Settings admin={admin} />
    case 'camera':
      return (
        <div className="single">
          <Feed s={s} pilot />
          <p className="help">{t('testFeed')}</p>
        </div>
      )
    case 'recordings':
      return <Clips admin={admin} />
    case 'events':
      return <Events />
    case 'assistant':
      return <Assistant admin={admin} s={s} />
    case 'automations':
      return <Rules admin={admin} />
    case 'diagnostics':
      return <Report s={s} />
    case 'sensors':
      return (
        <>
          {admin && <PairingLink />}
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
    case 'lighting':
    case 'audio':
    case 'display':
      return (
        <Devices
          key={page + s.mode + String(s.power.brightness) + String(s.power.lighting)}
          {...props}
        />
      )
    default:
      return <Navigate to="/" replace />
  }
}
