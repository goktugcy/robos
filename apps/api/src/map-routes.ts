import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { placeName, type HomeMap } from '@robos/protocol'
import { v } from './auth'

// The map in the panel. Everyone may see it, who may drive may make it and name places, and an
// administrator may erase it.
export function mapRoutes(
  app: FastifyInstance,
  map: {
    state: () => HomeMap
    record: (on: boolean) => boolean
    // Lets the robot drive around by itself, inside the driving permission only.
    roam: () => boolean
    name: (name: string) => number | null
    rename: (id: number, name: string | null) => boolean
    clear: (user: string) => Promise<void>
    keep: () => Promise<void>
  },
) {
  const deny = () => Object.assign(Error('denied'), { statusCode: 403 })
  const driver = async (req: FastifyRequest) => {
    if (req.account.role === 'viewer') throw deny()
  }
  const place = z.object({ id: z.coerce.number().int().positive() })
  const named = z.object({ name: placeName }).strict()
  app.get(v + '/map', () => map.state())
  app.post(v + '/map/record', { preHandler: driver }, async (req, res) => {
    const { on } = z.object({ on: z.boolean() }).strict().parse(req.body)
    return map.record(on) ? map.state() : res.code(409).send({ error: 'mapFull' })
  })
  app.post(v + '/map/roam', { preHandler: driver }, async (_, res) => {
    if (!map.roam()) return res.code(409).send({ error: 'mapNoDrive' })
    return map.state()
  })
  app.post(v + '/map/places', { preHandler: driver }, async (req, res) => {
    if (map.name(named.parse(req.body).name) === null) return res.code(409).send({ error: 'mapLost' })
    await map.keep()
    return map.state()
  })
  app.put(v + '/map/places/:id', { preHandler: driver }, async (req, res) => {
    const { name } = named.parse(req.body)
    if (!map.rename(place.parse(req.params).id, name)) return res.code(404).send({ error: 'invalid' })
    await map.keep()
    return map.state()
  })
  app.delete(v + '/map/places/:id', { preHandler: driver }, async (req, res) => {
    if (!map.rename(place.parse(req.params).id, null)) return res.code(404).send({ error: 'invalid' })
    await map.keep()
    return map.state()
  })
  app.delete(v + '/map', async (req) => {
    if (req.account.role !== 'admin') throw deny()
    await map.clear(req.account.name)
    return map.state()
  })
}
