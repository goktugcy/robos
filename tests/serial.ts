import type { Page } from '@playwright/test'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'

// Chrome asks a person to pick a USB port, which a test cannot do. This puts a stand-in for
// Web Serial into the page and carries its bytes and signals to a device in this process.
export interface SerialDevice {
  open(baud: number, send: (data: Buffer) => void): void | Promise<void>
  write(data: Buffer): void
  signals(state: { dtr?: boolean; rts?: boolean }): void | Promise<void>
  close(): void | Promise<void>
}
export async function plugIn(page: Page, device: SerialDevice, usbVendorId = 0x1a86) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await once(server, 'listening')
  server.on('connection', (ws) => {
    let work: Promise<unknown> = Promise.resolve()
    ws.on('message', (raw, binary) => {
      work = work.then(async () => {
        if (binary) return device.write(raw as Buffer)
        const { id, open, signals, close } = JSON.parse(raw.toString())
        if (open) await device.open(open, (data) => ws.send(data))
        if (signals) await device.signals(signals)
        if (close) await device.close()
        ws.send(JSON.stringify({ id }))
      })
    })
  })
  await page.addInitScript(
    ({ url, usbVendorId }) => {
      let ws: WebSocket, input: ReadableStreamDefaultController<Uint8Array>
      let count = 0
      const waiting = new Map<number, () => void>()
      const ask = (body: object) =>
        new Promise<void>((done) => {
          waiting.set(++count, done)
          ws.send(JSON.stringify({ id: count, ...body }))
        })
      const port = {
        readable: null as ReadableStream | null,
        writable: null as WritableStream | null,
        getInfo: () => ({ usbVendorId, usbProductId: usbVendorId === 0x303a ? 0x1001 : 0x7523 }),
        async open({ baudRate }: { baudRate: number }) {
          ws = new WebSocket(url)
          ws.binaryType = 'arraybuffer'
          await new Promise((done) => (ws.onopen = done))
          const stream = () => {
            port.readable = new ReadableStream({ start: (c) => void (input = c) })
          }
          stream()
          port.writable = new WritableStream({ write: (data) => ws.send(data) })
          ws.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
            if (typeof data === 'string') return waiting.get(JSON.parse(data).id)?.()
            try {
              input.enqueue(new Uint8Array(data))
            } catch {
              // The page has stopped reading.
            }
          }
          await ask({ open: baudRate })
        },
        setSignals: (s: { dataTerminalReady?: boolean; requestToSend?: boolean }) =>
          ask({ signals: { dtr: s.dataTerminalReady, rts: s.requestToSend } }),
        async close() {
          await ask({ close: true })
          ws.close()
          port.readable = port.writable = null
        },
      }
      Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port } })
    },
    { url: 'ws://127.0.0.1:' + (server.address() as AddressInfo).port, usbVendorId },
  )
  return () => {
    for (const ws of server.clients) ws.terminate()
    server.close()
  }
}
