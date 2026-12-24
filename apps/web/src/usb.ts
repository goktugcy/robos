import { create } from 'zustand'
import { get, getBytes, request, sendBytes } from '@robos/sdk'
import {
  firmwareParts,
  type FirmwareBackup,
  type FirmwarePart,
  type RobotInvitation,
  type RobotLinkInfo,
  type RobotNetwork,
} from '@robos/protocol'
import type { Board, BoardKind } from './board'
import { client } from './store'

type Step = 'connect' | 'backup' | 'upload' | 'download' | 'erase' | 'write' | 'restore' | 'settings'
type Usb = {
  // The board as it was last seen.
  board: { mac: string; kind: BoardKind } | null
  step: Step | null
  share: number | null
  error: string
  done: '' | 'usbInstalled' | 'usbUpdated' | 'usbPaired' | 'usbBackedUp' | 'usbRestored'
}
// The work goes on while the user looks at another page of the panel, so it lives here.
export const useUsb = create<Usb>(() => ({
  board: null,
  step: null,
  share: null,
  error: '',
  done: '',
}))
let port: SerialPort | null = null
const step = (step: Step) => useUsb.setState({ step, share: null })
// In whole percent, so that the page is drawn a hundred times and not for every block.
function share(part: number) {
  const share = Math.floor(part * 100) / 100
  if (share !== useUsb.getState().share) useUsb.setState({ share })
}
export const usbSupported = () => window.isSecureContext && 'serial' in navigator
export const listBackups = () => request<FirmwareBackup[]>('/robot/backups')
export const refreshBackups = () => client.invalidateQueries({ queryKey: ['/robot/backups'] })

const stay = (e: BeforeUnloadEvent) => e.preventDefault()
async function work(done: Usb['done'], task: () => Promise<unknown>) {
  if (useUsb.getState().step) return
  step('connect')
  useUsb.setState({ error: '', done: '' })
  window.addEventListener('beforeunload', stay)
  try {
    await task()
    useUsb.setState({ done })
  } catch (error) {
    useUsb.setState({ error: error instanceof Error ? error.message : 'failed' })
  } finally {
    window.removeEventListener('beforeunload', stay)
    useUsb.setState({ step: null, share: null })
  }
}
// Lets the program on the board start again, whatever happened.
async function onBoard(task: (board: Board) => Promise<unknown>) {
  const { Board } = await import('./board')
  const board = await Board.connect(port!)
  try {
    await task(board)
  } finally {
    await board.close()
  }
}
const part = (name: FirmwarePart) => getBytes('/robot/firmware/' + name)
const look = async (board: Board) =>
  useUsb.setState({ board: { mac: board.mac, kind: await board.kind(await part('partitions')) } })

export const connectBoard = () =>
  work('', async () => {
    try {
      port = await navigator.serial.requestPort()
    } catch {
      return // The user closed the browser's list.
    }
    useUsb.setState({ board: null })
    await onBoard(look)
  })

async function saveBackup(board: Board) {
  step('backup')
  const image = await board.backup(share)
  step('upload')
  await sendBytes('/robot/backups?mac=' + board.mac, image)
  await refreshBackups()
}
export const backupBoard = () => work('usbBackedUp', () => onBoard(saveBackup))

// The network, this server and an invitation. A paired robot keeps its identity.
async function sendSettings(host: string, fresh: boolean) {
  step('settings')
  const { configure } = await import('./board')
  let info = (await get('/robot/link')) as RobotLinkInfo
  if (fresh && info.robotId) {
    // The robot's key went with its old firmware.
    await request('/robot', undefined, 'DELETE')
    info = { ...info, robotId: null }
  }
  const network = await request<RobotNetwork>('/robot/network')
  const invite = info.robotId
    ? { id: info.robotId, token: '' }
    : await request<RobotInvitation>('/robot/invitations', {})
  await configure(port!, {
    ssid: network.ssid,
    pass: network.password,
    host,
    port: String(info.port),
    id: invite.id,
    invite: invite.token,
  })
}
export const pairBoard = (host: string) => work('usbPaired', () => sendSettings(host, false))

// Replaces whatever is on the board. Nothing is erased before the firmware, the network and a
// backup of this very board are at hand.
export const installBoard = (host: string) =>
  work('usbInstalled', async () => {
    const images = await Promise.all(
      (Object.keys(firmwareParts) as FirmwarePart[]).map(async (name) => ({
        at: firmwareParts[name],
        image: await part(name),
      })),
    )
    await request<RobotNetwork>('/robot/network')
    await onBoard(async (board) => {
      await look(board)
      const kind = useUsb.getState().board!.kind
      const saved = (await listBackups()).some((row) => row.mac === board.mac)
      if (kind === 'other' && !saved) await saveBackup(board)
      step('erase')
      await board.erase()
      step('write')
      const total = images.reduce((sum, { image }) => sum + image.length, 0)
      let before = 0
      for (const { at, image } of images) {
        await board.write(at, image, (part) => share((before + image.length * part) / total))
        before += image.length
      }
      useUsb.setState({ board: { mac: board.mac, kind: 'robos' } })
    })
    await sendSettings(host, true)
  })
// Only the program is written, so the network, the server and the pairing stay.
export const updateBoard = () =>
  work('usbUpdated', async () => {
    const image = await part('firmware')
    await onBoard(async (board) => {
      await look(board)
      if (useUsb.getState().board!.kind !== 'robos') throw Error('usbNoRobos')
      step('write')
      await board.write(firmwareParts.firmware, image, share)
    })
  })
// Writes a backup back byte for byte.
export const restoreBoard = (row: FirmwareBackup) =>
  work('usbRestored', async () => {
    step('download')
    const image = await getBytes('/robot/backups/' + row.id)
    step('connect')
    await onBoard(async (board) => {
      step('restore')
      await board.write(0, image, share)
      useUsb.setState({ board: { mac: board.mac, kind: 'other' } })
    })
  })
