import { afterEach, beforeEach, expect, test } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// scripts/install.sh against stand-ins for the host's commands: nothing is installed, pulled
// or published. The stand-ins log their arguments, and curl serves a release archive.
let root = ''
let stubs = ''
let log = ''
let dir = ''

function stub(name: string, body: string) {
  const path = join(stubs, name)
  writeFileSync(path, '#!/bin/bash\necho "' + name + ' $*" >> "$STUB_LOG"\n' + body + '\n')
  chmodSync(path, 0o755)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'robos-install-'))
  stubs = join(root, 'bin')
  log = join(root, 'calls.log')
  dir = join(root, 'opt')
  mkdirSync(stubs)
  writeFileSync(log, '')
  // The release archive: a top folder with the compose file and the settings example.
  const tree = join(root, 'tree', 'robos-2026.12.1')
  mkdirSync(tree, { recursive: true })
  writeFileSync(join(tree, 'docker-compose.yml'), 'name: robos\n')
  writeFileSync(join(tree, '.env.example'), 'ROBOS_PORT=8080\nROBOS_QUOTA_MB=2048\n')
  execFileSync('tar', [
    '-czf',
    join(root, 'release.tar.gz'),
    '-C',
    join(root, 'tree'),
    'robos-2026.12.1',
  ])
  stub('uname', '[ "$1" = -s ] && echo Linux || echo aarch64')
  stub('id', 'echo "${STUB_UID:-0}"')
  stub(
    'curl',
    'case "$*" in *archive/refs/tags/2026.12.1.tar.gz*) cat "$STUB_ROOT/release.tar.gz" ;; *health*) exit 0 ;; *) exit 9 ;; esac',
  )
  stub('ip', 'echo "1.1.1.1 via 192.168.0.1 dev eth0 src 192.168.0.50 uid 0"')
  stub('systemctl', 'exit 0')
  stub('sleep', 'exit 0')
  stub(
    'docker',
    'case "$*" in *" pull "*) exit "${STUB_PULL:-0}" ;; *"exec -T robos cat"*) echo setupkey123 ;; esac',
  )
  stub(
    'tailscale',
    'case "$*" in "status --json") echo \'{"Self": {"ID": "n1", "HostName": "pi", "DNSName": "pi.tail1234.ts.net.", "OS": "linux"}}\' ;; esac',
  )
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function install(env: Record<string, string> = {}) {
  return spawnSync('bash', ['scripts/install.sh'], {
    encoding: 'utf8',
    env: {
      PATH: stubs + ':/usr/bin:/bin',
      STUB_LOG: log,
      STUB_ROOT: root,
      ROBOS_DIR: dir,
      ROBOS_VERSION: '2026.12.1',
      ROBOS_REPO: 'goktugcy/robos',
      ...env,
    },
  })
}
const calls = () => readFileSync(log, 'utf8')
const settings = () => readFileSync(join(dir, '.env'), 'utf8')

test('installs a release with its image, the LAN address for the robot and the Tailscale origin', () => {
  const run = install()
  expect(run.status, run.stderr).toBe(0)
  expect(readlinkSync(join(dir, 'current'))).toBe(join(dir, 'releases', '2026.12.1'))
  expect(settings()).toContain('ROBOS_QUOTA_MB=2048\n')
  for (const line of [
    'ROBOS_IMAGE=ghcr.io/goktugcy/robos:2026.12.1',
    'ROBOS_PORT=8080',
    'ROBOS_ORIGIN=https://pi.tail1234.ts.net',
    'ROBOS_ROBOT_BIND=192.168.0.50',
    'ROBOS_ROBOT_ADDRESS=192.168.0.50',
  ])
    expect(settings().split('\n')).toContain(line)
  expect(statSync(join(dir, '.env')).mode & 0o777).toBe(0o600)
  // The panel stays on loopback; Tailscale publishes it inside the tailnet.
  expect(calls()).toContain('tailscale serve --bg --https=443 http://127.0.0.1:8080')
  expect(calls()).toMatch(
    /docker compose -f \S+\/current\/docker-compose.yml --env-file \S+\/\.env pull robos mqtt/,
  )
  expect(calls()).toContain('up -d --wait --remove-orphans')
  expect(calls()).not.toContain(' build ')
  expect(run.stdout).toContain('https://pi.tail1234.ts.net')
  expect(run.stdout).toContain('192.168.0.50:4110')
  expect(run.stdout).toContain('setupkey123')
})

test('running it again keeps the settings, without duplicate lines', () => {
  expect(install().status).toBe(0)
  writeFileSync(join(dir, '.env'), settings() + 'ROBOS_RETENTION_DAYS=30\n')
  const run = install({ ROBOS_LAN_IP: '192.168.0.60' })
  expect(run.status, run.stderr).toBe(0)
  const lines = settings().trim().split('\n')
  expect(lines).toContain('ROBOS_RETENTION_DAYS=30')
  expect(lines).toContain('ROBOS_ROBOT_BIND=192.168.0.60')
  expect(lines.filter((l) => l.startsWith('ROBOS_ORIGIN=')).length).toBe(1)
  expect(lines.filter((l) => l.startsWith('ROBOS_ROBOT_BIND=')).length).toBe(1)
})

test('builds the image on the host when it cannot be pulled, and can skip Tailscale', () => {
  const run = install({ STUB_PULL: '1', ROBOS_TAILSCALE: '0' })
  expect(run.status, run.stderr).toBe(0)
  expect(calls()).toContain('build robos')
  expect(calls()).not.toContain('tailscale')
  expect(settings()).toContain('ROBOS_ORIGIN=http://127.0.0.1:8080\n')
})

test('refuses to run without root or with a malformed version', () => {
  let run = install({ STUB_UID: '1000' })
  expect(run.status).not.toBe(0)
  expect(run.stderr).toContain('sudo bash')
  for (const version of ['2026.12.1; rm -rf /', 'v0.3.0', '2026.13.1', '2026.01.1', '2026.12.0']) {
    run = install({ ROBOS_VERSION: version })
    expect(run.status, version).not.toBe(0)
    expect(run.stderr).toContain('Invalid version')
  }
  expect(calls()).not.toContain('docker')
})

test('numbers releases by year, month and a count that starts again each month', () => {
  stub('date', 'echo "$STUB_MONTH"')
  stub('git', 'printf "%s\\n" $STUB_TAGS')
  const next = (month: string, tags: string) =>
    execFileSync('bash', ['scripts/next-version.sh'], {
      encoding: 'utf8',
      env: { PATH: stubs + ':/usr/bin:/bin', STUB_LOG: log, STUB_MONTH: month, STUB_TAGS: tags },
    }).trim()
  expect(next('2026.12', '')).toBe('2026.12.1')
  expect(next('2026.12', '2026.12.9 2026.12.10 2026.12.11-rc.1')).toBe('2026.12.11')
  expect(next('2027.1', '')).toBe('2027.1.1')
  expect(calls()).toContain('git tag --list 2027.1.*')
})
