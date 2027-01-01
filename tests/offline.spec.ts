import { type Route, type Dialog, type BrowserContext, test, expect, type Page } from '@playwright/test'
import { seed } from '../shared/seed'
import { type Note, uid, dispatch, current, apply } from '../shared/core'
async function signedIn(p: Page, owner: string) {
  await p.addInitScript(
    ({ owner }: { owner: string }) => {
      // Sign in once so reloads and sign-out exercise the real local session lifecycle.
      if (sessionStorage.getItem('test-session')) return
      sessionStorage.setItem('test-session', owner)
      localStorage.setItem(
        'sb-127-auth-token',
        JSON.stringify({
          access_token: 'fake',
          refresh_token: 'fake',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user: { id: owner, user_metadata: { full_name: 'Local Test' } },
        }),
      )
    },
    { owner },
  )
}

test('Ask displays the advanced model from sync', async ({ page }: { page: Page }) => {
  await signedIn(page, uid())
  const state = seed()
  state.prefs.ai = state.prefs.ask = true
  await page.route('**/api/mneme', (route: Route) =>
    route.fulfill({ json: { state, zone: 'Asia/Singapore', advancedModel: 'example-reasoner' } }),
  )
  await page.goto('http://127.0.0.1:5175/ask')
  await expect(page.getByText('Advanced · example-reasoner', { exact: true })).toBeVisible()
})

