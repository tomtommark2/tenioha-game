const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page, baseURL }) => {
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL).origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    localStorage.setItem('vocabGame_skipWelcome', 'true');
    localStorage.setItem('vocabGame_disableAutoUpdate', 'true');
    localStorage.setItem('vocabGame_skipLiveTutorial', 'true');
    localStorage.setItem('vocabGame_lastAutoShownAnnouncementId', '2026-10-04-noun-illustrations-complete');
  });
  await page.goto('/index.html');
  await expect(page.locator('#vocabWord')).not.toContainText('ファイルを読み込んでください');
});

test('復習タイミングは即時保存し予定済みの日時を変えない', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    startLearningSession();
    const word = gameState.currentWord;
    window.timingTestKey = getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel);
    gameState.wordStates[window.timingTestKey] = 'weak';
    gameState.srsData[window.timingTestKey] = { dueAt: 123, reviewStep: 2, scheduledIntervalDays: 3, successCount: 1 };
    openStudyModeModal();
  });
  await page.getByRole('tab', { name: '復習', exact: true }).click();
  await page.locator('#masterySettings > summary').click();
  await page.getByText('判定のしくみ', { exact: true }).click();
  await page.getByRole('button', { name: '復習タイミングを確認・変更' }).click();
  await expect(page.locator('#reviewTimingSettings')).toHaveAttribute('open', '');
  await expect(page.locator('#reviewTimingExample')).toContainText('約1日後');
  await page.locator('[data-review-timing="short"]').click();
  await expect(page.locator('#reviewTimingExample')).toContainText('約12時間後');
  await expect(page.locator('#reviewTimingIntervals')).toHaveText('12時間 → 1.5日 → 3.5日 → 7日 → 15日 → 30日');
  await expect(page.locator('#reviewTimingStatus')).toContainText('保存しました');
  const relearning = page.getByRole('group', { name: '不正解後の再学習' });
  await expect(relearning.getByRole('button', { name: '5分', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await relearning.getByRole('button', { name: '15分', exact: true }).click();
  await expect(page.locator('#reviewTimingLabel')).toHaveText('短め・15分');
  expect(await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('vocabClickerSave'));
    return [data.reviewTiming, data.relearningMinutes, data.srsData[window.timingTestKey].dueAt, data.srsData[window.timingTestKey].reviewStep];
  })).toEqual(['short', 15, 123, 2]);
  await page.locator('#reviewTimingSettings').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `screenshots/review-timing-${testInfo.project.name}.png` });
  await expect(page.getByRole('button', { name: '出題・復習・表示設定を閉じる', exact: true })).toBeInViewport();
  await page.reload();
  expect(await page.evaluate(() => gameState.reviewTiming)).toBe('short');
  await page.evaluate(() => { openStudyModeModal(); openReviewTimingSettings(); });
  await expect(relearning.getByRole('button', { name: '15分', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-review-timing="long"]').click();
  await expect(page.locator('#reviewTimingExample')).toContainText('約2日後');
  await page.locator('[data-review-timing="standard"]').click();
  await expect(page.locator('#reviewTimingExample')).toContainText('約1日後');
});

test('復習タイミングの倍率・再学習・配点・旧保存の互換性', async ({ page }) => {
  const result = await page.evaluate(() => {
    const originalRandom = Math.random;
    Math.random = () => 0.5;
    const rows = [];
    try {
      for (const timing of ['short', 'standard', 'long']) {
        gameState.reviewTiming = timing;
        const steps = [];
        for (let step = 0; step < 6; step++) {
          const key = `timing-${timing}-${step}`;
          gameState.srsData[key] = { reviewStep: step };
          updateSrsForWord(key, true, 'weak');
          const s = gameState.srsData[key];
          steps.push({ days: (s.dueAt - s.lastReviewedAt) / 86400000, nominal: getPreviousReviewIntervalDays(s), points: calculateReviewEventPoints('scheduled-correct', getPreviousReviewIntervalDays(s)) });
          for (const minutes of [5, 15, 30]) {
            gameState.relearningMinutes = minutes;
            updateSrsForWord(key, false, 'learned');
            if (s.dueAt - s.lastReviewedAt !== minutes * 60000 || !s.isRelearning) throw Error('wrong retry time');
          }
        }
        rows.push(steps);
      }
    } finally { Math.random = originalRandom; }
    const data = buildLocalSaveData();
    delete data.reviewTiming;
    delete data.relearningMinutes;
    localStorage.setItem('vocabClickerSave', JSON.stringify(data));
    loadGame();
    const missing = [gameState.reviewTiming, gameState.relearningMinutes];
    data.reviewTiming = 'invalid';
    data.relearningMinutes = 0;
    localStorage.setItem('vocabClickerSave', JSON.stringify(data));
    loadGame();
    return { rows, missing, invalid: [gameState.reviewTiming, gameState.relearningMinutes] };
  });
  for (let i = 0; i < 3; i++) {
    expect(result.rows[i].map(s => s.days)).toEqual([1, 3, 7, 14, 30, 60].map(d => d * [0.5, 1, 2][i]));
    expect(result.rows[i].map(s => s.nominal)).toEqual([1, 3, 7, 14, 30, 60]);
    expect(result.rows[i].map(s => s.points)).toEqual([3, 3, 4, 5, 6, 7]);
  }
  expect(result.missing).toEqual(['standard', 5]);
  expect(result.invalid).toEqual(['standard', 5]);
});

