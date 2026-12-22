import type { FastifyInstance } from 'fastify'
import { existsSync } from 'node:fs'
import type { Recorder } from '@robos/recorder'
import { z } from 'zod'

// Mount under the same session and role checks as the parent archive.
export function mediaRoutes(
  app: FastifyInstance,
  path: string,
  recorder: Recorder,
  pattern: RegExp,
  removed: (user: string) => void,
) {
  const file = z.object({ id: z.string().regex(pattern) })
  app.get(path, () => recorder.list())
  app.get(path + '/:id', async (req, res) => {
    const { id } = file.parse(req.params)
    return res.sendFile(id, recorder.dir)
  })
  app.get(path + '/:id/thumbnail', async (req, res) => {
    const { id } = file.parse(req.params)
    const clip = recorder.path(id)
    if (!existsSync(clip) || !existsSync(clip + '.jpg')) return res.code(404).send({ error: 'invalid' })
    return res.sendFile(id + '.jpg', recorder.dir)
  })
  app.delete(path + '/:id', async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    if (!recorder.remove(file.parse(req.params).id)) return res.code(404).send({ error: 'invalid' })
    removed(req.account.name)
    return { ok: true }
  })
}
