import type { Page } from '@playwright/test'
import { pairRobot } from '../robot'

// Pairs the test robot with the server the page is signed in to.
export function pair(page: Page, firmware?: string, feels?: boolean) {
  const origin = new URL(page.url()).origin
  return pairRobot(
    async (path, data) => {
      const url = origin + '/api/v1' + path
      const response = data
        ? await page.request.post(url, { data, headers: { origin } })
        : await page.request.get(url)
      return response.json()
    },
    firmware,
    feels,
  )
}
