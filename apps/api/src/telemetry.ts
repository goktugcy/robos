import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { activityKinds } from '@robos/protocol'
import type { database } from '@robos/database'
import { v } from './auth'
import type { Journal } from './journal'

// The telemetry of the last 90 days, by activity. Everyone may see it, an administrator may erase
// one activity or everything.
export function telemetryRoutes(
  app: FastifyInstance,
  {
    store,
    journal,
    log,
  }: {
    store: Awaited<ReturnType<typeof database>>
    journal: Journal
    log: (event: string, user: string) => void
  },
) {
  const admin = async (req: FastifyRequest) => {
    if (req.account.role !== 'admin') throw Object.assign(Error('denied'), { statusCode: 403 })
  }
  const one = z.object({ id: z.coerce.number().int().positive() })
  app.get(v + '/telemetry', (req) => {
    const { before, kind } = z
      .object({ before: z.coerce.number().int().optional(), kind: z.enum(activityKinds).optional() })
      .parse(req.query)
    return store.activities(before ?? Number.MAX_SAFE_INTEGER, kind)
  })
  app.get(v + '/telemetry/:id', async (req, res) => {
    const found = await store.activity(one.parse(req.params).id)
    return found ?? res.code(404).send({ error: 'missingActivity' })
  })
  app.delete(v + '/telemetry/:id', { preHandler: admin }, async (req, res) => {
    const { id } = one.parse(req.params)
    if (!(await store.activity(id))) return res.code(404).send({ error: 'missingActivity' })
    if (journal.current === id) await journal.restart(() => store.eraseActivity(id))
    else await store.eraseActivity(id)
    log('activityDeleted', req.account.name)
    return { ok: true }
  })
  app.delete(v + '/telemetry', { preHandler: admin }, async (req) => {
    await journal.restart(() => store.eraseTelemetry())
    log('telemetryCleared', req.account.name)
    return { ok: true }
  })
}
