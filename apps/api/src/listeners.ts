import { readFileSync } from 'node:fs'
import { get } from 'node:http'
import type { AiKind } from '@robos/protocol'

// Model servers can listen on any port: their owner chose one, or Docker picked one, a new one at
// each start. They are found by what they answer, among the ports listened on at this computer.
export type ServerKind = Exclude<AiKind, 'hermes'>
export const usualPorts: Partial<Record<AiKind, number>> = {
  ollama: 11434,
  lmstudio: 1234,
  llamacpp: 8080,
  vllm: 8000,
}
// How each names itself in its list of models. Any other server with such a list is `openai`.
const owners: Record<string, ServerKind> = {
  llamacpp: 'llamacpp',
  vllm: 'vllm',
  organization_owner: 'lmstudio',
}
// The system's own services are below.
const lowest = 1024
const retryMs = 60000

type Listener = { port: number; id: string }
// The programs that answer on the loopback address, from Linux's own tables of its sockets.
export function listeners(tables: string[]): Listener[] {
  const open = ['0100007F', '00000000', '0'.repeat(32)]
  const found = tables.flatMap((table) =>
    table.split('\n').flatMap((line) => {
      const fields = line.trim().split(/\s+/)
      const [address, port] = (fields[1] ?? '').split(':')
      if (fields[3] !== '0A' || !open.includes(address)) return []
      return [{ port: parseInt(port, 16), id: port + ':' + fields[9] }]
    }),
  )
  return [...new Map(found.map((l) => [l.port, l])).values()]
}
// Empty on a Mac and on Windows, where the usual ports have to do.
const read = () =>
  ['/proc/net/tcp', '/proc/net/tcp6'].flatMap((path) => {
    try {
      return [readFileSync(path, 'utf8')]
    } catch {
      return []
    }
  })

// Null without an answer, as while a server still loads its model.
const page = (port: number, path: string) =>
  new Promise<string | null>((resolve) => {
    const req = get({ host: '127.0.0.1', port, path, timeout: 800 }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (part: string) => {
        text += part
        if (text.length > 500000) req.destroy()
      })
      res.on('error', () => resolve(null))
      res.on('close', () => resolve((res.statusCode ?? 500) < 500 ? text : null))
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(null))
  })
// What the program on this port is. False for one that serves no models, null for not known yet.
async function identify(port: number): Promise<ServerKind | false | null> {
  const front = await page(port, '/')
  if (front?.trim() === 'Ollama is running') return 'ollama'
  const list = await page(port, '/v1/models')
  if (list === null) return null
  try {
    const { object, data } = JSON.parse(list) as { object?: unknown; data?: unknown }
    if (object !== 'list' || !Array.isArray(data)) return false
    // Its models may still come.
    if (!data.length) return null
    const [model] = data as { id?: unknown; owned_by?: unknown }[]
    if (typeof model?.id !== 'string') return false
    const owner = String(model.owned_by)
    return Object.hasOwn(owners, owner) ? owners[owner] : 'openai'
  } catch {
    return false
  }
}

// Gives the port of a kind of server now. Asks each program once only, and one that gave no answer
// again after a minute.
export function serverFinder(tables: () => string[] = read) {
  const known = new Map<string, { kind: ServerKind | false | null; again: number }>()
  let search: Promise<Listener[]> | null = null
  async function look() {
    const all = listeners(tables())
    for (const id of known.keys()) if (!all.some((l) => l.id === id)) known.delete(id)
    const now = Date.now()
    await Promise.all(
      all
        .filter(({ port, id }) => port >= lowest && (known.get(id)?.again ?? 0) <= now)
        .map(async ({ port, id }) => {
          const kind = await identify(port)
          known.set(id, { kind, again: kind === null ? now + retryMs : Infinity })
        }),
    )
    return all
  }
  return async (kind: ServerKind) => {
    const usual = usualPorts[kind] ?? null
    const all = await (search ??= look().finally(() => (search = null)))
    if (!all.length) return usual
    const ports = all.filter(({ id }) => known.get(id)?.kind === kind).map(({ port }) => port)
    return ports.find((port) => port === usual) ?? ports[0] ?? null
  }
}
