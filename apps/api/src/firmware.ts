import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  firmwareParts,
  flashSize,
  type FirmwareBackup,
  type FirmwarePart,
  type Level,
} from '@robos/protocol'
import type { secrets } from './secrets'

// The built firmware of a board next to this server: PlatformIO's output, which the server image
// contains. A checkout has it after `pio run`.
export function bundledFirmware(dir: string, pattern = /robot\d+-rasta\.\d+/) {
  const path = (part: FirmwarePart) => join(dir, part + '.bin')
  let cached: { changed: number; name: string | null } | null = null
  return {
    // The firmware string inside the program, or null when a part is missing.
    name() {
      const parts = Object.keys(firmwareParts) as FirmwarePart[]
      if (!parts.every((part) => existsSync(path(part)))) return null
      const changed = statSync(path('firmware')).mtimeMs
      if (cached?.changed !== changed) {
        const text = readFileSync(path('firmware')).toString('latin1')
        cached = { changed, name: pattern.exec(text)?.[0] ?? null }
      }
      return cached.name
    },
    read: (part: FirmwarePart) => readFileSync(path(part)),
  }
}
export type BundledFirmware = ReturnType<typeof bundledFirmware>

type Store = {
  get<T>(key: string, fallback: T): Promise<T>
  set(key: string, value: unknown): Promise<unknown>
}
const maxBackups = 5

// The firmware for the browser to install over USB, and the backups of what was on a CyberPi
// before. A backup holds the Wi-Fi password stored on the board, so it is kept encrypted and
// only administrators reach it.
export async function firmwareRoutes(
  app: FastifyInstance,
  {
    prefix,
    data,
    store,
    vault,
    bundled,
    camera,
    log,
  }: {
    prefix: string
    data: string
    store: Store
    vault: ReturnType<typeof secrets>
    bundled: BundledFirmware
    // The camera's program.
    camera: BundledFirmware
    log: (event: string, level?: Level, detail?: string) => void
  },
) {
  const dir = join(data, 'firmware-backups')
  const file = (id: string) => join(dir, id + '.bin')
  const list = () => store.get<FirmwareBackup[]>('firmwareBackups', [])
  const params = z.object({ id: z.uuid() })
  // One change at a time, so that two uploads cannot lose each other's entry.
  let work: Promise<unknown> = Promise.resolve()
  const alone = <T>(task: () => Promise<T>) => {
    const next = work.then(task, task)
    work = next.catch(() => {})
    return next
  }
  await app.register(async (scope) => {
    scope.addHook('preHandler', async (req, res) => {
      if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    })
    scope.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: flashSize },
      (_, body, done) => done(null, body),
    )
    const limited = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }
    for (const [path, images] of [
      ['/robot/firmware/:part', bundled],
      ['/camera/firmware/:part', camera],
    ] as const)
      scope.get(prefix + path, limited, async (req, res) => {
        const { part } = z
          .object({ part: z.enum(Object.keys(firmwareParts) as [FirmwarePart, ...FirmwarePart[]]) })
          .parse(req.params)
        if (!images.name()) return res.code(404).send({ error: 'noFirmware' })
        return res
          .header('cache-control', 'no-store')
          .type('application/octet-stream')
          .send(images.read(part))
      })
    scope.get(prefix + '/robot/backups', list)
    scope.post(prefix + '/robot/backups', { ...limited, bodyLimit: flashSize }, async (req, res) => {
      const { mac } = z
        .object({
          mac: z
            .string()
            .regex(/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/)
            .optional(),
        })
        .strict()
        .parse(req.query)
      const image = req.body
      // A whole image with a bootloader and a partition table where the chip expects them.
      if (
        !Buffer.isBuffer(image) ||
        image.length !== flashSize ||
        image[0x1000] !== 0xe9 ||
        image.readUInt16LE(0x8000) !== 0x50aa
      )
        return res.code(400).send({ error: 'badBackup' })
      return alone(async () => {
        const rows = await list()
        const sha256 = createHash('sha256').update(image).digest('hex')
        const known = rows.find((row) => row.sha256 === sha256)
        if (known) return known
        if (rows.length >= maxBackups) return res.code(409).send({ error: 'backupsFull' })
        const row: FirmwareBackup = { id: randomUUID(), time: Date.now(), mac: mac ?? null, sha256 }
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        writeFileSync(file(row.id) + '.part', vault.sealBytes('backup ' + row.id, image), {
          mode: 0o600,
        })
        renameSync(file(row.id) + '.part', file(row.id))
        await store.set('firmwareBackups', [...rows, row])
        log('backupSaved', 'ok', req.account.name)
        return res.code(201).send(row)
      })
    })
    scope.get(prefix + '/robot/backups/:id', limited, async (req, res) => {
      const { id } = params.parse(req.params)
      const row = (await list()).find((row) => row.id === id)
      const image =
        row && existsSync(file(id)) && vault.openBytes('backup ' + id, readFileSync(file(id)))
      if (!row || !image) return res.code(404).send({ error: 'missingBackup' })
      log('backupRead', 'info', req.account.name)
      return res
        .header('cache-control', 'no-store')
        .header('content-disposition', 'attachment; filename="cyberpi-' + row.time + '.bin"')
        .type('application/octet-stream')
        .send(image)
    })
    scope.delete(prefix + '/robot/backups/:id', limited, async (req, res) => {
      const { id } = params.parse(req.params)
      return alone(async () => {
        const rows = await list()
        if (!rows.some((row) => row.id === id)) return res.code(404).send({ error: 'missingBackup' })
        await store.set(
          'firmwareBackups',
          rows.filter((row) => row.id !== id),
        )
        rmSync(file(id), { force: true })
        log('backupDeleted', 'info', req.account.name)
        return { ok: true }
      })
    })
  })
}
