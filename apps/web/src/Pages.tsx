import { useState, type FormEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate } from 'react-router-dom'
import { get, request, type Endpoints } from '@robos/sdk'
import {
  action,
  automation,
  modes,
  role,
  type Action,
  type Change,
  type Mode,
  type Rule,
  type State,
  type User,
} from '@robos/protocol'
import { suspended, percentile } from '@robos/shared'
import { Button } from '@robos/ui'
import {
  Activity,
  BatteryMedium,
  Bot,
  Camera,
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
  Trash2,
  Users,
  Volume2,
  Workflow,
  Zap,
} from 'lucide-react'
import { Feed, Health, Telemetry, ActivityLog, Tag } from './Dashboard'
import { Lines } from './Pilot'
import i18n, { t } from './i18n'
import { useLive, attempt, configure, bytes, timeOf, client, download, usable } from './store'
type Props = { s: State; user: User; page: string }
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
function Clips({ admin }: { admin: boolean }) {
  const clips = useData('/recordings', 3000),
    d = useData('/diagnostics')
  const [day, setDay] = useState('')
  const matches = clips?.filter((c) => !day || new Date(c.time).toLocaleDateString('sv-SE') === day)
  return (
    <>
      <section className="panel form">
        <div className="flex flex-wrap justify-between gap-3 items-center">
          <h2>
            <Camera />
            {t('recordings')} · {clips?.length ?? '—'}
          </h2>
          {d && (
            <p>
              {bytes(d.used)} / {bytes(d.limit)} · {t('freeSpace')} {bytes(d.free)}
            </p>
          )}
          <input
            aria-label={t('allDates')}
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </div>
        {!matches?.length && <p>{t('noClips')}</p>}
      </section>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {matches?.map((c) => {
          const url = '/api/v1/recordings/' + c.id
          return (
            <section className="panel form" key={c.id}>
              <video width="100%" preload="metadata" controls src={url} />
              <div>
                {new Date(c.time).toLocaleString(i18n.language)} · {bytes(c.bytes)}
              </div>
              <div className="flex gap-3">
                <Button asChild>
                  <a href={url} download={c.id}>
                    <Download size={16} />
                    {t('download')}
                  </a>
                </Button>
                {admin && (
                  <Button
                    aria-label={t('delete')}
                    onClick={() => {
                      if (confirm(t('confirmDelete')))
                        void update('/recordings', request('/recordings/' + c.id, undefined, 'DELETE'))
                    }}
                  >
                    <Trash2 size={16} />
                  </Button>
                )}
              </div>
            </section>
          )
        })}
      </div>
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
function Devices({ page, s, user }: Props) {
  const [color, setColor] = useState(s.lights),
    [text, setText] = useState(s.display)
  const disabled = user.role !== 'admin' || suspended(s.mode) || !usable(s)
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
        {page === 'lighting' && (
          <>
            <h2>
              <Lightbulb />
              {t('lights')}
            </h2>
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
            <div className="screen">{s.display}</div>
            <label>
              {t('text')}
              <input value={text} maxLength={80} onChange={(e) => setText(e.target.value)} />
            </label>
            {controls({ display: text })}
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
            CyberPi: usable(s),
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
function Rules({ admin }: { admin: boolean }) {
  const vision = useLive((x) => x.state?.vision)
  const rows = useData('/automations') || []
  const [trigger, choose] = useState<Rule['trigger']>('battery'),
    [actions, select] = useState<Action[]>(['eco'])
  const save = (data: Rule[]) => update('/automations', request('/automations', data))
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const time = String(data.get('time')).split(':').map(Number)
    void save([
      ...rows,
      {
        id: crypto.randomUUID(),
        trigger,
        actions,
        enabled: true,
        value: trigger === 'time' ? time[0] * 60 + time[1] : Number(data.get('value')),
        mode: (data.get('mode') as Mode) || undefined,
        cooldown: Number(data.get('cooldown')),
        delay: Number(data.get('delay')),
      },
    ])
  }
  return (
    <div className="dashboard">
      <section className="panel form">
        <h2>
          <Workflow />
          {t('automations')} · {rows.length}
        </h2>
        {rows.map((r) => (
          <div className="panel form" key={r.id}>
            <div>
              {t(r.trigger)}{' '}
              {r.trigger === 'time'
                ? Math.floor(r.value / 60) + ':' + String(r.value % 60).padStart(2, '0')
                : r.trigger === 'battery' || r.trigger === 'distance'
                  ? '≤ ' + r.value
                  : ''}{' '}
              {r.mode && t(r.mode)} → {r.actions.map(t).join(' + ')}
            </div>
            <p>
              {t('delay')} {r.delay} · {t('cooldown')} {r.cooldown}
            </p>
            {admin && (
              <div className="flex gap-4">
                <Flag
                  label="enabled"
                  value={r.enabled}
                  toggle={(enabled) =>
                    void save(rows.map((entry) => (entry === r ? { ...r, enabled } : entry)))
                  }
                />
                <Button
                  aria-label={t('delete')}
                  onClick={() => void save(rows.filter((entry) => entry !== r))}
                >
                  <Trash2 size={15} />
                </Button>
              </div>
            )}
          </div>
        ))}
      </section>
      {admin && (
        <form className="panel form" onSubmit={add}>
          <label>
            {t('when')}
            <select value={trigger} onChange={(e) => choose(e.target.value as Rule['trigger'])}>
              {automation.shape.trigger.options
                .filter((k) => (k === 'person' ? vision?.model : k !== 'motion' || !!vision))
                .map((k) => (
                  <option value={k} key={k}>
                    {t(k)}
                  </option>
                ))}
            </select>
          </label>
          {['battery', 'distance'].includes(trigger) && (
            <label>
              ≤ {trigger === 'battery' ? '%' : 'cm'}
              <input
                required
                name="value"
                type="number"
                defaultValue="20"
                min="1"
                max={trigger === 'battery' ? 100 : 500}
              />
            </label>
          )}
          {trigger === 'time' && <input name="time" type="time" aria-label={t('time')} required />}
          <select name="mode" aria-label={t('profile')}>
            <option value="">{t('any')}</option>
            {modes.map((m) => (
              <option key={m} value={m}>
                {t(m)}
              </option>
            ))}
          </select>
          <label>
            {t('delay')}
            <input name="delay" type="number" defaultValue="0" min="0" max="3600" required />
          </label>
          <label>
            {t('cooldown')}
            <input name="cooldown" type="number" defaultValue="60" min="5" max="86400" required />
          </label>
          <b>{t('then')}</b>
          {action.options.map((a) => (
            <Flag
              key={a}
              label={a}
              value={actions.includes(a)}
              toggle={(value) => select(value ? [...actions, a] : actions.filter((n) => n !== a))}
            />
          ))}
          <Button variant="primary" disabled={!actions.length || actions.length > 5}>
            <Plus size={16} />
            {t('add')}
          </Button>
        </form>
      )}
    </div>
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
    <div className="dashboard">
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
      <section className="panel rows">
        <h2>
          <Bot />
          mBot2-01
        </h2>
        {ai?.vision && admin && (
          <Flag
            label="vision"
            value={ai.analyze}
            toggle={(enabled) => void update('/ai', request('/ai/vision', { enabled }))}
          />
        )}
        {ai?.vision && <Pair label="OpenCV">{s.vision ? s.vision.ms + ' ms' : t('disabled')}</Pair>}
        {s.vision && (
          <>
            <Pair label="YOLO">{t(s.vision.model ? 'enabled' : 'disabled')}</Pair>
            <Pair label="motion">{t(s.vision.motion ? 'enabled' : 'disabled')}</Pair>
          </>
        )}
        <Pair label="battery">{usable(s) ? s.battery : '—'}%</Pair>
        <Pair label="distance">{s.distance ?? '—'} cm</Pair>
        <Pair label="profile">{t(s.mode)}</Pair>
      </section>
    </div>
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
      return <Hardware {...props} />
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
          <section className="panel rows">
            <h2>
              <Radio />
              {t('sensors')}
            </h2>
            <Lines s={s} />
            <Pair label="distance">{s.distance ?? '—'} cm</Pair>
            <Pair label="light">{s.light ?? '—'}%</Pair>
            <Pair label="heading">{s.heading ?? '—'}°</Pair>
            <Pair label="signal">{s.signal ?? '—'} dBm</Pair>
          </section>
          <Telemetry />
        </>
      )
    case 'power':
      return (
        <>
          <div className="dashboard">
            <section className="panel form">
              <h2>
                <Zap />
                {t('profile')}
              </h2>
              <div className="grid grid-cols-2 gap-3">
                {modes.map((mode) => (
                  <Button
                    key={mode}
                    variant={s.mode === mode ? 'primary' : 'secondary'}
                    disabled={!admin}
                    onClick={() => void configure({ mode })}
                  >
                    {t(mode)}
                  </Button>
                ))}
              </div>
              <p>{t('offHelp')}</p>
            </section>
            <section className="panel form">
              <h2>
                <BatteryMedium />
                {t('battery')} · {usable(s) ? s.battery : '—'}%
              </h2>
              <p>
                {t('runtime')} · {s.runtime ?? '—'} {t('minutes')}
              </p>
              {admin && (
                <NumberBox
                  label="warning"
                  value={s.low}
                  min={6}
                  max={50}
                  unit="%"
                  save={(low) => void configure({ low })}
                />
              )}
            </section>
          </div>
          <Telemetry />
        </>
      )
    case 'lighting':
    case 'audio':
    case 'display':
      return <Devices key={page} {...props} />
    default:
      return <Navigate to="/" replace />
  }
}
