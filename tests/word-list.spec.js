const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page, baseURL }) => {
    const origin = new URL(baseURL).origin;
    await page.route('**/*', route => new URL(route.request().url()).origin === origin
        ? route.continue() : route.abort());
    await page.addInitScript(() => {
        for (const flag of ['skipWelcome', 'skipLiveTutorial', 'disableAutoUpdate', 'installGuideDismissed']) {
            localStorage.setItem('vocabGame_' + flag, 'true');
        }
        localStorage.setItem('vocabGame_lastAutoShownAnnouncementId', '2026-10-04-noun-illustrations-complete');
    });
    await page.goto('/index.html');
    await page.locator('#otherMenuBtn').click();
    await page.locator('#otherMenuDropdown').getByRole('button', { name: '英単語一覧', exact: true }).click();
    await expect(page.locator('#wordListModal')).toBeVisible();
});

function studyState(page) {
    return page.evaluate(() => {
        const { wordStates, srsData, reviewScore, currentWord, currentLevel, currentMode } = gameState;
        return JSON.stringify({ wordStates, srsData, reviewScore, currentWord, currentLevel, currentMode });
    });
}

test('単語一覧：選ぶだけなら変化なし。明示した不正解を1回だけ保存し、ランキングには加点しない', async ({ page }) => {
    const card = page.locator('#wordListGrid .word-list-card').first();
    const action = page.locator('#wordListWeakAction');
    const key = await card.getAttribute('data-word-list-key');
    await page.evaluate(() => { gameState.relearningMinutes = 15; });
    const before = await studyState(page);
    await expect(action).toBeHidden();
    await card.click();
    await expect(page.locator('#wordListSelectedWord')).toHaveText('ability');
    await expect(action).toContainText('不正解＋1');
    expect(await studyState(page)).toBe(before);
    await action.click();
    await expect(action).toHaveAccessibleName('取り消す');
    await expect(page.locator('#wordListWeakNote')).toBeHidden();
    await expect(card).toHaveClass(/word-list-card-state-weak/);
    await expect(card.locator('.word-list-definitions')).toBeVisible();
    const saved = await page.evaluate(key => {
        const data = JSON.parse(localStorage.getItem('vocabClickerSave'));
        return {
            status: data.wordStates[key], entry: data.srsData[key], count: data.actionCounts.unlearned_incorrect,
            answered: JSON.parse(localStorage.getItem('vocabGame_dailyStudy_v1')).answered,
            score: gameState.reviewScore, currentWord: gameState.currentWord
        };
    }, key);
    expect(saved).toMatchObject({
        status: 'weak', count: 1, answered: 1, score: JSON.parse(before).reviewScore,
        currentWord: JSON.parse(before).currentWord,
        entry: { failCount: 1, successCount: 0, recentAnswers: [false], isRelearning: true }
    });
    expect(saved.entry.dueAt - saved.entry.lastReviewedAt).toBe(15 * 60000);
    await page.reload();
    await page.evaluate(() => openWordListModal());
    await expect(card).toHaveClass(/word-list-card-state-weak/);
    await card.click();
    await expect(page.locator('#wordListSelectedStatus')).toHaveText('すでに苦手');
    await expect(action).toBeHidden();
    expect(await page.evaluate(key => gameState.srsData[key].failCount, key)).toBe(1);
});

test('単語一覧：学習画面で復習中の語も手動追加は0点で、取消で復習順と出題理由が戻る', async ({ page }) => {
    const card = page.locator('#wordListGrid .word-list-card').first();
    const key = await card.getAttribute('data-word-list-key');
    await page.evaluate(key => {
        gameState.currentWord = findWordListItemByKey('basic', key);
        gameState.wordStates[key] = 'learned';
        Object.assign(ensureSrsEntry(key), {
            recentAnswers: [false, true], successCount: 1, failCount: 1, dueAt: Date.now() - 60000
        });
        gameState.isReviewWord = true;
        gameState.currentQuestionReason = 'due-learned';
        gameState.reviewQueueShuffleOrder = [key];
        gameState.reviewQueueWasShuffled = true;
        persistReviewQueueShuffleOrder();
        invalidateLearningProgressSnapshot();
        updateDisplay();
    }, key);
    const queue = () => page.evaluate(() => ({
        due: buildReviewQueueSnapshot().stats.dueNow, order: gameState.reviewQueueShuffleOrder,
        reason: gameState.currentQuestionReason, score: gameState.reviewScore
    }));
    const original = await queue();
    expect(original).toMatchObject({ due: 1, order: [key], reason: 'due-learned' });
    await card.click();
    await page.locator('#wordListWeakAction').click();
    expect(await queue()).toEqual({ due: 0, order: [], reason: null, score: original.score });
    await page.locator('#wordListWeakAction').click();
    expect(await queue()).toEqual(original);
});

