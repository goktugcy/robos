import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Bot, Check, Copy, Download, FileCode2, Pencil, Trash2, Unlink, Wifi } from 'lucide-react'
import { get, request } from '@robos/sdk'
import {
  firmwareName,
  type RobotInvitation,
  type RobotLinkInfo,
  type RobotNetwork,
  type State,
} from '@robos/protocol'
import { Button } from '@robos/ui'
import { Tag } from './Dashboard'
import { CameraCard } from './CameraSetup'
import { BackupsCard, JoinCard, UsbCard } from './RobotUsb'
import { t } from './i18n'
import { attempt, client, download, timeOf, useLive, warn } from './store'

type Program = RobotNetwork & { host: string; port: number }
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

// The versions of the running and of the bundled program, once both are known.
function useVersions(s: State) {
  const bundled = useQuery({ queryKey: ['robot.py'], queryFn: latest, staleTime: Infinity }).data
  const version = bundled ? Number(bundled) : null,
    running = runningVersion(s.robot.firmware)
  return { version, running, outdated: !!version && !!running && running < version }
}

// The link details, for administrators. Keyed by pairing, so a cached answer never mixes
// the two cases.
const useLinkInfo = (s: State) =>
  useQuery({
    queryKey: ['/robot/link', s.robot.paired],
    queryFn: () => get('/robot/link') as Promise<RobotLinkInfo>,
    // A robot may ask to pair at any time.
    refetchInterval: s.robot.paired ? false : 2000,
  }).data

function Status({ s }: { s: State }) {
  const r = s.robot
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
            <b className="mono">{r.firmware ? firmwareName(r.firmware) : '—'}</b>
          </div>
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

// The network the robot joins. The server keeps it encrypted and the browser reads it back
// only to fill in a program.
function NetworkCard({ info }: { info: RobotLinkInfo }) {
  const saved = info.network
  const [editing, edit] = useState(false),
    [busy, setBusy] = useState(false)
  const refresh = () => client.invalidateQueries({ queryKey: ['/robot/link'] })
  // A preview build kept the network readable in this browser. Move it to the server once.
  useEffect(() => {
    const old = localStorage.wifi as string | undefined
    if (!old) return
    void attempt(
      (saved ? Promise.resolve() : request('/robot/network', JSON.parse(old), 'PUT')).then(() => {
        localStorage.removeItem('wifi')
        return refresh()
      }),
    )
  }, [])
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    try {
      await request('/robot/network', Object.fromEntries(new FormData(e.currentTarget)), 'PUT')
      await refresh()
      edit(false)
    } catch (err) {
      warn(err)
    } finally {
      setBusy(false)
    }
  }
  async function forget() {
    if (!confirm(t('confirmForgetWifi'))) return
    await attempt(request('/robot/network', undefined, 'DELETE').then(refresh))
  }
  return (
    <section className="panel form" aria-labelledby="robot-wifi">
      <h2 id="robot-wifi">
        <Wifi />
        {t('robotWifi')}
      </h2>
      {saved && !editing ? (
        <div className="wifiSaved">
          <b>{saved}</b>
          <Button onClick={() => edit(true)}>
            <Pencil size={16} />
            {t('changeWifi')}
          </Button>
          <Button onClick={() => void forget()}>
            <Trash2 size={16} />
            {t('forgetWifi')}
          </Button>
        </div>
      ) : (
        <form className="robotForm" onSubmit={save}>
          <label>
            {t('wifiName')}
            <input required name="ssid" maxLength={32} autoComplete="off" defaultValue={saved ?? ''} />
          </label>
          <label>
            {t('wifiPassword')}
            <input name="password" type="password" maxLength={63} autoComplete="new-password" />
          </label>
          <div className="robotActions">
            <Button variant="primary" disabled={busy}>
              {t('save')}
            </Button>
            {saved && (
              <Button type="button" onClick={() => edit(false)}>
                {t('cancel')}
              </Button>
            )}
          </div>
        </form>
      )}
      <p>{t('robotWifiHelp')}</p>
    </section>
  )
}

