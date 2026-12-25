import { randomBytes } from 'node:crypto'
import { mkdirSync, chownSync, existsSync, writeFileSync } from 'node:fs'
for (const path of [
  '/storage/server',
  '/media/robos',
  '/keys/api',
  '/keys/broker',
  '/keys/worker',
  '/bridge',
]) {
  mkdirSync(path, { recursive: true, mode: 0o750 })
  chownSync(path, 1000, 1000)
}
for (const [name, consumer, uid] of [
  ['mqtt', 'broker', 1883],
  ['vision', 'worker', 1000],
]) {
  const path = '/keys/api/' + name
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o400 })
  chownSync(path, 1000, 1000)
  const { readFileSync } = await import('node:fs')
  const copy = '/keys/' + consumer + '/token'
  writeFileSync(copy, readFileSync(path), { mode: 0o400 })
  chownSync(copy, uid, uid)
}
chownSync('/keys/broker', 1883, 1883)
