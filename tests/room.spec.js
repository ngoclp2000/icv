import { expect, test } from '@playwright/test'

async function openRoom(browser, url) {
  const context = await browser.newContext({ permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
  await page.goto(url)
  await expect(page.getByText('Trực tuyến', { exact: true })).toBeVisible()
  return page
}

test('invites a guest, delivers chat and keeps rooms separate', async ({ browser, baseURL }) => {
  const owner = await openRoom(browser, baseURL)
  await owner.getByRole('button', { name: 'Đổi tên hiển thị' }).click()
  await owner.getByRole('textbox', { name: 'Tên hiển thị' }).fill('Ngọc')
  await owner.getByRole('button', { name: 'Lưu tên' }).click()
  await expect(owner.getByText('Ngọc (bạn)')).toBeVisible()
  await owner.getByRole('button', { name: 'Sao chép link mời' }).click()
  await expect(owner.getByText('Đã sao chép link mời.')).toBeVisible()
  const invite = await owner.evaluate(() => navigator.clipboard.readText())
  expect(invite).toBe(owner.url())
  const guest = await openRoom(browser, invite)
  const other = await openRoom(browser, baseURL)
  const third = await browser.newPage()
  await third.goto(invite)
  await expect(third.getByText('Phòng đã đủ 2 người. Hãy thử lại sau.')).toBeVisible()
  await expect(owner.getByText('2/2 người', { exact: true })).toBeVisible()

  await owner.getByRole('textbox', { name: 'Nhập tin nhắn' }).fill('Chào bạn! 👋')
  await owner.getByRole('textbox', { name: 'Nhập tin nhắn' }).press('Enter')
  await expect(guest.getByRole('log').getByText('Chào bạn! 👋')).toBeVisible()
  await expect(other.getByRole('log').getByText('Chào bạn! 👋')).toHaveCount(0)
  await guest.getByRole('textbox', { name: 'Nhập tin nhắn' }).fill('Xin chào Ngọc')
  await guest.getByRole('button', { name: 'Gửi tin nhắn' }).click()
  await expect(owner.getByRole('log').getByText('Xin chào Ngọc')).toBeVisible()

  await guest.reload()
  await expect(guest.getByRole('log').getByText('Chào bạn! 👋')).toBeVisible()
  await guest.context().close()
  await expect(owner.getByText('1/2 người', { exact: true })).toBeVisible()
  await third.getByRole('button', { name: 'Thử lại' }).click()
  await expect(third.getByText('Trực tuyến', { exact: true })).toBeVisible()
})

test('handles call rejection, connects video both ways and releases devices', async ({ browser, baseURL }) => {
  const owner = await openRoom(browser, baseURL)
  const guest = await openRoom(browser, owner.url())
  await owner.getByRole('button', { name: 'Bắt đầu gọi' }).click()
  await expect(guest.getByRole('button', { name: 'Chấp nhận' })).toBeFocused()
  await guest.getByRole('button', { name: 'Từ chối' }).click()
  await expect(owner.getByText('Lời mời gọi video đã được từ chối.')).toBeVisible()

  await owner.getByRole('button', { name: 'Bắt đầu gọi' }).click()
  await guest.getByRole('button', { name: 'Chấp nhận' }).click()
  for (const page of [owner, guest]) {
    await expect(page.getByText('Đang gọi video', { exact: true })).toBeVisible()
    await expect.poll(() => page.locator('.remote-video').evaluate(video => video.videoWidth)).toBeGreaterThan(0)
    await page.evaluate(() => { window.usedTracks = document.querySelector('.local-preview video').srcObject.getTracks() })
  }
  await owner.getByRole('button', { name: 'Tắt camera' }).click()
  await expect(guest.getByText('Camera đang tắt', { exact: true })).toBeVisible()
  await owner.getByRole('button', { name: 'Bật camera' }).click()
  await expect(guest.getByText('Camera đang tắt', { exact: true })).toHaveCount(0)
  await guest.getByRole('button', { name: 'Tắt mic' }).click()
  await expect(owner.getByLabel('Mic đang tắt', { exact: true })).toBeVisible()
  await guest.getByRole('button', { name: 'Kết thúc' }).click()
  for (const page of [owner, guest]) {
    await expect(page.getByRole('button', { name: 'Bắt đầu gọi' })).toBeVisible()
    expect(await page.evaluate(() => window.usedTracks.every(track => track.readyState === 'ended'))).toBe(true)
  }
})

test('keeps video and chat usable from 320px to desktop', async ({ page }, testInfo) => {
  await page.goto('/')
  await expect(page.getByText('Trực tuyến', { exact: true })).toBeVisible()
  for (const [width, height] of [[1440, 900], [1024, 768], [820, 1000], [768, 1024], [390, 844], [320, 800]]) {
    await page.setViewportSize({ width, height })
    await expect(page.getByRole('heading', { name: 'Phòng trò chuyện.' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Nhập tin nhắn' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    if ([1440, 390].includes(width)) await page.screenshot({ path: testInfo.outputPath(`room-${width}.png`), fullPage: true, animations: 'disabled' })
  }
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Đến phòng gọi' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Cuộc gọi video' })).toBeFocused()
})
