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
  stub(
    'uname',
    'case "$1" in -s) echo "${STUB_OS:-Linux}" ;; -r) echo "${STUB_KERNEL:-6.12.47-rpi}" ;; *) echo aarch64 ;; esac',
  )
  stub('id', 'echo "${STUB_UID:-0}"')
  stub(
    'curl',
    'case "$*" in *archive/refs/tags/2026.12.1.tar.gz*) cat "$STUB_ROOT/release.tar.gz" ;; *health*) exit 0 ;; *) exit 9 ;; esac',
  )
  stub('ip', 'echo "1.1.1.1 via 192.168.0.1 dev eth0 src 192.168.0.50 uid 0"')
  stub('ss', 'case " $STUB_USED " in *" ${2##*:} "*) echo LISTEN ;; esac')
  stub('systemctl', 'exit 0')
  stub('sleep', 'exit 0')
  stub('nproc', 'echo "${STUB_CORES:-4}"')
  stub(
    'docker',
    'case "$*" in *" pull "*) exit "${STUB_PULL:-0}" ;; *" up "*vision) exit "${STUB_AI:-0}" ;; *" up "*bridge) exit "${STUB_BRIDGE:-0}" ;; *"exec -T robos cat"*) echo setupkey123 ;; info*) echo "${STUB_DOCKER:-Docker Desktop}" ;; esac',
  )
  stub(
    'tailscale',
    'case "$*" in "serve status --json") echo "${STUB_SERVED:-{}}" ;; "status --json") echo \'{"Self": {"ID": "n1", "HostName": "pi", "DNSName": "pi.tail1234.ts.net.", "OS": "linux"}}\' ;; esac',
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

test('starts the camera analysis after the panel, and leaves it out on request for good', () => {
  let run = install()
  expect(run.status, run.stderr).toBe(0)
  for (const line of [
    'ROBOS_AI=1',
    'ROBOS_VISION_IMAGE=ghcr.io/goktugcy/robos:vision-2026.12.1',
    'VISION_CPUS=2',
  ])
    expect(settings().split('\n')).toContain(line)
  expect(calls()).toMatch(
    /up -d --wait --remove-orphans\n[^]*--profile ai pull vision\n[^]*--profile ai up -d --wait --no-build vision\n/,
  )
  expect(install({ ROBOS_AI: '0' }).status).toBe(0)
  writeFileSync(log, '')
  run = install()
  expect(run.status, run.stderr).toBe(0)
  expect(settings()).toContain('ROBOS_AI=0\n')
  expect(calls()).toContain('--profile ai rm -sf vision')
  expect(calls()).not.toContain('up -d --wait --no-build vision')
})

test('keeps the panel when the camera analysis fails, and one core for it on a small host', () => {
  const run = install({ STUB_AI: '1', STUB_CORES: '2' })
  expect(run.status, run.stderr).toBe(0)
  expect(run.stderr).toContain('camera analysis did not start')
  expect(run.stdout).toContain('https://pi.tail1234.ts.net')
  expect(settings()).toContain('VISION_CPUS=1\n')
})

test('starts the way to the host’s assistants, and keeps the panel without it', () => {
  let run = install()
  expect(run.status, run.stderr).toBe(0)
  expect(calls()).toContain('--profile assistant up -d --no-build bridge\n')
  run = install({ STUB_BRIDGE: '1' })
  expect(run.status, run.stderr).toBe(0)
  expect(run.stderr).toContain('cannot reach assistants')
})

test('installs with Docker Desktop on a Mac, for the user and without Tailscale', () => {
  stub('route', 'printf "   route to: default\\n  interface: en1\\n"')
  stub('ipconfig', '[ "$2" = en1 ] && echo 192.168.0.70')
  stub('sysctl', 'echo 8')
  stub('nproc', 'exit 1')
  const mac = { STUB_OS: 'Darwin', STUB_UID: '501', HOME: root, ROBOS_DIR: '' }
  dir = join(root, 'robos')
  const run = install(mac)
  expect(run.status, run.stderr).toBe(0)
  for (const line of [
    'ROBOS_ORIGIN=http://127.0.0.1:8080',
    'ROBOS_ROBOT_BIND=192.168.0.70',
    'VISION_CPUS=2',
  ])
    expect(settings().split('\n')).toContain(line)
  expect(calls()).not.toMatch(/tailscale|bridge|get\.docker\.com/)
  expect(install({ ...mac, STUB_UID: '0' }).stderr).toContain('without sudo')
})

test('installs in WSL with the address of Windows, and only with Docker Desktop', () => {
  stub('powershell.exe', 'printf "192.168.0.80\\r\\n"')
  const wsl = {
    STUB_KERNEL: '6.6.87.2-microsoft-standard-WSL2',
    STUB_UID: '1000',
    HOME: root,
    ROBOS_DIR: '',
  }
  dir = join(root, 'robos')
  const run = install(wsl)
  expect(run.status, run.stderr).toBe(0)
  expect(settings()).toContain('ROBOS_ROBOT_BIND=192.168.0.80\n')
  expect(calls()).not.toContain('tailscale')
  expect(install({ ...wsl, STUB_DOCKER: 'Ubuntu 24.04' }).stderr).toContain('Docker Desktop is required')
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

// What `tailscale serve status --json` prints for services on these ports.
const served = (ports: Record<number, number>) =>
  JSON.stringify(
    {
      TCP: Object.fromEntries(Object.keys(ports).map((port) => [port, { HTTPS: true }])),
      Web: Object.fromEntries(
        Object.entries(ports).map(([port, to]) => [
          'pi.tail1234.ts.net:' + port,
          { Handlers: { '/': { Proxy: 'http://127.0.0.1:' + to } } },
        ]),
      ),
    },
    null,
    2,
  )
test('takes no port or address that another service uses', () => {
  const run = install({ STUB_USED: '8080 8081', STUB_SERVED: served({ 443: 7470 }) })
  expect(run.status, run.stderr).toBe(0)
  const lines = settings().split('\n')
  expect(lines).toContain('ROBOS_PORT=8082')
  expect(lines).toContain('ROBOS_ORIGIN=https://pi.tail1234.ts.net:8443')
  expect(calls()).toContain('tailscale serve --bg --https=8443 http://127.0.0.1:8082')
  expect(calls()).not.toContain('--https=443')
})

test('an upgrade keeps the port and the address, although the panel itself holds them', () => {
  mkdirSync(dir)
  writeFileSync(
    join(dir, '.env'),
    'ROBOS_PORT=8090\nROBOS_ORIGIN=https://pi.tail1234.ts.net:8443\nROBOS_ROBOT_PORT=4111\n',
  )
  const run = install({
    STUB_USED: '8080 8090',
    STUB_SERVED: served({ 443: 7470, 8443: 8090, 10000: 9000 }),
  })
  expect(run.status, run.stderr).toBe(0)
  expect(settings()).toContain('ROBOS_PORT=8090\n')
  expect(settings()).toContain('ROBOS_ORIGIN=https://pi.tail1234.ts.net:8443\n')
  expect(settings()).toContain('ROBOS_VERSION=2026.12.1\n')
  expect(calls()).toContain('tailscale serve --bg --https=8443 http://127.0.0.1:8090')
  expect(calls()).not.toContain('--https=443')
  expect(run.stdout).toContain('192.168.0.50:4111')
})

test('repairs an address that another service has taken over, and stops when all are taken', () => {
  mkdirSync(dir)
  const env = 'ROBOS_PORT=8090\nROBOS_ORIGIN=https://pi.tail1234.ts.net\n'
  writeFileSync(join(dir, '.env'), env)
  let run = install({ STUB_SERVED: served({ 443: 7470, 8443: 8444, 10000: 9000 }) })
  expect(run.status).not.toBe(0)
  expect(run.stderr).toContain('ROBOS_HTTPS_PORT')
  expect(calls()).not.toContain('serve --bg')
  run = install({ STUB_SERVED: served({ 443: 7470 }) })
  expect(run.status, run.stderr).toBe(0)
  expect(settings()).toContain('ROBOS_ORIGIN=https://pi.tail1234.ts.net:8443\n')
})

test('an upgrade without Tailscale stays without it', () => {
  expect(install({ ROBOS_TAILSCALE: '0' }).status).toBe(0)
  const run = install()
  expect(run.status, run.stderr).toBe(0)
  expect(calls()).not.toContain('tailscale')
})

test('builds the image on the host when it cannot be pulled, and can skip Tailscale', () => {
  const run = install({ STUB_PULL: '1', ROBOS_TAILSCALE: '0' })
  expect(run.status, run.stderr).toBe(0)
  expect(calls()).toContain('build robos')
  expect(calls()).toContain('--profile ai build vision')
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
