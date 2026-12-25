import { expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '@robos/api'
import type { Clip, ServerPlan, State } from '@robos/protocol'
import { Recorder } from '../../services/recorder'
import { TestCamera } from '../camera'

test('continuous recording survives a lost camera and a restart, and ends when it is stopped', async () => {
  const data = mkdtempSync(join(tmpdir(), 'robos-continuous-'))
  const camera = new TestCamera()
  let app = await createServer({ data, quiet: true, camera })
  let cookie = ''
  try {
    let origin = await app.listen({ port: 0, host: '127.0.0.1' })
    const call = (method: string, path: string, body?: unknown) =>
      fetch(origin + '/api/v1' + path, {
        method,
        headers: { ...(body !== undefined && { 'content-type': 'application/json' }), cookie, origin },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    const state = (await call('POST', '/auth/register', { name: 'admin', password: randomUUID() }))
      .headers
    cookie = state.get('set-cookie')!.split(';')[0]
    const recording = async () =>
      ((await (await call('GET', '/robots')).json()) as State).serverRecording
    const clips = async () => (await (await call('GET', '/recordings')).json()) as Clip[]
    const plan = (body: ServerPlan) => call('PUT', '/recordings/continuous', body)
    const becomes = (name: string) =>
      expect.poll(async () => (await recording()).state, { timeout: 6000 }).toBe(name)

    expect((await recording()).state).toBe('off')
    expect((await plan({ record: true, full: 'delete' })).status).toBe(200)
    await becomes('recording')
    await new Promise((done) => setTimeout(done, 700))
    camera.online = false
    await becomes('waiting')
    await expect.poll(async () => (await clips()).length, { timeout: 5000 }).toBe(1)
    camera.online = true
    await becomes('recording')
    await new Promise((done) => setTimeout(done, 700))

    // A restart of the server.
    await app.close()
    app = await createServer({ data, quiet: true, camera })
    origin = await app.listen({ port: 0, host: '127.0.0.1' })
    await becomes('recording')
    await new Promise((done) => setTimeout(done, 700))
    expect((await clips()).map((clip) => clip.info?.trigger)).toEqual(['continuous', 'continuous'])

    // A recording on purpose gets its own file, and the continuous one goes on after it.
    expect((await call('POST', '/recordings', { start: true })).status).toBe(200)
    await expect
      .poll(async () => (await recording()).state, { timeout: 5000, interval: 20 })
      .toBe('waiting')
    await new Promise((done) => setTimeout(done, 700))
    expect((await call('POST', '/recordings', { start: false })).status).toBe(200)
    await becomes('recording')
    await new Promise((done) => setTimeout(done, 700))
    expect((await clips()).map((clip) => clip.info?.trigger)).toEqual([
      'manual',
      'continuous',
      'continuous',
      'continuous',
    ])

    // The button on the picture stops it for good.
    expect((await call('POST', '/recordings', { start: false })).status).toBe(200)
    expect(await recording()).toEqual({ record: false, full: 'delete', state: 'off' })
    await new Promise((done) => setTimeout(done, 1300))
    expect((await recording()).state).toBe('off')
    expect(await clips()).toHaveLength(5)
  } finally {
    await app.close()
    rmSync(data, { recursive: true, force: true })
  }
}, 40000)

test('room is made only from older continuous recordings', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'robos-room-'))
  try {
    const camera = new TestCamera()
    const record = async (recorder: Recorder, trigger: 'manual' | 'continuous') => {
      expect(recorder.start(() => camera.frame(), 10, { trigger })).toBe(true)
      await new Promise((done) => setTimeout(done, 500))
      await recorder.stop()
    }
    const roomy = new Recorder(dir, 1e9, () => {})
    await record(roomy, 'manual')
    await record(roomy, 'continuous')
    await record(roomy, 'continuous')
    const { used } = roomy.usage()
    // A little too small for all three.
    const tight = new Recorder(dir, used + 1024 * 1024 - 10, () => {})
    expect(tight.makeRoom(false)).toBe(false)
    expect(tight.list()).toHaveLength(3)
    expect(tight.makeRoom(true)).toBe(true)
    expect(tight.list().map((clip) => clip.info?.trigger)).toEqual(['continuous', 'manual'])
    // The manual one stays, even when that leaves no room.
    const tiny = new Recorder(dir, 1024 * 1024, () => {})
    expect(tiny.makeRoom(true)).toBe(false)
    expect(tiny.list().map((clip) => clip.info?.trigger)).toEqual(['manual'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 20000)