test('単語一覧：完璧の絞り込みが空になっても追加を取り消し、元の成績とカードを戻せる', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const card = page.locator('#wordListGrid .word-list-card').first();
    const action = page.locator('#wordListWeakAction');
    const key = await card.getAttribute('data-word-list-key');
    await page.evaluate(key => {
        gameState.wordStates[key] = 'perfect';
        Object.assign(ensureSrsEntry(key), { successCount: 5, recentAnswers: Array(5).fill(true), firstTryPerfect: true });
        gameState.learnedWordIntervals[key] = 7;
        invalidateLearningProgressSnapshot();
        saveState();
        setWordListFilter('perfect');
    }, key);
    await page.getByRole('button', { name: '両方表示' }).click();
    const before = await studyState(page);
    await card.click();
    await expect(card).toHaveAttribute('aria-pressed', 'true');
    await action.click();
    await expect(page.locator('.word-list-empty')).toBeVisible();
    await expect(page.locator('#wordListSelectedStatus')).toHaveText('追加済み');
    expect(await page.evaluate(key => gameState.srsData[key], key)).toMatchObject({
        successCount: 5, failCount: 1, recentAnswers: [true, true, true, true, true, false], firstTryPerfect: false
    });
    await action.click();
    await expect(card).toHaveClass(/word-list-card-state-perfect/);
    await expect(card).toHaveAttribute('aria-pressed', 'true');
    expect(await studyState(page)).toBe(before);
    expect(await page.evaluate(key => {
        const data = JSON.parse(localStorage.getItem('vocabClickerSave'));
        return [data.learnedWordIntervals[key], data.wordStates[key], data.actionCounts.perfect_incorrect,
            JSON.parse(localStorage.getItem('vocabGame_dailyStudy_v1')).answered, gameStateHistory.length];
    }, key)).toEqual([7, 'perfect', 0, 0, 1]);
});

test('単語一覧：和→英のページ、答え、シャッフルを保ち、保存失敗時は追加も取消も巻き戻す', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: '和→英' }).click();
    await page.locator('#wordListSort').selectOption('shuffle');
    await page.locator('#wordListNext').click();
    const cards = page.locator('#wordListGrid .word-list-card');
    await cards.nth(1).click();
    await cards.last().click();
    const view = () => page.locator('#wordListGrid').evaluate(grid => ({
        page: document.getElementById('wordListPage').value, scroll: grid.scrollTop,
        cards: [...grid.children].map(el => [el.dataset.wordListKey, el.getAttribute('aria-pressed')])
    }));
    const original = await view();
    const action = page.locator('#wordListWeakAction');
    for (const undo of [false, true]) {
        const before = await studyState(page);
        await page.evaluate(() => { window.realSave = window.saveGame; window.saveGame = () => false; });
        await action.click();
        await expect(page.locator('#wordListSelectedStatus')).toHaveText('保存失敗');
        expect(await studyState(page)).toBe(before);
        await page.evaluate(() => { window.saveGame = window.realSave; });
        await action.click();
        await expect(page.locator('#wordListSelectedStatus')).toHaveText(undo ? '取消済み' : '追加済み');
        expect(await view()).toEqual(original);
    }
    await page.locator('#wordListSelection').click();
    await expect(action).toBeHidden();
    await expect(page.locator('#wordListReshuffle')).toBeVisible();
    await expect(cards.last()).toBeFocused();
});

test('単語一覧：旧和訳ONは両方表示で引き継ぎ、変更した向きは端末に記憶する', async ({ page }) => {
    const modal = page.locator('#wordListModal');
    const first = modal.locator('.word-list-card').first();
    const reopen = async () => {
        await page.reload();
        await page.evaluate(() => openWordListModal());
    };
    await page.evaluate(() => localStorage.setItem('vocabGame_wordListShowMeaning', 'true'));
    await reopen();
    await expect(modal.getByRole('button', { name: '両方表示' })).toHaveAttribute('aria-pressed', 'true');
    await expect(first.locator('.word-list-card-word')).toBeVisible();
    await expect(first.locator('.word-list-definitions')).toBeVisible();
    await expect(modal.locator('#wordListCardReset')).toBeHidden();
    const initial = await studyState(page);
    await first.click();
    await expect(modal).toBeVisible();
    expect(await studyState(page)).toEqual(initial);
    await modal.getByRole('button', { name: '和→英' }).click();
    await first.click();
    await reopen();
    await expect(modal.getByRole('button', { name: '和→英' })).toHaveAttribute('aria-pressed', 'true');
    await expect(first).toHaveAccessibleName(/^能力 名$/);
    await expect(first).toHaveCSS('border-radius', '0px');
});

