import { useQuery } from '@tanstack/react-query'
import {
  Archive,
  CircleCheck,
  Download,
  HardDriveDownload,
  Plug,
  RotateCcw,
  Trash2,
  Usb,
} from 'lucide-react'
import { firmwareName, type FirmwareBackup, type RobotLinkInfo } from '@robos/protocol'
import { request, sendBytes } from '@robos/sdk'
import { Button } from '@robos/ui'
import { t } from './i18n'
import { attempt, download, warn } from './store'
import {
  backupBoard,
  connectBoard,
  installBoard,
  listBackups,
  pairBoard,
  refreshBackups,
  restoreBoard,
  updateBoard,
  usbSupported,
  useUsb,
} from './usb'

const useBackups = () => useQuery({ queryKey: ['/robot/backups'], queryFn: listBackups }).data ?? []

export function UsbProgress({ label, share }: { label: string; share: number | null }) {
  return (
    <>
      <p>
        {t(label)}
        {share !== null && ' · ' + Math.floor(share * 100) + '%'}
      </p>
      <progress aria-label={t(label)} max={1} value={share ?? undefined} />
      <p className="amber">{t('usbStay')}</p>
    </>
  )
}

// Sets up the CyberPi from this browser: keeps a copy of Makeblock's firmware, installs RobOS,
// and hands over the network and the pairing.
export function UsbCard({ info, host }: { info: RobotLinkInfo; host: string }) {
  const { board, step, share, error, done } = useUsb()
  const backups = useBackups()
  const busy = !!step
  const saved = board && backups.find((row) => row.mac === board.mac)
  const ready = !!info.network && !!host
  const install = () => {
    const text = [
      t(board!.kind === 'other' ? 'confirmInstall' : 'confirmReinstall'),
      info.robotId ? t('confirmInstallPaired') : '',
      t('usbStay'),
    ]
    if (confirm(text.filter(Boolean).join('\n\n'))) void installBoard(host)
  }
  return (
    <section className="panel form" aria-labelledby="robot-usb">
      <h2 id="robot-usb">
        <Usb />
        {t('usbSetup')}
      </h2>
      {!usbSupported() ? (
        <p className="amber">{t('usbUnsupported')}</p>
      ) : !info.firmware ? (
        <p className="amber">{t('noFirmware')}</p>
      ) : (
        <>
          <p>{t('usbHelp')}</p>
          {board && (
            <div className="rows">
              <div>
                <span>{t('usbOnBoard')}</span>
                <b>{t('board_' + board.kind)}</b>
              </div>
              <div>
                <span>MAC</span>
                <b className="mono">{board.mac}</b>
              </div>
              <div>
                <span>{t('usbNewest')}</span>
                <b>{firmwareName(info.firmware)}</b>
              </div>
              <div>
                <span>{t('usbServer')}</span>
                <b className="mono">{host ? host + ':' + info.port : '—'}</b>
              </div>
            </div>
          )}
          {board && !ready && <p className="amber">{t('noNetwork')}</p>}
          {board?.kind === 'other' && <p>{t(saved ? 'installSaved' : 'installHelp')}</p>}
          <div className="robotActions">
            {board?.kind === 'robos' && (
              <>
                <Button variant="primary" disabled={busy || !ready} onClick={() => void pairBoard(host)}>
                  <Plug size={16} />
                  {t(info.robotId ? 'usbSend' : 'usbPair')}
                </Button>
                <Button disabled={busy} onClick={() => void updateBoard()}>
                  <HardDriveDownload size={16} />
                  {t('usbUpdate')}
                </Button>
              </>
            )}
            {board && (
              <Button
                variant={board.kind === 'robos' ? 'secondary' : 'primary'}
                disabled={busy || !ready}
                onClick={install}
              >
                <HardDriveDownload size={16} />
                {t(
                  board.kind === 'robos'
                    ? 'usbReinstall'
                    : board.kind === 'other' && !saved
                      ? 'usbInstall'
                      : 'usbInstallOnly',
                )}
              </Button>
            )}
            {board?.kind === 'other' && (
              <Button disabled={busy} onClick={() => void backupBoard()}>
                <Archive size={16} />
                {t('usbBackup')}
              </Button>
            )}
            <Button
              variant={board ? 'secondary' : 'primary'}
              disabled={busy}
              onClick={() => void connectBoard()}
            >
              <Usb size={16} />
              {t(board ? 'usbOther' : 'usbConnect')}
            </Button>
          </div>
        </>
      )}
      <div role="status">
        {step && <UsbProgress label={'usb_' + step} share={share} />}
        {done && (
          <p className="green">
            <CircleCheck size={16} /> {t(done)}
          </p>
        )}
      </div>
      {error && (
        <p className="red" role="alert">
          {t(error)}
        </p>
      )}
    </section>
  )
}

