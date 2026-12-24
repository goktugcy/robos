import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import type { ServerFrame } from '@robos/protocol'
import { createServer } from '@robos/api'
import { pairRobot } from '../tests/robot'
// Isolated loopback benchmark with the test robot. Never connects to a deployed instance or hardware.
for (const key of ['MQTT_URL', 'OLLAMA_URL', 'ROBOS_VISION_URL', 'VISION_SECRET_FILE'])
  delete process.env[key]
const data = mkdtempSync(join(tmpdir(), 'robos-bench-'))
const app = await createServer({ data, quiet: true, robot: { host: '127.0.0.1', port: 0 } })
let robot: Awaited<ReturnType<typeof pairRobot>> | undefined
try {
  const origin = await app.listen({ port: 0, host: '127.0.0.1' })
  const r = await fetch(origin + '/api/v1/auth/register', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Bench', password: randomUUID() }),
  })
  const cookie = r.headers.get('set-cookie')!.split(';')[0]
  robot = await pairRobot((path, body) =>
    fetch(origin + '/api/v1' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }).then((r) => r.json()),
  )
  const ws = new WebSocket(origin.replace('http', 'ws') + '/api/v1/control', {
    headers: { origin, cookie },
  })
  let lease: string | null = null
  const values: number[] = [],
    timings = new Map<string, number>()
  let sequence = 0
  function send(messageType: string) {
    const drive = messageType === 'drive',
      timestamp = Date.now(),
      messageId = randomUUID()
    if (drive) timings.set(messageId, performance.now())
    ws.send(
      JSON.stringify({
        protocolVersion: 1,
        robotId: 'mbot2-01',
        deviceId: 'cyberpi',
        messageId,
        sequence: ++sequence,
        timestamp,
        messageType,
        commandExpiration: drive ? timestamp + 230 : undefined,
        payload: drive ? { lease, left: 0.1, right: 0.1 } : {},
      }),
    )
  }
  ws.on('message', (raw) => {
    const frame = JSON.parse(raw.toString()) as ServerFrame
    if (frame.messageType === 'telemetry') lease = frame.payload.lease
    else if (frame.messageType === 'ack') {
      const started = timings.get(frame.payload.request)
      if (started) values.push(performance.now() - started)
    }
  })
  await once(ws, 'open')
  send('acquire')
  await sleep(150)
  const cpu = process.cpuUsage(),
    start = performance.now()
  for (let i = 0; i < 100; i++) {
    if (!lease) throw Error('No control lease')
    send('drive')
    await sleep(66)
  }
  send('release')
  const elapsed = performance.now() - start,
    d = process.cpuUsage(cpu)
  ws.close()
  values.sort((a, b) => a - b)
  console.log({
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    commandHz: 100000 / elapsed,
    acked: values.length,
    p50: values[49],
    p95: values[94],
    p99: values[98],
    rssMiB: process.memoryUsage().rss / 1024 ** 2,
    cpuPercent: (d.user + d.system) / elapsed / 10,
  })
} finally {
  robot?.close()
  await app.close()
  rmSync(data, { recursive: true, force: true })
}