test('Ask links inline citations to passages and saves the question', async ({ page }: { page: Page }) => {
  await signedIn(page, uid())
  const state = seed()
  state.prefs.ai = state.prefs.ask = true
  const q = 'Why is daily volume higher?'
  const hits = [
    { id: state.notes[0].id, text: state.notes[0].body.split('> ')[1] },
    { id: state.notes[7].id, text: state.notes[7].body },
  ]
  const answer =
    'The cause is still open. Intraday bars and time & sales agree at 737,362, but the daily bar shows 1,925,420.[1] Check whether both sources use the same session boundaries.[2]'
  await page.route('**/api/mneme', async (route: Route) => {
    const { action, data } = route.request().postDataJSON()
    if (action === 'ask') {
      expect(data).toMatchObject({ q, advanced: true })
      return route.fulfill({ json: { answer, hits } })
    }
    return route.fulfill({ json: { state: data ? apply(state, data) : state, zone: 'Asia/Singapore' } })
  })
  await page.setViewportSize({ width: 420, height: 850 })
  await page.goto('http://127.0.0.1:5175/ask')
  const input = page.getByLabel('Ask about your notes')
  const background = await input.evaluate((el: HTMLElement) => getComputedStyle(el).backgroundColor)
  await input.fill(q)
  await expect(input).toHaveCSS('background-color', background)
  await expect(input).toHaveCSS('outline-style', 'none')
  await expect(input).toHaveCSS('border-width', '0px')
  await page.getByLabel('Advanced').check()
  const ask = page.getByRole('button', { name: 'Ask', exact: true })
  await expect(ask.locator('svg')).toHaveCount(0)
  await ask.click()
  await expect(page.locator('.ask-answer strong')).toHaveText(['737,362', '1,925,420'])
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(page.locator('.ask-sources li')).toHaveCount(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await page.getByRole('link', { name: 'Source 2', exact: true }).click()
  await expect(page.locator('#source-2:target')).toBeInViewport()
  await page.getByRole('button', { name: 'Save as open question' }).click()
  await expect(page.getByRole('button', { name: 'Saved as open question' })).toBeDisabled()
  await page.locator('#source-2').click()
  await expect(page.locator('.reader h1').first()).toHaveText(state.notes[7].title)
})

test('production shell, offline edits, concurrent Telegram grade and ledger', async ({
  page: p,
  context,
}: {
  page: Page
  context: BrowserContext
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
  await p.route('**/storage/v1/object/**/' + file.id, (route: Route) =>
    route.fulfill({
      contentType: 'text/plain',
      body: 'Synthetic text',
    }),
  )
  await signedIn(p, owner)
  let models = 0
  await p.route('**/api/mneme', async (route: Route) => {
    if (offline) return route.abort('internetdisconnected')
    const { action, data } = route.request().postDataJSON()
    if (action === 'usage')
      return route.fulfill({
        json: {
          server: false,
          limits: { monthly: 10, daily: 1 },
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
    .evaluateAll((nodes: (HTMLElement | SVGElement)[]) =>
      nodes.map(
        (node: HTMLElement | SVGElement) => node.getAttribute('src') || node.getAttribute('href'),
      ),
    )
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
  const month = p.locator('.usage-budget').filter({ hasText: 'This month' })
  await expect(month).toContainText('$0.0065 spent')
  await expect(p.locator('.settings.stack')).toHaveCSS('gap', '8px')
  await expect(p.getByRole('checkbox', { name: /Trusted device/ })).toHaveCount(0)
  await expect(p.getByText(/Cache expiry|No AI requests or library changes/)).toHaveCount(0)
  await expect(p.locator('.usage-costs')).toBeHidden()
  await p.getByText('Cost by feature and model').click()
  const cost = p.getByRole('row', { name: /Ask Mneme Terra/ })
  await expect(cost).toContainText('$0.0065')
  await p.getByText('Daily trend').click()
  await expect(p.locator('details progress[value="6500000"]')).toHaveCount(1)
  await p.getByLabel('Model', { exact: true }).selectOption('Terra')
  await expect(cost).toContainText('$0.0065')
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
    await expect(month).toContainText('$0.0065 spent')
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
  await expect.poll(() => s.notes.filter((n: Note) => n.folder === 'Markets').length).toEqual(6)
  expect(s.events).toHaveLength(1)
  await expect(p.getByRole('status')).toContainText('Conflict')

  await p.route('**/auth/v1/logout**', route => route.fulfill({ status: 204 }))
  await p.goto('http://127.0.0.1:5175/settings')
  const signOut = p.getByRole('button', { name: 'Sign out' })
  const hasCache = async () =>
    JSON.stringify(await context.storageState({ indexedDB: true })).includes('mneme:' + owner)
  p.once('dialog', (dialog: Dialog) => dialog.dismiss())
  await signOut.click()
  expect(await hasCache()).toBe(true)
  p.once('dialog', (dialog: Dialog) => dialog.accept())
  await signOut.click()
  await expect(p.getByText('Continue with Google')).toBeVisible()
  expect(await hasCache()).toBe(false)
})

function usage(jobs: object[]) {
  return { server: false, rows: [], jobs, prices: [], routes: {}, limits: { monthly: 10, daily: 1 } }
}

test.describe('Settings requests', () => {
  test.use({ serviceWorkers: 'block' })
  test('one explicit save syncs all preference edits and preserves unrelated updates', async ({
    page: p,
  }: { page: Page }) => {
    await signedIn(p, uid())
    let s = seed()
    let writes = 0
    await p.route('**/api/mneme', async (route: Route) => {
      const { action, data } = route.request().postDataJSON()
      if (action === 'usage') return route.fulfill({ json: usage([]) })
      expect(action).toBe('sync')
      if (data) {
        expect(data.action.op).toBe('prefs')
        writes++
        s = apply(s, data)
      }
      return route.fulfill({ json: { state: s, zone: 'Asia/Singapore' } })
    })
    await p.goto('http://127.0.0.1:5175/settings')
    const save = p.getByRole('button', { name: 'Save changes' })
    await expect(save).toBeDisabled()
    await p.getByLabel('Daily cards').fill('9')
    await p.getByLabel('Delivery time').fill('12:30')
    await p.getByLabel('Telegram access').check()
    await p.getByLabel('Question language').fill('中文')
    await p.getByLabel('Extract PDF text').check()
    await p.getByLabel('Excluded collections').fill(' Trading, 研究 ')
    await p.getByLabel('Enable AI', { exact: true }).check()
    await p.getByLabel('Monthly USD').fill('8.75')
    await p.getByLabel('Daily USD').fill('12')
    await save.click()
    await expect(p.getByLabel('Daily USD')).toBeFocused()
    s.prefs.folders = ['New folder']
    await p.getByRole('button', { name: /Sync now/ }).click()
    await expect(p.getByRole('button', { name: /Sync now/ })).toBeEnabled()
    expect(writes).toBe(0)
    await p.getByLabel('Daily USD').fill('0.75')
    await save.click()
    await expect(p.getByText('Settings saved', { exact: true })).toBeVisible()
    await expect(save).toBeDisabled()
    expect(writes).toBe(1)
    expect(s.prefs).toMatchObject({
      limit: 9, time: '12:30', telegram: true, language: '中文', pdfExtract: true,
      blocked: ['Trading', '研究'], ai: true, monthly: 8.75, daily: 0.75, folders: ['New folder'],
    })
  })

  test('Resolve reservation requires verified counts and reloads usage after settlement', async ({
    page: p,
  }: {
    page: Page
  }) => {
    await signedIn(p, uid())
    const row = {
      reservation: 'attempt-1',
      at: new Date(Date.now() - 600000).toISOString(),
      feature: 'ask',
      version: 'test',
      attempt: 0,
      status: 'pending',
      held: 12000000,
      input: 0,
      output: 0,
      cached: 0,
      spent: 0,
    }
    let calls = 0
    await p.route('**/api/mneme', async (route: Route) => {
      const { action, data } = route.request().postDataJSON()
      if (action === 'sync') return route.fulfill({ json: { state: seed(), zone: 'Asia/Singapore' } })
      if (action === 'usage')
        return route.fulfill({ json: { ...usage([]), rows: calls < 2 ? [row] : [] } })
      expect(action).toBe('resolveReservation')
      expect(data).toEqual({
        key: row.reservation,
        outcome: 'settled',
        input: 12,
        cached: 3,
        output: 4,
        reasoning: 1,
      })
      calls++
      if (calls === 1) return route.fulfill({ status: 503, json: { error: 'Test unavailable' } })
      return route.fulfill({ json: true })
    })
    await p.setViewportSize({ width: 320, height: 844 })
    await p.goto('http://127.0.0.1:5175/settings')
    const usagePanel = p.getByRole('region', { name: 'AI usage' })
    await usagePanel.getByText('Unresolved reservations (1)').click()
    const holds = usagePanel.locator('details').filter({ hasText: 'Unresolved reservations' })
    const open = holds.getByRole('button', { name: 'Resolve reservation' })
    await open.click()
    const confirm = holds.getByRole('button', { name: 'Confirm resolution' })
    await expect(confirm).toBeDisabled()
    await holds.getByText('Cancel').click()
    expect(calls).toBe(0)
    await open.click()
    await holds.getByLabel('Verified provider outcome').selectOption('settled')
    await holds.getByLabel('Total input').fill('12')
    await holds.getByLabel('Total output').fill('4')
    await holds.getByLabel('Reasoning').fill('1')
    await holds.getByLabel('Cached input').fill('13')
    await expect(confirm).toBeDisabled()
    await holds.getByLabel('Cached input').fill('3')
    await confirm.click()
    await expect(p.locator('.notice')).toContainText('Test unavailable')
    await confirm.click()
    await expect(holds).toHaveCount(0)
    await expect(usagePanel).toContainText('Reservation resolved')
    expect(calls).toBe(2)
  })

  test('Retry countdown uses server time and enables processing only when work is due', async ({
    page: p,
  }: {
    page: Page
  }) => {
    await signedIn(p, uid())
    const localTime = Date.parse('2026-12-28T02:00:00Z')
    await p.clock.setFixedTime(localTime)
    const serverTime = Date.parse('2026-12-28T02:05:00Z')
    const jobs: object[] = [
      {
        key: uid(),
        kind: 'ai',
        feature: 'organize',
        status: 'ready',
        error: 'Model unavailable',
        lease: new Date(serverTime + 42000).toISOString(),
      },
    ]
    await p.route('**/api/mneme', async (route: Route) => {
      const { action } = route.request().postDataJSON()
      if (action === 'sync') return route.fulfill({ json: { state: seed(), zone: 'Asia/Singapore' } })
      expect(action).toBe('usage')
      return route.fulfill({ json: { ...usage(jobs), serverTime } })
    })
    await p.setViewportSize({ width: 320, height: 844 })
    await p.goto('http://127.0.0.1:5175/settings')
    const list = p.getByRole('region', { name: 'Background jobs' })
    const process = list.getByRole('button', { name: 'Process next job' })
    await expect(list).toContainText('Retry pending · 42s remaining')
    await expect(process).toBeDisabled()
    expect(await list.evaluate((el: HTMLElement) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await p.clock.setFixedTime(localTime + 41000)
    await expect(list).toContainText('Retry pending · 1s remaining')
    await p.clock.setFixedTime(localTime + 42000)
    await expect(list).toContainText('Ready to retry')
    await expect(process).toBeEnabled()
    jobs.push({ key: uid(), kind: 'ai', feature: 'index', status: 'ready' })
    await p.reload()
    await expect(list).toContainText('Retry pending · 42s remaining')
    await expect(process).toBeEnabled()
  })

  test('explains older indexing conflicts and each budget restriction', async ({
    page: p,
  }: {
    page: Page
  }) => {
    await signedIn(p, uid())
    const jobs = ['duplicate', 'block daily', 'block monthly', 'block attempts'].map(
      (error: string) => ({
        key: uid(),
        kind: 'ai',
        feature: 'index',
        status: 'failed',
        error,
      }),
    )
    jobs.push({ ...jobs[0], key: uid(), feature: 'organize' })
    await p.route('**/api/mneme', async (route: Route) => {
      const { action } = route.request().postDataJSON()
      if (action === 'sync') return route.fulfill({ json: { state: seed(), zone: 'Asia/Singapore' } })
      expect(action).toBe('usage')
      return route.fulfill({ json: usage(jobs) })
    })
    await p.goto('http://127.0.0.1:5175/settings')
    const list = p.getByRole('region', { name: 'Background jobs' })
    await expect(list).toContainText('Retry to check for a saved embedding')
    await expect(list).toContainText('Organization was already requested')
    await expect(list).toContainText('Retry job checks for a saved result first')
    await expect(list).toContainText('exceed the daily AI budget')
    await expect(list).toContainText('exceed the monthly AI budget')
    await expect(list).toContainText('former daily request limit')
    await expect(p.getByLabel('Daily attempts')).toHaveCount(0)
    await expect(p.getByLabel('Daily USD')).toBeVisible()
    await expect(p.getByLabel('Monthly USD')).toBeVisible()
    await expect(p.locator('.usage-budget')).toHaveCount(2)
    await expect(p.getByText(/Attempts today|Month forecast/)).toHaveCount(0)
    await expect(list).not.toContainText('duplicate')
  })

  test('locks the button until the request resolves or fails', async ({ page: p }: { page: Page }) => {
    await signedIn(p, uid())
    const jobs = [
      {
        key: 'first',
        kind: 'delivery',
        status: 'failed',
        error: 'Lease expired',
        tries: 3,
        elapsed_ms: 62000,
        last_step: 'Prepared Telegram message',
      },
      { key: 'second', kind: 'telegram', command: 'saved', status: 'failed' },
    ]
    let calls = 0
    let release!: () => void
    const gate = new Promise<void>((resolve: () => void) => {
      release = resolve
    })
    await p.route('**/api/mneme', async (route: Route) => {
      const { action } = route.request().postDataJSON()
      if (action === 'sync') return route.fulfill({ json: { state: seed(), zone: 'Asia/Singapore' } })
      if (action === 'usage') return route.fulfill({ json: usage(jobs) })
      if (action === 'retry') {
        expect(route.request().postDataJSON().data).toEqual({ key: 'second' })
        jobs[1].status = 'ready'
        return route.fulfill({ json: true })
      }
      if (action === 'deleteJob') {
        expect(route.request().postDataJSON().data).toEqual({ key: 'first' })
        jobs.shift()
        return route.fulfill({ json: true })
      }
      expect(action).toBe('delivery')
      calls++
      await gate
      return calls === 1
        ? route.fulfill({ status: 503, json: { error: 'Test service unavailable' } })
        : route.fulfill({ json: true })
    })
    await p.goto('http://127.0.0.1:5175/settings')
    const button = p.getByRole('button', { name: 'Test delivery' })
    await expect(button).toBeVisible()
    await p.evaluate(() => document.fonts.ready)
    const size = await button.boundingBox()
    await button.click()
    await expect(button).toBeDisabled()
    await expect(button).toHaveAttribute('aria-busy', 'true')
    await expect(button).toHaveCSS('cursor', 'not-allowed')
    expect(
      await button.evaluate((el: HTMLElement | SVGElement) => getComputedStyle(el, '::before').content),
    ).not.toBe('none')
    expect((await button.boundingBox())!.width).toBe(size!.width)
    await button.evaluate((el: HTMLElement | SVGElement) => (el as HTMLButtonElement).click())
    await expect.poll(() => calls).toBe(1)
    release()
    await expect(p.locator('.notice')).toContainText('Test service unavailable')
    await expect(button).toBeEnabled()
    await button.click()
    await expect(p.locator('.notice')).toContainText('Delivery queued')
    await expect(button).toBeEnabled()
    expect(calls).toBe(2)
    await expect(p.getByText(/worker stopped reporting progress/)).toBeVisible()
    await expect(p.getByText('Attempt 3 of 3 · Last update at 1m 2s')).toBeVisible()
    await expect(p.getByText('Last completed step · Prepared Telegram message')).toBeVisible()
    const job = p.getByRole('listitem').filter({ hasText: 'Telegram save confirmation' })
    await job.getByRole('button', { name: 'Retry job' }).click()
    await expect(job).toContainText('Queued')
    await expect(p.getByRole('button', { name: 'Retry job' })).toHaveCount(1)
    p.once('dialog', (dialog: Dialog) => dialog.accept())
    await p.getByRole('button', { name: 'Delete failed job' }).click()
    await expect(p.getByText('Telegram review delivery')).toHaveCount(0)
    await expect(job).toContainText('Queued')
    expect(jobs.map((j: (typeof jobs)[number]) => j.key)).toEqual(['second'])
  })
})

test.describe('Historical note classification', () => {
  test.use({ serviceWorkers: 'block' })
  test('confirms scope, excludes private notes and queues only selected versions', async ({
    page: p,
  }: {
    page: Page
  }) => {
    await signedIn(p, uid())
    const s = seed()
    s.prefs.ai = s.prefs.classify = s.prefs.index = true
    s.notes = s.notes.slice(0, 3)
    s.notes[1].type = 'Experience'
    s.notes[2].allow = false
    const indexing: unknown[] = []
    const requests: unknown[] = []
    await p.route('**/api/mneme', async (route: Route) => {
      const { action, data } = route.request().postDataJSON()
      if (action === 'sync') return route.fulfill({ json: { state: s, zone: 'Asia/Singapore' } })
      if (action === 'usage')
        return route.fulfill({
          json: { ...usage([]), server: true, routes: { light: 'Synthetic' } },
        })
      if (action === 'indexHistorical') {
        indexing.push(data)
        return route.fulfill({ json: { queued: 2 } })
      }
      expect(action).toBe('classifyHistorical')
      requests.push(data)
      return route.fulfill({ json: { queued: 1 } })
    })
    await p.goto('http://127.0.0.1:5175/settings')
    const button = p.getByRole('button', { name: 'Classify historical notes' })
    const index = p.getByRole('button', { name: 'Index historical notes' })
    await expect(index).toBeVisible()
    for (const width of [1440, 390, 320]) {
      await p.setViewportSize({ width, height: 844 })
      const a = (await button.boundingBox())!
      const b = (await index.boundingBox())!
      expect(a.y).toBe(b.y)
      expect(a.x + a.width).toBeLessThan(b.x)
      expect(a.width).toBeCloseTo(b.width, 0)
      expect(b.x + b.width).toBeLessThanOrEqual(width)
    }
    p.once('dialog', (dialog: Dialog) => dialog.dismiss())
    await button.click()
    expect(requests).toHaveLength(0)
    p.once('dialog', (dialog: Dialog) => dialog.accept())
    await button.click()
    await expect(p.getByText(/1 new classification/)).toBeVisible()
    const versions = { [s.notes[0].id]: s.notes[0].v }
    expect(requests).toEqual([{ versions, includeOtherTypes: false }])
    await p.getByLabel('Also reclassify other note types').check()
    p.once('dialog', (dialog: Dialog) => dialog.accept())
    await button.click()
    await expect(p.getByText(/1 new classification/)).toBeVisible()
    expect(requests[1]).toEqual({
      versions: { ...versions, [s.notes[1].id]: s.notes[1].v },
      includeOtherTypes: true,
    })
    p.once('dialog', (dialog: Dialog) => dialog.dismiss())
    await index.click()
    expect(indexing).toHaveLength(0)
    p.once('dialog', (dialog: Dialog) => dialog.accept())
    await index.click()
    await expect(p.getByText('Queued for indexing · 2')).toBeVisible()
    expect(indexing).toEqual([{ versions: { ...versions, [s.notes[1].id]: s.notes[1].v } }])
  })
})

test.describe('Reader organization', () => {
  test.use({ serviceWorkers: 'block' })
  test('suggestions browse one note at a time and actions apply only to the visible pair', async ({
    page: p,
  }: { page: Page }) => {
    await signedIn(p, uid())
    let s = seed()
    const [n, first, second, exact, last] = s.notes
    exact.body = n.body
    const proposal = 'Compare the volume totals with the original trading report.'
    s.suggestions = [first, second, last].map((m: Note) => {
      const [a, b] = m === second ? [m, n] : [n, m]
      return {
        a: a.id,
        av: a.v,
        b: b.id,
        bv: b.v,
        quotes: [a.body, b.body],
        reason: 'Similar passage · compare for overlap or disagreement',
        proposal,
      }
    })
    const actions: string[] = []
    await p.route('**/api/mneme', async (route: Route) => {
      const { action, data } = route.request().postDataJSON()
      expect(action).toBe('sync')
      if (data) {
        actions.push(data.action.action)
        s = apply(s, data)
      }
      return route.fulfill({ json: { state: s, zone: 'Asia/Singapore' } })
    })
    await p.goto('http://127.0.0.1:5175/library/' + n.id + '?folder=Trading')
    const panel = p.getByRole('region', { name: 'Suggested connections' })
    const button = (name: string) => panel.getByRole('button', { name, exact: true })
    const link = panel.getByRole('link')
    await expect(link).toHaveText(first.title)
    await expect(link).toHaveAttribute('href', '/library/' + first.id + '?folder=Trading')
    await expect(panel).toContainText('1 of 4')
    const primaryActions = ['Merge', 'Link', 'Keep Separate']
    for (const text of primaryActions)
      await expect(button(text)).toHaveCSS('background-color', 'rgb(19, 88, 82)')
    await expect(button('Dismiss')).toHaveCSS('background-color', 'rgb(230, 232, 234)')
    for (const width of [1440, 980, 390, 320]) {
      await p.setViewportSize({ width, height: 844 })
      await panel.scrollIntoViewIfNeeded()
      expect(await panel.evaluate((el: HTMLElement) => el.scrollWidth <= el.clientWidth)).toBe(true)
      for (const name of primaryActions) {
        const action = button(name)
        const before = await action.boundingBox()
        await action.hover()
        await expect(action).toHaveCSS('background-color', 'rgb(10, 72, 68)')
        expect(await action.boundingBox()).toEqual(before)
      }
    }
    await button('Next suggestion').click()
    await expect(link).toHaveText(second.title)
    await expect(panel.locator('blockquote').first()).toHaveText(second.body)
    await button('Merge').click()
    const dialog = p.getByRole('dialog')
    await expect(dialog.locator('pre')).toHaveText(second.body)
    await dialog.getByText('Cancel').click()
    await button('Next suggestion').press('ArrowLeft')
    await expect(link).toHaveText(first.title)
    const swipe = async (x: number, y: number) => {
      await panel.dispatchEvent('touchstart', { touches: [{ identifier: 0, clientX: 150, clientY: 200 }] })
      await panel.dispatchEvent('touchend', { changedTouches: [{ identifier: 0, clientX: x, clientY: y }] })
    }
    await swipe(80, 380)
    await expect(link).toHaveText(first.title)
    await swipe(60, 205)
    await expect(link).toHaveText(second.title)
    await swipe(240, 205)
    await expect(link).toHaveText(first.title)
    await button('Previous suggestion').click()
    await expect(link).toHaveText(last.title)
    await button('Merge').click()
    await expect(dialog.locator('pre')).toHaveText(proposal)
    await dialog.getByText('Cancel').click()
    expect(actions).toEqual([])
    await button('Dismiss').click()
    await expect(panel).toContainText('Exact match')
    await button('Keep Separate').click()
    await expect(link).toHaveText(second.title)
    await button('Link').click()
    await expect(link).toHaveText(first.title)
    await expect(button('Next suggestion')).toHaveCount(0)
    await button('Merge').click()
    await dialog.getByRole('button', { name: 'Confirm merge' }).click()
    await expect(panel).toHaveCount(0)
    await expect.poll(() => actions).toEqual(['dismiss', 'separate', 'link', 'merge'])
    expect(s.notes[0].links).toContain(second.id)
    expect(s.notes[0].body).toBe(n.body + '\n\n' + proposal)
    expect(s.notes[1].status).toBe('archived')
  })

  test('Compare flagged organization with the original before approval or retry', async ({
    page: p,
  }: {
    page: Page
  }) => {
    await signedIn(p, uid())
    const s = seed()
    const n = s.notes[0]
    s.prefs.ai = s.prefs.organize = true
    const capture = s.captures.find((c) => c.id === n.captures[0])!
    capture.raw = '原始记录 50%'
    n.body = 'Updated note 45%'
    const review = {
      id: uid(),
      target: n.id,
      epoch: s.epoch,
      v: n.v,
      changes: { ...n, title: 'Updated title', body: 'Proposed 40%' },
      flags: ['number'] as 'number'[],
      sources: [],
      labels: [],
      matches: [],
      reason: '',
      notifyCapture: false,
    }
    s.organizationReviews = [review]
    const decisions: string[] = []
    let refreshed = false
    await p.route('**/api/mneme', async (route: Route) => {
      const { action, data } = route.request().postDataJSON()
      if (action === 'usage') {
        refreshed = true
        return route.fulfill({
          json: { ...usage([]), reviewIds: s.organizationReviews?.map((r) => r.id) },
        })
      }
      if (action === 'sync') {
        const state = refreshed ? s : { ...s, organizationReviews: [] }
        return route.fulfill({ json: { state, zone: 'Asia/Singapore' } })
      }
      expect(action).toBe('reviewOrganization')
      expect(data).toEqual({ id: review.id, decision: decisions.length ? 'approve' : 'retry' })
      decisions.push(data.decision)
      s.organizationReviews = []
      if (data.decision === 'approve') n.body = review.changes.body
      return route.fulfill({ json: true })
    })
    await p.setViewportSize({ width: 360, height: 844 })
    await p.goto('http://127.0.0.1:5175/settings')
    await p.getByLabel('Question language').fill('中文')
    await expect(p).toHaveURL(/\/settings$/)
    const panel = p.getByRole('region', { name: 'Organization drafts awaiting review' })
    const shown = panel.locator('blockquote').first()
    await expect(panel).toContainText('1 of 3')
    await expect(shown).toHaveText(review.changes.body)
    for (const text of [capture.raw, n.body, review.changes.body]) {
      await panel.getByRole('button', { name: 'Next version' }).click()
      await expect(shown).toHaveText(text)
    }
    expect(decisions).toEqual([])
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const retry = panel.getByRole('button', { name: 'Disapprove and retry' })
    p.once('dialog', (d: Dialog) => d.dismiss())
    await retry.click()
    expect(decisions).toEqual([])
    p.once('dialog', (d: Dialog) => d.accept())
    await retry.click()
    await expect(panel).toHaveCount(0)
    await expect(p).toHaveURL(/\/settings$/)
    await expect(p.getByLabel('Question language')).toHaveValue('中文')
    expect(n.body).toBe('Updated note 45%')
    review.id = uid()
    s.organizationReviews = [{ ...review, flags: ['metadata', 'number'] }]
    await p.getByRole('button', { name: 'Refresh' }).click()
    await expect(panel).toContainText('exceeded storage limits')
    await panel.getByRole('button', { name: 'Approve organization' }).click()
    await expect(panel).toHaveCount(0)
    await expect(p).toHaveURL(/\/settings$/)
    await expect(p.getByLabel('Question language')).toHaveValue('中文')
    expect(n.body).toBe('Proposed 40%')
    expect(decisions).toEqual(['retry', 'approve'])
  })

  test('Organize waits for the merged note to sync', async ({ page: p }: { page: Page }) => {
    await signedIn(p, uid())
    let s = seed()
    const [n, other] = s.notes
    other.body = n.body
    s.prefs.ai = s.prefs.organize = true
    let release!: () => void
    const pending = new Promise<void>((resolve) => { release = resolve })
    const requested: number[] = []
    await p.route('**/api/mneme', async (route: Route) => {
      const { action, data } = route.request().postDataJSON()
      if (action === 'generate') {
        requested.push(s.notes.find((m: Note) => m.id === data.ids[0])!.v)
        return route.fulfill({ json: true })
      }
      if (data) {
        await pending
        s = apply(s, data)
      }
      return route.fulfill({ json: { state: s, zone: 'Asia/Singapore' } })
    })
    await p.goto('http://127.0.0.1:5175/library/' + n.id)
    await p.getByRole('button', { name: 'Merge', exact: true }).click()
    await p.getByRole('button', { name: 'Confirm merge' }).click()
    await p.getByLabel('More', { exact: true }).click()
    const organize = p.getByRole('button', { name: 'Organize with AI' })
    await expect(organize).toBeDisabled()
    await expect(organize).toHaveAccessibleDescription(/Waiting for this note to sync/)
    release()
    await expect(organize).toBeEnabled()
    await organize.click()
    await expect.poll(() => requested).toEqual([n.v + 1])
  })

  test('the menu explains each restriction and only queues eligible notes', async ({ page: p }: { page: Page }) => {
    await signedIn(p, uid())
    const s = seed()
    const [n, source] = s.notes
    const url = 'http://127.0.0.1:5175/library/' + n.id
    let aiRestriction: string | null = null
    const requests: unknown[] = []
    await p.route('**/api/mneme', async (route: Route) => {
      const { action, data } = route.request().postDataJSON()
      if (action === 'sync') return route.fulfill({ json: { state: s, zone: 'Asia/Singapore', aiRestriction } })
      expect(action).toBe('generate')
      requests.push(data)
      return route.fulfill({ json: true })
    })
    const button = p.getByRole('button', { name: 'Organize with AI' })
    async function open(reason?: RegExp) {
      await p.goto(url)
      await p.getByLabel('More', { exact: true }).click()
      if (reason) {
        await expect(button).toBeDisabled()
        await expect(button).toHaveAccessibleDescription(reason)
      }
    }
    await open(/Enable AI/)
    s.prefs.ai = true
    await open(/Organize new captures/)
    s.prefs.organize = true
    n.allow = false
    await open(/Allow AI and resurfacing/)
    n.allow = true
    n.tags.push('private')
    await open(/private tag/)
    n.tags.pop()
    s.prefs.blocked = [n.folder]
    await open(/collection is excluded/)
    s.prefs.blocked = []
    n.captures.push(source.id)
    source.allow = false
    await open(/source note is private/)
    source.allow = true
    aiRestriction = 'AI is disabled on the server.'
    await open(/disabled on the server/)
    aiRestriction = null
    await open()
    expect(requests).toHaveLength(0)
    await expect(button).toBeEnabled()
    await button.click()
    await expect.poll(() => requests).toEqual([{ feature: 'organize', ids: [n.id], advanced: false }])
  })
})

test.describe('Drafts and note identity', () => {
  test.use({ serviceWorkers: 'block' })
  test('Card drafts compare sources in Settings and retry from the reader', async ({
    page: p,
  }: {
    page: Page
  }) => {
    await signedIn(p, uid())
    const s = seed()
    s.prefs.ai = s.prefs.cards = true
    const [n, other] = s.notes
    const review = {
      id: uid(),
      epoch: s.epoch,
      advanced: true,
      type: 'Transfer' as const,
      question: 'How are the two totals related?',
      answer: 'They differ by 12.',
      flags: ['number' as const],
      sources: [
        { id: n.id, v: n.v, quote: 'same total' },
        { id: other.id, v: other.v, quote: 'two delivery months' },
      ],
    }
    s.cardReviews = [review]
    const decisions: string[] = []
    await p.route('**/api/mneme', async (route: Route) => {
      const { action, data } = route.request().postDataJSON()
      if (action === 'usage')
        return route.fulfill({ json: { ...usage([]), reviewIds: s.cardReviews?.map((r) => r.id) } })
      if (action === 'sync') return route.fulfill({ json: { state: s, zone: 'Asia/Singapore' } })
      expect(action).toBe('reviewCard')
      expect(data.id).toBe(s.cardReviews![0].id)
      decisions.push(data.decision)
      s.cardReviews = []
      return route.fulfill({ json: true })
    })
    await p.setViewportSize({ width: 360, height: 844 })
    await p.goto('http://127.0.0.1:5175/settings')
    const panel = p.getByRole('region', { name: 'Card drafts awaiting review' })
    await expect(panel).toContainText(review.answer)
    await expect(panel).toContainText('same total')
    await panel.getByRole('button', { name: 'Next source' }).click()
    await expect(panel).toContainText('two delivery months')
    await panel.getByText('Compare with full note').click()
    await expect(panel).toContainText(other.body)
    await panel.getByText('Approve card').click()
    await expect(panel).toHaveCount(0)
    s.cardReviews = [{ ...review, id: uid(), flags: ['size'], question: '问题'.repeat(1501) }]
    await p.goto('http://127.0.0.1:5175/library/' + n.id)
    await expect(panel).toContainText('exceeds the card size limit')
    await expect(panel.getByText('Approve card')).toBeDisabled()
    await expect(panel.getByRole('link')).toHaveCount(0)
    p.once('dialog', (dialog: Dialog) => dialog.accept())
    await panel.getByText('Disapprove and retry').click()
    await expect(panel).toHaveCount(0)
    expect(decisions).toEqual(['approve', 'retry'])
  })

  test('Reader preserves stored headings and excludes self links while keeping same-title notes', async ({
    page: p,
  }: {
    page: Page
  }) => {
    await signedIn(p, uid())
    const s = seed()
    const n = s.notes[0],
      other = s.notes[7]
    n.title = other.title = '合约测试'
    n.folder = 'Inbox'
    other.folder = 'Wiki'
    n.links = [n.id, other.id]
    n.body =
      'Summary\n\n# **合约测试**\n\n## Evidence\n\n### Evidence\n\n[[mneme:' +
      n.id +
      '|self]] [self](http://127.0.0.1:5175/library/' +
      n.id +
      '?folder=Inbox)\n\n```\n# 合约测试\n```'
    await p.route('**/api/mneme', (route: Route) =>
      route.fulfill({ json: { state: s, zone: 'Asia/Singapore' } }),
    )
    await p.goto('http://127.0.0.1:5175/library/' + n.id + '?folder=Inbox')
    await expect(p.locator('article > h1')).toHaveText(n.title)
    await expect(p.locator('.prose :is(h1,h2,h3)')).toHaveText([n.title, 'Evidence', 'Evidence'])
    await expect(p.locator('.prose code')).toContainText('# 合约测试')
    await expect(p.locator('.prose a')).toHaveCount(0)
    const links = p.locator('details').filter({ hasText: 'Related notes' }).getByRole('link')
    await expect(links).toHaveCount(1)
    await expect(links).toContainText('Wiki')
    await expect(links).toHaveAttribute('href', new RegExp(other.id))
  })
})
