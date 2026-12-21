import { createServer } from './server'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const host = process.env.ROBOS_HOST || '127.0.0.1'
const data = process.env.ROBOS_DATA
const origin = process.env.ROBOS_ORIGIN
let key: string | undefined
if (host !== '127.0.0.1') {
  if (!origin || !data) throw Error('Set ROBOS_DATA and ROBOS_ORIGIN for a non-loopback bind')
  mkdirSync(data, { recursive: true })
  const path = join(data, 'setup-key')
  if (!existsSync(path)) writeFileSync(path, randomBytes(20).toString('hex'), { mode: 0o600 })
  key = readFileSync(path, 'utf8').trim()
}
const app = await createServer({ origin, data, key, media: process.env.ROBOS_MEDIA })
await app.listen({ port: Number(process.env.PORT || 4100), host })
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void app.close())
