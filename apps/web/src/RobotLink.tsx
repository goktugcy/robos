import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Bot, Check, Copy, Download, RefreshCw, Unlink, Wifi } from 'lucide-react'
import { get, request } from '@robos/sdk'
import {
  driveTargets,
  updatableFrom,
  type RobotInvitation,
  type RobotLinkInfo,
  type State,
} from '@robos/protocol'
import { Button } from '@robos/ui'
import { Tag } from './Dashboard'
import { t } from './i18n'
import { attempt, download, timeOf, useLive, warn } from './store'

type Program = { ssid: string; password: string; host: string; port: number }
const host = /^[A-Za-z0-9.-]{1,253}$/
// Python string literals. JSON escapes are valid Python escapes.
const literal = (value: string) => JSON.stringify(value)

// Fills the six settings of firmware/cyberpi/robot.py. Throws if the template changed shape.
export function robotProgram(
  template: string,
  p: Program,
  invite: Pick<RobotInvitation, 'id' | 'token'>,
) {
  const values: Record<string, string> = {
    WIFI_SSID: literal(p.ssid),
    WIFI_PASSWORD: literal(p.password),
    SERVER_HOST: literal(p.host),
    SERVER_PORT: String(p.port),
    INVITE_ID: literal(invite.id),
    INVITE: literal(invite.token),
  }
  let text = template
  for (const [name, value] of Object.entries(values)) {
    const line = new RegExp('^' + name + ' = .*$', 'm')
    if (!line.test(text)) throw new Error('template')
    text = text.replace(line, () => name + ' = ' + value)
  }
  return text
}

// The program version this panel hands out, read from the template itself.
const latest = () =>
  import('../../../firmware/cyberpi/robot.py?raw').then(
    (m) => /^VERSION = "(\d+)"$/m.exec(m.default)?.[1] ?? null,
  )

// Robot programs report "robot<version>-<CyberPi firmware>".
const runningVersion = (firmware: string | null) =>
  firmware ? Number(/^robot(\d+)-/.exec(firmware)?.[1] ?? 1) : null

// The link details, for administrators. Keyed by pairing, so a cached answer never mixes
// the two cases.
const useLinkInfo = (s: State, admin: boolean) =>
  useQuery({
    queryKey: ['/robot/link', s.robot.paired],
    queryFn: () => get('/robot/link') as Promise<RobotLinkInfo>,
    enabled: admin,
  }).data

function Status({ s, program }: { s: State; program: number | null }) {
  const r = s.robot
  const bundled = useQuery({ queryKey: ['robot.py'], queryFn: latest, staleTime: Infinity }).data
  // The server's own program for administrators, otherwise the one in this panel.
  const version = program ?? (bundled ? Number(bundled) : null)
  const running = runningVersion(r.firmware)
  const outdated = !!version && !!running && running < version
  const u = r.update
  const label = r.online ? 'online' : r.paired ? 'disconnected' : r.pending ? 'robotPending' : 'unpaired'
  return (
    <div className="rows">
      <div>
        <span>{t('connection')}</span>
        <Tag on={r.online}>{t(label)}</Tag>
      </div>
      {r.paired && (
        <>
          <div>
            <span>{t('safety')}</span>
            <b className={r.state && r.state !== 'ok' ? 'amber' : ''}>
              {r.state ? t('link_' + r.state) : '—'}
            </b>
          </div>
          <div>
            <span>{t('rtt')}</span>
            <b className="mono">{r.rtt ?? '—'} ms</b>
          </div>
          <div>
            <span>{t('robotAddress')}</span>
            <b className="mono">
              {r.address ? r.address + (r.online ? '' : ' · ' + t('lastKnown')) : '—'}
            </b>
          </div>
          <div>
            <span>{t('firmware')}</span>
            <b className="mono">{r.firmware ?? '—'}</b>
          </div>
          {outdated && (
            <div>
              <span>{t('robotProgram')}</span>
              <b className="amber">
                v{running} → v{version} ·{' '}
                {t(running! >= updatableFrom ? 'programOutdatedWifi' : 'programOutdated')}
              </b>
            </div>
          )}
          {u && (
            <div>
              <span>{t('programUpdate')}</span>
              <b className={u.state === 'failed' ? 'amber' : ''}>
                v{u.version} ·{' '}
                {u.state === 'sending'
                  ? t('update_sending') + ' ' + Math.round(u.progress * 100) + ' %'
                  : t('update_' + u.state)}
                {u.reason && ' · ' + t('updateWhy_' + u.reason)}
              </b>
            </div>
          )}
          {r.info && (
            <div>
              <span>{t('robotTiming')}</span>
              <b className="mono">{r.info}</b>
            </div>
          )}
        </>
      )}
      {r.drop && (
        <div>
          <span>{t('lastDrop')}</span>
          <b className="mono">
            {timeOf(r.drop.time)} · {r.drop.reason}
          </b>
        </div>
      )}
    </div>
  )
}

