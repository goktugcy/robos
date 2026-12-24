import { setTimeout as sleep } from 'node:timers/promises'
import type { DeviceModel, Registration } from '@robos/protocol'
import { TestCamera } from './camera'

// Stands in for one device of the bench group in browser tests. It pairs with the code the
// panel shows and reports until its access is revoked.
export class BenchDevice {
  revoked = false
  private stopped = false
  constructor(
    private origin: string,
    private model: DeviceModel,
    private bearer: string,
  ) {}
  private send(path: string, body: unknown, headers: Record<string, string> = {}) {
    const jpeg = Buffer.isBuffer(body)
    return fetch(this.origin + '/api/v1/gateway/' + path, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + this.bearer,
        'content-type': jpeg ? 'image/jpeg' : 'application/json',
        ...headers,
      },
      body: jpeg ? new Uint8Array(body) : JSON.stringify(body),
    })
  }
  async start() {
    const camera = this.model === 'cams3' ? new TestCamera() : null
    const info: Registration = {
      protocolVersion: 1,
      model: this.model,
      firmware: 'fixture-1',
      capabilities: camera ? ['jpeg', 'signal'] : ['battery', 'distance', 'light'],
    }
    this.bearer = (await (await this.send('register', info)).json()).token
    const { stream } = await (await this.send('connect', { protocolVersion: 1 })).json()
    const reading = camera ? { signal: -52 } : { battery: 84, distance: 60, light: 40 }
    for (let sequence = 1; !this.stopped; sequence++) {
      const body = camera && sequence % 10 !== 1 ? await camera.frame() : reading
      const response = await this.send(Buffer.isBuffer(body) ? 'frame' : 'telemetry', body, {
        'x-robos-stream': stream,
        'x-robos-time': String(Date.now()),
        'x-robos-sequence': String(sequence),
      })
      if (response.status === 401) {
        this.revoked = true
        return
      }
      await sleep(250)
    }
  }
  stop() {
    this.stopped = true
  }
}
