import { expect, test, vi } from 'vitest'
import { createServer as http } from 'node:http'
import { once } from 'node:events'
import { type AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '@robos/api'
import { SimulatedRobotAdapter } from '@robos/simulator'
import { Rules } from '../../apps/api/src/rules'
import type { State, Action } from '@robos/protocol'

test('edge triggers, multiple actions, mode condition, delay and cooldown', () => {
  const applied: Action[] = []
  const rules = new Rules(
    [
      {
        id: randomUUID(),
        trigger: 'battery',
        mode: 'balanced',
        enabled: true,
        cooldown: 60,
        delay: 2,
        value: 20,
        actions: ['notify', 'stop'],
      },
    ],
    (a) => {
      applied.push(a)
      return true
    },
    () => {},
  )
  const state = new SimulatedRobotAdapter().sample(Date.now()) as State
  const tick = (t: number, battery: number) =>
    rules.tick({ ...state, time: state.time + t * 1000, battery })
  tick(0, 19)
  tick(1, 18)
  expect(applied).toEqual([])
  tick(2, 18)
  tick(3, 18)
  tick(4, 100)
  tick(5, 10)
  tick(7, 10)
  expect(applied).toEqual(['notify', 'stop'])
  tick(66, 100)
  tick(67, 10)
  state.mode = 'eco'
  tick(69, 10)
  expect(applied).toEqual(['notify', 'stop'])
})
test('Ollama-compatible stub cannot issue motion and a suggestion requires confirmation', async () => {
  let suggestion = 'drive'
  const fixture = http((req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify(
        req.url === '/api/tags'
          ? { models: [{ name: 'test' }] }
          : { message: { content: JSON.stringify({ answer: 'test', suggest: suggestion }) } },
      ),
    )
  })
  fixture.listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  vi.stubEnv('OLLAMA_URL', 'http://127.0.0.1:' + (fixture.address() as AddressInfo).port)
  vi.stubEnv('OLLAMA_MODEL', 'test')
  const data = mkdtempSync(join(tmpdir(), 'robos-ai-'))
  const app = await createServer({ data, quiet: true })
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    let cookie = ''
    const post = (path: string, payload: unknown) =>
      fetch(origin + '/api/v1/' + path, {
        method: 'POST',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    const user = await post('auth/register', { name: 'local', password: randomUUID() })
    cookie = user.headers.get('set-cookie')!.split(';')[0]
    expect(await (await post('ai', { enabled: true })).json()).toEqual({ ai: true })
    const query = { question: 'Change power profile', language: 'en' }
    expect((await post('ai', query)).status).toBe(400)
    expect((await post('ai/confirm', 'drive')).status).toBe(400)
    suggestion = 'eco'
    expect((await post('ai', query)).status).toBe(200)
    const status = () => fetch(origin + '/api/v1/robots', { headers: { cookie } }).then((r) => r.json())
    expect(await status()).toMatchObject({ mode: 'balanced', speed: 0 })
    expect((await post('ai/confirm', suggestion)).status).toBe(200)
    expect(await status()).toMatchObject({ mode: 'eco', speed: 0 })
  } finally {
    await app.close()
    fixture.close()
    vi.unstubAllEnvs()
    rmSync(data, { recursive: true, force: true })
  }
})

test('a recording rule passes its trigger, timer and quality to the recorder', () => {
  const perform = vi.fn(() => true)
  const recording = { quality: 'high' as const, seconds: 60 }
  const rule = {
    id: randomUUID(),
    trigger: 'distance' as const,
    value: 40,
    actions: ['record' as const],
    recording,
    cooldown: 10,
    delay: 0,
    enabled: true,
  }
  const rules = new Rules([rule], perform, () => {})
  const state = new SimulatedRobotAdapter().sample(Date.now()) as State
  rules.tick({ ...state, distance: 25 })
  rules.tick({ ...state, distance: 23 })
  expect(perform).toHaveBeenCalledExactlyOnceWith('record', 'distance', recording)
})
