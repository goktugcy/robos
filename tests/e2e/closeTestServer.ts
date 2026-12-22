import type { Page } from '@playwright/test'
import type { createServer } from '@robos/api'

export async function closeTestServer(page: Page, app: Awaited<ReturnType<typeof createServer>>) {
  // Chrome can keep speculative HTTP connections open after the last tab closes.
  await page.context().close()
  app.server.closeAllConnections()
  await app.close()
}
