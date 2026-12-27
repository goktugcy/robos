import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Level, WideModel as Status } from '@robos/protocol'
import { v } from './auth'

// D-FINE-S by its authors (Apache-2.0), as exported by onnx-community, in one fixed revision. It was
// trained on Objects365, whose terms allow academic use only, so RobOS never ships it: whoever wants
// it accepts that in the panel, and the server then downloads it from its source.
export const wideSource = {
  url: 'https://huggingface.co/onnx-community/dfine_s_obj365-ONNX/resolve/a61e4cdfe4f9d3188a305d91e37dbf38688ffbb8/onnx/model.onnx',
  sha256: '372feaa33ac6ba67d7df8589628f6abc395b3c6981c4edc70dfcfe2949751120',
  bytes: 42123225,
}
export class WideModel {
  private readonly path: string
  private readonly part: string
  private work: AbortController | null = null
  private got = 0
  private failed = false
  constructor(
    data: string,
    private source = wideSource,
    private stall = 30000,
  ) {
    const dir = join(data, 'models')
    mkdirSync(dir, { recursive: true })
    this.path = join(dir, 'dfine-s-objects365.onnx')
    this.part = this.path + '.part'
    // Left over from a server that stopped meanwhile.
    rmSync(this.part, { force: true })
  }
  get ready() {
    return existsSync(this.path)
  }
  status(): Status {
    if (this.work) return { state: 'loading', percent: Math.floor((100 * this.got) / this.source.bytes) }
    return { state: this.ready ? 'ready' : this.failed ? 'failed' : 'none', percent: null }
  }
  read() {
    return readFile(this.path)
  }
  // True once the whole file is there and is the right one.
  async download() {
    if (this.ready) return true
    if (this.work) return false
    const work = (this.work = new AbortController())
    this.got = 0
    this.failed = false
    let timer: NodeJS.Timeout | undefined
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => work.abort(), this.stall)
    }
    try {
      alive()
      const response = await fetch(this.source.url, { signal: work.signal })
      if (!response.ok || !response.body) throw Error('download')
      const hash = createHash('sha256')
      const file = await open(this.part, 'w', 0o600)
      try {
        const body = Readable.fromWeb(response.body as ReadableStream) as AsyncIterable<Buffer>
        for await (const chunk of body) {
          alive()
          this.got += chunk.length
          if (this.got > this.source.bytes) throw Error('download')
          hash.update(chunk)
          await file.writeFile(chunk)
        }
      } finally {
        await file.close()
      }
      if (work.signal.aborted || hash.digest('hex') !== this.source.sha256) throw Error('download')
      await rename(this.part, this.path)
      return true
    } catch {
      this.failed = true
      await rm(this.part, { force: true })
      return false
    } finally {
      clearTimeout(timer)
      this.work = null
    }
  }
  stop() {
    this.work?.abort()
  }
  async remove() {
    await rm(this.path, { force: true })
    this.failed = false
  }
}

export function wideRoutes(
  app: FastifyInstance,
  wide: WideModel,
  // Ends its use before the file goes.
  leave: (user: string) => Promise<void>,
  log: (event: string, level: Level, detail?: string) => void,
) {
  app.post(v + '/ai/vision/wide', async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    z.object({ accept: z.literal(true) })
      .strict()
      .parse(req.body)
    if (wide.status().state !== 'loading' && !wide.ready) {
      const { name } = req.account
      void wide
        .download()
        .then((done) => log(done ? 'wideReady' : 'wideFailed', done ? 'info' : 'warning', name))
    }
    return wide.status()
  })
  app.delete(v + '/ai/vision/wide', async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    if (wide.status().state === 'loading') return res.code(409).send({ error: 'failed' })
    await leave(req.account.name)
    await wide.remove()
    return wide.status()
  })
}
