import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { aiChoice, type AiStatus, type Level } from '@robos/protocol'
import { z } from 'zod'
import { v, type Store } from './auth'
import { Assistant } from './assistant'
import { mcp } from './mcp'
import type { secrets } from './secrets'
import type { RobotTools } from './tools'

const digest = (text: string) => createHash('sha256').update(text).digest()
const codeMs = 10 * 60000
const script = fileURLToPath(new URL('../../../scripts/connect-hermes.sh', import.meta.url))
// What Hermes and this server know of each other: the key of Hermes's interface, and the digest of
// the key Hermes uses here.
const pairing = z.object({ key: z.string(), port: z.number(), digest: z.string() })

// The assistant's routes: finding and choosing one, the panel's conversation, and the robot's
// tools for Hermes Agent and other MCP clients.
export async function assistantRoutes(
  app: FastifyInstance,
  options: {
    store: Store
    vault: ReturnType<typeof secrets>
    tools: RobotTools
    log: (event: string, level?: Level, detail?: string) => void
    halt: (off: boolean) => void
  },
) {
  const { store, vault, tools, log } = options
  const saved = await store.get<string | null>('hermes', null)
  let hermes = saved ? (pairing.safeParse(vault.open('hermes', saved)).data ?? null) : null
  const choice = aiChoice.safeParse(await store.get('assistant', null))
  const assistant = new Assistant(
    {
      tools,
      hermes: () => hermes,
      save: (value) => store.set('assistant', value),
      log: (event, detail) => log(event, 'info', detail),
      halt: options.halt,
    },
    choice.success ? choice.data : undefined,
  )
  let code: { digest: Buffer; until: number } | null = null
  const bearer = (req: FastifyRequest) =>
    digest(/^Bearer (\S{20,200})$/.exec(req.headers.authorization ?? '')?.[1] ?? '')
  const admin = async (req: FastifyRequest) => {
    if (req.account.role !== 'admin') throw Object.assign(Error('denied'), { statusCode: 403 })
  }
  const status = (): AiStatus => ({
    choice: assistant.choice,
    services: assistant.services,
    hermes: !!hermes,
    address:
      'http://127.0.0.1:' +
      (process.env.ROBOS_PANEL_PORT || (app.server.address() as AddressInfo | null)?.port || 4100),
  })
  app.get(v + '/ai/assistant', { preHandler: admin }, async () => {
    // The first time there is nothing to show before the search has ended.
    const search = assistant.look()
    if (!assistant.looked) await search
    return status()
  })
  app.put(v + '/ai/assistant', { preHandler: admin }, async (req) => {
    const next = aiChoice.parse(req.body)
    const { enabled } = assistant.choice
    await assistant.choose(next)
    if (next.enabled !== enabled) log(next.enabled ? 'aiOn' : 'aiOff', 'info', req.account.name)
    return status()
  })
  app.post(v + '/ai/assistant/search', { preHandler: admin }, async () => {
    await assistant.look(true)
    return status()
  })
  app.get(v + '/ai/chat', { preHandler: admin }, () => assistant.chat)
  app.post(v + '/ai/chat', { preHandler: admin }, async (req, res) => {
    const { question, language } = z
      .object({ question: z.string().trim().min(1).max(2000), language: z.enum(['en', 'tr']) })
      .strict()
      .parse(req.body)
    if (!assistant.choice.enabled) return res.code(409).send({ error: 'aiOff' })
    if (!assistant.send(question, language, req.account.name))
      return res.code(409).send({ error: 'aiBusy' })
    return res.code(202).send(assistant.chat)
  })
  app.post(v + '/ai/chat/stop', { preHandler: admin }, () => {
    assistant.stop()
    return { ok: true }
  })
  app.delete(v + '/ai/chat', { preHandler: admin }, () => {
    assistant.clear()
    return { ok: true }
  })
  // A one-time code, which scripts/connect-hermes.sh trades for a key while handing over Hermes's.
  app.post(v + '/ai/hermes', { preHandler: admin }, () => {
    const secret = randomBytes(18).toString('base64url')
    code = { digest: digest(secret), until: Date.now() + codeMs }
    return { code: secret, until: code.until }
  })
  app.delete(v + '/ai/hermes', { preHandler: admin }, async (req) => {
    hermes = code = null
    await store.set('hermes', null)
    if (assistant.choice.kind === 'hermes') assistant.stop()
    await assistant.look(true)
    log('hermesRemoved', 'info', req.account.name)
    return status()
  })
  // Hermes keeps the list of tools while the assistant is switched off, but cannot use them.
  const open: RobotTools = {
    list: tools.list,
    call: async (...args) =>
      assistant.choice.enabled
        ? tools.call(...args)
        : {
            content: [{ type: 'text', text: 'The assistant is switched off in the RobOS panel.' }],
            isError: true,
          },
  }
  const ingress = (max: number) => ({ deviceIngress: true, rateLimit: { max, timeWindow: '1 minute' } })
  app.get(v + '/ai/hermes/connect.sh', { config: ingress(20) }, (_, res) =>
    res.type('text/x-shellscript').send(readFileSync(script)),
  )
  app.post(v + '/ai/hermes/connect', { config: ingress(10) }, async (req, res) => {
    if (!code || code.until < Date.now() || !timingSafeEqual(bearer(req), code.digest))
      return res.code(401).send({ error: 'denied' })
    const { key, port } = z
      .object({
        key: z.string().regex(/^[\x21-\x7e]{16,200}$/),
        port: z.number().int().min(1).max(65535),
      })
      .strict()
      .parse(req.body)
    code = null
    const own = randomBytes(32).toString('base64url')
    hermes = { key, port, digest: digest(own).toString('hex') }
    await store.set('hermes', vault.seal('hermes', hermes))
    log('hermesPaired', 'ok')
    return { key: own }
  })
  app.route({
    method: ['GET', 'DELETE'],
    url: v + '/mcp',
    config: ingress(600),
    handler: (_, res) => res.code(405).header('allow', 'POST').send({ error: 'invalid' }),
  })
  app.post(v + '/mcp', { config: ingress(600) }, async (req, res) => {
    if (!hermes || !timingSafeEqual(bearer(req), Buffer.from(hermes.digest, 'hex')))
      return res.code(401).header('www-authenticate', 'Bearer').send({ error: 'denied' })
    // A web page has no business here, whatever it knows.
    if (req.headers.origin) return res.code(403).send({ error: 'origin' })
    const gone = new AbortController()
    res.raw.on('close', () => res.raw.writableEnded || gone.abort())
    const answer = await mcp(req.body, open, 'Hermes', gone.signal)
    return answer ?? res.code(202).send()
  })
  return assistant
}
