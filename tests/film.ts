import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

// The connection code of firmware/cams3, built for this computer.
const folder = (path: string) => fileURLToPath(new URL('../firmware/' + path, import.meta.url))
const mac = process.platform === 'darwin'

function headers() {
  if (!mac) return []
  const path = join(execFileSync('xcrun', ['--show-sdk-path']).toString().trim(), 'usr/include/c++/v1')
  return existsSync(path) ? ['-nostdinc++', '-isystem', path] : []
}
export function buildCamera(binary: string) {
  execFileSync(process.env.CXX || 'c++', [
    '-std=c++17',
    '-O1',
    ...headers(),
    '-I',
    folder('cyberpi-native/src'),
    '-o',
    binary,
    folder('cams3/test/host.cpp'),
    ...(mac ? [] : ['-lcrypto', '-pthread']),
  ])
}
// Runs it as a camera that sends one drawn picture over and over.
export function startCamera(
  binary: string,
  invite: { port: number | string; id: string; token: string },
  key: string,
  picture: string,
  card = '',
  segment = '600',
) {
  const args = [String(invite.port), invite.id, invite.token, key, picture, card, segment]
  const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'inherit'] })
  const events: string[] = []
  createInterface({ input: child.stdout }).on('line', (line) => events.push(line))
  return { child, events }
}
