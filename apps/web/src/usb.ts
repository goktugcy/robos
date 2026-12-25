import { create } from 'zustand'
import { get, getBytes, request, sendBytes } from '@robos/sdk'
import {
  cameraParts,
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
  done:
    | ''
    | 'usbInstalled'
    | 'usbUpdated'
    | 'usbPaired'
    | 'usbBackedUp'
    | 'usbRestored'
    | 'camInstalled'
    | 'camUpdated'
    | 'camSent'
}
const stay = (e: BeforeUnloadEvent) => e.preventDefault()
// The work goes on while the user looks at another page of the panel, so it lives here.
function usbWork() {
  const use = create<Usb>(() => ({ board: null, step: null, share: null, error: '', done: '' }))
  return {
    use,
    step: (step: Step) => use.setState({ step, share: null }),
    // In whole percent, so that the page is drawn a hundred times and not for every block.
    share(part: number) {
      const share = Math.floor(part * 100) / 100
      if (share !== use.getState().share) use.setState({ share })
    },
    async work(done: Usb['done'], task: () => Promise<unknown>) {
      if (use.getState().step) return
      use.setState({ step: 'connect', share: null, error: '', done: '' })
      window.addEventListener('beforeunload', stay)
      try {
        await task()
        if (done) use.setState({ done })
      } catch (error) {
        use.setState({ error: error instanceof Error ? error.message : 'failed' })
      } finally {
        window.removeEventListener('beforeunload', stay)
        use.setState({ step: null, share: null })
      }
    },
  }
}
const { use: useUsb, step, share, work } = usbWork()
const camera = usbWork()
export { useUsb }
export const useCameraUsb = camera.use
let port: SerialPort | null = null
export const usbSupported = () => window.isSecureContext && 'serial' in navigator
export const listBackups = () => request<FirmwareBackup[]>('/robot/backups')
export const refreshBackups = () => client.invalidateQueries({ queryKey: ['/robot/backups'] })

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

// Every part of one board's firmware, with its place in the flash.
const images = (path: string, places: Record<FirmwarePart, number>) =>
  Promise.all(
    (Object.keys(places) as FirmwarePart[]).map(async (name) => ({
      at: places[name],
      image: await getBytes(path + name),
    })),
  )
async function writeAll(
  board: Board,
  parts: Awaited<ReturnType<typeof images>>,
  progress: (part: number) => void,
) {
  const total = parts.reduce((sum, { image }) => sum + image.length, 0)
  let before = 0
  for (const { at, image } of parts) {
    await board.write(at, image, (part) => progress((before + image.length * part) / total))
    before += image.length
  }
}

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
    const parts = await images('/robot/firmware/', firmwareParts)
    await request<RobotNetwork>('/robot/network')
    await onBoard(async (board) => {
      await look(board)
      const kind = useUsb.getState().board!.kind
      const saved = (await listBackups()).some((row) => row.mac === board.mac)
      if (kind === 'other' && !saved) await saveBackup(board)
      step('erase')
      await board.erase()
      step('write')
      await writeAll(board, parts, share)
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

// The camera shows up as another port after every restart, so each step asks for it again.
async function cameraPort() {
  try {
    return await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }] })
  } catch {
    return null // The user closed the browser's list.
  }
}
// A camera that is paired keeps its network and its key; otherwise nothing of what it had stays.
export const installCamera = (paired: boolean) =>
  camera.work('', async () => {
    const port = await cameraPort()
    if (!port) return
    const parts = await images('/camera/firmware/', cameraParts)
    // The settings, and the note that says which of two programs to start.
    if (!paired) parts.push({ at: 0x9000, image: new Uint8Array(0x7000).fill(0xff) })
    const { Board } = await import('./board')
    const board = await Board.connect(port, 'cams3')
    try {
      camera.step('write')
      await writeAll(board, parts, camera.share)
    } finally {
      await board.close()
    }
    camera.use.setState({ done: paired ? 'camUpdated' : 'camInstalled' })
  })
export const pairCamera = (host: string) =>
  camera.work('', async () => {
    const port = await cameraPort()
    if (!port) return
    camera.step('settings')
    const { configure } = await import('./board')
    const network = await request<RobotNetwork>('/robot/network')
    const invite = await request<RobotInvitation>('/camera/invitations', {})
    await configure(port, {
      ssid: network.ssid,
      pass: network.password,
      host,
      port: String(invite.port),
      id: invite.id,
      invite: invite.token,
    })
    camera.use.setState({ done: 'camSent' })
  })
