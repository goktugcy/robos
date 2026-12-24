import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { credentials, role, type User } from '@robos/protocol'
import { users, sessions, type database } from '@robos/database'
import { z } from 'zod'

const digest = (key: string) => createHash('sha256').update(key).digest('hex')
const derive = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (err, result) =>
      err ? reject(err) : resolve(result),
    ),
  )
export type Store = Awaited<ReturnType<typeof database>>
export type Auth = User & { expires: number; digest: string }
declare module 'fastify' {
  interface FastifyContextConfig {
    deviceIngress?: boolean
  }
  interface FastifyRequest {
    account: Auth
  }
}
export const v = '/api/v1'
export function sameOrigin(req: FastifyRequest, origin?: string) {
  const source = req.headers.origin
  if (!origin && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return false
  return !!source && source === (origin || 'http://' + req.headers.host)
}
export async function auth(
  app: FastifyInstance,
  store: Store,
  close: (id: string) => void,
  origin?: string,
  setupKey?: string,
) {
  app.decorateRequest('account')
  app.addHook('onRequest', async (req, res) => {
    if (!req.routeOptions.url?.startsWith(v + '/') && !req.url.startsWith(v + '/')) return
    res.header('cache-control', 'no-store')
    if (req.routeOptions.config.deviceIngress) return
    const path = req.routeOptions.url || req.url.split('?')[0]
    if (
      (req.method !== 'GET' && req.method !== 'HEAD') ||
      [v + '/control', v + '/voice'].includes(path)
    ) {
      if (!sameOrigin(req, origin)) return res.code(403).send({ error: 'origin' })
    }
    if ([v + '/auth/login', v + '/auth/status', v + '/auth/register'].includes(path)) return
    const id = digest(req.cookies.robos || '')
    const row = await store.session(id)
    if (!row || row.expires <= Date.now()) return res.code(401).send({ error: 'login' })
    req.account = { ...row, digest: id, role: role.parse(row.role) }
  })
  const newAccount = async (name: string, password: string, level: string) => {
    const salt = randomBytes(24).toString('hex')
    const hash = salt + '.' + (await derive(password, salt)).toString('hex')
    await store.db.insert(users).values({ name, role: level, hash })
  }
  app.get(v + '/auth/status', async (req) => {
    const user = await store.session(digest(req.cookies.robos || ''))
    return {
      setup: !(await store.list()).length,
      keyRequired: !!setupKey,
      user: user && user.expires > Date.now() ? { name: user.name, role: user.role } : null,
    }
  })
  let registering = false
  const limited = { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }
  for (const route of ['login', 'register']) {
    app.post(v + '/auth/' + route, limited, async (req, res) => {
      const { name, password, key } = credentials.extend({ key: z.string().optional() }).parse(req.body)
      if (route === 'register') {
        if (registering || (setupKey && key !== setupKey)) return res.code(403).send({ error: 'denied' })
        registering = true
        try {
          if ((await store.list()).length) return res.code(409).send({ error: 'exists' })
          await newAccount(name, password, 'admin')
        } finally {
          registering = false
        }
      }
      const row = await store.account(name)
      const [salt, hash] = row?.hash.split('.') || ['invalid', '']
      const found = await derive(password, salt)
      if (!row || !timingSafeEqual(found, Buffer.from(hash, 'hex')))
        return res.code(401).send({ error: 'invalid' })
      const token = randomBytes(32).toString('hex')
      await store.db
        .insert(sessions)
        .values({ name, digest: digest(token), expires: Date.now() + 43200000 })
      res.setCookie('robos', token, {
        httpOnly: true,
        sameSite: 'strict',
        secure: origin?.startsWith('https:') || false,
        path: '/',
        maxAge: 43200,
      })
      await store.log('login', name, 'info')
      return { name, role: row.role }
    })
  }
  app.post(v + '/auth/logout', async (req, res) => {
    const id = req.account.digest
    close(id)
    await store.revoke(id)
    res.clearCookie('robos', { path: '/' })
    return { ok: true }
  })
  app.get(v + '/auth/users', async (req, res) =>
    req.account.role === 'admin' ? store.list() : res.code(403).send({ error: 'denied' }),
  )
  app.post(v + '/auth/users', limited, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const user = credentials.extend({ role }).parse(req.body)
    if (await store.account(user.name)) return res.code(409).send({ error: 'exists' })
    await newAccount(user.name, user.password, user.role)
    await store.log('userCreated', user.name, 'info')
    return { ok: true }
  })
}