test('単語一覧：初回から英→和・和→英を個別にめくり、音声再生や成績変更をしない', async ({ page }) => {
    await page.evaluate(() => {
        window.listSpeechCalls = [];
        window.speakEnglishText = text => window.listSpeechCalls.push(text);
    });
    const initial = await studyState(page);
    const modal = page.locator('#wordListModal');
    const cards = modal.locator('.word-list-card');
    const first = cards.first();
    const reset = modal.locator('#wordListCardReset');
    await expect(modal.getByRole('button', { name: 'カードモード' })).toHaveCount(0);
    await expect(modal.getByRole('switch')).toHaveCount(0);
    await expect(modal.getByRole('button', { name: '英→和' })).toHaveAttribute('aria-pressed', 'true');
    await expect(first).toHaveAccessibleName(/^ability 名$/);
    await expect(first.locator('.word-list-definitions')).toBeHidden();
    await first.click();
    await expect(first).toHaveAccessibleName(/^能力 名$/);
    await expect(cards.nth(1)).toHaveAccessibleName(/^abroad 副$/);
    await cards.nth(5).click();
    await expect(cards.nth(5)).toHaveAccessibleName(/口座.*名.*説明する.*動/);
    await expect(modal.locator('.word-list-flashcard[aria-pressed="true"]')).toHaveCount(2);
    await first.click();
    await expect(first).toHaveAccessibleName(/^ability 名$/);
    await expect(reset).toHaveText('すべて隠す');
    await reset.click();
    await expect(cards.nth(5)).toHaveAccessibleName(/account/);
    await expect(reset).toBeDisabled();
    await modal.getByRole('button', { name: '和→英' }).click();
    await expect(first).toHaveAccessibleName(/^能力 名$/);
    await expect(first.locator('.word-list-card-word')).toBeHidden();
    await first.press('Enter');
    await expect(first).toHaveAccessibleName(/^ability 名$/);
    await expect(cards.nth(1)).toHaveAccessibleName(/^海外へ 副$/);
    await modal.locator('#wordListNext').click();
    await expect(modal.locator('.word-list-flashcard[aria-pressed="true"]')).toHaveCount(0);
    await expect(modal.getByRole('button', { name: '和→英' })).toHaveAttribute('aria-pressed', 'true');
    await modal.getByRole('button', { name: '両方表示' }).click();
    await expect(modal.locator('#wordListPage')).toHaveValue('1');
    await expect(first.locator('.word-list-definitions')).toBeVisible();
    await expect(first.locator('.word-list-card-word')).toBeVisible();
    expect(await page.evaluate(() => window.listSpeechCalls)).toEqual([]);
    expect(await studyState(page)).toEqual(initial);
});

test('単語一覧：長い答えでもカードは動かず、切替前のシャッフルと表示設定を保つ', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const modal = page.locator('#wordListModal');
    const cards = modal.locator('.word-list-card');
    const positions = () => cards.evaluateAll(elements => elements.map(el => [el.offsetTop, el.offsetHeight]));
    const before = await positions();
    await cards.nth(5).click();
    expect(await positions()).toEqual(before);
    await modal.getByRole('button', { name: '両方表示' }).click();
    await page.setViewportSize({ width: 769, height: 720 });
    expect(await cards.evaluateAll(elements => elements.every(el => el.scrollHeight <= el.clientHeight + 1))).toBe(true);
    await modal.locator('#wordListSort').selectOption('shuffle');
    await modal.locator('#wordListNext').click();
    const beforeMode = await cards.allInnerTexts();
    await modal.getByRole('button', { name: '和→英' }).click();
    await cards.first().click();
    for (const [width, height] of [[320, 568], [568, 320], [769, 720]]) {
        await page.setViewportSize({ width, height });
        const fits = await modal.evaluate(el => {
            const toolbar = el.querySelector('.word-list-toolbar');
            const heading = el.querySelector('.word-list-heading').getBoundingClientRect();
            const search = el.querySelector('.word-list-search-row').getBoundingClientRect();
            const buttons = el.querySelector('.word-list-header-actions').getBoundingClientRect();
            return toolbar.scrollWidth <= toolbar.clientWidth + 1 && heading.right <= buttons.left &&
                (!search.width || search.top >= heading.bottom || (search.left >= heading.right && search.right <= buttons.left));
        });
        expect(fits, 'width ' + width).toBe(true);
    }
    await modal.getByRole('button', { name: '両方表示' }).click();
    await expect(modal.locator('#wordListPage')).toHaveValue('1');
    expect(await cards.allInnerTexts()).toEqual(beforeMode);
});

