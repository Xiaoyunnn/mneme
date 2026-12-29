import { test, expect } from '@playwright/test'
import { seed } from '../shared/seed'
import { uid, dispatch, current, apply } from '../shared/core'
test('production shell, offline edits, concurrent Telegram grade and ledger', async ({
  page: p,
  context,
}) => {
  p.setDefaultTimeout(4500)
  let offline = false
  const owner = uid()
  let s = dispatch(seed(), { op: 'start', extra: false, id: uid() })
  const file = { id: uid(), name: 'article.txt', size: 14, mime: 'text/plain' } as const
  const source = s.notes[0]
  s.extracts = [
    { capture: source.id, kind: 'article', title: 'Synthetic article', file, at: Date.now() },
  ]
  await p.route('**/storage/v1/object/**/' + file.id, (route) =>
    route.fulfill({
      contentType: 'text/plain',
      body: 'Synthetic text',
    }),
  )
  await p.addInitScript(
    ({ owner }) => {
      localStorage.setItem(
        'sb-127-auth-token',
        JSON.stringify({
          access_token: 'fake',
          refresh_token: 'fake',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user: { id: owner, user_metadata: { full_name: 'Local Test' } },
        }),
      )
      localStorage.setItem('trusted:' + owner, '1')
    },
    { owner },
  )
  let models = 0
  await p.route('**/api/mneme', async (route) => {
    if (offline) return route.abort('internetdisconnected')
    const { action, data } = route.request().postDataJSON()
    if (action === 'usage')
      return route.fulfill({
        json: {
          server: false,
          limits: { monthly: 10, daily: 1, attempts: 100 },
          prices: [],
          jobs: [],
          routes: {},
          rows: [
            {
              at: new Date().toISOString(),
              status: 'settled',
              feature: 'ask',
              spent: 6500000,
              held: 0,
              input: 4000,
              cached: 0,
              output: 500,
              attempt: 0,
              version: 'Terra',
            },
          ],
        },
      })
    if (action === 'captureStatus') return route.fulfill({ json: 'complete' })
    if (action !== 'sync') models++
    try {
      if (data) s = apply(s, data)
      return route.fulfill({
        json: { state: s, zone: 'Asia/Singapore', queued: data?.action?.data?.body === 'Quick test' },
      })
    } catch {
      return route.fulfill({ status: 409, json: { error: 'Conflict' } })
    }
  })
  await p.goto('http://127.0.0.1:5175/')
  await expect(p.getByText('Resume review')).toBeVisible()
  await p.getByLabel('Capture a thought').fill('Quick test')
  await p.getByLabel('Send').click()
  await expect(p.getByText('Processing capture…')).toBeVisible()
  await expect(p.getByRole('link', { name: 'View saved note' })).toBeVisible()
  const initialScripts = await p
    .locator('script[src],link[rel="modulepreload"]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('src') || node.getAttribute('href')))
  expect(initialScripts.join(' ')).not.toMatch(
    /assets\/(markdown|portable|archive|library|settings|ask)-/,
  )
  await p.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await p.goto('http://127.0.0.1:5175/library/' + source.id + '?source')
  const dialog = p.getByRole('dialog')
  await expect(dialog.getByText('Synthetic article')).toBeVisible()
  await dialog.getByText('Read extracted text').click()
  await expect(dialog.getByText('Synthetic text')).toBeVisible()
  await expect(dialog.getByText('Download extracted text')).toHaveAttribute('download', file.name)
  await p.goto('http://127.0.0.1:5175/settings')
  await expect(p.getByText(/monthly · \$0.0065/)).toBeVisible()
  await expect(p.locator('.settings.stack')).toHaveCSS('gap', '8px')
  await expect(p.getByText('ask / Terra · $0.0065')).toBeVisible()
  await p.getByText('Daily trend').click()
  await expect(p.locator('details progress[value="6500000"]')).toHaveCount(1)
  await p.getByLabel('Model', { exact: true }).selectOption('Terra')
  await expect(p.getByText('ask / Terra · $0.0065')).toBeVisible()
  for (const width of [1440, 440, 320, 390]) {
    await p.setViewportSize({ width, height: 844 })
    const from = (await p.getByLabel('From', { exact: true }).boundingBox())!
    const to = (await p.getByLabel('To', { exact: true }).boundingBox())!
    const field = (await p.getByLabel('Question language').boundingBox())!
    expect(from.y).toBe(to.y)
    expect(from.x).toBe(field.x)
    expect(from.x + from.width).toBeLessThan(to.x)
    expect(to.x + to.width).toBeCloseTo(field.x + field.width, 0)
    expect(to.x + to.width).toBeLessThan(width)
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await expect(p.getByText(/monthly · \$0.0065/)).toBeVisible()
  }
  expect(models).toBe(0)
  await p.goto('http://127.0.0.1:5175/review')
  await expect(p.getByText('Show answer')).toBeVisible()
  offline = true
  await context.setOffline(true)
  await p.reload()
  await p.getByText('Show answer').click()
  await p.getByRole('button', { name: /Good/ }).click()
  await expect(p.getByText('Card 2 of 5')).toBeVisible()
  s = dispatch(s, { op: 'grade', session: s.session!.id, id: current(s)!.id, v: 1, rating: 2 })
  await p.getByLabel('Close').click()
  await p.getByLabel('Capture a thought').fill('airplane 成交量')
  await p.getByLabel('Send').click()
  await expect(p.getByText('airplane 成交量')).toBeVisible()
  await p.reload()
  await expect(p.getByText('airplane 成交量')).toBeVisible()
  await p.getByRole('link', { name: 'Ask', exact: true }).click()
  await p.getByPlaceholder('Ask about your notes…').fill('airplane 成交量')
  await p.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(p.getByText('Matching passages · no generated claims')).toBeVisible()
  await expect(p.locator('main section a').first()).toContainText('airplane 成交量')
  await p.getByRole('link', { name: 'Library' }).click()
  await p.getByRole('button', { name: 'Manage collections' }).click()
  await p.getByRole('dialog').getByRole('button', { name: 'Trading' }).click()
  await p.getByLabel('Collection name').fill('Markets')
  await p.getByRole('button', { name: 'Rename' }).click()
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await p.reload()
  await expect(p.getByRole('option', { name: 'Markets' })).toHaveCount(1)
  offline = false
  await context.setOffline(false)
  await expect.poll(() => s.notes[0].body).toEqual('airplane 成交量')
  await expect.poll(() => s.notes.filter((n) => n.folder === 'Markets').length).toEqual(6)
  expect(s.events).toHaveLength(1)
  await expect(p.getByRole('status')).toContainText('Conflict')
})
