const { test, expect } = require('@playwright/test');
const pageErrors = new WeakMap();

test.beforeEach(async ({ page, baseURL }) => {
    pageErrors.set(page, []);
    page.on('pageerror', error => pageErrors.get(page).push(error.message));
    const origin = new URL(baseURL).origin;
    await page.route('**/*', route => new URL(route.request().url()).origin === origin
        ? route.continue() : route.abort());
    await page.addInitScript(() => {
        // Avoid an interrupted WebKit preflight when these offline tests reload the page.
        const originalFetch = window.fetch.bind(window);
        window.fetch = (input, init) => {
            const url = typeof input === 'string' ? input : input.url || String(input);
            if (url === 'https://us-central1-tenioha-game.cloudfunctions.net/feedback') {
                return Promise.resolve(new Response(JSON.stringify({ items: [], isAdmin: false }), {
                    headers: { 'Content-Type': 'application/json' }
                }));
            }
            return originalFetch(input, init);
        };
        localStorage.setItem('vocabGame_skipWelcome', 'true');
        localStorage.setItem('vocabGame_skipLiveTutorial', 'true');
        localStorage.setItem('vocabGame_disableAutoUpdate', 'true');
        localStorage.setItem('vocabGame_installGuideDismissed', 'true');
        localStorage.setItem('vocabGame_lastAutoShownAnnouncementId', '2026-10-04-noun-illustrations-complete');
        localStorage.setItem('vocabGame_speechSettings', JSON.stringify({ autoRead: false, volume: 0 }));
    });
    await page.clock.install();
    await page.goto('/index.html');
    await expect(page.locator('#vocabWord')).toHaveText('クリックしてスタート');
    await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(['bar-chart', 'schedule', 'settings', 'close', 'edit-note', 'auto-awesome'].map(async name => {
            const image = new Image();
            image.src = `/assets/ui/${name}-rounded.svg`;
            await image.decode();
        }));
    });
});

test.afterEach(async ({ page }) => expect(pageErrors.get(page)).toEqual([]));

test('今日の学習：10秒無操作と吹き出し・非表示で止まり、無料残量と独立する', async ({ page }) => {
    await page.clock.fastForward(15000);
    expect(await page.locator('#dailyStudyTimerValue').textContent()).toBe('00:00');
    await page.locator('#vocabCard').click();
    await page.clock.fastForward(6000);
    await page.locator('#dailyStudyButton').click();
    expect(await page.locator('#dailyStudyElapsed').textContent()).toBe('00:06');
    await page.clock.fastForward(15000);
    expect(await page.locator('#dailyStudyElapsed').textContent()).toBe('00:06');
    await page.locator('#dailyStudyClose').click();
    await page.evaluate(() => { document.body.classList.remove('dismissible-modal-open'); DailyStudy.touch(); });
    await page.clock.fastForward(20000);
    await page.evaluate(() => DailyStudy.pause());
    expect(await page.locator('#dailyStudyTimerValue').textContent()).toBe('00:16');
    expect(await page.evaluate(() => trialState.playTimeSeconds)).toBeGreaterThan(16);
    await page.evaluate(() => DailyStudy.touch());
    await page.clock.fastForward(2000);
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.fastForward(20000);
    await expect(page.locator('#dailyStudyTimerValue')).toHaveText('00:18');
    await page.evaluate(() => {
        delete document.hidden;
        localStorage.setItem('vocabGame_isUnlocked', 'true');
        localStorage.setItem('vocabGame_expiry', String(Date.now() + 86400000));
        updateTrialTimer();
        DailyStudy.touch();
    });
    await page.clock.fastForward(3000);
    await page.evaluate(() => DailyStudy.pause());
    await expect(page.locator('#trialTimerDisplay')).toBeHidden();
    await expect(page.locator('#dailyStudyTimerValue')).toHaveText('00:21');
});

