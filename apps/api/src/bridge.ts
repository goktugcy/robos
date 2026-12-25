import { chmodSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'

// Assistants such as Hermes Agent and Ollama listen on the host's loopback address only, which a
// container cannot reach. This small relay runs in the host's network and passes requests from a
// socket file, shared with the server's container alone, to those programs. It opens no port.
const ports = [11434, 1234, 8080, 8000]
// Hermes's own port, and the ones after it for its profiles or when that is taken.
const allowed = (port: number) => ports.includes(port) || (port >= 8642 && port <= 8659)
const path = process.env.ROBOS_AI_BRIDGE
if (!path) throw Error('ROBOS_AI_BRIDGE is not set')
rmSync(path, { force: true })
const relay = createServer((req, res) => {
  const port = Number(req.headers['x-robos-port'])
  const fail = () => {
    if (!res.headersSent) res.writeHead(502)
    res.end()
  }
  if (!allowed(port)) return fail()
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