export function BackupsCard() {
  const { board, step } = useUsb()
  const rows = useBackups()
  async function remove(row: FirmwareBackup) {
    if (!confirm(t('confirmDeleteBackup'))) return
    await attempt(request('/robot/backups/' + row.id, undefined, 'DELETE').then(refreshBackups))
  }
  function restore(row: FirmwareBackup) {
    const other = row.mac && row.mac !== board?.mac ? t('confirmOtherBoard') : ''
    const text = [t('confirmRestore'), other, t('usbStay')].filter(Boolean).join('\n\n')
    if (confirm(text)) void restoreBoard(row)
  }
  async function add(file: File | undefined) {
    if (!file) return
    try {
      await sendBytes('/robot/backups', new Uint8Array(await file.arrayBuffer()))
      await refreshBackups()
    } catch (error) {
      warn(error)
    }
  }
  return (
    <section className="panel form" aria-labelledby="robot-backups">
      <h2 id="robot-backups">
        <Archive />
        {t('backups')}
      </h2>
      <p>{t('backupsHelp')}</p>
      {rows.map((row) => (
        <div className="backup" key={row.id}>
          <div>
            <b>{new Date(row.time).toLocaleString()}</b>
            <span className="mono">{row.mac ?? t('backupAdded')}</span>
          </div>
          <div className="robotActions">
            <Button disabled={!board || !!step} onClick={() => restore(row)}>
              <RotateCcw size={16} />
              {t('restoreBackup')}
            </Button>
            <Button
              aria-label={t('download')}
              title={t('download')}
              onClick={() => download('/api/v1/robot/backups/' + row.id, 'cyberpi-' + row.time + '.bin')}
            >
              <Download size={16} />
            </Button>
            <Button
              aria-label={t('delete')}
              title={t('delete')}
              disabled={!!step}
              onClick={() => void remove(row)}
            >
              <Trash2 size={16} />
            </Button>
          </div>
        </div>
      ))}
      {!!rows.length && !board && <p>{t('restoreNeedsBoard')}</p>}
      <label>
        {t('addBackup')}
        <input
          type="file"
          accept=".bin"
          onChange={(e) => {
            void add(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
    </section>
  )
}

// A robot that knows the network and this server asks by itself, with a code on its screen.
export function JoinCard({ info }: { info: RobotLinkInfo }) {
  const { join } = info
  return (
    <section className="panel form" aria-labelledby="robot-join">
      <h2 id="robot-join">
        <Plug />
        {t('joinTitle')}
      </h2>
      {join ? (
        <>
          <p>{firmwareName(join.firmware)}</p>
          <output className="joinCode mono">{join.code.slice(0, 3) + ' ' + join.code.slice(3)}</output>
          <p className={join.confirmed ? 'green' : ''}>
            {t(join.confirmed ? 'joinConfirmed' : 'joinCompare')}
          </p>
          <p className="amber">{t('joinWarning')}</p>
          <Button
            variant="primary"
            onClick={() => void attempt(request('/robot/join', { code: join.code }))}
          >
            {t('joinApprove')}
          </Button>
        </>
      ) : (
        <p>{t('joinWaiting')}</p>
      )}
    </section>
  )
}