test('今日の学習：回答と苦手克服を集計し、Undo・設定変更・再読込で整合する', async ({ page }) => {
    await page.locator('#vocabCard').click();
    await page.locator('#vocabCard').click();
    await expect(page.locator('#dailyStudyPerfect')).toHaveText('1');
    await page.locator('#undoBtn').click();
    await expect(page.locator('#dailyStudyAnswered')).toHaveText('0');
    await expect(page.locator('#dailyStudyPerfect')).toHaveText('0');
    await page.evaluate(() => {
        const word = gameState.currentWord;
        const key = getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel);
        gameState.wordStates[key] = 'weak';
        const entry = ensureSrsEntry(key);
        entry.recentAnswers = [false];
        entry.firstTryPerfect = false;
        delete entry.legacyReviewState;
        invalidateLearningProgressSnapshot();
        for (let i = 0; i < 4; i++) {
            gameState.currentWord = word;
            gameState.meaningCardFlipped = false;
            showWord(word);
            handleVocabCardClick();
        }
    });
    await expect(page.locator('#dailyStudyAnswered')).toHaveText('4');
    await expect(page.locator('#dailyStudyPerfect')).toHaveText('1');
    await expect(page.locator('#dailyStudyRecovered')).toHaveText('1');
    await page.locator('#undoBtn').click();
    await expect(page.locator('#dailyStudyAnswered')).toHaveText('3');
    await expect(page.locator('#dailyStudyPerfect')).toHaveText('0');
    await expect(page.locator('#dailyStudyRecovered')).toHaveText('0');
    await page.evaluate(() => selectMasteryThreshold(100));
    await expect(page.locator('#dailyStudyAnswered')).toHaveText('3');
    await page.reload();
    await expect(page.locator('#dailyStudyAnswered')).toHaveText('3');
    await page.locator('#vocabCard').click();
    await page.locator('#meaningCard').click();
    await expect(page.locator('#dailyStudyAnswered')).toHaveText('4');
    await page.locator('#meaningCard').click();
    await expect(page.locator('#dailyStudyAnswered')).toHaveText('4');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('vocabClickerSave')).dailyStudy)).toBeUndefined();
});

async function setPlan(page, paid) {
    await page.evaluate(paid => {
        localStorage.setItem('vocabGame_isUnlocked', String(paid));
        localStorage.setItem('vocabGame_expiry', String(Date.now() + (paid ? 86400000 : -1)));
        updateTrialTimer();
    }, paid);
}

test('今日の学習：スマホの白いボタンは無料の残量と有料の学習時間を切り替える', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const button = page.locator('#dailyStudyButton');
    await page.locator('#vocabCard').click();
    await page.clock.fastForward(6000);
    await expect(button).toHaveText('07:54', { useInnerText: true });
    await expect(button.locator('#trialTimerDisplay')).toBeVisible();
    await expect(page.locator('#dailyStudyTimerValue')).toBeHidden();
    await button.locator('.daily-study-icon').click();
    await expect(page.locator('#dailyStudyRemaining')).toHaveText('07:54');
    await expect(page.locator('#dailyStudyElapsed')).toHaveText('00:06');
    await expect(page.locator('#dailyStudyShowTimer')).toBeHidden();
    await page.keyboard.press('Escape');
    await setPlan(page, true);
    await expect(button).toHaveText('00:06', { useInnerText: true });
    await expect(page.locator('#trialTimerDisplay')).toBeHidden();
    await button.locator('#dailyStudyTimerValue').click();
    await expect(page.locator('#dailyStudyTrial')).toBeHidden();
    await page.locator('#dailyStudyShowTimer').uncheck();
    await page.keyboard.press('Escape');
    await expect(button).toBeVisible();
    await expect(button.locator('#dailyStudyTimerValue')).toBeHidden();
    await setPlan(page, false);
    await expect(button.locator('#trialTimerDisplay')).toBeVisible();
    await expect(button.locator('#dailyStudyTimerValue')).toBeHidden();
});

test('今日の学習：プランが変わらない間は毎秒の単語帳ラベル再描画を省く', async ({ page }) => {
    const label = page.locator('#illustrationTrialLabel');
    for (const paid of [false, true, false]) {
        await setPlan(page, paid);
        await expect(label).toHaveText(paid ? 'すべての収録語を学習可能' : '固定100語を無料で学習');
        const changes = await label.evaluate(element => {
            const observer = new MutationObserver(() => {});
            observer.observe(element, { childList: true, characterData: true, subtree: true });
            updateTrialTimer();
            updateTrialTimer();
            const count = observer.takeRecords().length;
            observer.disconnect();
            return count;
        });
        expect(changes).toBe(0);
    }
});

