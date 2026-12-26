import { chmodSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { aiKinds } from '@robos/protocol'
import { serverFinder, type ServerKind } from './listeners'

// Assistants such as Hermes Agent and Ollama listen on the host's loopback address only, which a
// container cannot reach. This small relay runs in the host's network and passes requests from a
// socket file, shared with the server's container alone, to those programs. It opens no port.
// The server names the kind of program it wants, never a port: this end finds the port, so nothing
// else on the host can be reached. Only Hermes, which needs a key, has the port it was connected
// with: its own, and the ones after it for its profiles or when that is taken.
const isHermes = (port: number) => port >= 8642 && port <= 8659
const isServer = (kind: string): kind is ServerKind =>
  kind !== 'hermes' && aiKinds.includes(kind as ServerKind)
const find = serverFinder()
const path = process.env.ROBOS_AI_BRIDGE
if (!path) throw Error('ROBOS_AI_BRIDGE is not set')
rmSync(path, { force: true })
const relay = createServer(async (req, res) => {
  const wanted = String(req.headers['x-robos-port'])
  const port = isServer(wanted) ? await find(wanted) : isHermes(Number(wanted)) ? Number(wanted) : null
  const fail = () => {
    if (!res.headersSent) res.writeHead(502)
    res.end()
  }
  if (res.destroyed) return
  if (!port) return fail()
  const headers = { ...req.headers, host: '127.0.0.1:' + port }
  delete (headers as Record<string, unknown>)['x-robos-port']
  const target = request(
    { host: '127.0.0.1', port, method: req.method, path: req.url, headers },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    },
  )
  target.on('error', fail)
  // Giving up on one side ends the other, so an abandoned question does not keep a model busy.
  res.on('close', () => target.destroy())
  req.pipe(target)
})
relay.requestTimeout = 0
relay.listen(path, () => chmodSync(path, 0o600))
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    relay.closeAllConnections()
    relay.close()
  })
