import { it, expect, vi } from 'vitest'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer as http, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '@robos/api'
import type { Endpoints } from '../../packages/sdk'
import { WideModel } from '../../apps/api/src/wide'
import { fixture } from '../vision-fixture'
import { TestCamera } from '../camera'

const model = randomBytes(200000)
async function source(answer: (res: ServerResponse) => void) {
  const server = http((_, res) => answer(res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/model.onnx`,
    sha256: createHash('sha256').update(model).digest('hex'),
    bytes: model.length,
    close: () => (server.closeAllConnections(), server.close()),
  }
}
it('keeps a download only when it is whole and the right file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wide-'))
  let answer = (res: ServerResponse): void => void res.end(model)
  const from = await source((res) => answer(res))
  try {
    const wide = new WideModel(dir, from, 200)
    const other = Buffer.from(model)
    other[7] ^= 1
    for (const wrong of [
      (res: ServerResponse) => void res.writeHead(404).end(),
      (res: ServerResponse) => void res.end(other),
      (res: ServerResponse) => void res.end(model.subarray(1)),
      (res: ServerResponse) => void res.end(Buffer.concat([model, model])),
      // Stands still.
      (res: ServerResponse) => void res.write(model.subarray(0, 1000)),
    ]) {
      answer = wrong
      expect(await wide.download()).toBe(false)
      expect(wide.status()).toEqual({ state: 'failed', percent: null })
      expect(readdirSync(join(dir, 'models'))).toEqual([])
    }
    answer = (res) => void res.end(model)
    const work = wide.download()
    expect(wide.status().state).toBe('loading')
    expect(await work).toBe(true)
    expect(wide.status()).toEqual({ state: 'ready', percent: null })
    expect((await wide.read()).equals(model)).toBe(true)
    expect(new WideModel(dir, from).ready).toBe(true)
    await wide.remove()
    expect(wide.status().state).toBe('none')
  } finally {
    from.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
it('downloads the wide model for an administrator who accepts, and hands it to the service', async () => {
  const worker = await fixture()
  vi.stubEnv('ROBOS_VISION_URL', worker.url)
  vi.stubEnv('VISION_SECRET', worker.secret)
  const from = await source((res) => void res.end(model))
  const data = mkdtempSync(join(tmpdir(), 'wide-server-'))
  const app = await createServer({ quiet: true, data, camera: new TestCamera(), wide: from })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  let cookie = ''
  const api = (path: string, body?: unknown, method = body ? 'POST' : 'GET', user = cookie) =>
    fetch(origin + '/api/v1/' + path, {
      method,
      headers: { cookie: user, origin, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  const ai = async () => (await (await api('ai')).json()) as Endpoints['/ai']
  try {
    const password = randomUUID()
    const register = await api('auth/register', { name: 'robot', password })
    cookie = register.headers.get('set-cookie')!.split(';')[0]
    await api('auth/users', { name: 'other', password, role: 'pilot' })
    const pilot = (await api('auth/login', { name: 'other', password })).headers
      .get('set-cookie')!
      .split(';')[0]
    const settings = { model: 'wide', fps: 8, confidence: 0.45, classes: [] }
    const choose = (model: string) =>
      api('ai/vision', { enabled: true, settings: { ...settings, model } })
    expect((await ai()).wide.state).toBe('none')
    expect((await choose('wide')).status).toBe(409)
    expect((await api('ai/vision/wide', { accept: true }, 'POST', pilot)).status).toBe(403)
    expect((await api('ai/vision/wide', undefined, 'DELETE', pilot)).status).toBe(403)
    expect((await api('ai/vision/wide', { accept: false })).status).toBe(400)
    expect((await ai()).wide.state).toBe('none')
    expect((await api('ai/vision/wide', { accept: true })).status).toBe(200)
    await expect.poll(async () => (await ai()).wide.state).toBe('ready')
    expect((await choose('wide')).status).toBe(200)
    await expect.poll(() => worker.requests.at(-1)?.model, { timeout: 5000 }).toBe('wide')
    expect(worker.held.wide?.equals(model)).toBe(true)
    expect((await ai()).worker?.labels).toContain('cabinet')
    // The service was started again.
    worker.held.wide = null
    const { length } = worker.requests
    await expect.poll(() => worker.requests.length, { timeout: 5000 }).toBeGreaterThan(length)
    expect(worker.held.wide).not.toBeNull()
    expect((await api('ai/vision/wide', undefined, 'DELETE')).status).toBe(200)
    expect(await ai()).toMatchObject({ settings: { model: 'balanced' }, wide: { state: 'none' } })
    expect(worker.held.wide).toBeNull()
    expect(existsSync(join(data, 'models', 'dfine-s-objects365.onnx'))).toBe(false)
    await expect.poll(() => worker.requests.at(-1)?.model, { timeout: 5000 }).toBe('balanced')
  } finally {
    await app.close()
    worker.close()
    from.close()
    vi.unstubAllEnvs()
    rmSync(data, { recursive: true, force: true })
  }
})
