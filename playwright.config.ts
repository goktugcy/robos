import { defineConfig } from '@playwright/test'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const baseURL = 'http://127.0.0.1:4498'
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  timeout: 45000,
  use: {
    baseURL,
    channel: existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined,
    viewport: { width: 1366, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm start',
    url: baseURL + '/health',
    env: {
      PORT: '4498',
      ROBOS_DATA: mkdtempSync(join(tmpdir(), 'robos-browser-')),
      ROBOS_HOST: '127.0.0.1',
      ROBOS_ORIGIN: baseURL,
      ROBOS_MEDIA: '',
      MQTT_URL: '',
      OLLAMA_URL: '',
      // A developer server may already hold the robot link port.
      ROBOS_ROBOT_PORT: '0',
    },
    timeout: 15000,
  },
})