// A new robot gets a single-use invitation. A paired robot gets the same identity back,
// so a new program version keeps its stored key and needs no pairing.
function ProgramCard({
  s,
  info,
  address,
  setAddress,
}: {
  s: State
  info: RobotLinkInfo
  address: string
  setAddress: (address: string) => void
}) {
  const { version, running, outdated } = useVersions(s)
  const [program, setProgram] = useState<{ text: string; expires: number | null } | null>(null)
  const [copied, setCopied] = useState(false),
    [busy, setBusy] = useState(false)
  const [now, tick] = useState(Date.now())
  useEffect(() => {
    if (!program) return
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [program])
  // The text holds the Wi-Fi password, so it goes once the robot has paired, the code has
  // expired or the network has changed.
  useEffect(() => {
    if (program?.expires && (s.robot.paired || now >= program.expires)) setProgram(null)
  }, [s.robot.paired, now, program])
  useEffect(() => setProgram(null), [info.network])
  async function create(e: FormEvent) {
    e.preventDefault()
    if (!host.test(address)) return warn(t('serverAddress'))
    setBusy(true)
    try {
      const [{ default: template }, network] = await Promise.all([
        import('../../../firmware/cyberpi/robot.py?raw'),
        request<RobotNetwork>('/robot/network'),
      ])
      const invite = info.robotId
        ? { id: info.robotId, token: '', expires: null, port: info.port! }
        : await request<RobotInvitation>('/robot/invitations', {})
      const text = robotProgram(template, { ...network, host: address, port: invite.port }, invite)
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
    <section className="panel form" aria-labelledby="robot-program">
      <h2 id="robot-program">
        <FileCode2 />
        {t('robotProgram')}
      </h2>
      {outdated ? (
        <p className="amber">
          v{running} → v{version} · {t('programOutdated')}
        </p>
      ) : (
        <p>{t(s.robot.paired ? 'programCurrent' : 'robotLinkHelp')}</p>
      )}
      <form className="robotForm" onSubmit={create}>
        <label>
          {t('serverAddress')}
          <input
            required
            list="robotAddresses"
            autoComplete="off"
            value={address}
            onChange={(e) => setAddress(e.target.value.trim())}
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
        {!info.network && <p className="amber">{t('noNetwork')}</p>}
        <Button variant="primary" disabled={busy || !info.network}>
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
    </section>
  )
}

export function RobotLink({ s }: { s: State }) {
  const admin = useLive((x) => x.user.role === 'admin')
  return admin ? <Setup s={s} /> : <LinkCard s={s} />
}
function LinkCard({ s, admin = false }: { s: State; admin?: boolean }) {
  async function unpair() {
    if (!confirm(t('confirmUnpairRobot'))) return
    await attempt(request('/robot', undefined, 'DELETE'))
  }
  return (
    <section className="panel form robotLink">
      <h2>
        <Bot />
        {t('robotLink')}
      </h2>
      <Status s={s} />
      {admin && s.robot.paired && (
        <div className="robotActions">
          <Button onClick={unpair}>
            <Unlink size={16} />
            {t('unpairRobot')}
          </Button>
        </div>
      )}
    </section>
  )
}
function Setup({ s }: { s: State }) {
  const info = useLinkInfo(s)
  // What the user typed; until then the server's own suggestion.
  const [typed, setAddress] = useState<string | null>(null)
  const address = typed ?? info?.addresses[0] ?? ''
  return (
    <div className="cards robotSetup">
      <div className="stack">
        <LinkCard s={s} admin />
        {info?.enabled && (
          <>
            {!s.robot.paired && <JoinCard info={info} />}
            <UsbCard info={info} host={host.test(address) ? address : ''} />
            <BackupsCard />
          </>
        )}
      </div>
      <div className="stack">
        {info?.enabled && (
          <>
            <NetworkCard info={info} />
            <CameraCard s={s} info={info} host={host.test(address) ? address : ''} />
            <ProgramCard s={s} info={info} address={address} setAddress={setAddress} />
          </>
        )}
        {info && !info.enabled && (
          <section className="panel form">
            <p>{t('linkDisabled')}</p>
          </section>
        )}
      </div>
    </div>
  )
}