test('復習タイミングの保存失敗時は設定を戻す', async ({ page }) => {
  page.on('dialog', dialog => dialog.dismiss());
  await page.evaluate(() => {
    openStudyModeModal();
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw Error('test quota'); };
    try {
      selectReviewTiming('long');
      selectRelearningMinutes(30);
    } finally { Storage.prototype.setItem = original; }
  });
  expect(await page.evaluate(() => gameState.reviewTiming)).toBe('standard');
  expect(await page.evaluate(() => gameState.relearningMinutes)).toBe(5);
  await expect(page.locator('#reviewTimingStatus')).toContainText('変更前の設定に戻しました');
});

test('学習設定：手動練習の正解後は別の候補を優先し、最後の1語は任意で再開できる', async ({ page }) => {
  const keys = await page.evaluate(() => {
    startLearningSession();
    gameState.currentMode = 'weak';
    gameState.reviewMode = 'off';
    setAnswerMeaningMode('always');
    const [first, second, stale] = vocabulary.slice(0, 3);
    const keys = [first, second].map(word => getWordKey(word, gameState.currentLevel));
    for (const key of keys) {
      gameState.wordStates[key] = 'weak';
      Object.assign(ensureSrsEntry(key), { recentAnswers: [false, false, false], failCount: 3, dueAt: Date.now() - 1000 });
    }
    invalidateLearningProgressSnapshot();
    gameState.decks = { weak: [stale, first] };
    gameState.lastShownWordKey = null;
    showNextWord();
    return keys;
  });
  const currentKey = () => page.evaluate(() => gameState.currentWord && getWordKey(gameState.currentWord, gameState.currentLevel));
  expect(await currentKey()).toBe(keys[0]);
  await page.locator('#vocabCard').click();
  await page.getByRole('button', { name: '次へ' }).click();
  expect(await currentKey()).toBe(keys[1]);

  await page.evaluate(firstKey => {
    gameState.wordStates[firstKey] = 'perfect';
    invalidateLearningProgressSnapshot();
  }, keys[0]);
  await page.locator('#vocabCard').click();
  await page.getByRole('button', { name: '次へ' }).click();
  const again = page.getByRole('button', { name: 'もう一度練習' });
  await expect(again).toBeVisible();
  expect(await currentKey()).toBeNull();
  await page.locator('#undoBtn').click();
  expect(await currentKey()).toBe(keys[1]);
  await page.evaluate(() => setAnswerMeaningMode('off'));
  await page.locator('#vocabCard').click();
  await again.click();
  expect(await currentKey()).toBe(keys[1]);
  expect(await page.evaluate(key => ensureSrsEntry(key).successCount, keys[1])).toBe(1);
});

test('学習設定：復習だけでは選択した再学習期限に出題し、正解後はキューから外れる', async ({ page }) => {
  const result = await page.evaluate(() => {
    startLearningSession();
    const word = gameState.currentWord;
    const key = getWordKey(word, gameState.currentLevel);
    gameState.reviewMode = 'on';
    selectRelearningMinutes(15);
    document.getElementById('meaningCard').click();
    const dueAt = gameState.srsData[key].dueAt;
    const wait = dueAt - gameState.srsData[key].lastReviewedAt;
    selectRelearningMinutes(30);
    const now = Date.now;
    try {
      Date.now = () => dueAt - 1;
      const before = buildReviewQueueSnapshot().stats.dueNow;
      Date.now = () => dueAt;
      const due = buildReviewQueueSnapshot().stats.dueNow;
      showNextWord();
      const shown = getWordKey(gameState.currentWord, gameState.currentLevel);
      document.getElementById('vocabCard').click();
      const after = buildReviewQueueSnapshot().stats.dueNow;
      const points = gameState.reviewScore.pendingEvents.at(-1)?.points;
      undoLastAction();
      return { wait, before, due, sameWord: shown === key, after, points, restored: gameState.srsData[key].dueAt === dueAt, minutes: getRelearningMinutes() };
    } finally { Date.now = now; }
  });
  expect(result).toEqual({ wait: 900000, before: 0, due: 1, sameWord: true, after: 0, points: 2, restored: true, minutes: 30 });
});

test('苦手・得意の山札の補充時は最後に表示した語を続けて引かない', async ({ page }) => {
  const picks = await page.evaluate(() => {
    startLearningSession();
    const [other, last] = vocabulary;
    gameState.lastShownWordKey = getWordKey(last, gameState.currentLevel);
    const random = Math.random;
    Math.random = () => 0.99; // Keep [other, last] in this order before drawing from the end.
    try {
      return ['weak', 'learned'].map(mode => {
        gameState.decks = { [mode]: [] };
        return getWordFromDeck(mode, [other, last]) === other;
      });
    } finally { Math.random = random; }
  });
  expect(picks).toEqual([true, true]);
});
