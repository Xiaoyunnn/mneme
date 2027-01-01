import { type Dialog, type Page, test, expect } from '@playwright/test'
type PageFixture = { page: Page }

test.beforeEach(async ({ page }: PageFixture) => {
  await page.clock.setFixedTime(new Date('2026-12-28T02:24:00Z'))
  await page.goto('/')
  await expect(page.getByText('5 cards ready')).toBeVisible()
  await page.evaluate(async () => {
    await document.fonts.ready
    const i = new Image()
    i.src = '/alpine-lake.png'
    await i.decode()
  })
})
test('Mobile navigation stays compact and clear of the Library', async ({ page: p }: PageFixture) => {
  await p.goto('/library')
  const bar = p.locator('.bottom')
  for (const width of [320, 390, 800]) {
    await p.setViewportSize({ width, height: 844 })
    await expect(bar).toHaveCSS('height', '60px')
    await expect(bar.locator('nav a')).toHaveCount(5)
    await expect(bar.locator('a[href="/settings"] svg.lucide-settings')).toBeInViewport()
    expect(await bar.evaluate((el: HTMLElement | SVGElement) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(bar.locator('nav a').first()).toHaveCSS('font-size', '9.6px')
    await expect(bar.locator('nav a').first()).toHaveCSS('height', '59px')
    const library = (await p.locator('.library').boundingBox())!
    expect(library.y + library.height).toBe((await bar.boundingBox())!.y)
  }
  const settings = bar.getByRole('link', { name: 'Settings' })
  await settings.click()
  await expect(p).toHaveURL(/\/settings$/)
  await expect(settings).toHaveAttribute('aria-current', 'page')
  await expect(p.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await p.setViewportSize({ width: 1440, height: 960 })
  await expect(bar).toBeHidden()
  await expect(p.locator('aside a[href="/settings"] svg.lucide-settings')).toHaveCount(1)
})
test('Only the desktop collection list scrolls inside the sidebar', async ({ page: p }: PageFixture) => {
  const list = p.locator('aside .folders')
  await p.setViewportSize({ width: 1280, height: 900 })
  await list.evaluate((el: HTMLElement | SVGElement) => {
    for (let i = 0; i < 30; i++) el.append(el.firstElementChild!.cloneNode(true))
  })
  for (const height of [900, 721, 650, 480]) {
    await p.setViewportSize({ width: 1280, height })
    const positions = () =>
      p
        .locator('aside > :not(.folders)')
        .evaluateAll((items: (HTMLElement | SVGElement)[]) =>
          items.map((el: HTMLElement | SVGElement) => el.getBoundingClientRect().y),
        )
    await list.evaluate((el: HTMLElement | SVGElement) => (el.scrollTop = 0))
    expect(await p.locator('aside').evaluate((el: HTMLElement | SVGElement) => el.scrollHeight <= el.clientHeight)).toBe(true)
    const before = await positions()
    await list.locator('a').last().scrollIntoViewIfNeeded()
    expect(await list.evaluate((el: HTMLElement | SVGElement) => el.scrollTop)).toBeGreaterThan(0)
    expect(await positions()).toEqual(before)
    await expect(p.locator('aside footer a')).toBeInViewport({ ratio: 1 })
    await expect(list.locator('a').last()).toBeInViewport({ ratio: 0.97 })
  }
})
test('screens', async ({ page: p }: PageFixture) => {
  const snap = async (n: string) => {
    await p.waitForTimeout(200)
    await p.screenshot({ path: 'screens/' + n + '.png' })
  }
  await p.setViewportSize({ width: 1440, height: 960 })
  await snap('Today')
  await p.getByText('View all').click()
  await snap('Library')
  await p.goto('/')
  await p.setViewportSize({ width: 390, height: 844 })
  await snap('Phone')
  await p.getByText('Start review').click()
  await snap('Prompt')
  await p.getByText('Skip for now').click()
  await p.getByText('Show answer').click()
  await snap('Review')
  await p.getByText('Good', { exact: false }).first().click()
  await expect(p.getByText('Card 3 of 5')).toBeVisible()
  await p.reload()
  await expect(p.getByText('Card 3 of 5')).toBeVisible()
})
test('Home, flashcards and page headings scale down on phones', async ({ page: p }: PageFixture) => {
  const checkSizes = async (sizes: Record<string, [number, number]>) => {
    for (const width of [1440, 390, 320]) {
      await p.setViewportSize({ width, height: 844 })
      if ('.recent strong' in sizes) {
        await expect(p.locator('.recent strong').first()).toHaveCSS('margin-bottom', '0px')
      }
      for (const [selector, [desktop, phone]] of Object.entries(sizes)) {
        await expect(p.locator(selector).first()).toHaveCSS('font-size', `${width <= 760 ? phone : desktop}px`)
      }
      for (const heading of await p.getByRole('heading').all()) {
        await expect(heading).toHaveCSS('margin-bottom', '8px')
      }
    }
  }
  await checkSizes({
    '.hello h1': [38, 25],
    '.banner h2': [36, 23],
    '.columns header h2': [22, 19],
    '.recent strong': [16, 14],
    '.rediscover h2 a': [23, 19],
  })
  await p.getByText('Start review').click()
  await checkSizes({ '.question h2': [23, 21] })
  await p.goto('/library')
  await checkSizes({ '.list h1': [26, 23] })
  await p.goto('/settings')
  await checkSizes({ '.page h1': [36, 26], '.page h2': [22, 19] })
})
test('Flashcard questions and answers use the full width inside the padding', async ({ page: p }: PageFixture) => {
  await p.getByText('Start review').click()
  await p.getByText('Show answer').click()
  const card = p.locator('.review .question')
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: 844 })
    const contentWidth = await card.locator('header').evaluate((el: HTMLElement | SVGElement) => el.clientWidth)
    await expect(card.locator('h2')).toHaveCSS('text-wrap', 'wrap')
    for (const selector of ['h2', 'p']) {
      const text = card.locator(selector).first()
      expect(await text.evaluate((el: HTMLElement | SVGElement) => el.clientWidth)).toBe(contentWidth)
    }
  }
})
test('Note titles and Markdown use responsive font sizes', async ({ page: p }: PageFixture) => {
  await p.goto('/library/new')
  await p.getByLabel('Title').fill('Font sizes')
  const blocks = [
    '# Heading',
    '## Heading with `code`',
    '### Heading',
    '#### Heading',
    '##### Heading',
    '###### Heading',
    'Paragraph with `code` and a footnote.[^1]',
    '> Quote',
    '| Column |\n| --- |\n| Value |',
    '```\nexample\n```',
    '[^1]: Footnote text.',
  ]
  await p.getByLabel('Markdown').fill(blocks.join('\n\n'))
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  const body = p.locator('.prose')
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: 844 })
    const mobile = width <= 760
    const sizes = mobile ? [24, 20, 18, 14, 13, 12] : [29, 22, 19, 15, 13.5, 13]
    await expect(p.locator('.reader article > h1')).toHaveCSS('font-size', mobile ? '26px' : '36px')
    for (const [index, size] of sizes.entries()) {
      const heading = body.locator(`:scope > h${index + 1}`)
      await expect(heading).toHaveCSS('font-size', `${size}px`)
      await expect(heading).toHaveCSS('padding-bottom', '0px')
      await expect(heading).toHaveCSS('font-weight', '700')
      await expect(heading).toHaveCSS('margin-bottom', '8px')
    }
    for (const selector of [':scope > p', 'blockquote p', 'th', 'td']) {
      await expect(body.locator(selector)).toHaveCSS('font-size', mobile ? '14px' : '16px')
    }
    await expect(body.locator('h2 code')).toHaveCSS('font-size', `${sizes[1]}px`)
    for (const selector of ['p code', 'pre code']) {
      await expect(body.locator(selector)).toHaveCSS('font-size', mobile ? '11.9px' : '13.6px')
    }
    await expect(body.locator('sup')).toHaveCSS('font-size', mobile ? '10.5px' : '12px')
    await expect(body.locator('.footnotes p')).toHaveCSS('font-size', '12px')
  }
})
test('Markdown spacing and long code stay within the note reader', async ({ page: p }: PageFixture) => {
  await p.goto('/library/new')
  await p.getByLabel('Title').fill('Spacing sample')
  const blocks = [
    '# Notes',
    'First paragraph with `inline code`.',
    '[Source](https://example.com) and [[Trading sessions and date boundaries]].',
    '## Findings',
    '- First\n  - Nested\n- Second',
    '> Evidence with **emphasis**.',
    '- [x] Done\n- [ ] To do',
    '| Column | Value |\n| --- | --- |\n| One | Two |',
    '```\n' + 'example'.repeat(30) + '\n```',
    '---',
    'Last paragraph.',
  ]
  await p.getByLabel('Markdown').fill(blocks.join('\n\n'))
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  const body = p.locator('.prose')
  await expect(body.locator('h1')).toHaveCSS('margin-top', '0px')
  await expect(body.locator('h2')).toHaveCSS('margin-top', '24px')
  await expect(body.locator(':scope > p').first()).toHaveCSS('margin-bottom', '16px')
  await expect(body.locator('ul ul')).toHaveCSS('margin-bottom', '0px')
  await expect(body.locator('.task-list-item').last()).toHaveCSS('margin-top', '4px')
  await expect(body.locator('blockquote p')).toHaveCSS('margin-bottom', '0px')
  await expect(body.locator('blockquote p strong')).toHaveCSS('display', 'inline')
  await expect(body.locator('.table')).toHaveCSS('margin-bottom', '16px')
  await expect(body.locator('td').first()).toHaveCSS('padding', '6px 13px')
  await expect(body.locator('pre')).toHaveCSS('padding', '16px')
  await expect(body.locator('pre code')).toHaveCSS('padding', '0px')
  await expect(body.locator('hr')).toHaveCSS('margin-top', '24px')
  await expect(body.locator(':scope > p').last()).toHaveCSS('margin-bottom', '0px')
  const links = body.getByRole('link')
  await expect(links).toHaveCount(2)
  for (const width of [1440, 320]) {
    await p.setViewportSize({ width, height: 844 })
    await expect(body.locator('blockquote')).toHaveText('Evidence with emphasis.')
    await expect(body.locator('blockquote')).toHaveCSS('border-inline-start-width', '3px')
    for (const link of await links.all()) {
      await expect(link).toHaveCSS('text-decoration-line', 'underline')
      await expect(link).toHaveCSS('text-decoration-style', 'dashed')
      await expect(link).toHaveCSS('text-underline-offset', '3px')
    }
    expect(await body.evaluate((el: HTMLElement | SVGElement) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(await body.locator('pre').evaluate((el: HTMLElement | SVGElement) => el.scrollWidth > el.clientWidth)).toBe(true)
  }
})
test('Create a card keeps its size and position on hover', async ({ page: p }: PageFixture) => {
  await p.goto('/library/06fb51b6-f6e3-447e-99a0-4ccc8a8e0b18')
  const create = p.getByRole('link', { name: 'Create a card' })
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: 800 })
    await p.mouse.move(0, 0)
    await create.scrollIntoViewIfNeeded()
    const before = await create.boundingBox()
    await create.hover()
    await expect(create).toHaveCSS('background-color', 'rgb(10, 72, 68)')
    expect(await create.boundingBox()).toEqual(before)
  }
})
test('Long notes with suggestions scroll inside the reader without moving the Library', async ({ page: p }: PageFixture) => {
  await p.goto('/library/06fb51b6-f6e3-447e-99a0-4ccc8a8e0b18?folder=Trading')
  const reader = p.locator('.reader')
  const pager = reader.getByRole('button', { name: 'Next suggestion' })
  await expect(pager).toBeVisible()
  for (const width of [1440, 390]) {
    await p.setViewportSize({ width, height: 720 })
    await reader.evaluate((el: HTMLElement) => {
      el.scrollTop = el.scrollHeight
      window.scrollTo(0, document.documentElement.scrollHeight)
    })
    expect(await reader.evaluate((el: HTMLElement) => el.scrollTop)).toBeGreaterThan(0)
    expect(await p.evaluate(() => window.scrollY)).toBe(0)
    await expect(pager).toBeInViewport()
  }
})
test('Demo suggestions compare three passages and remember dismissals', async ({ page: p }: PageFixture) => {
  await p.goto('/library/06fb51b6-f6e3-447e-99a0-4ccc8a8e0b18')
  const panel = p.getByRole('region', { name: 'Suggested connections' })
  await expect(panel).toContainText('1 of 3')
  await expect(panel.getByRole('link')).toHaveText('ClickHouse: deduplicating market data')
  await panel.getByText('Compare with this note').click()
  await expect(panel.locator('details blockquote')).toContainText('What does the daily bar include')
  await panel.getByRole('button', { name: 'Next suggestion' }).click()
  await expect(panel.getByRole('link')).toHaveText('My first backtest checklist')
  await expect(panel.locator('details blockquote')).toBeHidden()
  await panel.getByRole('button', { name: 'Dismiss' }).click()
  await expect(panel.getByRole('link')).toHaveText('Futures expiry')
  await p.reload()
  await expect(panel).toContainText('1 of 2')
})
test('Related notes shows regular links and disappears for unlinked notes', async ({ page: p }: PageFixture) => {
  await p.getByText('View all').click()
  await p.locator('.list').getByText('Why volume totals can disagree').click()
  const heading = p.getByText('Related notes', { exact: true })
  await expect(heading).toBeVisible()
  const related = p.locator('.reader details a')
  const title = 'Trading sessions and date boundaries'
  await expect(related).toHaveText(title)
  await expect(related).toHaveCSS('font-weight', '400')
  const chevron = heading.locator('svg')
  await heading.hover()
  await expect(heading).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(chevron).toHaveCSS('transform', 'matrix(0, 1, -1, 0, 0, 0)')
  await heading.click()
  await expect(related).toBeHidden()
  await expect(chevron).toHaveCSS('transform', 'none')
  await heading.press('Enter')
  await expect(related).toBeVisible()
  await related.click()
  await expect(p.locator('.reader h1')).toHaveText(title)
  if (await p.locator('.list').isHidden()) await p.getByRole('link', { name: 'Back', exact: true }).click()
  const unlinked = 'ClickHouse: deduplicating market data'
  await p.locator('.list').getByText(unlinked).click()
  await expect(p.locator('.reader h1')).toHaveText(unlinked)
  await expect(heading).toHaveCount(0)
})
test('Library sort arrow follows the note order on desktop and mobile', async ({ page: p }: PageFixture) => {
  await p.getByText('View all').click()
  const sort = p.getByRole('button', { name: 'Reverse order' })
  const notes = p.locator('.list strong')
  await expect(sort).toBeVisible()
  const original = await notes.allTextContents()
  for (const width of [1440, 390]) {
    await p.setViewportSize({ width, height: 844 })
    await expect(sort.locator('.lucide-arrow-down')).toBeVisible()
    await sort.click()
    await expect(sort.locator('.lucide-arrow-up')).toBeVisible()
    await expect(notes).toHaveText([...original].reverse())
    await sort.click()
    await expect(sort.locator('.lucide-arrow-down')).toBeVisible()
    await expect(notes).toHaveText(original)
  }
})
test('Search clicks and shortcuts focus and select the query even inside Library', async ({ page: p }: PageFixture) => {
  const box = p.getByRole('textbox', { name: 'Search notes' })
  const search = p.locator('label.search')
  await p.keyboard.press('Meta+k')
  await expect(box).toBeFocused()
  await expect(search).toHaveCSS('outline-style', 'none')
  await expect(box).toHaveCSS('outline-style', 'none')
  await expect(box).toHaveCSS('border-radius', '0px')
  await expect(search).toHaveCSS('margin-inline', '0px')
  await p.keyboard.type('daily bar')
  await expect(box).toHaveValue('daily bar')
  await p.getByLabel('Reverse order').click()
  await p.keyboard.press('Meta+k')
  await expect(box).toBeFocused()
  await p.keyboard.insertText('成交量')
  await expect(box).toHaveValue('成交量')
  await p.locator('.list > div a').first().click()
  await p.locator('aside a.search').click()
  await expect(box).toBeFocused()
  await p.keyboard.type('ClickHouse')
  await expect(p.locator('.list strong')).toHaveText([/ClickHouse/])
  await p.getByLabel('Filter').selectOption('Bookmarks')
  await p.keyboard.press('Control+k')
  await expect(box).toBeFocused()
  await expect(p.getByLabel('Filter')).toHaveValue('All notes')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.goto('/')
  await p.getByRole('link', { name: 'Search' }).click()
  await expect(box).toBeFocused()
  await expect(search).toHaveCSS('margin-inline', '0px')
  await box.fill('absent-synthetic-search-term')
  await expect(p.getByText('No matching notes.')).toHaveCSS('text-align', 'center')
  await p.setViewportSize({ width: 1440, height: 960 })
  await expect(p.getByText('No matching notes.')).toHaveCSS('text-align', 'center')
})
test('Reader breadcrumb uses current collection and title independently of the imported path', async ({ page: p }: PageFixture) => {
  await p.setViewportSize({ width: 1280, height: 800 })
  await p.goto('/library')
  await p.locator('.list strong').filter({ hasText: 'Why volume totals can disagree' }).click()
  const trail = p.getByRole('navigation', { name: 'Breadcrumb' })
  const current = trail.locator('[aria-current="page"]')
  await expect(trail.getByRole('link')).toHaveText('Trading')
  await expect(current).toHaveText('Why volume totals can disagree')
  await expect(trail).not.toContainText('Market data')
  await p.getByLabel('Edit', { exact: true }).click()
  const title = '市场观察 · ' + 'A long updated title '.repeat(10).trim()
  await p.getByLabel('Title', { exact: true }).fill(title)
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(current).toHaveText(title)
  for (const width of [1280, 800, 390, 320]) {
    await p.setViewportSize({ width, height: 800 })
    await expect(current).toBeVisible()
    await expect(current).toHaveCSS('text-overflow', 'ellipsis')
    expect(await p.locator('.reader > header').evaluate((el: HTMLElement | SVGElement) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await trail.getByRole('link').click()
  await expect(p.getByLabel('Filter')).toHaveValue('folder:Trading')
})
test('opening and editing notes keeps the Library in the selected collection', async ({ page: p }: PageFixture) => {
  await p.setViewportSize({ width: 1280, height: 800 })
  await p.locator('.folders a').filter({ hasText: 'Trading' }).click()
  const filter = p.getByLabel('Filter', { exact: true })
  const titles = p.locator('.list strong')
  const heading = p.locator('.reader h1')
  await expect(titles).toHaveCount(6)
  const original = await titles.allTextContents()
  for (const i of [1, 3]) {
    await titles.nth(i).click()
    await expect(heading).toHaveText(original[i])
    await expect(filter).toHaveValue('folder:Trading')
    await expect(titles).toHaveText(original)
  }
  await p.reload()
  await expect(heading).toHaveText(original[3])
  await expect(filter).toHaveValue('folder:Trading')
  await p.getByLabel('Edit', { exact: true }).click()
  await expect(filter).toHaveValue('folder:Trading')
  await p.getByLabel('Markdown').fill('Updated observation')
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(heading).toHaveText(original[3])
  await expect(filter).toHaveValue('folder:Trading')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.getByLabel('Back', { exact: true }).click()
  await expect(filter).toHaveValue('folder:Trading')
  await titles.first().click()
  await p.getByLabel('Back', { exact: true }).click()
  await expect(titles).toHaveCount(6)
  await filter.selectOption('All notes')
  await expect(titles).toHaveCount(15)
})
test('Collections share one colour and each note type has its own in both themes', async ({ page: p }: PageFixture) => {
  await p.setViewportSize({ width: 1280, height: 800 })
  await expect(p.locator('.recent .note-type svg')).toHaveCount(4)
  await expect(p.locator('.recent .marker svg')).toHaveCount(0)
  await p.getByLabel('Capture a thought').fill('Inbox test')
  await p.getByLabel('Send').click()
  await expect(p.locator('.folders .marker').filter({ hasText: /^Inbox$/ })).toBeVisible()
  await p.goto('/library')
  const rows = p.locator('.list .note-type')
  await expect(rows).toHaveCount(16)
  const types = await p.locator('optgroup[label="Note types"] option').allTextContents()
  await rows.evaluateAll((items: (HTMLElement | SVGElement)[], types: string[]) => {
    types.forEach((type: string, i: number) => items[i].setAttribute('data-type', type))
  }, types)
  for (const colorScheme of ['light', 'dark'] as const) {
    await p.emulateMedia({ colorScheme })
    const primary = colorScheme === 'light' ? 'rgb(19, 88, 82)' : 'rgb(148, 222, 203)'
    const markers = p.locator('.marker, .marker svg')
    await expect
      .poll(() =>
        markers.evaluateAll((items: (HTMLElement | SVGElement)[]) => [
          ...new Set(items.map((el: HTMLElement | SVGElement) => getComputedStyle(el).color)),
        ]),
      )
      .toEqual([primary])
    const colors = await rows.evaluateAll((items: (HTMLElement | SVGElement)[]) =>
      items.map((el: HTMLElement | SVGElement) => getComputedStyle(el).color),
    )
    expect(new Set(colors).size).toBe(types.length)
    expect(colors).not.toContain(primary)
  }
})
test('sidebar collection icons stay on the first line of a wrapped title', async ({ page: p }: PageFixture) => {
  const title = 'Research notes and reference material'
  await p.getByRole('button', { name: 'Add collection' }).click()
  await p.getByLabel('Collection name').fill(title)
  await p.getByRole('button', { name: 'Create' }).click()
  const marker = p.locator('.folders .marker').filter({ hasText: title })
  await expect(marker).toBeVisible()
  const box = (await marker.boundingBox())!
  const icon = (await marker.locator('svg').boundingBox())!
  expect(box.height).toBeGreaterThan(icon.height * 1.5)
  expect(icon.y).toBe(box.y)
})
test('deleting a collection requires confirmation and permanently removes its notes', async ({ page: p }: PageFixture) => {
  await p.setViewportSize({ width: 1280, height: 900 })
  const dialog = p.getByRole('dialog')
  const folders = p.locator('.folders .marker')
  await expect(folders).toHaveText(['Engineering', 'Ideas', 'Personal', 'Trading'])
  const name = dialog.getByLabel('Collection name')
  const remove = dialog.getByRole('button', { name: 'Delete collection' })
  await p.getByRole('button', { name: 'Add collection' }).click()
  await name.fill('  ')
  await expect(dialog.getByRole('button', { name: 'Create' })).toBeDisabled()
  await name.fill('Research//Notes')
  await expect(dialog.getByRole('alert')).toHaveText('Name each collection in the path.')
  await name.fill('  Research  ')
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(folders).toHaveText(['Engineering', 'Ideas', 'Personal', 'Research', 'Trading'])
  await p.getByRole('button', { name: 'Manage Research' }).click()
  await remove.click()
  await remove.click()
  await expect(p.getByRole('button', { name: 'Manage Research' })).toHaveCount(0)
  await p.locator('.folders a').filter({ hasText: 'Trading' }).click()
  await expect(p.locator('.list strong')).toHaveCount(6)
  await p.getByRole('button', { name: 'Manage Trading' }).click()
  await name.fill('engineering')
  await expect(dialog.getByRole('alert')).toContainText('already exists')
  await name.fill('Markets')
  await dialog.getByRole('button', { name: 'Rename' }).click()
  await expect(p).toHaveURL(/folder=Markets/)
  await p.reload()
  await expect(folders).toHaveText(['Engineering', 'Ideas', 'Markets', 'Personal'])
  await expect(p.locator('.breadcrumb a')).toHaveText('Markets')
  await expect(p.locator('optgroup[label="Collections"] option')).toHaveText(['Engineering', 'Ideas', 'Inbox', 'Markets', 'Personal'])
  await expect(p.getByRole('button', { name: 'Manage Trading' })).toHaveCount(0)
  await expect(p.locator('.list strong')).toHaveCount(6)
  await p.setViewportSize({ width: 390, height: 844 })
  await p.getByRole('button', { name: 'Manage collections' }).click()
  await dialog.getByRole('button', { name: 'Markets' }).click()
  await remove.click()
  await expect(dialog).toContainText('delete 6 notes')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(name).toHaveValue('Markets')
  await expect(p.locator('.list strong')).toHaveCount(6)
  await remove.click()
  await remove.click()
  await expect(p).toHaveURL(/\/library$/)
  await p.reload()
  await expect(p.locator('.list strong')).toHaveCount(9)
  await expect(p.getByRole('option', { name: 'Markets' })).toHaveCount(0)
  await p.getByLabel('Filter').selectOption('Inbox')
  await expect(p.locator('.list strong')).toHaveCount(0)
  await expect(
    p
      .getByLabel('Filter')
      .locator('option')
      .filter({ hasText: /^Trash$/ }),
  ).toHaveCount(0)
  await p.getByLabel('Filter').selectOption('All notes')
  await p.getByLabel('Search notes').fill('Why volume totals can disagree')
  await expect(p.locator('.list strong')).toHaveCount(0)
})
test('a confirmed note deletion removes the note and cards without a Trash copy', async ({ page: p }: PageFixture) => {
  await p.goto('/library')
  const target = p.locator('.list strong').filter({ hasText: 'Why volume totals can disagree' })
  await target.click()
  await p.getByLabel('More', { exact: true }).click()
  const remove = p.getByRole('button', { name: 'Delete permanently' })
  p.once('dialog', (dialog: Dialog) => dialog.dismiss())
  await remove.click()
  await expect(target).toHaveCount(1)
  p.once('dialog', (dialog: Dialog) => dialog.accept())
  await remove.click()
  await expect(target).toHaveCount(0)
  await p.reload()
  await expect(p.locator('.list strong')).toHaveCount(14)
  await expect(
    p
      .getByLabel('Filter')
      .locator('option')
      .filter({ hasText: /^Trash$/ }),
  ).toHaveCount(0)
  await p.goto('/')
  await expect(p.getByText('3 cards ready')).toBeVisible()
})
async function saveSettings(p: Page) {
  const save = p.getByRole('button', { name: 'Save changes' })
  await expect(save).toHaveCSS('background-color', 'rgb(19, 88, 82)')
  await save.click()
  await expect(p.getByText('Settings saved', { exact: true })).toBeVisible()
  await expect(save).toBeDisabled()
}

test('Review and budget fields share paired rows and save together', async ({ page: p }: PageFixture) => {
  await p.goto('/settings')
  const cards = p.getByLabel('Daily cards')
  const time = p.getByLabel('Delivery time')
  await expect(cards).toBeVisible()
  const nextField = p.getByLabel('Question language', { exact: false })
  const monthly = p.getByLabel('Monthly USD')
  const daily = p.getByLabel('Daily USD')
  for (const width of [1440, 440, 390, 320]) {
    await p.setViewportSize({ width, height: 844 })
    const left = (await cards.boundingBox())!
    const right = (await time.boundingBox())!
    const full = (await nextField.boundingBox())!
    expect(left.y).toEqual(right.y)
    expect(left.x).toBe(full.x)
    expect(left.width).toBeCloseTo(right.width, 0)
    expect(left.x + left.width).toBeLessThan(right.x)
    expect(right.x + right.width).toBeCloseTo(full.x + full.width, 0)
    expect(right.x + right.width).toBeLessThan(width)
    const month = (await monthly.boundingBox())!
    const day = (await daily.boundingBox())!
    expect(month.y).toBe(day.y)
    expect(month.x).toBe(left.x)
    expect(day.x).toBe(right.x)
    expect(day.width).toBeCloseTo(right.width, 0)
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await cards.fill('7')
  await cards.blur()
  await time.fill('09:30')
  await monthly.fill('7.25')
  await daily.fill('0.35')
  await saveSettings(p)
  await p.reload()
  await expect(monthly).toHaveValue('7.25')
  await expect(daily).toHaveValue('0.35')
  await expect(cards).toHaveValue('7')
  await expect(time).toHaveValue('09:30')
})
test('Source ingestion remains opt-in after saving selected preferences', async ({ page: p }: PageFixture) => {
  await p.goto('/settings')
  const labels = [
    'Extract public website articles',
    'Extract PDF text',
    'Analyse images with AI',
    'Read scanned PDF pages with AI',
    'Notify me when Telegram captures finish processing',
    'Organize manual notes',
    'Classify historical notes',
  ]
  const field = (name: string) => p.getByRole('checkbox', { name, exact: true })
  for (const label of labels) await expect(field(label)).not.toBeChecked()
  for (const label of labels.slice(0, 2)) {
    await field(label).click()
    await expect(field(label)).toBeChecked()
  }
  await saveSettings(p)
  await p.reload()
  for (const label of labels.slice(0, 2)) await expect(field(label)).toBeChecked()
  for (const label of [...labels.slice(2), 'Enable AI', 'Telegram access']) await expect(field(label)).not.toBeChecked()
  await p.setViewportSize({ width: 320, height: 844 })
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
test('Settings saves exclusions and Telegram access only on explicit save', async ({ page: p }: PageFixture) => {
  await p.goto('/settings')
  const excluded = p.getByLabel('Excluded collections')
  const telegram = p.getByRole('checkbox', { name: 'Telegram access' })
  const delivery = p.getByRole('checkbox', { name: 'Daily delivery' })
  await excluded.fill(' Trading, , 研究 ,')
  await telegram.click()
  await expect(p.getByText('Unsaved changes')).toBeVisible()
  await p.reload()
  await expect(excluded).toHaveValue('')
  await expect(telegram).not.toBeChecked()
  await telegram.click()
  await excluded.fill(' Trading, , 研究 ,')
  await saveSettings(p)
  await p.reload()
  await expect(excluded).toHaveValue('Trading, 研究')
  await expect(telegram).toBeChecked()
  await expect(delivery).not.toBeChecked()
})
test('Settings reports unavailable server actions in the local demo', async ({ page: p }: PageFixture) => {
  await p.goto('/settings')
  const notice = p.locator('.notice')
  for (const name of ['Test delivery', 'Issue or rotate mirror token', 'Revoke mirror token']) {
    await p.getByRole('button', { name }).click()
    await expect(notice).toContainText('Connect a local Supabase stack')
    await notice.click()
    await expect(notice).toBeHidden()
  }
})
test('Settings actions stay compact with paired exports and mirror controls', async ({ page: p }: PageFixture) => {
  await p.goto('/settings')
  const settings = p.getByRole('main')
  const signOut = settings.getByRole('button', { name: 'Sign out' })
  await expect(signOut).toBeVisible()
  await expect(settings.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(settings.getByRole('link', { name: 'Today' })).toHaveCount(0)
  const pairs = [
    ['Export Markdown ZIP', 'Export JSON backup'],
    ['Issue or rotate mirror token', 'Revoke mirror token'],
  ]
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: 844 })
    await p.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' })
    await p.mouse.move(0, 0)
    for (const button of await settings.locator('button:not(.suggestions *)').all()) {
      const name = (await button.textContent())?.trim() ?? ''
      const soft = name === 'Refresh' || name === 'Test delivery' || name.endsWith('Sync now')
      const background =
        name === 'Sign out' || (await button.getAttribute('aria-label')) === 'Delete failed job'
          ? 'rgb(136, 41, 27)'
          : 'rgb(19, 88, 82)'
      await expect(button).toHaveCSS('background-color', soft ? 'rgb(230, 241, 235)' : background)
      await expect(button).toHaveCSS('color', soft ? 'rgb(19, 88, 82)' : 'rgb(255, 255, 255)')
      const box = await button.boundingBox()
      const paired = pairs.flat().includes(name)
      await expect(button).toHaveCSS('padding', '8px 16px')
      expect(box!.height).toBeLessThanOrEqual(paired && width <= 390 ? 54 : 38)
      expect(box!.width).toBeLessThan(260)
    }
    const reviewHeading = settings.getByRole('heading', { name: 'Review & Telegram' })
    const size = await reviewHeading.evaluate((el) => getComputedStyle(el).fontSize)
    await expect(settings.getByRole('heading', { name: 'AI usage' })).toHaveCSS('font-size', size)
    const heading = (await reviewHeading.boundingBox())!
    const delivery = (await settings.getByRole('button', { name: 'Test delivery' }).boundingBox())!
    expect(heading.height).toBeLessThan(delivery.height)
    expect(heading.y + heading.height / 2).toBeCloseTo(delivery.y + delivery.height / 2, 0)
    expect(heading.x + heading.width).toBeLessThan(delivery.x)
    expect(delivery.x + delivery.width).toBeLessThanOrEqual(width)
    const section = (await settings.locator('#import').boundingBox())!
    for (const [left, right] of pairs) {
      const row = (await settings.locator('.paired-actions').filter({ hasText: left }).boundingBox())!
      const a = (await settings.getByRole('button', { name: left }).boundingBox())!
      const b = (await settings.getByRole('button', { name: right }).boundingBox())!
      expect(row.width).toBeCloseTo(section.width, 0)
      expect(b.x + b.width).toBeCloseTo(section.x + section.width, 0)
      expect(a.width).toBeCloseTo(b.width, 0)
      expect(a.y).toEqual(b.y)
      expect(a.height).toEqual(b.height)
      expect(a.x + a.width).toBeLessThan(b.x)
      expect(b.x + b.width).toBeLessThanOrEqual(width)
    }
    const refresh = settings.getByRole('button', { name: 'Refresh' })
    await refresh.hover()
    await expect(refresh).toHaveCSS('background-color', 'rgb(219, 234, 225)')
    await signOut.hover()
    await expect(signOut).toHaveCSS('background-color', 'rgb(110, 32, 22)')
  }
})
test('capture, search, manual card and export', async ({ page: p }: PageFixture) => {
  await p.getByLabel('Capture a thought').fill('一分钟成交量 daily bar')
  await p.getByLabel('Send').click()
  await p.getByText('View all').click()
  await p.getByPlaceholder('Search notes').fill('一分钟成交量')
  await p.getByText('Create a card').click()
  await p.getByPlaceholder('Question').fill('What was observed?')
  await p.getByPlaceholder('Expected answer').fill('一分钟成交量')
  await p.getByText('Save card').click()
  await expect(p.getByText('1 review cards')).toBeVisible()
  await p.goto('/settings')
  await expect(p.getByLabel('Excluded collections')).toBeVisible()
  const waiting = p.waitForEvent('download')
  await p.getByText('Export JSON backup').click()
  const file = await waiting
  expect(file.suggestedFilename()).toBe('Mneme.json')
})
test('Learned cards leave review after confirmation and can be resumed from the note', async ({
  page: p,
}: PageFixture) => {
  await p.setViewportSize({ width: 320, height: 844 })
  await p.getByText('Start review').click()
  await p.getByText('Show answer').click()
  const question = await p.locator('.question h2').innerText()
  const source = await p.locator('.question a').first().getAttribute('href')
  const mark = p.getByRole('button', { name: 'Mark as learned' })
  const dialog = p.getByRole('dialog', { name: 'Mark as learned?' })
  await mark.click()
  await dialog.getByText('Cancel').click()
  await expect(p.getByText('Card 1 of 5')).toBeVisible()
  await mark.click()
  const confirm = dialog.getByRole('button', { name: 'Mark as learned' })
  await expect(confirm).toHaveCSS('justify-content', 'center')
  expect((await confirm.boundingBox())!.width).toBe((await dialog.locator('p').boundingBox())!.width)
  await confirm.click()
  await expect(p.getByText('Card 2 of 5')).toBeVisible()
  for (let i = 0; i < 4; i++) await p.getByText('Skip for now').click()
  await expect(p.getByText('Marked 1 card as learned.')).toBeVisible()
  await p.getByText('Extra practice').click()
  await expect(p.getByText('Card 1 of 4')).toBeVisible()
  await p.goto(source!)
  await p.getByRole('link', { name: /review cards/ }).click()
  await p.getByText('Learned · ' + question).click()
  await p.getByRole('button', { name: 'Resume', exact: true }).click()
  await p.getByRole('link', { name: /review cards/ }).click()
  await expect(p.getByRole('button', { name: question, exact: true })).toBeVisible()
})
test('Review options center actions and completion summarizes ratings before extra practice', async ({
  page: p,
}: PageFixture) => {
  await p.getByText('Start review').click()
  await p.getByRole('button', { name: 'Options' }).click()
  const options = p.getByRole('dialog', { name: 'Review options' })
  for (const action of [
    options.getByRole('link', { name: 'Settings' }),
    options.getByRole('button', { name: 'Suspend card' }),
  ]) {
    await expect(action).toHaveCSS('justify-content', 'center')
    await expect(action).toHaveCSS('text-align', 'center')
  }
  const close = options.getByRole('button', { name: 'Close' })
  await expect(close).toHaveCSS('justify-content', 'center')
  await close.click()
  await p.getByText('Show answer').click()
  await expect(p.locator('.grades button span')).toHaveText(['1 min', '1 day', '2 days', '4 days'])
  await p.getByRole('button', { name: /^Good/ }).click()
  for (let i = 0; i < 4; i++) await p.getByText('Skip for now').click()
  const complete = p.getByRole('region', { name: 'Review complete' })
  await expect(complete).toContainText('You reviewed 1 of 5 cards.')
  for (const width of [1280, 390, 320]) {
    await p.setViewportSize({ width, height: 800 })
    await p.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' })
    await expect(complete.getByRole('link', { name: 'Back to Today' })).toBeInViewport()
    await expect(complete.getByRole('button', { name: 'Extra practice' })).toBeInViewport()
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await complete.getByRole('button', { name: 'Extra practice' }).click()
  await expect(p.getByText('Show answer')).toBeVisible()
})

test('completed review returns to Today with a shortcut to Library', async ({ page: p }: PageFixture) => {
  await p.getByText('Start review').click()
  await p.getByText('Show answer').click()
  await p.locator('.question a').first().click()
  await p.getByText('Back', { exact: true }).click()
  await expect(p.locator('.question a').first()).toBeVisible()
  for (let i = 0; i < 5; i++) await p.getByText('Skip for now').click()
  await expect(p.getByRole('heading', { name: 'Review complete' })).toBeVisible()
  await p.getByText('Back to Today').click()
  await p.getByRole('link', { name: 'Browse library' }).click()
  await expect(p).toHaveURL(/\/library$/)
})
test('Rediscover bookmarks, keyboard and responsive dark theme', async ({ page: p }: PageFixture) => {
  const bookmark = p.locator('.rediscover').getByLabel('Bookmark')
  await bookmark.click()
  await expect(bookmark).toHaveAttribute('aria-pressed', 'true')
  await p.getByLabel('Shuffle').click()
  await p.goto('/')
  await p.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await expect(p.getByText('5 cards ready')).toBeVisible()
  await p.keyboard.press('Tab')
  expect(await p.evaluate(() => !!document.querySelector(':focus-visible'))).toBeTruthy()
  for (const width of [320, 800]) {
    await p.setViewportSize({ width, height: 844 })
    await p.addStyleTag({ content: 'html{font-size:20px}' })
    await p.getByLabel('Capture a thought').fill('成交量 include_off_market_trades'.repeat(8))
    await p.getByLabel('Send').click()
    expect(await p.evaluate(() => document.body.scrollWidth <= innerWidth)).toBeTruthy()
    await p.screenshot({ path: 'screens/Dark' + width + '.png' })
  }
  await expect(p.getByText('5 cards ready')).toBeVisible()
})
test('hover highlights are padded and rounded without moving content', async ({ page: p }: PageFixture) => {
  await p.setViewportSize({ width: 1440, height: 960 })
  const brand = p.locator('aside .brand')
  await brand.hover()
  await expect(brand).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  for (const selector of ['.folders a', '.recent a', '.columns header a', '.recent button']) {
    const target = p.locator(selector).first()
    const before = await target.boundingBox()
    await target.hover()
    await expect(target).toHaveCSS('background-color', 'rgb(230, 241, 235)')
    expect(await target.boundingBox()).toEqual(before)
    const [radius, left, right] = await target.evaluate((el: HTMLElement | SVGElement) => {
      const css = getComputedStyle(el)
      return [css.borderTopLeftRadius, css.paddingLeft, css.paddingRight].map(parseFloat)
    })
    expect(radius).toBeGreaterThan(0)
    expect(radius).toBeLessThan(before!.height / 2)
    expect(Math.min(left, right)).toBeGreaterThan(0)
  }
})
test('Collection picker filters, accepts new names and supports keyboard selection', async ({ page: p }: PageFixture) => {
  await p.goto('/library/new')
  const field = p.getByRole('combobox', { name: 'Collection', exact: true })
  const list = p.getByRole('listbox', { name: 'Collections' })
  const options = list.getByRole('option')
  await p.getByLabel('Title').fill('New collection test')
  await p.getByLabel('Markdown').fill('A test note')
  await field.click()
  await expect(options).toHaveText(['Engineering', 'Ideas', 'Inbox', 'Personal', 'Trading'])
  await expect(list.getByRole('option', { selected: true })).toHaveText('Inbox')
  await expect(list).toHaveCSS('width', await field.evaluate((el: HTMLElement | SVGElement) => getComputedStyle(el).width))
  await p.keyboard.type('eEr')
  await expect(options.first()).toHaveText('Engineering')
  await expect(list.getByText('Trading')).toHaveCount(0)
  await field.press('ArrowDown')
  await expect(options.first()).toHaveCSS('background-color', 'rgb(230, 241, 235)')
  await field.press('Enter')
  await expect(field).toHaveValue('Engineering')
  await expect(list).toBeHidden()
  await field.fill('Temporary')
  await field.press('Escape')
  await expect(field).toHaveValue('Engineering')
  await p.getByRole('button', { name: 'Show collections' }).click()
  await list.getByText('Ideas').click()
  await expect(field).toHaveValue('Ideas')
  await field.fill('阅读笔记')
  await list.getByText('Create “阅读笔记”').click()
  await expect(list).toBeHidden()
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  await p.getByLabel('Edit', { exact: true }).click()
  await expect(field).toHaveValue('阅读笔记')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.emulateMedia({ colorScheme: 'dark' })
  await field.click()
  await expect(list).toBeInViewport({ ratio: 1 })
  await expect(list).toHaveCSS('background-color', 'rgb(27, 50, 49)')
  await field.press('Tab')
  await expect(list).toBeHidden()
  await expect(p.getByRole('combobox', { name: 'Type', exact: true })).toBeFocused()
})
test('Library groups selectable collections under a small muted heading', async ({ page: p }: PageFixture) => {
  await p.goto('/library')
  const filter = p.getByLabel('Filter')
  await expect(filter.locator('optgroup')).toHaveCount(2)
  await expect(filter.locator('optgroup').first()).toHaveAttribute('label', 'Collections')
  await expect(filter.locator('optgroup').last()).toHaveAttribute('label', 'Note types')
  const group = filter.locator('optgroup[label="Collections"]')
  const option = group.locator('option[value="folder:Engineering"]')
  await expect(group).toHaveCSS('color', 'rgb(88, 109, 107)')
  await expect(group).toHaveCSS('font-size', '12.48px')
  await expect(option).toHaveCSS('font-size', '16px')
  await expect(option).toHaveCSS('color', 'rgb(25, 47, 49)')
  if (await p.evaluate(() => CSS.supports('appearance: base-select'))) {
    await filter.click()
    await option.click()
    await expect(filter).toHaveValue('folder:Engineering')
    await filter.click()
    await p.keyboard.press('ArrowDown')
    await p.keyboard.press('Enter')
    await expect(filter).toHaveValue('folder:Ideas')
    await filter.selectOption('folder:Trading')
  } else {
    await filter.selectOption('folder:Trading')
  }
  await expect(p.locator('.list strong')).toHaveCount(6)
  await filter.selectOption('Archived')
  await expect(filter).toHaveValue('Archived')
})
test('Library note type badges follow edits and filtering', async ({ page: p }: PageFixture) => {
  await p.setViewportSize({ width: 1280, height: 800 })
  await p.goto('/library')
  const row = p.locator('.list .note-info').first()
  const tag = row.locator('.marker + .note-type')
  await expect(tag).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(tag.locator('svg')).toHaveClass(/lucide-book-open/)
  await expect(p.locator('.list .marker .lucide-folder')).toHaveCount(15)
  for (const width of [1280, 390, 320]) {
    await p.setViewportSize({ width, height: 800 })
    const collection = (await row.locator('.marker').boundingBox())!
    const type = (await tag.boundingBox())!
    const date = (await row.locator('time').boundingBox())!
    expect(collection.x + collection.width).toBeLessThan(type.x)
    expect(type.x + type.width).toBeLessThan(date.x)
    expect(Math.abs(type.y + type.height / 2 - collection.y - collection.height / 2)).toBeLessThan(1)
    expect(await row.evaluate((el: HTMLElement | SVGElement) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await p.setViewportSize({ width: 1280, height: 800 })
  const badge = p.locator('.reader article .note-type')
  await expect(badge).toHaveCount(0)
  await expect(tag).toHaveText('Knowledge')
  const color = await tag.evaluate((el: HTMLElement | SVGElement) => getComputedStyle(el).color)
  await p.getByLabel('Edit', { exact: true }).click()
  await p.getByRole('combobox', { name: 'Type', exact: true }).selectOption('Decision')
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(tag).toHaveText('Decision')
  await expect(tag).not.toHaveCSS('color', color)
  await p.getByLabel('Filter').selectOption('Decision')
  await expect(p.locator('.list .note-type')).toHaveText(['Decision'])
  await expect(tag.locator('svg')).toHaveClass(/lucide-circle-check/)
  await expect(tag.locator('svg')).toHaveCSS('width', '16px')
  const decisionColor = await tag.evaluate((el: HTMLElement | SVGElement) => getComputedStyle(el).color)
  const noteTitle = await p.locator('.list strong').innerText()
  await p.locator('.list strong').click()
  await p.setViewportSize({ width: 390, height: 844 })
  await expect(p.locator('.reader article > h1:first-child')).toBeVisible()
  await expect(badge).toHaveCount(0)
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await p.goto('/')
  const recent = p.locator('.recent').filter({ hasText: noteTitle }).locator('.note-type')
  await expect(recent).toHaveText('Decision')
  await expect(recent).toHaveCSS('color', decisionColor)
  await expect(recent.locator('svg')).toHaveClass(/lucide-circle-check/)
})
test('select menus keep the editor styling and native controls', async ({ page: p }: PageFixture) => {
  await p.goto('/library/new')
  const supportsPicker = await p.evaluate(() => CSS.supports('appearance: base-select'))
  if (supportsPicker) {
    for (const label of ['Type', 'Review policy', 'Filter']) {
      // On phones the editor replaces the list containing the filter.
      if (label === 'Filter') await p.goto('/library')
      const select = p.getByRole('combobox', { name: label, exact: true })
      await select.click()
      await expect(select).toHaveCSS('appearance', 'base-select')
      const menu = await select.evaluate((el: HTMLElement | SVGElement) => {
        const style = getComputedStyle(el, '::picker(select)')
        return [el.matches(':open'), style.borderRadius, style.backgroundColor]
      })
      expect(menu).toEqual([true, '12px', 'rgb(255, 255, 255)'])
      await p.keyboard.press('Escape')
    }
  }
})
test('File fields display a placeholder and selected filenames', async ({ page: p }: PageFixture) => {
  await p.setViewportSize({ width: 440, height: 956 })
  await p.goto('/library/new')
  for (const label of ['Add attachment', 'Preview vault ZIP', 'Restore JSON', 'Companion ZIP']) {
    if (label === 'Preview vault ZIP') await p.goto('/settings')
    const input = p.getByLabel(label, { exact: true })
    const display = p.locator('.file-field').filter({ has: input }).locator('span')
    await expect(display).toBeVisible()
    await expect(display).toHaveText('No file chosen')
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), input.click()])
    if (label === 'Add attachment') {
      await chooser.setFiles('public/192.png')
      await expect(input).toHaveValue(/192\.png$/)
      await expect(display).toHaveText('192.png')
      await input.setInputFiles(['public/192.png', 'public/192.png'])
      await expect(display).toHaveText('2 files selected')
    } else {
      const name = label === 'Restore JSON' ? 'backup.json' : 'notes.zip'
      await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(0) })
      await expect(display).toHaveText(name)
    }
    await input.setInputFiles([])
    await expect(display).toHaveText('No file chosen')
  }
})
test('rounded checkboxes work with the keyboard and label in both themes', async ({ page: p }: PageFixture) => {
  await p.goto('/library/new')
  const checkbox = p.getByRole('checkbox', { name: 'Allow AI and resurfacing' })
  for (const colorScheme of ['light', 'dark'] as const) {
    await p.emulateMedia({ colorScheme })
    await expect(checkbox).toHaveCSS('border-radius', '6px')
    await expect(checkbox).toBeChecked()
    await checkbox.press('Space')
    await expect(checkbox).not.toBeChecked()
    await p.getByText('Allow AI and resurfacing').click()
    await expect(checkbox).toBeChecked()
  }
})
test('a new note requires both fields and closing discards the draft on mobile', async ({ page: p }: PageFixture) => {
  await p.setViewportSize({ width: 390, height: 844 })
  await p.goto('/library?folder=Trading')
  const newNote = p.getByRole('button', { name: 'New note' })
  await newNote.click()
  const title = p.getByLabel('Title')
  const body = p.getByLabel('Markdown')
  const save = p.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeDisabled()
  await expect(p.getByLabel('Collection', { exact: true })).toHaveValue('Trading')
  await title.fill('Unsaved idea')
  await expect(save).toBeDisabled()
  await body.fill(' \n　')
  await expect(save).toBeDisabled()
  await title.fill('   ')
  await expect(title).toHaveAttribute('placeholder', /title/)
  await expect(body).toHaveAttribute('placeholder', /Markdown/)
  await body.fill('Some text')
  await expect(save).toBeDisabled()
  await title.press('Enter')
  await expect(p).toHaveURL(/\/library\/new/)
  await title.fill('Unsaved idea')
  await expect(save).toBeEnabled()
  await expect(save).toHaveCSS('background-color', 'rgb(19, 88, 82)')
  for (const width of [1440, 390]) {
    await p.setViewportSize({ width, height: 844 })
    await save.scrollIntoViewIfNeeded()
    const box = await title.boundingBox()
    await expect(save).toBeInViewport()
    await save.hover()
    expect(await save.boundingBox()).toMatchObject({ x: box!.x, width: box!.width })
  }
  const fields = p.locator(
    '.note-editor label > :is(input:not([type=checkbox]), .select-field, .file-field, textarea), .note-editor .collection-picker',
  )
  await expect(fields).toHaveCount(8)
  for (const field of await fields.all()) await expect(field).toHaveCSS('margin-top', '2px')
  for (const field of await p.locator('.note-editor .select-field').all()) {
    const select = field.locator('select')
    const icon = field.locator('svg')
    await expect(select).toHaveCSS('padding-right', '40px')
    await expect(icon).toHaveCSS('right', '12px')
    await expect(icon).toHaveCSS('pointer-events', 'none')
  }
  const type = p.getByRole('combobox', { name: 'Type', exact: true })
  await type.selectOption('Open question')
  await p.getByLabel('Tags', { exact: true }).fill(' research, , 交易, ')
  await p.getByLabel('Aliases', { exact: true }).fill(' 草稿,  draft ,')
  await p.reload()
  await expect(type).toHaveValue('Open question')
  await expect(p.getByLabel('Tags', { exact: true })).toHaveValue('research, 交易')
  await expect(p.getByLabel('Aliases', { exact: true })).toHaveValue('草稿, draft')
  await expect(title).toHaveValue('Unsaved idea')
  await expect(body).toHaveValue('Some text')
  await p.getByLabel('Add attachment').setInputFiles('public/192.png')
  await p.getByRole('button', { name: 'Close' }).click()
  await expect(p).toHaveURL(/\/library\?folder=Trading$/)
  await p.reload()
  await expect(newNote).toBeVisible()
  await expect(p.getByText('Unsaved idea')).toHaveCount(0)
  await newNote.click()
  await expect(title).toHaveValue('')
  await expect(body).toHaveValue('')
})
test('explicit save, discard edits, review card from two sources and history restore', async ({ page: p }: PageFixture) => {
  await p.getByText('New note', { exact: true }).first().click()
  await p.getByLabel('Title').fill('Discard from Today')
  await p.getByLabel('Markdown').fill('Should never reach the library')
  await p.getByRole('button', { name: 'Close' }).click()
  await expect(p).toHaveURL('/')
  await p.getByText('New note', { exact: true }).first().click()
  await expect(p.getByLabel('Title')).toHaveValue('')
  await p.getByLabel('Title').fill('New bilingual note')
  await p.getByLabel('Markdown').fill('观察到成交量不同')
  const save = p.getByRole('button', { name: 'Save', exact: true })
  await save.click()
  await expect(p.locator('.list').getByText('New bilingual note')).toHaveCount(1)
  await p.getByLabel('Edit', { exact: true }).click()
  await expect(p.getByLabel('Collection', { exact: true })).toHaveValue('Inbox')
  await p.getByLabel('Markdown').fill('Discard this edit')
  await p.waitForTimeout(650)
  await p.getByRole('button', { name: 'Close' }).click()
  await expect(p.locator('.prose')).toHaveText('观察到成交量不同')
  await p.reload()
  await expect(p.locator('.prose')).toHaveText('观察到成交量不同')
  await p.getByText('Create a card').click()
  await p.getByLabel('Add source').selectOption({ index: 1 })
  await p.getByPlaceholder('Question').fill('Boundary test?')
  await p.getByPlaceholder('Expected answer').fill('Check time zones')
  await p.getByText('Save card').click()
  await expect(p.getByText('1 review cards')).toBeVisible()
  await p.getByLabel('Edit', { exact: true }).click()
  await expect(p.getByLabel('Markdown')).toHaveValue('观察到成交量不同')
  await p.getByLabel('Markdown').fill('后来验证的更新')
  await save.click()
  await expect(p.locator('.list').getByText('New bilingual note')).toHaveCount(1)
  await p.getByLabel('More', { exact: true }).click()
  await p.getByText('Version history').click()
  await p.getByText('Restore v1').click()
  await expect(p.getByText('观察到成交量不同', { exact: true }).last()).toBeVisible()
})
test('Obsidian preview, duplicate import, image and aliases', async ({ page: p }: PageFixture) => {
  const { zipSync, strToU8 } = await import('fflate')
  const { readFileSync } = await import('node:fs')
  const zip = {
    name: 'vault.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(
      zipSync({
        '交易/新笔记.md': strToU8('---\naliases: [测试别名]\n---\n#private [[Other note]] ![[picture.png]]'),
        'Other note.md': strToU8('Original source note.'),
        'picture.png': readFileSync('public/192.png'),
        '.obsidian/test.md': new Uint8Array(),
        'skip.md': strToU8('#no-sync'),
      }),
    ),
  }
  await p.goto('/settings')
  await p.getByLabel('Preview vault ZIP').setInputFiles(zip)
  await expect(p.getByText('2 notes · 2 excluded')).toBeVisible()
  await p.getByText('Import selected').click()
  await expect(p.getByText('Done', { exact: true })).toBeVisible()
  await p.reload()
  await p.getByLabel('Preview vault ZIP').setInputFiles(zip)
  await expect(p.getByText(/unchanged/)).toHaveCount(2)
  const pair = []
  for (const button of ['Export Markdown ZIP', 'Export JSON backup']) {
    const wait = p.waitForEvent('download')
    await p.getByText(button).click()
    pair.push(await (await wait).path())
  }
  await p.getByLabel('Restore JSON').setInputFiles(pair[1])
  await p.getByLabel('Companion ZIP').setInputFiles(pair[0])
  p.once('dialog', (d: Dialog) => d.accept())
  await p.getByText('Restore backup').click()
  await expect(p.getByText('Done', { exact: true })).toBeVisible()
  await p.goto('/library')
  await p.getByPlaceholder('Search notes').fill('测试别名')
  await expect(p.locator('.list strong')).toHaveCount(1)
  if (p.viewportSize()!.width <= 800) await p.locator('.list strong').click()
  await expect(p.locator('.prose img')).toBeVisible()
  await expect(p.locator('.prose').getByText('Other note')).toBeVisible()
  // The list and reader share the screen only at desktop widths.
  await p.setViewportSize({ width: 1280, height: 900 })
  const imageUrl = await p.locator('.prose img').getAttribute('src')
  await p.getByLabel('Search notes').fill('测试别')
  await p.getByLabel('Reverse order').click()
  await expect(p.locator('.prose img')).toHaveAttribute('src', imageUrl!)
})

test('Demo source preservation compares units and simulates both decisions locally', async ({
  page: p,
}: PageFixture) => {
  const requests: string[] = []
  p.on('request', (request) => {
    if (request.url().includes('/api/mneme')) requests.push(request.url())
  })
  await p.goto('/settings')
  const language = p.getByLabel('Question language')
  await expect(language).toHaveAttribute('placeholder', /English/)
  await expect(p.getByLabel('Excluded collections')).toHaveAttribute('placeholder', /Personal/)
  await language.fill('中文')
  const heading = 'Organization drafts awaiting review'
  const panel = p.getByRole('region', { name: heading })
  await expect(panel.locator('header').getByRole('heading', { name: heading })).toBeVisible()
  await expect(p.getByRole('heading', { name: heading })).toHaveCount(1)
  await expect(p.getByRole('heading', { name: 'Review organization' })).toHaveCount(0)
  await expect(p).toHaveURL(/\/settings$/)
  await expect(panel).toContainText('A number or unit may have changed.')
  await expect(panel).toContainText('1 of 2')
  const shown = panel.locator('blockquote').first()
  await expect(shown).toContainText('60 minutes')
  await panel.getByText('Compare with original capture').click()
  await expect(panel.locator('details blockquote')).toBeVisible()
  await expect(panel.locator('details blockquote')).toContainText('60 seconds')
  const next = panel.getByRole('button', { name: 'Next version' })
  await next.click()
  await expect(shown).toContainText('60 seconds')
  await expect(panel.locator('details blockquote')).toBeHidden()
  await next.press('ArrowLeft')
  await expect(shown).toContainText('60 minutes')
  await panel.getByRole('button', { name: 'Approve organization' }).click()
  await expect(p.locator('.organization-review')).toContainText('60 minutes')
  await p.getByText('Reset comparison').click()
  await p.setViewportSize({ width: 320, height: 800 })
  await panel.dispatchEvent('touchstart', { touches: [{ identifier: 0, clientX: 180, clientY: 250 }] })
  await panel.dispatchEvent('touchend', {
    changedTouches: [{ identifier: 0, clientX: 60, clientY: 255 }],
  })
  await expect(shown).toContainText('60 seconds')
  await panel.getByText('Compare with AI organization').click()
  await expect(panel.locator('details blockquote')).toContainText('60 minutes')
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const retry = panel.getByRole('button', { name: 'Disapprove and retry' })
  await expect(retry).toHaveCSS('background-color', 'rgb(136, 41, 27)')
  await expect(retry).toHaveCSS('color', 'rgb(255, 255, 255)')
  await retry.click()
  await expect(p.locator('.organization-review')).toContainText('60 seconds')
  await expect(p.getByText('Reset comparison')).toBeVisible()
  await expect(language).toHaveValue('中文')
  await expect(p).toHaveURL(/\/settings$/)
  await p.goto('/demo/organization')
  await expect(p).toHaveURL(/\/settings#organization$/)
  await expect(panel).toBeInViewport()
  await expect(shown).toContainText('60 minutes')
  expect(requests).toEqual([])
})

test('Demo AI usage separates jobs from filterable activity on mobile', async ({ page: p }: PageFixture) => {
  await p.goto('/settings')
  const usage = p.getByRole('region', { name: 'AI usage' })
  await expect(p.locator('.settings > h1 + button')).toContainText('Sync now')
  await expect(p.locator('.settings > h1 + button + .usage')).toBeVisible()
  await expect(usage).toContainText('Sample data')
  await expect(usage.locator('.usage-budget').last()).toHaveCSS('border-bottom-width', '1px')
  await usage.locator('.usage-budget + details').getByText('Unresolved reservations (1)').click()
  const holds = usage.locator('details').filter({ hasText: 'Unresolved reservations' })
  await expect(holds).toContainText('sample-organization-0')
  await expect(holds).toContainText('$0.012 reserved')
  await expect(holds).not.toContainText('Scanned PDF reading')
  await holds.getByRole('button', { name: 'Resolve reservation' }).click()
  await holds.getByLabel('Verified provider outcome').selectOption('unbilled')
  await holds.getByRole('button', { name: 'Confirm resolution' }).click()
  await expect(holds).toHaveCount(0)
  await expect(usage.locator('.usage-budget').last()).toHaveCSS('border-bottom-width', '0px')
  await expect(usage).toContainText('$0.02 reserved')
  const refreshed = usage.locator('header time')
  await expect(refreshed).toHaveText('Last refreshed 10:24:00')
  await expect(usage).toContainText('Indexed 7 of 12 passages')
  await expect(usage).toContainText('Attempt 1 of 3 · Last update at 32s')
  await expect(usage).toContainText('Telegram review delivery')
  await expect(usage.getByText('Failed', { exact: true })).toBeVisible()
  await expect(usage).toContainText('Telegram sendMessage 400 · Bad Request: chat not found')
  const retry = usage.getByRole('button', { name: 'Retry job' })
  await retry.click()
  await expect(retry).toBeDisabled()
  const delivery = usage.getByRole('listitem').filter({ hasText: 'Telegram review delivery' })
  await expect(delivery).toContainText('Queued')
  await expect(retry).toHaveCount(0)
  await p.clock.setFixedTime(new Date('2026-12-28T02:25:12Z'))
  await usage.getByRole('button', { name: 'Refresh' }).click()
  await expect(retry).toBeEnabled()
  await expect(refreshed).toHaveText('Last refreshed 10:25:12')
  const remove = usage.getByRole('button', { name: 'Delete failed job' })
  await expect(remove).toHaveCount(1)
  await expect(remove.locator('svg')).toBeVisible()
  p.once('dialog', (dialog: Dialog) => dialog.dismiss())
  await remove.click()
  await expect(delivery).toBeVisible()
  p.once('dialog', (dialog: Dialog) => dialog.accept())
  await remove.click()
  await expect(delivery).toHaveCount(0)
  await expect(usage.getByText('Running')).toBeVisible()
  await expect(usage.getByText('Process next job')).toHaveCount(0)
  const budget = usage.locator('.usage-budget')
  await expect(budget).toHaveCount(2)
  await expect(budget.first()).toContainText('Today (USD)')
  await expect(budget.last()).toContainText('This month (USD)')
  await expect(usage).not.toContainText('Estimates in USD at configured rates')
  await expect(budget.first()).toHaveCSS('border-bottom-width', '1px')
  await expect(budget.last()).toHaveCSS('border-bottom-width', '1px')
  const before = await budget.allTextContents()
  const costs = usage.getByText('Cost by feature and model', { exact: true })
  const table = usage.getByRole('table', { name: 'Cost by feature and model' })
  await expect(usage.locator('.usage-costs')).toBeHidden()
  await costs.click()
  await expect(table).toBeVisible()
  await expect(table).not.toContainText('Scanned PDF reading')
  await expect(table).not.toContainText('Generate cards')
  const feature = usage.getByLabel('Feature', { exact: true })
  await feature.selectOption('ocr')
  await expect(costs).toHaveCount(0)
  await expect(usage.locator('.usage-stats dt')).toHaveText([
    'Estimated cost',
    'Input tokens',
    'Cached input',
    'Output tokens',
    'Embedding tokens',
  ])
  await feature.selectOption('ask')
  await costs.click()
  await expect(usage.locator('.usage-costs')).toHaveCSS('border-radius', '12px')
  await expect(usage.locator('.usage-costs')).toHaveCSS('overflow', 'hidden')
  await expect(table.getByRole('columnheader')).toHaveText(['Feature', 'Model', 'Cost (USD)'])
  await expect(table.locator('thead')).toHaveCSS('background-color', 'rgb(19, 88, 82)')
  await expect(table.getByRole('row', { name: /Ask Mneme Example Pro/ })).toBeVisible()
  await usage.getByLabel('Model', { exact: true }).selectOption('Example Mini')
  await expect(usage).toContainText('No AI requests match')
  expect(await budget.allTextContents()).toEqual(before)
  await usage.getByLabel('Feature', { exact: true }).selectOption('')
  await usage.getByText('Daily trend').click()
  await expect(usage.locator('progress')).toHaveCount(28)
  await usage.getByText('Models and prices').click()
  for (const width of [440, 390, 320]) {
    await p.setViewportSize({ width, height: 850 })
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})

test('Library sorts by last edit and shows the original date alongside the update', async ({ page: p }: PageFixture) => {
  await p.setViewportSize({ width: 1280, height: 800 })
  await p.goto('/library')
  const rows = p.locator('.list > div > a')
  const oldest = rows.last()
  const title = await oldest.locator('strong').innerText()
  await oldest.click()
  await expect(p.locator('.reader h1')).toHaveText(title)
  const dates = p.locator('.metadata time')
  await expect(dates).toHaveCount(1)
  const created = await dates.first().getAttribute('datetime')
  await p.clock.setFixedTime(new Date('2026-12-28T03:25:00Z'))
  await p.getByLabel('Edit', { exact: true }).click()
  await p.getByLabel('Markdown').fill('Updated observation')
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(rows.first().locator('strong')).toHaveText(title)
  await expect(rows.first().locator('time')).toHaveText(/11:25/)
  await expect(dates).toHaveText([/^Created /, /^Updated /])
  await expect(dates.first()).toHaveAttribute('datetime', created!)
  await expect(dates.last()).toHaveAttribute('datetime', '2026-12-28T03:25:00.000Z')
  await p.getByLabel('Reverse order').click()
  await expect(rows.last().locator('strong')).toHaveText(title)
  await p.setViewportSize({ width: 320, height: 800 })
  await expect(dates.last()).toBeVisible()
  expect(await p.locator('.metadata').evaluate((el: HTMLElement | SVGElement) => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('Wiki index links active articles across collections and follows edits', async ({ page: p }: PageFixture) => {
  for (const [title, folder] of [
    ['Zebra', 'Wiki'],
    ['Alpha', 'Wiki'],
    ['交易', 'Wiki/Notes'],
  ]) {
    await p.goto('/library/new?folder=' + encodeURIComponent(folder))
    await p.getByLabel('Title', { exact: true }).fill(title)
    await p.getByLabel('Markdown').fill('Synthetic article')
    await p.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(p.locator('.reader h1')).toHaveText(title)
  }
  await p.goto('/library?folder=Wiki')
  const index = p.getByRole('button', { name: 'Wiki index' })
  const links = p.getByRole('dialog').getByRole('link')
  await index.click()
  await expect(links).toHaveText(['Alpha', 'Zebra', '交易'])
  await links.last().click()
  await expect(p.locator('.reader h1')).toHaveText('交易')
  await p.getByLabel('Edit', { exact: true }).click()
  await p.getByLabel('Title', { exact: true }).fill('交易规则')
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(p.locator('.reader h1')).toHaveText('交易规则')
  await p.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').click()
  await index.click()
  await expect(links.last()).toHaveText('交易规则')
})

test('Wiki source links survive a rename and same-day edits display both times', async ({ page: p }: PageFixture) => {
  await p.goto('/library/new')
  const save = p.getByRole('button', { name: 'Save', exact: true })
  await p.getByLabel('Title', { exact: true }).fill('Original source')
  await p.getByLabel('Markdown').fill('Source observation')
  await save.click()
  await expect(p.locator('.reader h1')).toHaveText('Original source')
  const id = new URL(p.url()).pathname.split('/').pop()
  await p.clock.setFixedTime(new Date('2026-12-28T03:25:00Z'))
  await p.getByLabel('Edit', { exact: true }).click()
  await p.getByLabel('Title', { exact: true }).fill('Renamed source')
  await save.click()
  await expect(p.locator('.metadata time')).toHaveText([/Created .*10:24/, /Updated .*11:25/])
  await p.goto('/library/new?folder=Wiki')
  await p.getByLabel('Title', { exact: true }).fill('Topic')
  await p.getByLabel('Markdown').fill('Evidence\n\nSource: [[mneme:' + id + '|Original source]]')
  await save.click()
  await p.locator('.prose').getByRole('link', { name: 'Original source' }).click()
  await expect(p.locator('.reader h1')).toHaveText('Renamed source')
})

test('Link cleanup previews changes, keeps uncertain paths optional and preserves history', async ({ page: p }: PageFixture) => {
  await p.goto('/library/new')
  const original = 'See [[Missing|example]].\n来源：travel/sources/synthetic-trip\nSource: [[Gone]]'
  await p.getByLabel('Title', { exact: true }).fill('Cleanup test')
  await p.getByLabel('Markdown').fill(original)
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(p.locator('.reader h1')).toHaveText('Cleanup test')
  const url = p.url()
  await p.goto('/settings')
  const scan = p.getByRole('button', { name: 'Clean up broken links' })
  const modal = p.getByRole('dialog')
  await scan.click()
  const choices = modal.getByRole('checkbox')
  await expect(choices).toHaveCount(3)
  await expect(choices.nth(1)).not.toBeChecked()
  await expect(choices.first()).toBeChecked()
  await expect(modal).toContainText('Check source path')
  await modal.getByRole('button', { name: 'Cancel' }).click()
  await scan.click()
  await expect(choices).toHaveCount(3)
  await choices.nth(1).check()
  await modal.getByRole('button', { name: 'Apply selected (3)' }).click()
  await expect(modal).toBeHidden()
  await scan.click()
  await expect(modal).toContainText('No broken links found')
  await modal.getByRole('button', { name: 'Close' }).click()
  await p.goto(url)
  await expect(p.locator('.prose')).toHaveText('See example.')
  await p.getByLabel('More', { exact: true }).click()
  await modal.getByText('Version history').click()
  await expect(modal).toContainText('travel/sources/synthetic-trip')
})

test('Organize with AI follows Edit note in the note menu', async ({ page: p }: PageFixture) => {
  await p.goto('/settings')
  const ai = p.getByLabel('Enable AI', { exact: true })
  await ai.click()
  await expect(ai).toBeChecked()
  const organize = p.getByLabel('Organize new captures', { exact: true })
  await organize.click()
  await expect(organize).toBeChecked()
  await saveSettings(p)
  await p.getByRole('link', { name: 'Library', exact: true }).filter({ visible: true }).click()
  await p.locator('.list strong').first().click()
  await p.getByLabel('More', { exact: true }).click()
  const button = p.getByRole('dialog').locator('a + button').first()
  await expect(button).toHaveText('Organize with AI')
  await expect(button).toBeDisabled()
  await expect(button).toHaveAccessibleDescription(/local demo/)
  await expect(p.getByRole('dialog').locator('a').first()).toHaveText('Edit note')
})
test.describe('Mobile pull to refresh', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })
  test('refreshes on release at the top and protects edits', async ({ page }: PageFixture) => {
    const client = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y = 0, x = 160) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    const indicator = page.locator('.pull-refresh')
    await touch('touchStart', 98)
    await touch('touchMove', 150)
    await expect(indicator).toHaveText('Pull to refresh')
    await touch('touchEnd')
    await expect(indicator).toBeHidden()
    await touch('touchStart', 98)
    await touch('touchMove', 216)
    await expect(indicator).toHaveText('Release to refresh')
    await Promise.all([page.waitForEvent('load'), touch('touchEnd')])
    await expect(page.getByText('5 cards ready')).toBeVisible()
    await page.goto('/library')
    const rows = page.locator('.list > div')
    await rows.evaluate((el: HTMLElement) => (el.scrollTop = 260))
    await touch('touchStart', 306)
    await touch('touchMove', 430)
    await expect(indicator).toBeHidden()
    await touch('touchEnd')
    await page.goto('/ask')
    const input = page.getByLabel('Ask about your notes')
    await input.fill('Keep this question')
    await touch('touchStart', 32)
    await touch('touchMove', 180)
    await expect(indicator).toHaveText('Release to refresh')
    page.once('dialog', (dialog: Dialog) => dialog.dismiss())
    await touch('touchEnd')
    await expect(indicator).toBeHidden()
    await expect(input).toHaveValue('Keep this question')
  })
})
