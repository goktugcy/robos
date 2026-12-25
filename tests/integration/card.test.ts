import { afterAll, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '@robos/api'
import type { CardPlan, State } from '@robos/protocol'
import { binary as ffmpeg } from '../../services/recorder'
import { TestCamera } from '../camera'
import { buildCamera, startCamera } from '../film'

// The camera's own recorder, built for this computer, with a directory as its card. The real
// card, its speed and its file system are not tested.
const data = mkdtempSync(join(tmpdir(), 'robos-card-'))
const card = join(data, 'card')
const folder = join(card, 'robos')
let child: ChildProcess | undefined
afterAll(() => {
  child?.kill('SIGKILL')
  rmSync(data, { recursive: true, force: true })
})
const files = () => (existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.avi')) : [])
const newest = () => Math.max(0, ...files().map((name) => parseInt(name) || 0))
// Decodes a whole file and gives the pictures in it.
function pictures(name: string) {
  const args = ['-v', 'info', '-i', join(folder, name), '-f', 'null', '-']
  const { stderr, status } = spawnSync(ffmpeg, args, { encoding: 'utf8' })
  expect(status, stderr.slice(-300)).toBe(0)
  expect(stderr).toContain('1280x720')
  return Number(/frame=\s*(\d+)(?![\s\S]*frame=)/.exec(stderr)?.[1])
}

test('records to the card on its own, and stops or makes room when it is full', async () => {
  const binary = join(data, 'camera')
  buildCamera(binary)
  writeFileSync(join(data, 'picture.jpg'), await new TestCamera().frame())
  const app = await createServer({
    data: join(data, 'server'),
    quiet: true,
    robot: { host: '127.0.0.1', port: 0 },
  })
  let closed = false
  try {
    const origin = await app.listen({ port: 0, host: '127.0.0.1' })
    let cookie = ''
    const call = (method: string, path: string, body?: unknown) =>
      fetch(origin + '/api/v1' + path, {
        method,
        headers: { ...(body !== undefined && { 'content-type': 'application/json' }), cookie, origin },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    const account = { name: 'admin', password: randomUUID() }
    cookie = (await call('POST', '/auth/register', account)).headers.get('set-cookie')!.split(';')[0]
    const cam = async () => ((await (await call('GET', '/robots')).json()) as State).cam
    const state = (name: string) =>
      expect.poll(async () => (await cam()).card?.state, { timeout: 9000 }).toBe(name)
    const plan = (body: CardPlan) => call('PUT', '/camera/card', body)
    expect((await plan({ record: true, full: 'stop', fps: 10 })).status).toBe(404)

    const invite = await (await call('POST', '/camera/invitations', {})).json()
    const start = (segment = '600') =>
      startCamera(binary, invite, join(data, 'key'), join(data, 'picture.jpg'), card, segment).child
    child = start()
    await state('none')
    // A card that cannot be read is formatted only on request, and a good one never.
    mkdirSync(card)
    writeFileSync(join(card, 'broken'), '')
    await state('unreadable')
    expect((await call('POST', '/camera/card/format', {})).status).toBe(200)
    await state('ready')
    expect((await call('POST', '/camera/card/format', {})).status).toBe(409)
    writeFileSync(join(folder, 'holiday.avi'), 'not ours')

    expect((await plan({ record: true, full: 'stop', fps: 10 })).status).toBe(200)
    await state('full')
    const kept = files().sort()
    expect((await cam()).card!.files).toBe(kept.length - 1)
    expect(kept.slice(0, 2)).toEqual(['00000001.avi', '00000002.avi'])
    expect(pictures('00000001.avi')).toBeGreaterThan(3)
    await new Promise((done) => setTimeout(done, 700))
    expect(files().sort()).toEqual(kept)

    expect((await plan({ record: true, full: 'delete', fps: 10 })).status).toBe(200)
    await state('recording')
    await expect.poll(() => files().includes('00000001.avi'), { timeout: 9000 }).toBe(false)

    // The power goes in the middle of a longer file, which plays up to its last update.
    child.kill('SIGKILL')
    expect((await plan({ record: true, full: 'delete', fps: 1 })).status).toBe(200)
    const long = newest() + 1
    child = start('60000')
    await expect.poll(newest, { timeout: 5000 }).toBe(long)
    await new Promise((done) => setTimeout(done, 6000))
    child.kill('SIGKILL')
    expect(pictures(String(long).padStart(8, '0') + '.avi')).toBeGreaterThan(4)
    expect((await plan({ record: true, full: 'delete', fps: 10 })).status).toBe(200)
    child = start()
    await expect.poll(newest, { timeout: 5000 }).toBeGreaterThan(long)

    // Without the server it goes on, and keeps only what fits.
    await app.close()
    closed = true
    const before = newest()
    await expect.poll(newest, { timeout: 9000 }).toBeGreaterThan(before + 2)
    expect(files().length).toBeLessThan(6)
    expect(files()).toContain('holiday.avi')
  } finally {
    if (!closed) await app.close()
  }
}, 60000)