test('今日の学習：280〜1280pxで上段が重ならず、吹き出しでカードを動かさない', async ({ page }, testInfo) => {
    test.setTimeout(60000);
    expect(await page.locator('#trialTimerDisplay').evaluate(e => getComputedStyle(e, '::before').content)).toBe('none');
    const overlaps = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
    for (const width of [280, 300, 320, 360, 375, 380, 381, 389, 390, 768, 769, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(page.locator('#dailyStudyButton #trialTimerDisplay')).toHaveCount(width <= 768 ? 1 : 0);
        const layout = await page.evaluate(() => {
            const rect = id => document.getElementById(id).getBoundingClientRect().toJSON();
            return { button: rect('dailyStudyButton'), timer: rect('dailyStudyTimerDisplay'), level: rect('levelCurrentBtn'),
                radii: ['dailyStudyButton', 'dailyStudyTimerDisplay'].map(id => parseFloat(getComputedStyle(document.getElementById(id)).borderTopLeftRadius)),
                others: ['otherMenuBtn', 'levelCurrentBtn', 'speechSettingsBtn', 'announcementBtn', 'topActionMenuBtn',
                    'modeButtonsShell', ...(innerWidth > 768 ? ['trialTimerDisplay'] : [])].map(rect),
                scores: [...document.querySelectorAll('.review-score-summary-row')].map(row => row.getBoundingClientRect().toJSON()), card: rect('vocabCard') };
        });
        if (width > 768) {
            await expect(page.locator('#trialTimerDisplay')).toHaveCSS('color', 'rgb(255, 118, 117)');
            expect(layout.radii).toEqual([4, 4]);
            expect(layout.timer.left - layout.level.right, `timer beside wordbook ${width}`).toBeCloseTo(8, 0);
            expect(layout.timer.top, `timer top aligned with wordbook ${width}`).toBe(layout.level.top);
            expect(layout.timer.height, `timer height matches wordbook ${width}`).toBe(layout.level.height);
            expect(layout.button.left - layout.timer.right, `today beside timer ${width}`).toBeCloseTo(8, 0);
            expect(layout.button.top, `today in top row ${width}`).toBe(layout.level.top);
            expect(layout.button.height, `today height matches wordbook ${width}`).toBe(layout.level.height);
        } else {
            expect(layout.radii[0]).toBe(10);
            expect(layout.button.top).toBe(layout.level.top);
            expect(layout.timer.width).toBe(0);
            await expect(page.locator('#dailyStudyButton')).toHaveCSS('border-color', 'rgb(255, 255, 255)');
            await expect(page.locator('#topActionMenuBtn')).toBeVisible();
            await expect(page.locator('#dailyStudyButton #trialTimerDisplay')).toBeVisible();
            await expect(page.locator('#dailyStudyTimerValue')).toBeHidden();
        }
        for (const other of [...layout.others, layout.timer]) expect(overlaps(layout.button, other), `button ${width}`).toBe(false);
        for (const other of layout.others) expect(overlaps(layout.timer, other), `timer ${width}`).toBe(false);
        for (const score of layout.scores) expect(overlaps(layout.timer, score), `timer / score ${width}: ${JSON.stringify({ timer: layout.timer, score })}`).toBe(false);
        await page.locator('#dailyStudyButton').click();
        await expect(page.locator('#dailyStudyModal .review-score-summary-row')).toHaveCount(width > 768 ? 0 : 3);
        const popup = await page.locator('.daily-study-panel').boundingBox();
        expect(popup.x).toBeGreaterThanOrEqual(0);
        expect(popup.x + popup.width).toBeLessThanOrEqual(width);
        expect(popup.y + popup.height).toBeLessThanOrEqual(844);
        expect((await page.locator('#vocabCard').boundingBox()).y).toBe(layout.card.y);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if ([320, 390, 1280].includes(width)) await page.screenshot({ path: `screenshots/daily-study-20261026-${width}-${testInfo.project.name}.png` });
        await page.locator('#dailyStudyClose').click();
        await expect(page.locator('#dailyStudyModal')).toBeHidden();
    }
    await page.setViewportSize({ width: 568, height: 320 });
    await page.locator('#dailyStudyButton').click();
    const landscape = await page.locator('.daily-study-panel').boundingBox();
    expect(landscape.y + landscape.height).toBeLessThanOrEqual(320);
    await expect(page.locator('#dailyStudyTrial')).toBeVisible();
    await page.locator('#dailyStudyClose').click();
    await expect(page.locator('#dailyStudyModal')).toBeHidden();
});

for (const showTimer of [true, false]) {
test(`今日の学習：単語帳メニューを今日と時計の上に表示し、選択を妨げない（時計${showTimer ? 'あり' : 'なし'}）`, async ({ page }, testInfo) => {
        await setPlan(page, true);
        await page.locator('#dailyStudyButton').click();
        await page.locator('#dailyStudyShowTimer').setChecked(showTimer);
        await page.locator('#dailyStudyClose').click();
        for (const width of [390, 280, 320, 375, 768, 769, 1280]) {
            await page.setViewportSize({ width, height: 844 });
            const before = await page.locator('#vocabCard').boundingBox();
            await page.locator('#levelCurrentBtn').click();
            await expect(page.locator('#levelContainer')).toBeVisible();
            await expect(page.locator('#levelCurrentBtn')).toHaveAttribute('aria-expanded', 'true');
            if ([280, 320, 390, 1280].includes(width)) await page.screenshot({ path: `screenshots/level-menu-layer-${width}-${showTimer ? 'timer' : 'no-timer'}-${testInfo.project.name}.png` });
            const blocked = await page.evaluate(() => {
                const menu = document.getElementById('levelContainer');
                const result = [];
                for (const id of ['dailyStudyButton', 'dailyStudyTimerDisplay']) {
                    const control = document.getElementById(id);
                    if (control.hidden) continue;
                    const rect = control.getBoundingClientRect();
                    for (const item of menu.querySelectorAll('button')) {
                        const box = item.getBoundingClientRect();
                        // Check the selectable surface, excluding transparent rounded corners.
                        const left = Math.max(box.left + 8, rect.left + 2), right = Math.min(box.right - 8, rect.right - 2);
                        const top = Math.max(box.top + 8, rect.top + 2), bottom = Math.min(box.bottom - 8, rect.bottom - 2);
                        if (left >= right || top >= bottom) continue;
                        for (const x of [left, (left + right) / 2, right]) for (const y of [top, (top + bottom) / 2, bottom]) {
                            if (!item.contains(document.elementFromPoint(x, y))) result.push({ id, item: item.textContent.trim(), x, y });
                        }
                    }
                }
                return result;
            });
            expect(blocked, `${width}px / timer=${showTimer}: menu must receive pointer input`).toEqual([]);
            expect(await page.locator('#vocabCard').boundingBox()).toEqual(before);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await page.locator('#levelCurrentBtn').click();
            await expect(page.locator('#levelContainer')).toBeHidden();
        }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#levelCurrentBtn').click();
    await page.locator('#levelContainer [data-level="junior"]').click();
    await expect(page.locator('#levelCurrentLabel')).toHaveText('中学');
    await expect(page.locator('#levelContainer')).toBeHidden();
    await page.locator('#levelCurrentBtn').click();
    await page.locator('#levelContainer [data-level="basic"]').click();
    await expect(page.locator('#levelCurrentLabel')).toHaveText('基礎');
    await page.locator('#dailyStudyButton').click();
    await expect(page.locator('#dailyStudyModal')).toBeVisible();
    await page.locator('#dailyStudyClose').click();
});
}

test('今日の学習：表示設定を保持し、閉じる・背景・Escape・戻るで入口へ復帰する', async ({ page }) => {
    await setPlan(page, true);
    await page.locator('#dailyStudyButton').click();
    await expect(page.locator('#dailyStudyClose')).toBeFocused();
    await page.locator('#dailyStudyShowTimer').uncheck();
    await page.locator('#dailyStudyClose').click();
    await expect(page.locator('#dailyStudyButton')).toBeFocused();
    await expect(page.locator('#dailyStudyTimerDisplay')).toBeHidden();
    await page.reload();
    await expect(page.locator('#dailyStudyTimerDisplay')).toBeHidden();
    await expect(page.locator('#dailyStudyTimerValue')).toBeHidden();
    await page.locator('#dailyStudyButton').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#dailyStudyModal')).toBeHidden();
    await expect(page.locator('#dailyStudyButton')).toBeFocused();
    await page.locator('#dailyStudyButton').click();
    await page.locator('#dailyStudyModal').click({ position: { x: 2, y: 2 } });
    await expect(page.locator('#dailyStudyModal')).toBeHidden();
    await page.locator('#dailyStudyButton').click();
    await expect.poll(() => page.evaluate(() => !!history.state?.__teniohaModalLayer)).toBe(true);
    await page.goBack();
    await expect(page.locator('#dailyStudyModal')).toBeHidden();
    await expect(page.locator('#dailyStudyButton')).toBeFocused();
});

test('今日の学習：無料の時間制限を維持し、同期HTMLとオフライン素材をそろえる', async ({ page }) => {
    await page.evaluate(() => {
        isTrialLimitDisabledForLocalDevelopment = () => false;
        trialState.playTimeSeconds = 480;
        ensureTrialAccess();
    });
    await expect(page.locator('#trialOverlay')).toBeVisible();
    expect(await page.evaluate(() => ensureTrialAccess())).toBe(false);
    expect(await page.locator('#dailyStudyTimerValue').textContent()).toBe('00:00');
    await page.goto('/vocab_clicker_game.html');
    await expect(page.locator('#dailyStudyButton')).toBeVisible();
    const worker = await (await page.request.get('/service_worker.js')).text();
    for (const path of ['daily-study.css', 'js/daily_study.js', 'assets/ui/bar-chart-rounded.svg', 'assets/ui/schedule-rounded.svg', 'assets/ui/settings-rounded.svg']) {
        expect(worker).toContain(`'./${path}'`);
        expect((await page.request.get('/' + path)).ok()).toBe(true);
    }
});
