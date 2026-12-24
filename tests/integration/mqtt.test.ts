import { createServer as listen, type AddressInfo } from 'node:net'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Aedes, type AedesPublishPacket } from 'aedes'
import { expect, test, vi } from 'vitest'
import { createServer } from '@robos/api'
test('publishes only authenticated non-retained telemetry over MQTT', async () => {
  const password = randomUUID()
  const broker = await Aedes.createBroker({
    authenticate: (_, name, secret, done) =>
      done(null, name === 'robos' && secret?.toString() === password),
  })
  const net = listen(broker.handle)
  net.listen(0, '127.0.0.1')
  await once(net, 'listening')
  vi.stubEnv('MQTT_URL', 'mqtt://127.0.0.1:' + (net.address() as AddressInfo).port)
  vi.stubEnv('MQTT_PASSWORD', password)
  const data = mkdtempSync(join(tmpdir(), 'robos-mqtt-'))
  const packet = new Promise<AedesPublishPacket>((resolve) =>
    broker.on('publish', (p, client) => {
      if (client) resolve(p)
    }),
  )
  const app = await createServer({ quiet: true, data })
  try {
    await app.ready()
    const actual = await packet
    expect(actual).toMatchObject({ topic: 'robos/v1/mbot2-01/telemetry', retain: false, qos: 0 })
    // Nothing is paired, so nothing is reported in its place.
    expect(JSON.parse(actual.payload.toString())).toEqual({
      time: expect.any(Number),
      battery: null,
      distance: null,
      latency: null,
      light: null,
      speed: null,
    })
  } finally {
    await app.close()
    net.close()
    broker.close()
    vi.unstubAllEnvs()
    rmSync(data, { recursive: true, force: true })
  }
})
