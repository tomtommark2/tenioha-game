const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await page.addInitScript(() => {
    localStorage.setItem('vocabGame_skipWelcome', 'true');
    localStorage.setItem('vocabGame_skipLiveTutorial', 'true');
    localStorage.setItem('vocabGame_disableAutoUpdate', 'true');
    localStorage.setItem('vocabGame_lastAutoShownAnnouncementId', '2026-10-04-noun-illustrations-complete');
  });
  await page.goto('/index.html');
});

test('管理メニューの閉じるボタンはホバー前から見えて操作できる', async ({ page }, testInfo) => {
  const widths = testInfo.project.name.startsWith('mobile-') ? [390] : [1280, 390];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    const trigger = page.locator('#topActionMenuBtn');
    await trigger.focus();
    await trigger.click();
    const close = page.getByRole('button', { name: '管理メニューを閉じる', exact: true });
    await page.mouse.move(0, 0);
    await expect(close).toBeVisible();
    const style = await close.evaluate(button => {
      const css = getComputedStyle(button);
      const rect = button.getBoundingClientRect();
      return { color: css.color, opacity: css.opacity, width: rect.width, height: rect.height };
    });
    expect(style.color).toBe(width === 1280 ? 'rgb(47, 58, 82)' : 'rgb(23, 26, 45)');
    expect(style.opacity).toBe('1');
    expect(style.width).toBeGreaterThanOrEqual(44);
    expect(style.height).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: testInfo.outputPath(`admin-close-${width}.png`) });
    await close.click();
    await expect(page.locator('#helpModal')).toBeHidden();
    await expect(trigger).toBeVisible();
    if (!testInfo.project.name.startsWith('mobile-')) await expect(trigger).toBeFocused();
  }
});

test('管理メニュー：狭い端末でも操作・共有・版番号が読め、横向きでは閉じるボタンが残る', async ({ page }) => {
  await page.locator('#topActionMenuBtn').click();
  const menu = page.getByRole('dialog', { name: '管理メニュー' });
  await expect(menu.getByText('必要な操作だけすぐ開く')).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'シェア' })).toBeVisible();
  await expect(menu.locator('#helpVersionDisplay')).toHaveText(await page.evaluate(() => GAME_VERSION));
  await expect(menu.locator('.help-related-links a')).toHaveCount(3);
  await expect(menu.getByRole('link', { name: /お問い合わせ/ })).toHaveAttribute('href', /^mailto:/);
  for (const [width, height] of [[280, 568], [320, 568], [390, 844], [820, 600], [568, 320]]) {
    await page.setViewportSize({ width, height });
    const layout = await menu.evaluate(panel => {
      const items = [...panel.querySelectorAll('button, a')];
      return {
        clips: items.filter(el => el.scrollWidth > el.clientWidth + 1 || el.offsetHeight < 44).map(el => el.innerText),
        horizontal: panel.scrollWidth > panel.clientWidth + 1,
        vertical: panel.scrollHeight > panel.clientHeight + 1,
        wrapped: [...panel.querySelectorAll('.help-list-title, .help-list-desc')].some(el =>
          el.offsetHeight > parseFloat(getComputedStyle(el).lineHeight) + 1)
      };
    });
    expect(layout, width + 'px').toEqual({ clips: [], horizontal: false, vertical: height === 320, wrapped: false });
  }
  await menu.evaluate(panel => { panel.scrollTop = panel.scrollHeight; });
  await expect(menu.locator('#closeHelpModal')).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole('link', { name: 'Products' })).toBeInViewport({ ratio: 1 });
  await menu.locator('#closeHelpModal').click();
  await expect(menu).toBeHidden();
});

test('管理メニュー：各画面を開き、共有や購入を確定せずに戻れる', async ({ page }) => {
  const trigger = page.locator('#topActionMenuBtn');
  const menu = page.locator('#helpModal');
  for (const [name, target] of [
    ['アカウント', '#profileModal'], ['プレミアムプラン', '#profileModal'],
    ['シェア', '#shareModal'], ['アプリとして使う', '#installGuideModal']
  ]) {
    await trigger.press('Enter');
    await menu.getByRole('button', { name }).click();
    await expect(menu).toBeHidden();
    await expect(page.locator(target)).toBeVisible();
    if (target === '#profileModal') {
      // Guests see the sign-in notice only when entering through the premium row.
      await expect(page.locator('#profileLoginNotice')).toBeVisible({ visible: name === 'プレミアムプラン' });
      await expect(page.locator('#purchaseModal')).toBeHidden();
    }
    await page.keyboard.press('Escape');
    await expect(page.locator(target)).toBeHidden();
    await expect.poll(() => page.evaluate(() => !!window.history.state?.__teniohaModalLayer)).toBe(false);
  }
  await page.evaluate(() => { window.forceUpdateApp = () => { window.updateRequested = true; }; });
  await trigger.click();
  await menu.getByRole('button', { name: /更新を確認/ }).click();
  expect(await page.evaluate(() => window.updateRequested)).toBe(true);
});

test('管理メニュー：スマホはハンドルを下へスワイプして閉じられる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#topActionMenuBtn').click();
  const handle = await page.locator('.help-sheet-handle').boundingBox();
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 110, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#helpModal')).toBeHidden();
});
