import { stdin, stdout } from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { SimulatedCameraAdapter, SimulatedRobotAdapter } from '@robos/simulator'
import type { Registration } from '@robos/protocol'

// Only the two synthetic identities can be emulated by this fixture.
const model = process.argv[2]
const server = new URL(process.argv[3] || 'http://127.0.0.1:4100')
if (
  (model !== 'testCamera' && model !== 'testController') ||
  server.username ||
  server.password ||
  !(
    server.protocol === 'https:' ||
    (server.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(server.hostname))
  )
) {
  throw Error('Usage: pnpm device:demo testCamera|testController <HTTPS or loopback origin>')
}
async function readSecret() {
  const tty = !!stdin.isTTY
  if (tty) {
    stdout.write('Pairing code / Eşleştirme kodu > ')
    stdin.setRawMode(true)
  }
  let value = ''
  try {
    for await (const buffer of stdin) {
      const chunk = buffer.toString()
      if (chunk.includes('\u0003')) throw Error('Cancelled')
      value += chunk
      if (/[\r\n]/.test(chunk) || value.length > 70) break
    }
  } finally {
    if (tty) {
      stdin.setRawMode(false)
      stdout.write('\n')
    }
  }
  const token = value.trim()
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid code / Geçersiz kod')
  return token
}
let bearer = await readSecret()
let stream = '',
  sequence = 0
async function send<T>(name: string, body: unknown) {
  const jpeg = Buffer.isBuffer(body)
  const response = await fetch(server.origin + '/api/v1/gateway/' + name, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: {
      authorization: 'Bearer ' + bearer,
      'content-type': jpeg ? 'image/jpeg' : 'application/json',
      ...(stream
        ? {
            'x-robos-stream': stream,
            'x-robos-time': String(Date.now()),
            'x-robos-sequence': String(++sequence),
          }
        : {}),
    },
    body: jpeg ? new Uint8Array(body) : JSON.stringify(body),
  })
  if (!response.ok) throw Error(name + ' HTTP ' + response.status)
  return response.json() as Promise<T>
}
const registration: Registration = {
  protocolVersion: 1,
  model,
  firmware: 'sim-0.2.0',
  capabilities:
    model === 'testCamera' ? ['jpeg', 'signal'] : ['battery', 'distance', 'light', 'line', 'signal'],
}
bearer = (await send<{ token: string }>('register', registration)).token
const bot = new SimulatedRobotAdapter()
const cam = model === 'testCamera' ? new SimulatedCameraAdapter() : null
console.log('Paired / Eşleşti · ' + model + ' · ' + server.origin)
while (true) {
  try {
    if (!stream) {
      stream = (await send<{ stream: string }>('connect', { protocolVersion: 1 })).stream
      sequence = 0
      console.log('Online / Çevrimiçi')
    }
    const now = Date.now()
    bot.tick(now)
    const { battery, signal, line, distance, light } = bot.sample(now)
    if (cam) {
      if (sequence % 10 === 0) await send('telemetry', { signal })
      await send('frame', await cam.frame(bot.sample(now)))
    } else await send('telemetry', { battery, signal, line, distance, light })
    await sleep(cam ? 250 : 1000)
  } catch (e) {
    const message = e instanceof Error ? e.message : 'offline'
    if (message === 'connect HTTP 401') {
      console.log('Access revoked / Erişim kaldırıldı')
      break
    }
    // A server restart clears stream IDs. Check the existing key once before exiting.
    if (stream && message.endsWith(' HTTP 401')) {
      stream = ''
      continue
    }
    console.warn(message + ' · reconnecting / yeniden bağlanıyor')
    stream = ''
    await sleep(6000)
  }
}
