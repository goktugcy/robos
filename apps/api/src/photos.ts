import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { v } from './auth'

const most = 500
const pattern = /^\d{13}\.jpg$/

// Photos taken from the panel, the gamepad or by the assistant, beside the recordings. The oldest
// give way beyond five hundred.
export class Photos {
  private dir: string
  constructor(media: string) {
    this.dir = join(media, 'photos')
    mkdirSync(this.dir, { recursive: true, mode: 0o750 })
  }
  // Newest first.
  list() {
    return readdirSync(this.dir)
      .filter((name) => pattern.test(name))
      .sort()
      .reverse()
      .map((id) => ({ id, time: Number(id.slice(0, 13)) }))
  }
  save(jpeg: Buffer) {
    let time = Date.now()
    while (existsSync(join(this.dir, time + '.jpg'))) time++
    const id = time + '.jpg'
    writeFileSync(join(this.dir, id), jpeg, { mode: 0o640 })
    for (const old of this.list().slice(most)) this.remove(old.id)
    return id
  }
  remove(id: string) {
    if (!existsSync(join(this.dir, id))) return false
    unlinkSync(join(this.dir, id))
    return true
  }
  routes(app: FastifyInstance, take: () => Promise<string>, removed: (user: string) => void) {
    const file = z.object({ id: z.string().regex(pattern) })
    app.get(v + '/photos', () => this.list())
    app.post(v + '/photos', async (req, res) => {
      if (req.account.role === 'viewer') return res.code(403).send({ error: 'denied' })
      const id = await take().catch(() => null)
      return id ? { id } : res.code(503).send({ error: 'camOffline' })
    })
    app.get(v + '/photos/:id', (req, res) => {
      const { id } = file.parse(req.params)
      return existsSync(join(this.dir, id))
        ? res.sendFile(id, this.dir)
        : res.code(404).send({ error: 'invalid' })
    })
    app.delete(v + '/photos/:id', async (req, res) => {
      if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
      if (!this.remove(file.parse(req.params).id)) return res.code(404).send({ error: 'invalid' })
      removed(req.account.name)
      return { ok: true }
    })
  }
}