test('単語一覧：20語ずつ表示し、ページ操作と表示切替で重複や抜けがない', async ({ page }) => {
    const cards = page.locator('#wordListGrid .word-list-card');
    const prev = page.locator('#wordListPrev');
    const next = page.locator('#wordListNext');
    const current = page.locator('#wordListPage');
    const expected = await page.evaluate(() => getSortedWordListItems().map(w => w.word));
    await expect(cards).toHaveCount(20);
    await expect(prev).toBeDisabled();
    await expect(current.locator('option')).toHaveCount(Math.ceil(expected.length / 20));
    await next.click();
    await expect(cards.locator('.word-list-card-word')).toHaveText(expected.slice(20, 40));
    await page.getByRole('button', { name: '和→英' }).click();
    await expect(current).toHaveValue('1');
    await page.getByRole('button', { name: '英→和' }).click();
    await expect(cards.locator('.word-list-card-word')).toHaveText(expected.slice(20, 40));
    await prev.click();
    await expect(current).toHaveValue('0');
    await current.selectOption({ index: Math.ceil(expected.length / 20) - 1 });
    await expect(next).toBeDisabled();
    await expect(cards.locator('.word-list-card-word')).toHaveText(expected.slice(Math.floor((expected.length - 1) / 20) * 20));
    await page.locator('.word-list-chip-weak').click();
    await expect(page.locator('.word-list-empty')).toBeVisible();
    await expect(current).toBeDisabled();
    await expect(prev).toBeDisabled();
    await expect(next).toBeDisabled();
    await page.locator('.word-list-chip-all').click();
    await expect(current).toHaveValue('0');
    const actual = await page.evaluate(() => {
        const all = [];
        for (const option of document.querySelector('#wordListPage').options) {
            changeWordListPage(Number(option.value));
            all.push(...Array.from(document.querySelectorAll('#wordListGrid .word-list-card-word'), el => el.textContent));
        }
        return all;
    });
    expect(actual).toEqual(expected);
});

test('単語一覧：シャッフル、検索、A–Z移動、無料イラスト枠と狭い画面の表示', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const grid = page.locator('#wordListGrid');
    const order = () => grid.locator('.word-list-card-word').allTextContents();
    const original = await order();
    await page.getByRole('button', { name: '両方表示' }).click();
    await page.locator('#wordListSort').selectOption('shuffle');
    const shuffled = await order();
    expect(shuffled).not.toEqual(original);
    await expect(page.locator('#wordListAlphaButton')).toBeHidden();
    await page.locator('#wordListNext').click();
    await page.locator('#wordListPrev').click();
    expect(await order()).toEqual(shuffled);
    await page.locator('#wordListSearchToggle').click();
    await page.locator('#wordListSearchInput').fill('ability');
    expect(await order()).toContain('ability');
    await page.locator('.word-list-search-clear').click();
    expect(await order()).toEqual(shuffled);
    await page.locator('#wordListReshuffle').click();
    expect(await order()).not.toEqual(shuffled);
    await page.locator('#wordListSort').selectOption('pos');
    await page.locator('#wordListAlphaButton').click();
    await page.getByRole('button', { name: 'B', exact: true }).click();
    await expect(page.locator('#wordListGrid .word-list-card:focus .word-list-card-word')).toHaveText(/^b/i);
    await expect(page.locator('#wordListSort')).toHaveValue('abc');
    await page.locator('#wordListLevelTabs button').filter({ hasText: 'イラスト' }).click();
    await expect(page.locator('#wordListPage option')).toHaveCount(5);
    await page.locator('#wordListPage').selectOption('4');
    await page.getByRole('button', { name: '和→英' }).click();
    await expect(grid.locator('.word-list-card')).toHaveCount(20);
    await expect(page.locator('#wordListNext')).toBeDisabled();
    const overflow = await page.locator('#wordListModal').evaluate(modal => {
        const elements = modal.querySelectorAll('.word-list-tabs, .word-list-toolbar, .word-list-footer, .word-list-card, .word-list-grid');
        return [...elements].some(el => el.scrollWidth > el.clientWidth + 1 ||
            (el.classList.contains('word-list-card') && el.scrollHeight > el.clientHeight + 1));
    });
    expect(overflow).toBe(false);
    await page.setViewportSize({ width: 568, height: 320 });
    await page.locator('#wordListSearchInput').fill('apple');
    await expect(grid.locator('.word-list-card').first()).toBeInViewport({ ratio: 0.98 });
});
