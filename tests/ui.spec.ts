import { test, expect } from '@playwright/test'
test.beforeEach(async ({ page }) => {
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
test('screens', async ({ page: p }) => {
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
test('capture, search, manual card and export', async ({ page: p }) => {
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
  const waiting = p.waitForEvent('download')
  await p.getByText('Export JSON backup').click()
  const file = await waiting
  expect(file.suggestedFilename()).toBe('Mneme.json')
})
test('feed, source return, keyboard, responsive dark theme', async ({ page: p }) => {
  await p.getByLabel('Shuffle').click()
  await p.goto('/feed')
  await p.keyboard.press('ArrowDown')
  const text = await p.locator('.question h2').innerText()
  await p.getByLabel('Bookmark').click()
  await p.getByText('Open original').click()
  await p.getByText('Back', { exact: true }).click()
  await expect(p.locator('.question h2')).toHaveText(text)
  await p.getByText('Previous').click()
  await p
    .locator('.question')
    .dispatchEvent('touchstart', { touches: [{ identifier: 1, clientY: 300 }] })
  await p
    .locator('.question')
    .dispatchEvent('touchend', { changedTouches: [{ identifier: 1, clientY: 100 }] })
  await expect(p.locator('.question h2')).toHaveText(text)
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
test('new note autosaves, review card from two sources and history restore', async ({ page: p }) => {
  await p.getByText('New note', { exact: true }).first().click()
  await p.getByLabel('Title').fill('New bilingual note')
  await p.getByLabel('Markdown').fill('观察到成交量不同')
  await p.getByText('Done', { exact: true }).click()
  await p.getByText('Create a card').click()
  await p.getByLabel('Add source').selectOption({ index: 1 })
  await p.getByPlaceholder('Question').fill('Boundary test?')
  await p.getByPlaceholder('Expected answer').fill('Check time zones')
  await p.getByText('Save card').click()
  await expect(p.getByText('1 review cards')).toBeVisible()
  await p.getByLabel('Edit', { exact: true }).click()
  await p.getByLabel('Markdown').fill('后来验证的更新')
  await p.getByText('Done', { exact: true }).click()
  await p.getByLabel('More', { exact: true }).click()
  await p.getByText('Version history').click()
  await p.getByText('Restore v1').click()
  await expect(p.getByText('观察到成交量不同', { exact: true }).last()).toBeVisible()
})
test('Obsidian preview, duplicate import, image and aliases', async ({ page: p }) => {
  const { zipSync, strToU8 } = await import('fflate')
  const { readFileSync } = await import('node:fs')
  const zip = {
    name: 'vault.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(
      zipSync({
        '交易/新笔记.md': strToU8(
          '---\naliases: [测试别名]\n---\n#private [[Other note]] ![[picture.png]]',
        ),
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
  p.once('dialog', (d) => d.accept())
  await p.getByText('Restore backup').click()
  await expect(p.getByText('Done', { exact: true })).toBeVisible()
  await p.goto('/library')
  await p.getByPlaceholder('Search notes').fill('测试别名')
  await expect(p.locator('.list strong')).toHaveCount(1)
  await expect(p.locator('.prose img')).toBeVisible()
  await expect(p.locator('.prose').getByText('Other note')).toBeVisible()
})
