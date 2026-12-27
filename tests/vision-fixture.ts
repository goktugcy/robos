import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'

export async function fixture() {
  const secret = randomUUID()
  const views = new Map<string, string>()
  const requests: {
    confidence: string | null
    model: string | null
    target?: string
    time: number
  }[] = []
  // The wide model as the server handed it over. It is lost like in a service started again.
  const held: { wide: Buffer | null } = { wide: null }
  const worker = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost')
    if (url.pathname === '/health') {
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({
          model: 'Test',
          labels: ['person', 'cup', ...(url.searchParams.get('model') === 'wide' ? ['cabinet'] : [])],
          models: ['fast', 'balanced', 'accurate', 'wide'],
        }),
      )
      return
    }
    const parts: Buffer[] = []
    for await (const chunk of req) parts.push(chunk)
    const body = Buffer.concat(parts)
    const bytes = body.length
    if (req.headers.authorization === 'Bearer ' + secret && url.pathname.startsWith('/view')) {
      res.setHeader('content-type', 'application/json')
      if (req.method === 'PUT') {
        if (url.searchParams.has('fresh')) views.clear()
        for (const [id, view] of Object.entries(JSON.parse(body.toString()))) views.set(id, String(view))
        return res.end(JSON.stringify({ known: views.size }))
      }
      return res.end(JSON.stringify({ view: 'AAAA', corners: 200, matches: [], known: views.size }))
    }
    if (req.headers.authorization === 'Bearer ' + secret && url.pathname === '/model') {
      held.wide = req.method === 'PUT' ? body : null
      return res.end('{}')
    }
    if (req.headers.authorization !== 'Bearer ' + secret || url.pathname !== '/detect' || bytes < 1000) {
      res.writeHead(403)
      res.end()
      return
    }
    const { confidence, model, target } = Object.fromEntries(url.searchParams)
    if (model === 'wide' && !held.wide) {
      res.writeHead(409)
      return res.end()
    }
    requests.push({ confidence, model, target, time: Date.now() })
    const box = { x: 0.15, y: 0.25, w: 0.18, h: 0.3 }
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        model: true,
        motion: true,
        ms: 15,
        objects: [
          { ...box, label: 'cup', score: 0.91 },
          { ...box, x: 0.6, label: 'person', score: 0.97 },
          { ...box, x: 0.42, label: 'cup', score: 0.58 },
        ],
      }),
    )
  })
  worker.listen(0, '127.0.0.1')
  await once(worker, 'listening')
  const url = 'http://127.0.0.1:' + (worker.address() as AddressInfo).port
  return { url, secret, requests, views, held, close: () => worker.close() }
}