// A new robot gets a single-use invitation. A paired robot gets the same identity back,
// so a new program version keeps its stored key and needs no pairing.
function Generator({ s }: { s: State }) {
  const info = useLinkInfo(s, true)
  const [form, setForm] = useState<Program>({ ssid: '', password: '', host: '', port: 0 })
  const [program, setProgram] = useState<{ text: string; expires: number | null } | null>(null)
  const [copied, setCopied] = useState(false),
    [busy, setBusy] = useState(false)
  const [now, tick] = useState(Date.now())
  useEffect(() => {
    if (!program) return
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [program])
  useEffect(() => {
    if (info?.addresses[0] && !form.host) setForm((f) => ({ ...f, host: info.addresses[0] }))
  }, [info])
  // A paired robot or an expired code ends the pairing view. The text holds the Wi-Fi password.
  useEffect(() => {
    if (program?.expires && (s.robot.paired || now >= program.expires)) setProgram(null)
  }, [s.robot.paired, now, program])
  if (!info) return null
  if (!info.enabled) return <p className="help">{t('linkDisabled')}</p>
  async function create(e: FormEvent) {
    e.preventDefault()
    if (!host.test(form.host)) return warn(t('serverAddress'))
    setBusy(true)
    try {
      const [{ default: template }, invite] = await Promise.all([
        import('../../../firmware/cyberpi/robot.py?raw'),
        info!.robotId
          ? { id: info!.robotId, token: '', expires: null, port: info!.port! }
          : request<RobotInvitation>('/robot/invitations', {}),
      ])
      const text = robotProgram(template, { ...form, port: invite.port }, invite)
      setProgram({ text, expires: invite.expires })
      setCopied(false)
      tick(Date.now())
    } catch (err) {
      warn(err)
    } finally {
      setBusy(false)
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(program!.text)
      setCopied(true)
    } catch {
      warn(t('failed'))
    }
  }
  const save = () => {
    const url = URL.createObjectURL(new Blob([program!.text], { type: 'text/x-python' }))
    download(url, 'robot.py')
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const left = program?.expires ? Math.max(0, Math.ceil((program.expires - now) / 1000)) : 0
  return (
    <>
      <form className="robotForm" onSubmit={create}>
        <label>
          {t('wifiName')}
          <input
            required
            maxLength={32}
            autoComplete="off"
            value={form.ssid}
            onChange={(e) => setForm({ ...form, ssid: e.target.value })}
          />
        </label>
        <label>
          {t('wifiPassword')}
          <input
            type="password"
            maxLength={63}
            autoComplete="off"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </label>
        <label>
          {t('serverAddress')}
          <input
            required
            list="robotAddresses"
            autoComplete="off"
            value={form.host}
            onChange={(e) => setForm({ ...form, host: e.target.value.trim() })}
          />
          <datalist id="robotAddresses">
            {info.addresses.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </label>
        <p className="help">
          {t('serverAddressHelp')} {t('port')}: <b className="mono">{info.port}</b>
        </p>
        <Button variant="primary" disabled={busy}>
          <Bot size={16} />
          {t(info.robotId ? 'updateProgram' : 'createProgram')}
        </Button>
      </form>
      {program && (
        <div className="ticket robotProgram">
          <p>{t(program.expires ? 'programSteps' : 'updateSteps')}</p>
          <p className="amber">{t('programPrivate')}</p>
          <div>
            <Button onClick={copy}>
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {t(copied ? 'copied' : 'copyProgram')}
            </Button>
            <Button onClick={save}>
              <Download size={16} />
              robot.py
            </Button>
            {program.expires && (
              <span className="mono">
                {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
              </span>
            )}
          </div>
        </div>
      )}
    </>
  )
}

export function RobotLink({ s }: { s: State }) {
  const admin = useLive((x) => x.user.role === 'admin')
  const [updating, setUpdating] = useState(false)
  const program = useLinkInfo(s, admin)?.program ?? null
  const running = runningVersion(s.robot.firmware)
  const busy = s.robot.update?.state === 'sending' || s.robot.update?.state === 'restarting'
  // From version 22 the robot takes the server's program over the link, without mBlock.
  const wifi =
    s.robot.online && !!program && !!running && running >= updatableFrom && running < program && !busy
  async function unpair() {
    if (!confirm(t('confirmUnpairRobot'))) return
    await attempt(request('/robot', undefined, 'DELETE'))
  }
  async function install() {
    if (!confirm(t('confirmInstall').replace('{version}', String(program)))) return
    await attempt(request('/robot/program', {}))
  }
  return (
    <section className="panel form robotLink">
      <h2>
        <Bot />
        {t('robotLink')}
      </h2>
      <p>{t('robotLinkHelp')}</p>
      <Status s={s} program={program} />
      {admin &&
        (s.robot.paired ? (
          <>
            {updating && <Generator s={s} />}
            <div className="robotActions">
              {wifi && (
                <Button variant="primary" onClick={install}>
                  <Wifi size={16} />
                  {t('installProgram')}
                </Button>
              )}
              {!updating && (
                <Button onClick={() => setUpdating(true)}>
                  <RefreshCw size={16} />
                  {t('updateProgram')}
                </Button>
              )}
              <Button onClick={unpair}>
                <Unlink size={16} />
                {t('unpairRobot')}
              </Button>
            </div>
          </>
        ) : (
          <Generator s={s} />
        ))}
    </section>
  )
}

// The real robot is chosen here only by an administrator. Every server start uses the simulator.
export function TargetSwitch({ s }: { s: State }) {
  const admin = useLive((x) => x.user.role === 'admin')
  if (!s.robot.paired && s.target === 'simulator') return null
  return (
    <div className="targetSwitch">
      <span>{t('driveTarget')}</span>
      <div className="tabs">
        {driveTargets.map((target) => (
          <button
            key={target}
            aria-pressed={s.target === target}
            disabled={!admin || (target === 'mbot2' && s.target !== 'mbot2' && !s.robot.online)}
            onClick={() => void attempt(request('/robot/target', { target }))}
          >
            {target === 'mbot2' ? 'mBot2' : t('simulation')}
          </button>
        ))}
      </div>
      {s.target === 'mbot2' && <p className="amber">{t('realDriveWarning')}</p>}
    </div>
  )
}
