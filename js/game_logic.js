// Capture this before initialization creates the first local save.
window.__hadExistingVocabSaveAtBoot = localStorage.getItem('vocabClickerSave') !== null;

// Safe declaration to prevent duplicate errors
var gameState = window.gameState || {
    points: 0,
    currentMode: 'unlearned',
    currentLevel: 'basic',
    currentWordIndex: 0,
    currentWord: null,
    wordStates: {},
    learnedWordIntervals: {},
    globalQuestionCount: 0,
    sessionStartTime: Date.now(),
    meaningCardFlipped: false,
    isReviewWord: false,
    currentQuestionReason: null,
    randomMode: false,
    posFilters: ['名', '動', '形', '副', '助', '前', '接', '代', 'other'], // Active POS filters
    vocabLevel: 1,
    // Deprecated: keep for backward compatibility in old saves/UI, but do not treat as source of truth.
    wordsLearned: 0,
    dailyStats: { date: null }, // Only date tracking needed for Daily Reset logic
    reviewScore: {
        total: 0,
        date: null,
        todayPoints: 0,
        todayReviewed: 0,
        todayCorrect: 0,
        history: {},
        pendingEvents: []
    },
    firstPlayedAt: null, // New: Track start date for Real Average calc
    actionCounts: { // New: Detailed Action Tracking for Stats
        unlearned_correct: 0,
        unlearned_incorrect: 0,
        weak_correct: 0,
        weak_incorrect: 0,
        learned_correct: 0,
        learned_incorrect: 0,
        perfect_correct: 0,
        perfect_incorrect: 0
    },
    // Phase A (SRS foundation)
    srsData: {},
    masteryThreshold: 80,
    reviewWindowSize: 5,
    reviewTiming: 'standard',
    relearningMinutes: 5,
    srsBootstrapped: false,
    srsSchemaVersion: 0,
    activeReviewLevels: ['junior', 'basic', 'daily', 'exam1', 'selection1400', 'selection1900', 'sys_2000'],
    reviewMode: 'random', // off | random | on
    lastReviewQueueHeadKey: null,
    pendingQueuePop: null,
    reviewQueueShuffleOrder: [],
    reviewQueueWasShuffled: false,
    mixCycleCounter: 0,
    wordKeySchemaVersion: 0,
    myWordbooks: [],
    myCustomWords: [],
    activeMyWordbookId: null
};
window.gameState = gameState; // Expose for fallback scripts

// Initialize with default or empty
var vocabularyDatabase = (typeof vocabularyDatabase !== 'undefined') ? vocabularyDatabase : ((typeof DEFAULT_VOCABULARY !== 'undefined') ? JSON.parse(JSON.stringify(DEFAULT_VOCABULARY)) : {
    basic: [],
    daily: [],
    exam1: [],
    exam2: [],
    junior: []
});

function applyIpaOverrides(database, overrides) {
    if (!database || !overrides) return;

    Object.entries(overrides).forEach(([level, entries]) => {
        if (!Array.isArray(entries) || !Array.isArray(database[level])) return;

        entries.forEach((override) => {
            if (!override || !override.word || !override.ipa) return;

            const targets = database[level].filter((word) => {
                if (!word || word.word !== override.word) return false;
                if (override.pos && (word.legacyKeyPos || word.pos) !== override.pos) return false;
                if (override.meaning && word.meaning !== override.meaning) return false;
                if (override.phrase && word.phrase !== override.phrase) return false;
                return true;
            });

            targets.forEach((target) => {
                target.ipa = override.ipa;
            });
        });
    });
}

applyIpaOverrides(vocabularyDatabase, window.IPA_OVERRIDES);
const wordGrouping = window.WordGrouping.build(vocabularyDatabase, window.GameUtils);
vocabularyDatabase = wordGrouping.database;
vocabularyDatabase.illustrated = window.WordIllustrations.buildCollection(vocabularyDatabase);
window.vocabularyDatabase = vocabularyDatabase;
vocabularyDatabase.my = [];

// Merge Junior data if loaded via temp variable


var vocabulary = [];
const LAST_LEVEL_STORAGE_KEY = 'vocabGame_lastLevel';

function persistLastLevel(level) {
    if (level && vocabularyDatabase[level]) {
        // This preference records explicit navigation, not transient save state.
        localStorage.setItem(LAST_LEVEL_STORAGE_KEY, level);
    }
}

function restoreLastLevelPreference() {
    const storedLevel = localStorage.getItem(LAST_LEVEL_STORAGE_KEY);
    if (storedLevel && vocabularyDatabase[storedLevel]) {
        gameState.currentLevel = storedLevel;
    } else {
        persistLastLevel(gameState.currentLevel);
    }
}

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatIpaForDisplay(ipaValue) {
    const raw = String(ipaValue ?? '').trim();
    if (!raw) return '';
    if (raw.startsWith('/') || raw.startsWith('[')) {
        return raw;
    }
    return `/${raw}/`;
}

function cleanMeaningForDisplay(meaningValue) {
    return String(meaningValue ?? '')
        .replace(/（[^）]*(?:⇔|⇒\s*\d+)[^）]*）/g, '')
        .replace(/\([^)]*(?:⇔|⇒\s*\d+)[^)]*\)/g, '')
        .replace(/\s+([；;,，])/g, '$1')
        .replace(/^[；;,，]\s*/, '')
        .trim();
}

function renderVocabWordMarkup(word) {
    if (!word) return '';

    const posMap = {
        "名": "名詞",
        "動": "動詞",
        "形": "形容詞",
        "副": "副詞",
        "助": "助動詞",
        "接": "接続詞",
        "前": "前置詞",
        "代": "代名詞"
    };
    const senses = word.senses || [word];
    const fullPos = [...new Set(senses.map(sense => posMap[sense.pos] || sense.pos))].join(' / ');
    const pronunciations = [...new Set(senses.map(sense => formatIpaForDisplay(sense.ipa)).filter(Boolean))];
    const ipaDisplay = pronunciations.length <= 1 ? escapeHtml(pronunciations[0] || '')
        : pronunciations.map(ipa => `<span class="word-ipa-variant">${escapeHtml([...new Set(senses.filter(sense => formatIpaForDisplay(sense.ipa) === ipa).map(sense => sense.pos))].join('・'))} ${escapeHtml(ipa)}</span>`).join('');

    return `
                <div class="vocab-word-stack${word.__customWord ? ' my-custom-word-stack' : ''}">
                    <div class="word-pos-label">${escapeHtml(fullPos)}</div>
                    <div class="word-text-main" style="font-size: 42px; font-weight: bold; line-height: 1.2; text-align: center;">${String(word.word ?? '').split(/(\s+)/).map(part => /^\s*$/.test(part) ? escapeHtml(part) : `<span class="word-text-token">${escapeHtml(part)}</span>`).join('')}</div>
                    ${ipaDisplay ? `<div class="word-ipa">${ipaDisplay}</div>` : ''}
                </div>
            `;
}

// Display-only fitting: never modify the word, learning key or saved state.
var vocabWordLayoutFrame = null;
var vocabWordLayoutObserver = null;
var observedVocabWord = null;
var observedVocabWordWidth = 0;

function scheduleVocabWordFit() {
    if (vocabWordLayoutFrame !== null) return;
    vocabWordLayoutFrame = requestAnimationFrame(() => {
        vocabWordLayoutFrame = null;
        fitVocabWordText();
    });
}

function fitVocabWordText() {
    const content = document.getElementById('vocabWord');
    const text = content?.querySelector('.word-text-main');
    if (!text) return;
    if (observedVocabWord !== content) {
        vocabWordLayoutObserver?.disconnect();
        observedVocabWord = content;
        observedVocabWordWidth = content.getBoundingClientRect().width;
        if (window.ResizeObserver) {
            vocabWordLayoutObserver = new ResizeObserver(entries => {
                const entry = entries.find(item => item.target === observedVocabWord);
                // Ignore height-only changes caused by fitting or phrase wrapping.
                if (entry && Math.abs(entry.contentRect.width - observedVocabWordWidth) > 0.5) {
                    observedVocabWordWidth = entry.contentRect.width;
                    scheduleVocabWordFit();
                }
            });
            vocabWordLayoutObserver.observe(content);
        }
    }
    const availableWidth = text.clientWidth;
    if (!availableWidth) return; // A hidden card will be fitted when it becomes visible.
    text.classList.remove('word-text-overflow', 'word-text-tall');
    text.style.fontSize = '42px';
    const tokens = Array.from(text.querySelectorAll('.word-text-token'));
    const widestToken = Math.max(0, ...tokens.map(token => token.getBoundingClientRect().width));
    const fontSize = widestToken > availableWidth
        ? Math.max(24, Math.floor(42 * (availableWidth - 1) / widestToken * 10) / 10) : 42;
    text.style.fontSize = `${fontSize}px`;
    // Only extreme custom input needs horizontal scrolling; keep its first letter reachable.
    const overflowing = tokens.some(token => token.getBoundingClientRect().width > availableWidth);
    const tall = text.getBoundingClientRect().height > 180;
    text.classList.toggle('word-text-overflow', overflowing);
    text.classList.toggle('word-text-tall', tall);
    if (overflowing || tall) text.tabIndex = 0;
    else text.removeAttribute('tabindex');
    // Equal space above and below keeps the word itself at the card's center.
    const stack = text.closest('.vocab-word-stack');
    const pos = stack?.querySelector('.word-pos-label');
    const ipa = stack?.querySelector('.word-ipa');
    const sideHeight = Math.max(pos ? pos.getBoundingClientRect().height + 12 : 0,
        ipa ? ipa.getBoundingClientRect().height + parseFloat(getComputedStyle(ipa).marginTop) : 0);
    stack?.style.setProperty('--vocab-side-height', `${sideHeight}px`);
    stack?.style.setProperty('--vocab-word-height', `${text.getBoundingClientRect().height}px`);
}

window.addEventListener('resize', scheduleVocabWordFit);
document.fonts?.ready.then(scheduleVocabWordFit);
document.fonts?.addEventListener('loadingdone', scheduleVocabWordFit);

function renderMeaningMarkup(word) {
    const original = renderBaseMeaningMarkup(word);
    const note = window.MyWordbooks.studyNoteMarkup(word);
    return note ? `<div class="my-noted-meaning"><div class="my-original-meaning"><small>元の意味</small>${original}</div>${note}</div>` : original;
}

function renderBaseMeaningMarkup(word) {
    if (word?.senses?.length > 1) {
        return `<div class="merged-meanings">${word.senses.map(sense => `
            <section class="merged-sense">
                <div class="merged-sense-meaning"><span class="merged-pos">${escapeHtml(sense.pos)}</span><span>${escapeHtml(cleanMeaningForDisplay(sense.meaning).replace(/^【[名動形副助接前代冠数間限定]】\s*/, ''))}</span></div>
                ${sense.phrase ? `<div class="merged-phrase"><span>PHRASE</span>${escapeHtml(sense.phrase)}</div>` : ''}
            </section>`).join('')}</div>`;
    }
    const meaning = word?.__customWord ? String(word.meaning || '') : cleanMeaningForDisplay(word?.meaning);
    const phrase = String(word?.phrase ?? '').trim();
    const phraseLabel = `<span style="font-size: 11px; color: #999; text-transform: uppercase; letter-spacing: 1.5px; display: block; margin-bottom: 4px;">PHRASE</span>`;

    return `
                <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%;">
                    <div class="word-meaning-main${word?.__customWord ? ' my-custom-meaning' : ''}" style="font-size: 32px; font-weight: bold; color: #333; margin-bottom: 20px;">${escapeHtml(meaning)}</div>
                    ${phrase ? `
                        <div class="word-meaning-phrase" style="text-align: center; background: #f8f9fa; padding: 10px 20px; border-radius: 12px; border: 1px solid #eef0f5;">
                            ${phraseLabel}
                            <div style="font-size: 18px; color: #444; font-weight: 500;">${escapeHtml(phrase)}</div>
                        </div>
                    ` : ''}
                </div>
            `;
}

var currentExampleIndex = 0;

function renderWordExample(word) {
    currentExampleIndex = 0;
    document.getElementById('exampleSenseTabs')?.remove();
    const sentence = document.getElementById('exampleSentence');
    const senses = word?.senses || [];
    if (senses.length > 1) {
        const tabs = document.createElement('div');
        tabs.id = 'exampleSenseTabs';
        tabs.className = 'example-sense-tabs';
        const select = document.createElement('select');
        select.id = 'exampleSenseSelect';
        select.setAttribute('aria-label', '例文の用法');
        senses.forEach((sense, index) => {
            const option = document.createElement('option');
            option.value = String(index);
            option.textContent = `${sense.pos} · ${sense.phrase || cleanMeaningForDisplay(sense.meaning)}`;
            select.append(option);
        });
        select.addEventListener('change', () => selectWordExample(Number(select.value)));
        tabs.append(select);
        sentence.before(tabs);
    }
    sentence.textContent = (senses[0] || word)?.example || '';
    window.ExampleReading?.render(word);
    document.getElementById('cardsArea')?.classList.toggle('has-merged-word', senses.length > 1);
    document.getElementById('cardsArea')?.classList.toggle('has-custom-word', !!word?.__customWord);
}

function selectWordExample(index) {
    const senses = gameState.currentWord?.senses;
    if (!Number.isInteger(index) || !senses?.[index]) return;
    currentExampleIndex = index;
    document.getElementById('exampleSentence').textContent = senses[index].example || '';
    window.ExampleReading?.render(gameState.currentWord);
    const select = document.getElementById('exampleSenseSelect');
    if (select) select.value = String(index);
}

function markLearningContentReady() {
    document.getElementById('vocabWord')?.removeAttribute('aria-busy');
    document.getElementById('exampleSentence')?.removeAttribute('aria-busy');
}

var gameAudioContext = null; // Renamed to avoid collisions
var wordSpeechTimer = null;
var speechRequestToken = 0;
var preferredEnglishVoiceId = null;
const SPEECH_SETTINGS_KEY = 'vocabGame_speechSettings';
var speechSettings = { autoRead: true, volume: 1, showWordButton: true };
try {
    const savedSpeechSettings = JSON.parse(localStorage.getItem(SPEECH_SETTINGS_KEY));
    if (savedSpeechSettings && typeof savedSpeechSettings.autoRead === 'boolean') {
        speechSettings.autoRead = savedSpeechSettings.autoRead;
    }
    if (savedSpeechSettings && typeof savedSpeechSettings.volume === 'number' && Number.isFinite(savedSpeechSettings.volume)) {
        speechSettings.volume = Math.max(0, Math.min(1, savedSpeechSettings.volume));
    }
    if (savedSpeechSettings && typeof savedSpeechSettings.showWordButton === 'boolean') {
        speechSettings.showWordButton = savedSpeechSettings.showWordButton;
    }
} catch { /* Storage may be unavailable; keep the existing defaults. */ }

function updateSpeechSettings(changes) {
    if (typeof changes.autoRead === 'boolean') speechSettings.autoRead = changes.autoRead;
    if (typeof changes.showWordButton === 'boolean') speechSettings.showWordButton = changes.showWordButton;
    if (typeof changes.volume === 'number' && Number.isFinite(changes.volume)) {
        speechSettings.volume = Math.max(0, Math.min(1, changes.volume));
    }
    // Invalidate both queued and voice-loading speech before applying new settings.
    if (wordSpeechTimer) clearTimeout(wordSpeechTimer);
    wordSpeechTimer = null;
    speechRequestToken++;
    window.speechSynthesis?.cancel();
    try { localStorage.setItem(SPEECH_SETTINGS_KEY, JSON.stringify(speechSettings)); } catch { /* Session-only settings. */ }
    renderWordSpeechButton();
}

function renderWordSpeechButton() {
    const button = document.getElementById('wordSpeechBtn');
    if (!button) return;
    button.hidden = !speechSettings.showWordButton || !gameState.currentWord;
    button.disabled = !window.speechSynthesis || !window.SpeechSynthesisUtterance || speechSettings.volume === 0;
}
// A display-only preference: keep it outside learning saves, cloud sync and Undo.
const CARD_STATUS_VISIBLE_KEY = 'vocabGame_cardStatusVisible';
var cardStatusVisible = true;
try {
    cardStatusVisible = localStorage.getItem(CARD_STATUS_VISIBLE_KEY) !== 'false';
} catch { /* Storage may be unavailable; show the existing indicators by default. */ }

function renderCardStatusSettings(message = '') {
    const input = document.getElementById('cardStatusVisible');
    if (input) input.checked = cardStatusVisible;
    const status = document.getElementById('cardStatusSettingsStatus');
    if (status) status.textContent = message;
}

function setCardStatusVisible(visible) {
    if (typeof visible !== 'boolean') return;
    try {
        localStorage.setItem(CARD_STATUS_VISIBLE_KEY, String(visible));
    } catch {
        renderCardStatusSettings('保存できなかったため、変更前の設定に戻しました。');
        return;
    }
    cardStatusVisible = visible;
    updateQuestionReasonUI();
    renderCardStatusSettings('このブラウザに保存しました。');
}

const SHOW_MEANING_ON_CORRECT_KEY = 'vocabGame_showMeaningOnCorrect';
const ANSWER_MEANING_MODE_KEY = 'vocabGame_answerMeaningMode';
var answerMeaningMode = 'off';
var showMeaningOnCorrect = false;
try {
    const savedMode = localStorage.getItem(ANSWER_MEANING_MODE_KEY);
    answerMeaningMode = ['off', 'button', 'always'].includes(savedMode) ? savedMode
        : localStorage.getItem(SHOW_MEANING_ON_CORRECT_KEY) === 'true' ? 'always' : 'off';
    showMeaningOnCorrect = answerMeaningMode === 'always';
} catch { /* Keep the existing one-tap flow when storage is unavailable. */ }

function renderAnswerMeaningSettings(message = '') {
    const input = document.getElementById('showMeaningOnCorrect');
    if (input) input.checked = answerMeaningMode !== 'off';
    const choices = document.getElementById('answerMeaningChoices');
    if (choices) choices.hidden = answerMeaningMode === 'off';
    document.querySelectorAll('input[name="answerMeaningMode"]').forEach(input => {
        input.checked = input.value === answerMeaningMode;
    });
    const description = document.getElementById('answerMeaningDescription');
    if (description) {
        description.hidden = answerMeaningMode === 'off';
        description.textContent = answerMeaningMode === 'button'
            ? '目を押すと、正解にして意味を表示します。' : '確認後、カードか「次へ」をタップ。';
    }
    const status = document.getElementById('answerMeaningSettingsStatus');
    if (status) status.textContent = message;
}

function setShowMeaningOnCorrect(visible) {
    if (typeof visible !== 'boolean') return;
    setAnswerMeaningMode(visible ? 'always' : 'off');
}

function setAnswerMeaningEnabled(visible) {
    if (typeof visible !== 'boolean') return;
    setAnswerMeaningMode(visible ? 'button' : 'off');
}

function setAnswerMeaningMode(mode) {
    if (!['off', 'button', 'always'].includes(mode)) return;
    try {
        localStorage.setItem(ANSWER_MEANING_MODE_KEY, mode);
    } catch {
        renderAnswerMeaningSettings('保存できなかったため、変更前の設定に戻しました。');
        return;
    }
    answerMeaningMode = mode;
    showMeaningOnCorrect = mode === 'always';
    renderAnswerMeaningSettings();
    renderAnswerMeaningButton();
    window.renderLiveTutorial?.();
}

function renderAnswerMeaningButton() {
    const button = document.getElementById('answerMeaningBtn');
    if (!button) return;
    const visible = answerMeaningMode === 'button' && learningSessionStarted && !!gameState.currentWord;
    button.hidden = !visible;
    button.disabled = gameState.meaningCardFlipped;
    document.getElementById('vocabCard')?.classList.toggle('has-answer-meaning-button', visible);
}

function renderCorrectAnswerConfirmation(visible) {
    renderAnswerMeaningButton();
    document.getElementById('cardsArea')?.classList.toggle('has-answer-confirmation', visible);
    const card = document.getElementById('meaningCard');
    if (!card) return;
    card.classList.toggle('answer-confirmation', visible);
    document.getElementById('vocabCard')?.setAttribute('aria-label', visible ? '次の単語へ' : '英単語を正解として回答');
    const existing = card.querySelector('.answer-confirmation-actions');
    if (!visible) {
        existing?.remove();
        return;
    }
    if (existing) return;
    const actions = document.createElement('div');
    actions.className = 'answer-confirmation-actions';
    actions.innerHTML = `<span class="answer-confirmation-state" role="status"><span class="app-picto icon-check" aria-hidden="true"></span>正解</span>
        <button type="button" class="answer-confirmation-next">次へ<span aria-hidden="true">→</span></button>`;
    actions.querySelector('button').addEventListener('click', event => {
        event.stopPropagation();
        handleVocabCardClick();
    });
    card.append(actions);
}

// Browser preferences are separate from learning saves, cloud sync and Undo.
const REVIEW_RECOMMENDATION_KEY = 'vocabGame_reviewRecommendationEnabled';
const REVIEW_RECOMMENDATION_THRESHOLD = 100;
var reviewRecommendationEnabled = true;
var reviewRecommendationDismissed = false;
var reviewRecommendationPending = false;
var reviewRecommendationFrame = null;
try {
    reviewRecommendationEnabled = localStorage.getItem(REVIEW_RECOMMENDATION_KEY) !== 'false';
} catch { /* Show the optional recommendation by default. */ }

function renderReviewRecommendationSettings(message = '') {
    const input = document.getElementById('reviewRecommendationEnabled');
    if (input) input.checked = reviewRecommendationEnabled;
    const status = document.getElementById('reviewRecommendationSettingsStatus');
    if (status) status.textContent = message;
}

function setReviewRecommendationVisible(visible) {
    const notice = document.getElementById('reviewRecommendation');
    if (!notice) return;
    notice.style.display = visible ? 'flex' : 'none';
    notice.setAttribute('aria-hidden', String(!visible));
    notice.closest('#reviewProgressWrap')?.classList.toggle('has-review-recommendation', visible);
}

function renderReviewRecommendation(snapshot) {
    const notice = document.getElementById('reviewRecommendation');
    if (!notice) return;
    const total = snapshot.dueWords.length;
    if (total <= REVIEW_RECOMMENDATION_THRESHOLD) reviewRecommendationDismissed = false;
    const eligible = reviewRecommendationEnabled && !reviewRecommendationDismissed
        && total > REVIEW_RECOMMENDATION_THRESHOLD && gameState.reviewMode !== 'on';
    reviewRecommendationPending = eligible;
    if (!eligible) {
        setReviewRecommendationVisible(false);
        return;
    }
    // Wait for this question/answer render to finish; never interrupt a meaning reveal.
    if (reviewRecommendationFrame === null) {
        reviewRecommendationFrame = requestAnimationFrame(() => {
            reviewRecommendationFrame = null;
            maybeOpenReviewRecommendation();
        });
    }
}

function maybeOpenReviewRecommendation() {
    const notice = document.getElementById('reviewRecommendation');
    if (!notice || !reviewRecommendationPending || !reviewRecommendationEnabled
        || reviewRecommendationDismissed || gameState.reviewMode === 'on'
        || !learningSessionStarted || gameState.meaningCardFlipped) return;
    if (notice.style.display === 'flex') return;
    // Defer behind settings, tutorials, purchase prompts and intentional limits.
    if (getVisibleDismissibleModals().some(modal => modal !== notice)) return;
    if (Array.from(document.querySelectorAll('[aria-modal="true"], #trialOverlay, #forceUpdateModal'))
        .some(dialog => !notice.contains(dialog) && !dialog.hidden && dialog.getClientRects().length > 0)) return;
    reviewRecommendationPending = false;
    // This is a small, non-modal hint: don't move focus, lock scrolling or add history.
    setReviewRecommendationVisible(true);
}

function setReviewRecommendationEnabled(enabled) {
    if (typeof enabled !== 'boolean') return;
    try {
        localStorage.setItem(REVIEW_RECOMMENDATION_KEY, String(enabled));
    } catch {
        renderReviewRecommendationSettings('保存できなかったため、変更前の設定に戻しました。');
        return;
    }
    reviewRecommendationEnabled = enabled;
    renderReviewRecommendation(buildReviewQueueSnapshot());
    renderReviewRecommendationSettings('このブラウザに保存しました。');
}

window.dismissReviewRecommendation = function (restoreFocus = null) {
    reviewRecommendationDismissed = true;
    reviewRecommendationPending = false;
    const notice = document.getElementById('reviewRecommendation');
    const hadFocus = notice?.contains(document.activeElement);
    setReviewRecommendationVisible(false);
    // Safari can blur a tapped button before onclick; the explicit "later" choice still returns to study.
    if (restoreFocus === true || (restoreFocus !== false && hadFocus)) {
        focusWithoutScrolling(document.getElementById('vocabCard'));
    }
};

window.acceptReviewRecommendation = function () {
    // Only this explicit action changes the existing manual review mode.
    window.dismissReviewRecommendation();
    window.setReviewMode('on');
    focusWithoutScrolling(document.getElementById('vocabCard'));
};

document.addEventListener('click', event => {
    const notice = document.getElementById('reviewRecommendation');
    if (notice?.style.display === 'flex' && !notice.contains(event.target)
        && !getVisibleDismissibleModals().length) {
        // Let the same click operate the card/menu/control underneath, without stealing focus.
        window.dismissReviewRecommendation(false);
    }
}, { capture: true });

document.addEventListener('keydown', event => {
    const notice = document.getElementById('reviewRecommendation');
    if (event.key === 'Escape' && notice?.style.display === 'flex'
        && !getVisibleDismissibleModals().length) window.dismissReviewRecommendation();
});

var reviewShuffleStatusTimer = null;
var gameStateHistory = []; // Stack to store previous states
var learningSessionStarted = false;

function activateLearningSessionUI() {
    learningSessionStarted = true;
    lastTickTime = Date.now();
    const vocabCard = document.getElementById('vocabCard');
    const vocabWord = document.getElementById('vocabWord');
    const meaningCard = document.getElementById('meaningCard');
    vocabCard?.classList.remove('learning-start-ready');
    vocabCard?.setAttribute('aria-label', '英単語を正解として回答');
    vocabWord?.classList.remove('learning-start-prompt');
    vocabWord?.removeAttribute('data-learning-start');
    meaningCard?.removeAttribute('aria-disabled');
}

function showLearningStartPrompt() {
    renderCorrectAnswerConfirmation(false);
    window.WordIllustrations.resetPrevious();
    document.getElementById('exampleSenseTabs')?.remove();
    document.getElementById('cardsArea')?.classList.remove('has-merged-word');
    window.WordIllustrations?.clear();
    learningSessionStarted = false;
    gameState.currentWord = null;
    gameState.currentQuestionReason = null;
    gameState.isReviewWord = false;

    const vocabCard = document.getElementById('vocabCard');
    const vocabWord = document.getElementById('vocabWord');
    const meaningCard = document.getElementById('meaningCard');
    const meaningText = document.getElementById('meaningText');
    const exampleSentence = document.getElementById('exampleSentence');

    vocabCard?.classList.add('learning-start-ready');
    vocabCard?.setAttribute('aria-label', 'クリックして学習を開始');
    vocabWord?.classList.add('learning-start-prompt');
    vocabWord?.setAttribute('data-learning-start', 'true');
    if (vocabWord) vocabWord.textContent = 'クリックしてスタート';
    meaningCard?.classList.remove('flipped');
    meaningCard?.setAttribute('aria-disabled', 'true');
    if (meaningText) meaningText.textContent = '意味';
    if (exampleSentence) exampleSentence.textContent = '開始すると例文が表示されます';
    window.ExampleReading?.render(null);
    renderWordSpeechButton();
    markLearningContentReady();
    updateQuestionReasonUI();
}

function startLearningSession() {
    if (learningSessionStarted) return false;
    if (!ensureTrialAccess()) return false;
    activateLearningSessionUI();
    showNextWord();
    window.DailyStudy?.touch();
    return true;
}

window.startLearningSession = startLearningSession;

function cloneUndoValue(value) {
    if (value == null) return value;
    return typeof structuredClone === 'function'
        ? structuredClone(value)
        : JSON.parse(JSON.stringify(value));
}

function cloneDecksForUndo(decks) {
    if (!decks || typeof decks !== 'object') return decks;
    return Object.fromEntries(Object.entries(decks).map(([name, deck]) => [
        name,
        Array.isArray(deck) ? [...deck] : deck
    ]));
}

function captureWordProgress(key) {
    const lastKey = `${key}_last`;
    const hasOwn = (obj, property) => !!obj && Object.prototype.hasOwnProperty.call(obj, property);
    return {
        key,
        wordState: { exists: hasOwn(gameState.wordStates, key), value: gameState.wordStates[key] },
        srsEntry: { exists: hasOwn(gameState.srsData, key), value: cloneUndoValue(gameState.srsData?.[key]) },
        learnedInterval: {
            exists: hasOwn(gameState.learnedWordIntervals, key),
            value: gameState.learnedWordIntervals?.[key],
            lastExists: hasOwn(gameState.learnedWordIntervals, lastKey),
            lastValue: gameState.learnedWordIntervals?.[lastKey]
        },
        actionCounts: { ...gameState.actionCounts }
    };
}

function restoreWordProgress({ key, wordState, srsEntry, learnedInterval, actionCounts }) {
    gameState.actionCounts = { ...actionCounts };
    if (!key) return;
    if (wordState.exists) gameState.wordStates[key] = wordState.value;
    else delete gameState.wordStates[key];
    if (srsEntry.exists) gameState.srsData[key] = cloneUndoValue(srsEntry.value);
    else delete gameState.srsData[key];
    if (learnedInterval.exists) gameState.learnedWordIntervals[key] = learnedInterval.value;
    else delete gameState.learnedWordIntervals[key];
    const lastKey = `${key}_last`;
    if (learnedInterval.lastExists) gameState.learnedWordIntervals[lastKey] = learnedInterval.lastValue;
    else delete gameState.learnedWordIntervals[lastKey];
}

// Save current state to history (Max 1 step for now)
function saveState() {
    const currentWord = gameState.currentWord;
    const key = currentWord
        ? getWordKeySafe(currentWord, currentWord.__sourceLevel || gameState.currentLevel)
        : null;
    const stateSnapshot = {
        ...captureWordProgress(key),
        scalars: {
            currentMode: gameState.currentMode,
            currentLevel: gameState.currentLevel,
            currentWordIndex: gameState.currentWordIndex,
            currentWord: gameState.currentWord,
            globalQuestionCount: gameState.globalQuestionCount,
            meaningCardFlipped: gameState.meaningCardFlipped,
            isReviewWord: gameState.isReviewWord,
            currentQuestionReason: gameState.currentQuestionReason,
            lastShownWordKey: gameState.lastShownWordKey,
            mixCycleCounter: gameState.mixCycleCounter,
            vocabLevel: gameState.vocabLevel,
            wordsLearned: gameState.wordsLearned,
            lastReviewQueueHeadKey: gameState.lastReviewQueueHeadKey,
            lastReviewQueueCount: gameState.lastReviewQueueCount,
            pendingQueuePop: cloneUndoValue(gameState.pendingQueuePop)
        },
        reviewScore: cloneUndoValue(gameState.reviewScore),
        dailyStats: cloneUndoValue(gameState.dailyStats),
        dailyStudy: window.DailyStudy?.captureAnswer(key),
        reviewQueueOrder: gameState.reviewQueueWasShuffled ? [...gameState.reviewQueueShuffleOrder] : null,
        decks: cloneDecksForUndo(gameState.decks)
    };
    gameStateHistory.push(stateSnapshot);
    // Undo is intentionally one step; retaining older full snapshots only adds memory pressure.
    if (gameStateHistory.length > 1) {
        gameStateHistory.shift();
    }
    updateUndoButton();
}

// Restore last state
function undoLastAction() {
    if (gameStateHistory.length === 0) return;
    window.WordIllustrations.resetPrevious();

    const snapshot = gameStateHistory.pop();
    Object.assign(gameState, snapshot.scalars);
    restoreWordProgress(snapshot);
    gameState.reviewScore = snapshot.reviewScore;
    gameState.dailyStats = snapshot.dailyStats;
    gameState.decks = cloneDecksForUndo(snapshot.decks);

    if (snapshot.reviewQueueOrder?.length) {
        const order = gameState.reviewQueueWasShuffled ? gameState.reviewQueueShuffleOrder : snapshot.reviewQueueOrder;
        gameState.reviewQueueShuffleOrder = snapshot.reviewQueueOrder.includes(snapshot.key)
            ? [snapshot.key, ...order.filter(key => key !== snapshot.key)] : [...order];
        gameState.reviewQueueWasShuffled = true;
        persistReviewQueueShuffleOrder();
    }
    window.gameState = gameState;
    invalidateLearningProgressSnapshot();

    // Restore UI
    hideNoWordsMessage();
    showWord(gameState.currentWord);
    updateDisplay();
    updateUndoButton();

    // Re-apply current mode button styles if needed
    updateModeButtons();
    window.DailyStudy?.undoAnswer(snapshot.key, snapshot.dailyStudy);
    if (snapshot.key) {
        window.cloudSaveUndoKeys ||= new Set();
        window.cloudSaveUndoKeys.add(snapshot.key);
    }
    saveGame();
}

function updateUndoButton() {
    const btn = document.getElementById('undoBtn');
    if (btn) {
        btn.disabled = gameStateHistory.length === 0;
    }
}

// --- Trial System Config ---
var TRIAL_CONFIG = (typeof TRIAL_CONFIG !== 'undefined') ? TRIAL_CONFIG : {
    LIMIT_SECONDS: 480, // 8 minutes; retain today's elapsed time.

    STORAGE_KEY: "vocabGame_trialState_v2" // Changed key to force reset/migration if needed, or just keep same
};

var trialState = (typeof trialState !== 'undefined') ? trialState : {
    unlocked: false,
    lastPlayDate: null,
    playTimeSeconds: 0
};

var lastTickTime = (typeof lastTickTime !== 'undefined') ? lastTickTime : Date.now();

function isTrialLimitDisabledForLocalDevelopment() {
    return ['localhost', '127.0.0.1'].includes(window.location.hostname);
}

function hasValidPremiumAccess() {
    return !!(window.GameUtils && window.GameUtils.checkPremiumStatus());
}

function getTrialDateKey() {
    if (window.GameUtils && window.GameUtils.getJSTDateString) {
        return window.GameUtils.getJSTDateString();
    }
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function syncTrialUnlockState() {
    const unlocked = hasValidPremiumAccess();
    if (trialState.unlocked !== unlocked) {
        trialState.unlocked = unlocked;
        saveTrialState();
    }
    if (!unlocked && localStorage.getItem('vocabGame_isUnlocked') === 'true') {
        localStorage.setItem('vocabGame_isUnlocked', 'false');
    }
    return unlocked;
}

function resetTrialDayIfNeeded() {
    const today = getTrialDateKey();
    if (trialState.lastPlayDate === today) return false;

    trialState.lastPlayDate = today;
    if (!trialState.unlocked) trialState.playTimeSeconds = 0;
    saveTrialState();
    const overlay = document.getElementById('trialOverlay');
    if (overlay) overlay.style.display = 'none';
    return true;
}

// Initialize Trial
function initTrialSystem() {
    try {
        const savedTrial = localStorage.getItem(TRIAL_CONFIG.STORAGE_KEY);

        if (savedTrial) {
            try {
                const parsed = JSON.parse(savedTrial);
                trialState = { ...trialState, ...parsed };
            } catch (e) {
                console.error("Trial save corrupted", e);
            }
        }

        // Expose for debugging
        window.trialState = trialState;

        syncTrialUnlockState();
        resetTrialDayIfNeeded();

        // Initialize Tick Time
        lastTickTime = Date.now();

        // Toggle UI based on state
        updateTrialUI();

        // Check if already over limit
        checkTrialLimit();

        // Add Safety Saves
        window.addEventListener('beforeunload', saveTrialState);
        window.addEventListener('pagehide', saveTrialState); // Mobile safeguard
        window.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') saveTrialState();
        });

        // Start Timer Loop
        setInterval(updateTrialTimer, 1000);
    } catch (e) {
        console.error("Trial System Init Failed:", e);
        // Fallback: Start timer anyway to ensure limits enforced if possible
        setInterval(updateTrialTimer, 1000);
    }
}

function saveTrialState() {
    localStorage.setItem(TRIAL_CONFIG.STORAGE_KEY, JSON.stringify(trialState));
}

function updateTrialTimer() {
    refreshPlanAccess();
    syncTrialUnlockState();
    resetTrialDayIfNeeded();

    if (trialState.unlocked) {
        updateTrialUI(); // Ensure UI is hidden
        lastTickTime = Date.now();
        return;
    }

    if (!learningSessionStarted) {
        lastTickTime = Date.now();
        updateTrialUI();
        return;
    }

    const now = Date.now();
    const deltaSeconds = (now - lastTickTime) / 1000;
    lastTickTime = now;

    // Only count logical time flow. 
    if (deltaSeconds > 0) {
        // Cap absurdly large deltas (e.g. system clock change) to avoid instant lock
        // But we want to prevent cheating. 
        // For now, trust the delta unless it's > 1 day.
        trialState.playTimeSeconds += deltaSeconds;
    }

    // Save every ~5 seconds
    if (Math.floor(trialState.playTimeSeconds) % 5 === 0) {
        saveTrialState();
    }

    updateTrialUI();
    checkTrialLimit();
}

function updateTrialUI() {
    const timerDisplay = document.getElementById('trialTimerDisplay');
    if (!timerDisplay) return;

    const trialRow = document.getElementById('dailyStudyTrial');
    if (timerDisplay.hidden !== trialState.unlocked) {
        timerDisplay.hidden = trialState.unlocked;
        if (trialRow) trialRow.hidden = trialState.unlocked;
    }
    if (trialState.unlocked) return;

    const remaining = Math.max(0, TRIAL_CONFIG.LIMIT_SECONDS - Math.floor(trialState.playTimeSeconds));
    const m = Math.floor(remaining / 60);
    const s = Math.floor(remaining % 60);

    // Format mm:ss
    const time = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    const remainingLabel = document.getElementById('dailyStudyRemaining');
    if (remainingLabel && remainingLabel.textContent !== time) remainingLabel.textContent = time;
    if (timerDisplay.textContent === time) return;
    timerDisplay.textContent = time;
    timerDisplay.setAttribute('aria-label', `無料版の残り時間 ${time}`);

    // Warning color if low
    if (remaining < 60) {
        timerDisplay.style.color = '#d63031';
        timerDisplay.style.borderColor = '#d63031';
        timerDisplay.style.backgroundColor = 'rgba(214, 48, 49, 0.1)';
    } else {
        timerDisplay.style.color = '';
        timerDisplay.style.borderColor = '';
        timerDisplay.style.backgroundColor = '';
    }
}

function checkTrialLimit() {
    if (isTrialLimitDisabledForLocalDevelopment()) return false;
    if (syncTrialUnlockState()) return false;

    if (trialState.playTimeSeconds >= TRIAL_CONFIG.LIMIT_SECONDS) {
        trialState.playTimeSeconds = Math.max(trialState.playTimeSeconds, TRIAL_CONFIG.LIMIT_SECONDS);
        saveTrialState();
        showLockScreen();
        return true;
    }
    return false;
}

function showLockScreen() {
    if (isTrialLimitDisabledForLocalDevelopment()) return;
    const overlay = document.getElementById('trialOverlay');
    if (overlay.style.display !== 'flex') {
        overlay.style.display = 'flex';
    }
}

var lastPlanPremium = null;
function refreshPlanAccess() {
    const premium = hasValidPremiumAccess();
    const changed = lastPlanPremium !== null && lastPlanPremium !== premium;
    lastPlanPremium = premium;
    window.WordIllustrations.refreshAccessUI();
    if (!changed) return false;
    window.WordIllustrations.clear();
    window.WordIllustrations.resetPrevious();
    const gallery = document.getElementById('illustratedWordbookModal');
    if (gallery?.style.display === 'flex') window.WordIllustrations.openWordbook();
    gameState.decks = null;
    loadVocabularyForLevel();
    invalidateLearningProgressSnapshot();
    updateWordbookSelectionUI();
    updateLevelCurrentButton();
    if (document.getElementById('wordListModal')?.style.display === 'flex') renderWordList();
    showNextWord();
    return true;
}

function ensureTrialAccess() {
    if (checkTrialLimit()) return false;
    if (refreshPlanAccess()) return false;
    if (!window.WordIllustrations.canUseLevel(gameState.currentLevel)) {
        switchLevel('basic');
        return false;
    }
    if (gameState.currentLevel === 'illustrated' && gameState.currentWord &&
        !window.WordIllustrations.canUseWord(gameState.currentWord, 'illustrated', vocabularyDatabase)) {
        gameState.currentWord = null;
        gameState.decks = null;
        loadVocabularyForLevel();
        showNextWord();
        return false;
    }
    return true;
}

// Old unlockGame removed. Now using bridge function at bottom.

function init() {
    loadGame();
    window.MyWordbooks.restore();
    restoreLastLevelPreference();
    if (gameState.currentMode === 'all' && gameState.currentLevel !== 'my') gameState.currentMode = 'unlearned';

    // Ensure compatibility with old saves if level names changed
    if (!vocabularyDatabase[gameState.currentLevel] || !window.WordIllustrations.canUseLevel(gameState.currentLevel)
        || (gameState.currentLevel === 'my' && !window.MyWordbooks.getBook())) {
        gameState.currentLevel = 'basic';
        if (gameState.currentMode === 'all') gameState.currentMode = 'unlearned';
        gameState.currentWord = null;
        gameState.decks = null;
        persistLastLevel(gameState.currentLevel);
    }

    restoreReviewQueueShuffleOrder();

    document.addEventListener('click', () => {
        // Initialize audio context on first interaction
        if (!audioWakeLockSet) {
            enableAudioStayAwake();
        }
        if (typeof gameAudioContext !== 'undefined' && gameAudioContext && gameAudioContext.state === 'suspended') {
            gameAudioContext.resume();
        }
    }, { once: true }); // Only needs to run once

    // BUG FIX: Sync Level Buttons with Loaded State
    document.querySelectorAll('.level-btn').forEach(b => b.classList.remove('active'));
    const initialWbBtn = document.getElementById('wordbookBtn');
    if (initialWbBtn) initialWbBtn.classList.remove('active');
    // Check for standard level buttons
    const activeBtn = document.querySelector(`.level-btn[data-level="${gameState.currentLevel}"]`);
    if (activeBtn) {
        activeBtn.classList.add('active');
    } else if (isWordbookLevel(gameState.currentLevel)) {
        // Check for Wordbook button
        if (initialWbBtn) initialWbBtn.classList.add('active');
    }
    updateWordbookSelectionUI();
    updateLevelCurrentButton();

    setupEventListeners();
    setupPOSFilters(); // Need to call this to attach listeners to new checkboxes

    // MUST load vocabulary before updateDisplay
    if (vocabulary.length === 0 && vocabularyDatabase[gameState.currentLevel].length > 0) {
        loadVocabularyForLevel();
        // Fill omitted default states from compact cloud saves.
        initializeWordStates();
    }

    migrateSrsSchemaIfNeeded();
    bootstrapSrsFromWordStates();

    const initialReviewSnapshot = updateDisplay();
    // Initialize Daily Stats date if missing
    checkDailyReset();

    // Initialize Trial System (Time Limit)
    if (typeof initTrialSystem === 'function') {
        initTrialSystem();
    }

    showLearningStartPrompt(initialReviewSnapshot);
}

function getLocalDateKey(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function ensureReviewScoreState(today = getLocalDateKey()) {
    if (!gameState.reviewScore || typeof gameState.reviewScore !== 'object') {
        gameState.reviewScore = {};
    }

    const score = gameState.reviewScore;
    score.total = Number.isFinite(score.total) ? score.total : 0;
    score.todayPoints = Number.isFinite(score.todayPoints) ? score.todayPoints : 0;
    score.todayReviewed = Number.isFinite(score.todayReviewed) ? score.todayReviewed : 0;
    score.todayCorrect = Number.isFinite(score.todayCorrect) ? score.todayCorrect : 0;
    score.history = (score.history && typeof score.history === 'object') ? score.history : {};
    score.pendingEvents = Array.isArray(score.pendingEvents) ? score.pendingEvents : [];

    if (score.date !== today) {
        score.date = today;
        score.todayPoints = 0;
        score.todayReviewed = 0;
        score.todayCorrect = 0;
    }

    return score;
}

function getWeekStartDate(date = new Date()) {
    const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const mondayOffset = (result.getDay() + 6) % 7;
    result.setDate(result.getDate() - mondayOffset);
    return result;
}

function getReviewWeekKey(date = new Date()) {
    return getLocalDateKey(getWeekStartDate(date));
}

var reviewServerScoreState = null;

function getPendingReviewPoints() {
    const score = ensureReviewScoreState();
    return score.pendingEvents.reduce((total, event) => {
        const storedPoints = Number(event && event.points);
        if (Number.isFinite(storedPoints) && storedPoints > 0) return total + storedPoints;
        return total + calculateReviewEventPoints(
            event && event.outcome,
            event && event.previousIntervalDays
        );
    }, 0);
}

function applyServerReviewScore({
    todayKey,
    todayPoints,
    weekKey,
    weekPoints,
    userId = null
} = {}) {
    const normalizedTodayPoints = Number(todayPoints);
    const normalizedWeekPoints = Number(weekPoints);
    const hasTodayScore = todayKey === getLocalDateKey()
        && Number.isFinite(normalizedTodayPoints)
        && normalizedTodayPoints >= 0;
    const hasWeekScore = weekKey === getReviewWeekKey()
        && Number.isFinite(normalizedWeekPoints)
        && normalizedWeekPoints >= 0;
    if (!hasTodayScore && !hasWeekScore) {
        return false;
    }

    const previous = reviewServerScoreState
        && (!userId || !reviewServerScoreState.userId || reviewServerScoreState.userId === userId)
        ? reviewServerScoreState
        : {};
    reviewServerScoreState = {
        todayKey: hasTodayScore ? todayKey : previous.todayKey,
        todayPoints: hasTodayScore ? normalizedTodayPoints : previous.todayPoints,
        weekKey: hasWeekScore ? weekKey : previous.weekKey,
        weekPoints: hasWeekScore ? normalizedWeekPoints : previous.weekPoints,
        userId: userId || null
    };
    updateReviewScoreSummary();
    return true;
}

function hasCurrentServerReviewScore(periodKey, currentKey) {
    const currentUserId = window.firebaseAuth?.currentUser?.uid || null;
    return !!currentUserId
        && !!reviewServerScoreState
        && reviewServerScoreState[periodKey] === currentKey
        && (!reviewServerScoreState.userId || reviewServerScoreState.userId === currentUserId);
}

function getReviewTodayPoints() {
    const score = ensureReviewScoreState();
    if (hasCurrentServerReviewScore('todayKey', getLocalDateKey())) {
        return reviewServerScoreState.todayPoints + getPendingReviewPoints();
    }
    return score.todayPoints;
}

function getReviewWeekPoints() {
    const score = ensureReviewScoreState();
    const weekStart = getReviewWeekKey();
    if (hasCurrentServerReviewScore('weekKey', weekStart)) {
        return reviewServerScoreState.weekPoints + getPendingReviewPoints();
    }
    return Object.entries(score.history).reduce((total, [dateKey, day]) => {
        if (dateKey < weekStart) return total;
        return total + (Number(day && day.points) || 0);
    }, 0);
}

const REVIEW_AVATAR_IDS = Object.freeze(['hero', 'rose', 'blue', 'green', 'violet', 'auburn', 'dog', 'cat']);

function getReviewAvatarId() {
    const saved = localStorage.getItem('vocabGame_reviewAvatarId') || 'hero';
    return REVIEW_AVATAR_IDS.includes(saved) ? saved : 'hero';
}

function getReviewAvatarPath(avatarId = getReviewAvatarId()) {
    const safeId = REVIEW_AVATAR_IDS.includes(avatarId) ? avatarId : 'hero';
    return `assets/avatars/avatar-${safeId}.png`;
}

function ensureGuestPlayerName(uid = window.firebaseAuth?.currentUser?.uid || '') {
    const generated = window.getGuestRankingName
        ? window.getGuestRankingName(uid)
        : `ゲスト${String(uid || 'guest').slice(-4).padStart(4, '0')}`;
    playerName = generated;
    localStorage.setItem('vocabGame_playerName', generated);
    return generated;
}

function updateReviewScoreSummary() {
    ensureReviewScoreState();
    const today = document.getElementById('reviewScoreHeaderToday');
    const week = document.getElementById('reviewScoreHeaderWeek');
    const rank = document.getElementById('reviewRankHeader');
    const rankValue = Number(window.latestReviewRank || localStorage.getItem(`vocabGame_reviewRank_${getReviewWeekKey()}`));

    if (today) today.textContent = `${getReviewTodayPoints()}pt`;
    if (week) week.textContent = `${getReviewWeekPoints()}pt`;
    if (rank) rank.textContent = rankValue > 0 ? `${rankValue}位` : '--位';
}

function checkDailyReset() {
    const today = getLocalDateKey();
    ensureReviewScoreState(today);

    // Ensure dailyStats object exists
    if (!gameState.dailyStats) {
        gameState.dailyStats = { date: today, answers: 0 };
    }

    if (gameState.dailyStats.date !== today) {
        console.log("Resetting Daily Stats for new day:", today);

        gameState.dailyStats = {
            date: today
        };
        // Trigger save to persist the reset state
        saveGame();
    }
}



function setupEventListeners() {
    const fileInput = document.getElementById('fileInput');
    if (fileInput) {
        fileInput.addEventListener('change', handleFileUpload);
    }

    document.querySelectorAll('.level-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const level = btn.dataset.level;
            if (!level) return; // Skip buttons like Wordbook that don't switch level directly
            switchLevel(level);
            closeLevelSelector();
        });
    });

    document.addEventListener('click', (event) => {
        const selector = document.getElementById('levelContainer');
        const trigger = document.getElementById('levelCurrentBtn');
        if (!selector || !trigger) return;
        if (selector.contains(event.target) || trigger.contains(event.target)) return;
        closeLevelSelector();
    });

    document.querySelectorAll('.mode-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            if (btn.disabled) return;

            // In review ON mode, category selection is locked (non-intuitive otherwise)
            if (gameState.reviewMode === 'on') {
                gameState.currentMode = 'unlearned';
                showNextWord();
                saveGame();
                return;
            }

            const mode = btn.dataset.mode;
            gameState.currentMode = mode;
            updateModeButtons();
            showNextWord();
            saveGame();
        });
    });

    // POS Filter checkboxes
    setupPOSFilters();
    document.getElementById('speakerBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        speakCurrentExample();
    });

    document.getElementById('addWordsBtn').addEventListener('click', addNextWordSet);

    setupCardListeners();
}

function handleFileUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        const text = e.target.result;
        parseCSV(text);
    };
    reader.readAsText(file);
}

function parseCSV(text) {
    const lines = text.split('\n');
    const level = gameState.currentLevel;
    vocabularyDatabase[level] = [];

    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        // CSV format: word, meaning, pos, example, set
        // If 6 columns, assume 6th is phrase, otherwise fallback
        const parts = line.split(',');
        if (parts.length >= 5) {
            const wordObj = {
                word: parts[0].trim(),
                meaning: parts[1].trim(),
                pos: parts[2].trim(),
                example: parts[3].trim(),
                set: parseInt(parts[4].trim())
            };

            if (parts.length >= 6) {
                wordObj.phrase = parts[5].trim();
            } else {
                // Fallback logic if phrase is missing
                wordObj.phrase = wordObj.meaning;
            }

            vocabularyDatabase[level].push(wordObj);
        }
    }

    invalidateReviewWordIndex();
    invalidateLearningProgressSnapshot();
    loadVocabularyForLevel();
    initializeWordStates();
    document.getElementById('fileInfo').textContent = `${vocabularyDatabase[level].length}語を読み込みました`;
    showNextWord();
    saveGame();
}

function switchLevel(level) {
    if (level === 'my' && !window.MyWordbooks.getBook()) return;
    if (!window.WordIllustrations.requireLevel(level)) return;
    if (level === 'my' || gameState.currentLevel === 'my') {
        gameStateHistory = [];
        updateUndoButton();
    }
    window.WordIllustrations.resetPrevious();
    gameState.currentLevel = level;
    if (level !== 'my' && gameState.currentMode === 'all') gameState.currentMode = 'unlearned';
    invalidateLearningProgressSnapshot();
    // Keep the last-opened learning zone independent from cloud save timing.
    persistLastLevel(level);
    // v2.80: Reset Decks on Level Switch to prevent category mixing
    gameState.decks = null;

    document.querySelectorAll('.level-btn').forEach(b => b.classList.remove('active'));
    const wbBtn = document.getElementById('wordbookBtn');
    if (wbBtn) wbBtn.classList.remove('active');

    const targetBtn = document.querySelector(`.level-btn[data-level="${level}"]`);
    if (targetBtn) {
        targetBtn.classList.add('active');
    } else if (isWordbookLevel(level)) {
        // Highlight Wordbook button if we are in a special wordbook mode
        if (wbBtn) wbBtn.classList.add('active');
    }
    updateWordbookSelectionUI();
    updateLevelCurrentButton();
    closeLevelSelector();

    loadVocabularyForLevel();
    initializeWordStates();
    const reviewSnapshot = updateDisplay();
    showNextWord(reviewSnapshot);
    saveGame();
}

function isWordbookLevel(level) {
    return level === 'selection1400' || level === 'selection1900' || level === 'sys_2000' || level === 'illustrated' || level === 'my';
}

function updateWordbookSelectionUI() {
    window.WordIllustrations.refreshAccessUI();
    document.querySelectorAll('.wordbook-item-btn[data-level]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.level === gameState.currentLevel);
    });
    const wbBtn = document.getElementById('wordbookBtn');
    if (wbBtn) wbBtn.classList.toggle('active', isWordbookLevel(gameState.currentLevel));
}

const LEVEL_DISPLAY_LABELS = {
    junior: '中学',
    basic: '基礎',
    daily: '標準',
    exam1: '受験',
    selection1400: '単語帳',
    selection1900: '単語帳',
    sys_2000: '単語帳',
    illustrated: 'イラスト'
};

function updateLevelCurrentButton() {
    const label = document.getElementById('levelCurrentLabel');
    if (!label) return;
    label.textContent = gameState.currentLevel === 'my' ? 'マイ単語帳' : (LEVEL_DISPLAY_LABELS[gameState.currentLevel] || '基礎');
    window.MyWordbooks.refreshStudyUI();
}

function toggleLevelSelector(event) {
    if (event) event.stopPropagation();
    const isOpen = document.body.classList.toggle('level-selector-open');
    const trigger = document.getElementById('levelCurrentBtn');
    if (trigger) trigger.setAttribute('aria-expanded', String(isOpen));
}

function closeLevelSelector() {
    document.body.classList.remove('level-selector-open');
    const trigger = document.getElementById('levelCurrentBtn');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function resolveReferencedVocabularyWord(word, level) {
    if (word.senses?.length > 1) return { ...word };
    let processed = { ...word };
    if (word.ref && word.ref !== level) {
        let refCategory = word.ref;
        let refWordText = word.word;

        if (word.ref.includes(':')) {
            const parts = word.ref.split(':');
            refCategory = parts[0];
            refWordText = parts[1];
        }

        const refArray = vocabularyDatabase[refCategory];
        const refWord = Array.isArray(refArray)
            ? refArray.find(candidate => candidate.word === refWordText)
            : null;
        if (refWord) {
            processed = {
                ...word,
                meaning: refWord.meaning,
                phrase: refWord.phrase,
                example: refWord.example,
                pos: refWord.pos,
                ipa: word.ipa || refWord.ipa,
            };
        }
    }

    if (!processed.pos || processed.pos === 'unknown') {
        processed.pos = 'other';
    }
    if (!processed.meaning) {
        processed.meaning = '（データ準備中）';
    }
    return processed;
}

function loadVocabularyForLevel() {
    if (gameState.currentLevel === 'my') window.MyWordbooks.refreshCollection();
    if (!window.WordIllustrations.canUseLevel(gameState.currentLevel)) {
        gameState.currentLevel = 'basic';
        if (gameState.currentMode === 'all') gameState.currentMode = 'unlearned';
        gameState.decks = null;
        gameState.currentWord = null;
        persistLastLevel('basic');
    }
    if (gameState.currentLevel.startsWith('selection') || gameState.currentLevel === 'sys_2000') {
        const rawWords = vocabularyDatabase[gameState.currentLevel] || [];
        vocabulary = rawWords.map(v => resolveReferencedVocabularyWord(v, gameState.currentLevel)).filter(v => {
            // Always include if set is not a number (e.g. "system") or matches current level logic
            if (typeof v.set !== 'number') return true;
            return v.set <= gameState.vocabLevel;
        });

    } else {
        // Standard Categories (Basic, Daily, etc.)
        vocabulary = window.WordIllustrations.accessibleWords(gameState.currentLevel, vocabularyDatabase);
    }
    // Expose Total for UI Prediction
    gameState.currentLevelTotal = vocabulary.length;
    invalidateLearningProgressSnapshot();
}

function getWordSourceLevel(word, level) {
    return (word && word.__sourceLevel) || level;
}

function getWordKey(word, level) {
    return window.GameUtils.getWordKey(word, level, vocabularyDatabase);
}

function getWordKeySafe(word, levelHint) {
    return getWordKey(word, levelHint || gameState.currentLevel);
}

function initializeWordStates() {
    vocabulary.forEach(v => {
        const key = getWordKey(v, gameState.currentLevel);
        if (!gameState.wordStates[key]) {
            gameState.wordStates[key] = 'unlearned';
        }
        ensureSrsEntry(key);
    });
}

function ensureSrsEntry(key) {
    if (!gameState.srsData) gameState.srsData = {};
    if (!gameState.srsData[key]) {
        gameState.srsData[key] = {
            dueAt: Date.now(),
            stability: 1,
            successCount: 0,
            failCount: 0,
            streak: 0,
            lastReviewedAt: 0,
            reviewStep: 0,
            scheduledIntervalDays: 1,
            isRelearning: false,
            everWrong: false,
            firstTryPerfect: false
        };
    }
    return gameState.srsData[key];
}

function applyDueJitter(minutes) {
    // Spread same-day pileups: ±20%
    const ratio = 0.8 + (Math.random() * 0.4);
    return Math.max(5, Math.round(minutes * ratio));
}

const REVIEW_INTERVAL_DAYS = [1, 3, 7, 14, 30, 60];

function getReviewTiming(value = gameState.reviewTiming) {
    return ['short', 'standard', 'long'].includes(value) ? value : 'standard';
}

function getReviewTimingMultiplier() {
    return { short: 0.5, standard: 1, long: 2 }[getReviewTiming()];
}

function getRelearningMinutes(value = gameState.relearningMinutes) {
    return [5, 15, 30].includes(value) ? value : 5;
}

function renderReviewTiming(message = '') {
    const host = document.getElementById('reviewTimingSettings');
    if (!host) return;
    const timing = getReviewTiming();
    const label = { short: '短め', standard: '標準', long: '長め' }[timing];
    const minutes = getRelearningMinutes();
    document.getElementById('reviewTimingLabel').textContent = `${label}・${minutes}分`;
    host.querySelectorAll('[data-review-timing]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.reviewTiming === timing));
    });
    host.querySelectorAll('[data-relearning-minutes]').forEach(button => {
        button.setAttribute('aria-pressed', String(Number(button.dataset.relearningMinutes) === minutes));
    });
    const format = days => days < 1 ? `${days * 24}時間` : `${days}日`;
    const intervals = REVIEW_INTERVAL_DAYS.map(days => format(days * getReviewTimingMultiplier()));
    document.getElementById('reviewTimingExample').textContent = `最初の段階：約${intervals[0]}後`;
    document.getElementById('reviewTimingIntervals').textContent = intervals.join(' → ');
    document.getElementById('reviewTimingStatus').textContent = message;
}

function saveReviewTimingSetting(setting, next) {
    const previous = gameState[setting];
    if (next === previous) return;
    gameState[setting] = next;
    if (!saveGame()) {
        gameState[setting] = previous;
        renderReviewTiming('保存できなかったため、変更前の設定に戻しました。');
        return;
    }
    renderReviewTiming('保存しました。予定済みの復習日時は変わりません。');
}

window.selectReviewTiming = value => saveReviewTimingSetting('reviewTiming', getReviewTiming(value));
window.selectRelearningMinutes = value => saveReviewTimingSetting('relearningMinutes', getRelearningMinutes(value));

window.openReviewTimingSettings = function () {
    window.selectStudySettingsTab('review', false);
    const panel = document.getElementById('reviewTimingSettings');
    panel.open = true;
    panel.querySelector('summary').focus();
    panel.scrollIntoView({ block: 'nearest' });
};

function normalizeReviewIntervalDays(value) {
    const intervalDays = Math.max(1, Math.round(Number(value) || 1));
    return REVIEW_INTERVAL_DAYS.reduce((nearest, candidate) => (
        Math.abs(candidate - intervalDays) < Math.abs(nearest - intervalDays) ? candidate : nearest
    ), REVIEW_INTERVAL_DAYS[0]);
}

function getPreviousReviewIntervalDays(srsEntry) {
    if (!srsEntry || typeof srsEntry !== 'object') return 1;
    if (Number.isFinite(srsEntry.scheduledIntervalDays) && srsEntry.scheduledIntervalDays > 0) {
        return normalizeReviewIntervalDays(srsEntry.scheduledIntervalDays);
    }

    if (Number.isFinite(srsEntry.dueAt) && Number.isFinite(srsEntry.lastReviewedAt) && srsEntry.lastReviewedAt > 0) {
        const elapsedDays = (srsEntry.dueAt - srsEntry.lastReviewedAt) / (24 * 60 * 60 * 1000);
        if (elapsedDays > 0.5) {
            return REVIEW_INTERVAL_DAYS.reduce((nearest, candidate) => (
                Math.abs(candidate - elapsedDays) < Math.abs(nearest - elapsedDays) ? candidate : nearest
            ), REVIEW_INTERVAL_DAYS[0]);
        }
    }

    const step = Math.max(0, Math.min(REVIEW_INTERVAL_DAYS.length - 1, Number(srsEntry.reviewStep) || 0));
    return step > 0 ? REVIEW_INTERVAL_DAYS[step - 1] : 1;
}

function calculateReviewEventPoints(outcome, previousIntervalDays) {
    if (outcome === 'incorrect') return 1;
    if (outcome === 'relearning-correct') return 2;
    if (outcome !== 'scheduled-correct') return 0;

    const intervalDays = normalizeReviewIntervalDays(previousIntervalDays);
    if (intervalDays >= 60) return 7;
    if (intervalDays >= 30) return 6;
    if (intervalDays >= 14) return 5;
    if (intervalDays >= 7) return 4;
    return 3;
}

function createReviewScoreEventId() {
    const randomPart = Math.random().toString(36).slice(2, 10);
    return `${getLocalDateKey()}-${Date.now().toString(36)}-${randomPart}`;
}

function isScheduledReviewQuestion() {
    return gameState.currentQuestionReason === 'due-weak'
        || gameState.currentQuestionReason === 'due-learned';
}

function getReviewQuestionReasonForWord(key, state, manualReason = null) {
    if (state !== 'weak' && state !== 'learned') return manualReason;

    const dueAt = Number(ensureSrsEntry(key).dueAt);
    if (Number.isFinite(dueAt) && dueAt <= Date.now()) {
        return state === 'weak' ? 'due-weak' : 'due-learned';
    }
    return manualReason;
}

function pruneReviewScoreHistory(history, keepDays = 90) {
    const keys = Object.keys(history).sort();
    keys.slice(0, Math.max(0, keys.length - keepDays)).forEach(key => delete history[key]);
}

function awardReviewScore(key, isCorrect, previousIntervalDays) {
    if (!isScheduledReviewQuestion() || window.MyWordbooks.isCustomKey(key)) return 0;

    const today = getLocalDateKey();
    const s = ensureSrsEntry(key);
    const normalizedIntervalDays = normalizeReviewIntervalDays(previousIntervalDays);
    const outcome = !isCorrect
        ? 'incorrect'
        : (s.isRelearning === true ? 'relearning-correct' : 'scheduled-correct');
    const points = calculateReviewEventPoints(outcome, normalizedIntervalDays);
    if (points === 0) return 0;

    const score = ensureReviewScoreState(today);
    score.total += points;
    score.todayPoints += points;
    score.todayReviewed += 1;
    if (isCorrect) score.todayCorrect += 1;

    const day = score.history[today] || { points: 0, reviewed: 0, correct: 0 };
    day.points += points;
    day.reviewed += 1;
    if (isCorrect) day.correct += 1;
    score.history[today] = day;
    pruneReviewScoreHistory(score.history);

    score.pendingEvents.push({
        wordKey: key,
        eventId: createReviewScoreEventId(),
        outcome,
        isCorrect: !!isCorrect,
        previousIntervalDays: normalizedIntervalDays,
        earnedDate: today,
        points
    });
    if (score.pendingEvents.length > 200) {
        score.pendingEvents = score.pendingEvents.slice(-200);
    }

    s.lastReviewScoreDate = today;
    return points;
}

function updateSrsForWord(key, isCorrect, currentState = null) {
    const s = ensureSrsEntry(key);
    const now = Date.now();
    s.recentAnswers = [...getRecentAnswers(s), !!isCorrect].slice(-10);
    if (!isCorrect) delete s.legacyReviewState;
    if (s.recentAnswers.length > 0) delete s.legacyReviewState;

    // Table-based intervals (Anki-like cadence)
    // 1d -> 3d -> 7d -> 14d -> 30d -> 60d
    const STEP_MINUTES = REVIEW_INTERVAL_DAYS.map(days => days * 1440);

    if (isCorrect) {
        const prevTotal = (s.successCount || 0) + (s.failCount || 0);
        s.successCount = (s.successCount || 0) + 1;
        s.streak = (s.streak || 0) + 1;

        if (currentState === 'unlearned' && prevTotal === 0) {
            s.firstTryPerfect = true;
        }

        // Advance interval step on success
        s.reviewStep = Math.min(STEP_MINUTES.length - 1, (s.reviewStep || 0));
        const intervalMin = STEP_MINUTES[s.reviewStep];
        s.reviewStep = Math.min(STEP_MINUTES.length - 1, s.reviewStep + 1);

        // Keep stability for compatibility with existing UI/logic
        s.stability = Math.min(120, Math.max(1, (s.stability || 1) * 1.35));
        const jittered = applyDueJitter(intervalMin * getReviewTimingMultiplier());
        s.dueAt = now + jittered * 60 * 1000;
        // Keep the nominal SRS stage for the shared client/server score table.
        s.scheduledIntervalDays = Math.round(intervalMin / 1440);
        s.isRelearning = false;
    } else {
        s.failCount = (s.failCount || 0) + 1;
        s.streak = 0;
        s.everWrong = true;
        s.firstTryPerfect = false;

        // Quick relearn loop after fail
        s.reviewStep = Math.max(0, (s.reviewStep || 0) - 1);
        s.stability = Math.max(0.4, (s.stability || 1) * 0.6);
        s.dueAt = now + getRelearningMinutes() * 60 * 1000;
        s.scheduledIntervalDays = 1;
        s.isRelearning = true;
    }

    s.lastReviewedAt = now;
}

function isReviewLevelEnabledForWord(word, level) {
    if (gameState.currentLevel === 'my') return vocabularyDatabase.my.some(item => getWordKey(item, 'my') === getWordKey(word, level));
    const active = gameState.activeReviewLevels || [];
    return active.includes(getWordSourceLevel(word, level));
}

function renderReviewLevelCheckboxes() {
    const host = document.getElementById('reviewLevelCheckboxes');
    if (!host) return;

    const defs = [
        ['junior', '中学'],
        ['basic', '基礎'],
        ['daily', '標準'],
        ['exam1', '受験'],
        ['selection1400', '1400'],
        ['selection1900', '1900'],
        ['sys_2000', 'Sys2000'],
    ];

    host.innerHTML = '';
    const myScope = gameState.currentLevel === 'my';
    const myScopeNote = document.getElementById('myWordbookReviewScopeNote');
    if (myScopeNote) myScopeNote.hidden = !myScope;
    defs.forEach(([key, label]) => {
        const checked = (gameState.activeReviewLevels || []).includes(key);
        const wrap = document.createElement('label');
        wrap.className = 'study-review-level-chip';
        wrap.innerHTML = `<input type="checkbox" data-review-level="${key}" ${checked ? 'checked' : ''} ${myScope ? 'disabled' : ''}> <span>${label}</span>`;
        host.appendChild(wrap);
    });

    host.querySelectorAll('input[data-review-level]').forEach(el => {
        el.addEventListener('change', () => {
            const selected = Array.from(host.querySelectorAll('input[data-review-level]:checked')).map(i => i.dataset.reviewLevel);
            gameState.activeReviewLevels = selected.length ? selected : ['daily', 'exam1'];
            resetReviewQueueShuffleOrder();
            saveGame();
            const reviewSnapshot = buildReviewQueueSnapshot();
            updateReviewQueueBadge(reviewSnapshot);
            updateReviewProgressUI(reviewSnapshot);
            renderMasterySettings();
        });
    });
}

window.openStudyModeModal = function () {
    const m = document.getElementById('studyModeModal');
    if (m) {
        renderMasterySettings();
        renderReviewTiming();
        renderReviewLevelCheckboxes();
        renderCardStatusSettings();
        renderAnswerMeaningSettings();
        renderReviewRecommendationSettings();
        window.WordIllustrations.renderVisibilitySettings();
        updateReviewProgressUI();
        const content = m.querySelector('.study-mode-modal-content');
        if (content) content.scrollTop = 0;
        window.selectStudySettingsTab('questions', false);
        // Menu items disappear on open; return focus to their visible trigger on close.
        const opener = document.activeElement;
        if (opener === document.body || opener?.closest('#otherMenuDropdown')) {
            focusWithoutScrolling(document.getElementById('otherMenuBtn'));
        }
        m.style.display = 'flex';
    }
};

window.closeStudyModeModal = function () {
    const m = document.getElementById('studyModeModal');
    if (m) m.style.display = 'none';
};

window.toggleDueOnlyMode = function (event) {
    if (event) event.stopPropagation();
    const order = ['off', 'random', 'on'];
    const cur = order.includes(gameState.reviewMode) ? gameState.reviewMode : 'random';
    window.setReviewMode(order[(order.indexOf(cur) + 1) % order.length]);
};

window.changeInlineReviewMode = function (mode) {
    // A native picker can change the selection without a click (keyboard or iOS).
    if (reviewRecommendationPending || document.getElementById('reviewRecommendation')?.style.display === 'flex') {
        window.dismissReviewRecommendation(false);
    }
    window.setReviewMode(mode);
};

window.setReviewMode = function (mode, preserveAll = false) {
    if (!['off', 'random', 'on'].includes(mode)) return;
    if (gameState.currentMode === 'all' && !preserveAll) gameState.currentMode = 'unlearned';
    gameState.reviewMode = mode;
    updateModeButtons();
    const reviewSnapshot = buildReviewQueueSnapshot();
    updateReviewQueueBadge(reviewSnapshot);
    // Reflect the selected mode immediately instead of relying on the next question render.
    updateReviewProgressUI(reviewSnapshot);
    saveGame();
    showNextWord(reviewSnapshot);
};

window.openReviewLevelSettings = function () {
    const all = ['junior', 'basic', 'daily', 'exam1', 'selection1400', 'selection1900', 'sys_2000'];
    const current = (gameState.activeReviewLevels || all).join(',');
    const raw = prompt('復習対象レベルをカンマ区切りで入力\n例: daily,exam1\n利用可能: ' + all.join(','), current);
    if (raw === null) return;
    const set = raw.split(',').map(s => s.trim()).filter(Boolean);
    const valid = set.filter(v => all.includes(v));
    gameState.activeReviewLevels = valid.length ? valid : ['daily', 'exam1'];
    saveGame();
    updateReviewQueueBadge();
    alert('復習対象: ' + gameState.activeReviewLevels.join(', '));
};

function getAccuracyStatsByKey(key) {
    const s = ensureSrsEntry(key);
    let success = s.successCount || 0;
    let fail = s.failCount || 0;

    // Migration fallback
    if (success + fail === 0) {
        const state = gameState.wordStates[key];
        if (state === 'perfect') {
            success = 1; fail = 0;
        } else if (state === 'learned') {
            success = 1; fail = 1;
        } else if (state === 'weak') {
            success = 0; fail = 1;
        }
    }

    const total = success + fail;
    const rate = total > 0 ? Math.round((success / total) * 100) : null;
    return { success, fail, total, rate };
}

function deriveStateFromAccuracy(key) {
    return getRecentReviewState(key, getMasteryThreshold());
}

function getAccuracyTagInfoByKey(key) {
    const s = ensureSrsEntry(key);
    const size = getReviewWindowSize();
    const answers = getRecentAnswers(s).slice(-size);
    const count = answers.filter(Boolean).length;
    const state = getRecentReviewState(key, getMasteryThreshold());
    const text = answers.length === 0
        ? '回答記録なし'
        : `直近${answers.length}回：${count}/${answers.length}正解（${Math.round(count * 100 / answers.length)}%）`;
    return { text, color: state === 'perfect' ? '#b8860b' : state === 'learned' ? '#25865d' : '#b94a48' };
}

function getRecentAnswers(entry) {
    return Array.isArray(entry?.recentAnswers)
        ? entry.recentAnswers.filter(value => typeof value === 'boolean').slice(-10) : [];
}

function getReviewWindowSize(value = gameState.reviewWindowSize) {
    return value === 10 ? 10 : 5;
}

function getMasteryThreshold(value = gameState.masteryThreshold, size = getReviewWindowSize()) {
    const valid = [80, 90, 100].includes(value) ? value : 80;
    return size === 5 && valid === 90 ? 100 : valid;
}

function getRecentReviewState(key, threshold) {
    const entry = gameState.srsData?.[key] || {};
    const size = getReviewWindowSize();
    const answers = getRecentAnswers(entry).slice(-size);
    if (answers.length === 0) return gameState.wordStates[key] || 'unlearned';
    // A mistake stays weak until answered correctly.
    if (entry.isRelearning) return 'weak';
    const correct = answers.filter(Boolean).length;
    if (correct * 100 >= getMasteryThreshold(threshold) * answers.length) return 'perfect';
    return correct * 2 >= answers.length ? 'learned' : 'weak';
}

function migrateRecentReviewHistory() {
    gameState.reviewWindowSize = getReviewWindowSize();
    gameState.masteryThreshold = getMasteryThreshold();
    Object.entries(gameState.wordStates || {}).forEach(([key, state]) => {
        if (state === 'unlearned') return;
        const entry = ensureSrsEntry(key);
        if (!Array.isArray(entry.recentAnswers)) entry.legacyReviewState = state;
        entry.recentAnswers = getRecentAnswers(entry);
        if (entry.recentAnswers.length > 0) delete entry.legacyReviewState;
        gameState.wordStates[key] = getRecentReviewState(key, gameState.masteryThreshold);
    });
    invalidateLearningProgressSnapshot();
}

function renderMasterySettings(message = '') {
    const size = getReviewWindowSize();
    const value = getMasteryThreshold();
    const number = document.getElementById('masteryThresholdValue');
    if (!number) return;
    number.textContent = `${size * value / 100} / ${size}回`;
    const summary = document.getElementById('masterySettingsSummary');
    if (summary) summary.textContent = `直近${size}回・${value}%`;
    document.getElementById('masteryThresholdExplanation').textContent = `直近${size}回で${size * value / 100}回以上正解（${value}%）`;
    document.querySelectorAll('[data-review-window]').forEach(button => {
        button.setAttribute('aria-pressed', String(Number(button.dataset.reviewWindow) === size));
    });
    document.querySelectorAll('[data-mastery-threshold]').forEach(button => {
        const threshold = Number(button.dataset.masteryThreshold);
        button.hidden = size === 5 && threshold === 90;
        button.setAttribute('aria-pressed', String(threshold === value));
        button.querySelector('strong').textContent = `${Math.ceil(size * threshold / 100)}回`;
        button.querySelector('small').textContent = `${threshold}%`;
    });
    document.querySelector('.mastery-options').style.gridTemplateColumns = `repeat(${size === 5 ? 2 : 3}, 1fr)`;
    let total = 0, due = 0;
    const candidates = ensureReviewWordIndex();
    const now = Date.now();
    Object.entries(gameState.wordStates || {}).forEach(([key, state]) => {
        if (state === 'unlearned' || isRetiredWordByKey(key)) return;
        const inScope = gameState.currentLevel === 'my'
            ? vocabularyDatabase.my.some(word => getWordKey(word, 'my') === key && isWordAllowedByPOS(word))
            : (candidates.get(key) || []).some(item => (gameState.activeReviewLevels || []).includes(item.level)
                && isWordAllowedByPOS(item.word));
        if (!inScope) return;
        if (!['weak', 'learned'].includes(state)) return;
        total++;
        if (gameState.srsData[key]?.dueAt <= now) due++;
    });
    document.getElementById('masteryChangePreview').textContent = message;
    document.getElementById('masteryPendingNotice').textContent = `回答が${size}回未満なら、回答済みの回数で判定します。`;
    document.getElementById('masteryPendingNotice').hidden = false;
    document.getElementById('masteryTargetPreview').textContent = `${total}語`;
    document.getElementById('masteryDuePreview').textContent = `${due}語`;
}

window.selectMasteryThreshold = function (value) {
    commitMasterySettings(getReviewWindowSize(), value);
};

window.selectReviewWindow = function (size) {
    commitMasterySettings(getReviewWindowSize(size), getMasteryThreshold());
};

function commitMasterySettings(size, value) {
    const threshold = getMasteryThreshold(value, size);
    if (size === getReviewWindowSize() && threshold === getMasteryThreshold()) return;
    const previous = {
        size: getReviewWindowSize(), threshold: getMasteryThreshold(),
        states: { ...gameState.wordStates }
    };
    gameState.reviewWindowSize = size;
    gameState.masteryThreshold = threshold;
    const migrated = [];
    let returned = 0, graduated = 0;
    Object.keys(gameState.wordStates).forEach(key => {
        const next = deriveStateFromAccuracy(key);
        if (gameState.wordStates[key] === 'perfect' && next !== 'perfect') returned++;
        if (gameState.wordStates[key] !== 'perfect' && next === 'perfect') graduated++;
        gameState.wordStates[key] = next;
        const entry = gameState.srsData[key];
        if (entry?.legacyReviewState && getRecentAnswers(entry).length > 0) {
            migrated.push([key, entry.legacyReviewState]);
            delete entry.legacyReviewState;
        }
    });
    if (!saveGame()) {
        gameState.reviewWindowSize = previous.size;
        gameState.masteryThreshold = previous.threshold;
        gameState.wordStates = previous.states;
        migrated.forEach(([key, state]) => { gameState.srsData[key].legacyReviewState = state; });
        renderMasterySettings('保存できなかったため、設定を元に戻しました。');
        return;
    }
    gameState.decks = { weak: [], learned: [], perfect: [], unlearned: [] };
    gameStateHistory.length = 0;
    invalidateLearningProgressSnapshot();
    resetReviewQueueShuffleOrder();
    updateDisplay();
    updateModeButtons();
    updateUndoButton();
    updateCardAccuracyUI();
    const adjusted = size === 5 && previous.threshold === 90
        ? '5回では90%を選べないため、5回すべて正解に設定しました。' : '';
    renderMasterySettings(`保存しました。復習対象へ ${returned}語 ／ 完璧へ ${graduated}語。${adjusted}`);
}

const QUESTION_REASON_INFO = {
    'due-weak': { text: '苦手の復習', tone: 'weak' },
    'due-learned': { text: '得意の定着チェック', tone: 'learned' },
    'manual-weak': { text: '苦手から出題', tone: 'weak' },
    'manual-learned': { text: '得意から出題', tone: 'learned' },
    'manual-perfect': { text: '完璧から出題', tone: 'perfect' }
};

function updateCardAccuracyUI() {
    const card = document.getElementById('vocabCard');
    if (!card) return;
    card.querySelector('.card-accuracy')?.remove();
    if (!cardStatusVisible) return;
    const word = gameState.currentWord;
    if (!word) return;
    const key = getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel);
    const answers = getRecentAnswers(gameState.srsData?.[key]).slice(-getReviewWindowSize());
    if (!answers.length) return;
    const correct = answers.filter(Boolean).length;
    const rate = correct * 100 / answers.length;
    const label = document.createElement('span');
    label.className = 'card-accuracy';
    label.textContent = `${Math.round(rate)}%`;
    label.dataset.tone = rate >= getMasteryThreshold() ? 'perfect' : rate >= 50 ? 'learned' : 'weak';
    label.title = `直近${answers.length}回の正答率：${correct}/${answers.length}正解`;
    label.setAttribute('aria-label', label.title);
    card.appendChild(label);
}

function updateQuestionReasonUI() {
    renderAnswerMeaningButton();
    updateCardAccuracyUI();
    const label = document.getElementById('questionReasonLabel');
    if (!label) return;

    const info = QUESTION_REASON_INFO[gameState.currentQuestionReason];
    if (!cardStatusVisible || !gameState.isReviewWord || !info) {
        label.style.display = 'none';
        label.textContent = '';
        label.removeAttribute('data-tone');
        return;
    }

    label.textContent = info.text;
    label.dataset.tone = info.tone;
    label.style.display = 'inline-flex';
}

const WORD_LIST_LEVELS = [
    ['junior', '中学', 'A1'],
    ['basic', '基礎', 'A2'],
    ['daily', '標準', 'B1'],
    ['exam1', '受験', 'B2'],
    ['illustrated', 'イラスト', '名詞']
];

const WORD_LIST_FILTERS = [
    ['all', 'すべて'],
    ['unlearned', '未学習'],
    ['weak', '苦手'],
    ['learned', '得意'],
    ['perfect', '完璧']
];

const WORD_LIST_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

const WORD_LIST_POS_ORDER = ['名', '動', '形', '副', '助', '前', '接', '代', 'other'];

const WORD_LIST_POS_CLASS = {
    '名': 'word-list-pos-noun',
    '動': 'word-list-pos-verb',
    '形': 'word-list-pos-adj',
    '副': 'word-list-pos-adv',
    '助': 'word-list-pos-aux',
    '前': 'word-list-pos-prep',
    '接': 'word-list-pos-conj',
    '代': 'word-list-pos-pron',
    'other': 'word-list-pos-other'
};

const WORD_LIST_POS_LABEL = {
    '名': '名',
    '動': '動',
    '形': '形',
    '副': '副',
    '助': '助',
    '前': '前',
    '接': '接',
    '代': '代',
    'other': '他'
};

const WORD_LIST_MODES = ['en-ja', 'ja-en', 'both'];

function readWordListMode() {
    try {
        const saved = localStorage.getItem('vocabGame_wordListMode');
        if (WORD_LIST_MODES.includes(saved)) return saved;
        if (localStorage.getItem('vocabGame_wordListShowMeaning') === 'true') return 'both';
    } catch { /* The list also works without browser storage. */ }
    return 'en-ja';
}

var wordListState = {
    level: 'basic',
    filter: 'all',
    sort: 'abc',
    page: 0,
    cardMode: readWordListMode(),
    searchOpen: false,
    query: ''
};

const WORD_LIST_PAGE_SIZE = 20;
const wordListCollator = new Intl.Collator('en', { sensitivity: 'base' });
let wordListShuffleOrder = null;
let wordListItems = [];
let wordListSelection = null;

function normalizeWordListLevel(level) {
    if (level === 'my' && window.MyWordbooks.getBook() && window.WordIllustrations.canUseLevel('my')) return level;
    return WORD_LIST_LEVELS.some(([key]) => key === level) ? level : 'basic';
}

function getWordListStateForKey(key) {
    return gameState.wordStates[key] || 'unlearned';
}

function renderWordListControls() {
    const level = normalizeWordListLevel(wordListState.level);
    const levels = window.MyWordbooks.getBook() && window.WordIllustrations.canUseLevel('my') ? [...WORD_LIST_LEVELS, ['my', 'マイ単語帳', '']] : WORD_LIST_LEVELS;
    const levelInfo = levels.find(([key]) => key === level) || WORD_LIST_LEVELS[1];
    const levelWords = window.WordIllustrations.accessibleWords(level, vocabularyDatabase);
    const filterCounts = levelWords.reduce((counts, word) => {
        const state = getWordListStateForKey(getWordKey(word, level));
        counts.all += 1;
        if (Object.prototype.hasOwnProperty.call(counts, state)) counts[state] += 1;
        return counts;
    }, { all: 0, unlearned: 0, weak: 0, learned: 0, perfect: 0 });

    const levelHost = document.getElementById('wordListLevelTabs');
    if (levelHost) {
        levelHost.innerHTML = levels.map(([key, label, cefr]) => `
            <button type="button" class="word-list-level-btn ${wordListState.level === key ? 'active' : ''}"
                aria-pressed="${wordListState.level === key}" onclick="setWordListLevel('${key}')">
                ${escapeHtml(label)} <span>${escapeHtml(cefr)}</span>
            </button>
        `).join('');
    }

    const filterHost = document.getElementById('wordListFilterRow');
    if (filterHost) {
        filterHost.innerHTML = WORD_LIST_FILTERS.map(([key, label]) => `
            <button type="button" class="word-list-chip word-list-chip-${key} ${wordListState.filter === key ? 'active' : ''}"
                aria-pressed="${wordListState.filter === key}" onclick="setWordListFilter('${key}')">
                <span class="word-list-chip-label"><span class="word-list-state-dot" aria-hidden="true"></span>${escapeHtml(label)}</span>
                <span class="word-list-chip-count">${filterCounts[key].toLocaleString()}</span>
            </button>
        `).join('');
    }

    const meta = document.getElementById('wordListMeta');
    if (meta) {
        meta.textContent = `${levelInfo[1]} ${levelInfo[2]} ・ ${levelWords.length.toLocaleString()}語`;
    }

    document.getElementById('wordListSort').value = wordListState.sort;

    const searchRow = document.getElementById('wordListSearchRow');
    if (searchRow) searchRow.style.display = wordListState.searchOpen ? 'flex' : 'none';

    const searchInput = document.getElementById('wordListSearchInput');
    if (searchInput && searchInput.value !== wordListState.query) {
        searchInput.value = wordListState.query;
    }

    const alphabet = document.getElementById('wordListAlphabet');
    if (alphabet && !alphabet.childElementCount) {
        alphabet.innerHTML = WORD_LIST_LETTERS.map(letter => `
            <button type="button" onclick="jumpWordListToLetter('${letter}')">${letter}</button>
        `).join('');
    }
}

function getSortedWordListItems() {
    const level = normalizeWordListLevel(wordListState.level);
    const query = String(wordListState.query || '').trim().toLowerCase();
    let words = window.WordIllustrations.accessibleWords(level, vocabularyDatabase);

    // Keep the list's order independent of the learning deck, even while filtering.
    if (wordListState.sort === 'shuffle') {
        if (wordListShuffleOrder?.length !== words.length) {
            wordListShuffleOrder = createShuffledDeck(words.map((_, i) => i));
        }
        words = wordListShuffleOrder.map(i => words[i]);
    }

    words = words.filter(word => {
        const key = getWordKey(word, level);
        const state = getWordListStateForKey(key);
        if (wordListState.filter !== 'all' && state !== wordListState.filter) return false;

        if (!query) return true;
        const haystack = [
            word.word,
            ...(word.senses || [word]).flatMap(sense => [cleanMeaningForDisplay(sense.meaning), sense.phrase, sense.pos])
        ].join(' ').toLowerCase();
        return haystack.includes(query);
    });

    if (wordListState.sort === 'shuffle') return words;

    words.sort((a, b) => {
        if (wordListState.sort === 'pos') {
            const ai = WORD_LIST_POS_ORDER.indexOf(a.pos || 'other');
            const bi = WORD_LIST_POS_ORDER.indexOf(b.pos || 'other');
            const apos = ai === -1 ? WORD_LIST_POS_ORDER.length : ai;
            const bpos = bi === -1 ? WORD_LIST_POS_ORDER.length : bi;
            if (apos !== bpos) return apos - bpos;
        }
        return wordListCollator.compare(a.word || '', b.word || '');
    });

    return words;
}

function wordListPosBadge(pos, label = WORD_LIST_POS_LABEL[pos] || pos) {
    const posClass = WORD_LIST_POS_CLASS[pos] || WORD_LIST_POS_CLASS.other;
    return `<span class="word-list-pos-badge ${posClass}">${escapeHtml(label)}</span>`;
}

function renderWordList(view = null) {
    const modal = document.getElementById('wordListModal');
    if (!modal || modal.style.display === 'none') return;

    renderWordListControls();
    // A status change cannot reorder the unfiltered list. Keep its cards and focus in place.
    if (view && wordListState.filter === 'all') {
        const card = document.querySelector('#wordListGrid .is-selected');
        if (card) {
            const state = getWordListStateForKey(card.dataset.wordListKey);
            for (const [name] of WORD_LIST_FILTERS) {
                card.classList.toggle('word-list-card-state-' + name, name === state);
            }
            return;
        }
    }
    wordListItems = getSortedWordListItems();
    const pages = Math.ceil(wordListItems.length / WORD_LIST_PAGE_SIZE);
    const select = document.getElementById('wordListPage');
    select.innerHTML = Array.from({ length: pages }, (_, i) =>
        `<option value="${i}">${i + 1} / ${pages}</option>`
    ).join('') || '<option value="0">0 / 0</option>';
    select.disabled = pages < 2;

    const initials = new Set(wordListItems.map(word => word.word.trim().charAt(0).toUpperCase()));
    document.querySelectorAll('#wordListAlphabet button').forEach(button => {
        button.disabled = !initials.has(button.textContent);
    });
    changeWordListPage(view?.page ?? 0);
    if (view) {
        const grid = document.getElementById('wordListGrid');
        grid.querySelectorAll('.word-list-flashcard').forEach(card => {
            if (view.revealed.has(card.dataset.wordListKey)) card.setAttribute('aria-pressed', 'true');
        });
        grid.scrollTop = view.scrollTop;
        updateWordListCardReset();
    }
}

function changeWordListPage(page) {
    closeWordListAlphabet();
    const last = Math.max(0, Math.ceil(wordListItems.length / WORD_LIST_PAGE_SIZE) - 1);
    wordListState.page = Math.max(0, Math.min(page, last));
    document.getElementById('wordListPage').value = wordListState.page;
    document.getElementById('wordListPrev').disabled = wordListState.page === 0;
    document.getElementById('wordListNext').disabled = wordListState.page === last;
    renderWordListPage();
}

function renderWordListPage(keepPosition = false) {
    const grid = document.getElementById('wordListGrid');
    const { level, page, cardMode } = wordListState;
    const anchor = keepPosition && grid.scrollTop > 0
        ? Array.from(grid.children).findIndex(card => card.offsetTop + card.offsetHeight > grid.scrollTop + 1) : 0;
    for (const button of document.getElementById('wordListDirections').children) {
        button.setAttribute('aria-pressed', String(cardMode === button.dataset.direction));
    }

    const start = page * WORD_LIST_PAGE_SIZE;
    const words = wordListItems.slice(start, start + WORD_LIST_PAGE_SIZE);
    const position = document.getElementById('wordListPosition');
    position.textContent = words.length ? `${start + 1}–${start + words.length}語` : '0語';

    const both = cardMode === 'both';
    grid.innerHTML = words.map(word => {
        const key = getWordKey(word, level);
        const state = getWordListStateForKey(key);
        const pos = word.pos || 'other';
        const posLabel = word.senses ? [...new Set(word.senses.map(sense => sense.pos))].join('/') : undefined;
        const lengthClass = word.word.length >= 13 ? 'word-list-word-xl' : word.word.length >= 10 ? 'word-list-word-long' : '';
        const english = `<span class="word-list-card-word ${lengthClass}">${escapeHtml(word.word)}</span>${wordListPosBadge(pos, posLabel)}`;
        const meaning = (word.senses || [word]).map(sense => {
            const text = cleanMeaningForDisplay(sense.meaning).replace(/^【[名動形副助接前代冠数間限定]】\s*/, '');
            const label = word.senses && both ? `${sense.pos}：` : '';
            const badge = both ? '' : wordListPosBadge(sense.pos || pos);
            return `<span class="word-list-card-meaning">${escapeHtml(label + (text || sense.phrase || ''))}${badge}</span>`;
        }).join(both ? ' ／ ' : '');
        const japanese = `<span class="word-list-definitions">${meaning}</span>`;
        const stateClass = 'word-list-card-state-' + escapeHtml(state);
        if (both) {
            return `
                <button type="button" class="word-list-card ${stateClass}" data-word-list-key="${escapeHtml(key)}" aria-pressed="false">
                    <span class="word-list-card-primary">${english}</span>
                    ${japanese}
                </button>
            `;
        }
        const [front, back] = cardMode === 'en-ja' ? [english, japanese] : [japanese, english];
        return `
            <button type="button" class="word-list-card ${stateClass} word-list-flashcard" data-word-list-key="${escapeHtml(key)}" aria-pressed="false">
                <span class="word-list-card-primary">${front}</span>
                <span class="word-list-card-primary">${back}</span>
            </button>
        `;
    }).join('') || '<div class="word-list-empty">条件に合う単語がありません</div>';
    showWordListSelection(null);
    updateWordListCardReset();
    grid.scrollTop = anchor > 0 ? grid.children[anchor].offsetTop : 0;
}

window.setWordListCardMode = function (mode) {
    if (!WORD_LIST_MODES.includes(mode) || mode === wordListState.cardMode) return;
    wordListState.cardMode = mode;
    closeWordListAlphabet();
    renderWordListPage(true);
    try {
        localStorage.setItem('vocabGame_wordListMode', mode);
    } catch { /* Keep the selected mode for this session. */ }
};

function updateWordListCardReset() {
    const reset = document.getElementById('wordListCardReset');
    reset.disabled = !document.querySelector('#wordListGrid [aria-pressed="true"]');
    reset.textContent = reset.disabled ? 'タップで確認' : 'すべて隠す';
    reset.hidden = !wordListItems.length || wordListState.cardMode === 'both';
}

window.resetWordListCards = function () {
    document.querySelectorAll('#wordListGrid [aria-pressed="true"]').forEach(card => {
        card.setAttribute('aria-pressed', 'false');
    });
    showWordListSelection(null);
    updateWordListCardReset();
};

function showWordListSelection(selection, message = '') {
    wordListSelection = selection;
    const grid = document.getElementById('wordListGrid');
    const selected = selection?.key;
    for (const card of grid.querySelectorAll('.word-list-card')) {
        const active = card.dataset.wordListKey === selected;
        card.classList.toggle('is-selected', active);
        if (wordListState.cardMode === 'both') card.setAttribute('aria-pressed', String(active));
    }
    const undo = Boolean(selection?.undo);
    const weak = selected && getWordListStateForKey(selected) === 'weak';
    const actionable = Boolean(selection && (undo || !weak));
    const shuffled = wordListState.sort === 'shuffle';
    document.getElementById('wordListAlphaButton').hidden = actionable || shuffled;
    document.getElementById('wordListReshuffle').hidden = actionable || !shuffled;
    document.getElementById('wordListPosition').hidden = Boolean(selection);
    const summary = document.getElementById('wordListSelection');
    const action = document.getElementById('wordListWeakAction');
    summary.hidden = !selection;
    action.hidden = !actionable;
    if (!selection) return;

    const status = message || (undo ? '追加済み' : weak ? 'すでに苦手' : '選択中');
    summary.setAttribute('aria-label', `${selection.word}、${status}。選択を解除`);
    summary.title = selection.word;
    document.getElementById('wordListSelectedWord').textContent = selection.word;
    document.getElementById('wordListSelectedStatus').textContent = status;
    action.classList.toggle('is-undo', undo);
    document.getElementById('wordListWeakLabel').textContent = undo ? '取り消す' : '苦手に追加';
    document.getElementById('wordListWeakNote').hidden = undo;
}

window.dismissWordListSelection = function () {
    const card = document.querySelector('#wordListGrid .is-selected');
    showWordListSelection(null);
    (card || document.getElementById('wordListPage')).focus({ preventScroll: true });
};

function captureWordListView() {
    const grid = document.getElementById('wordListGrid');
    const revealed = grid.querySelectorAll('.word-list-flashcard[aria-pressed="true"]');
    return {
        page: wordListState.page,
        scrollTop: grid.scrollTop,
        revealed: new Set(Array.from(revealed, card => card.dataset.wordListKey))
    };
}

window.commitWordListWeak = function (event) {
    const selection = wordListSelection;
    if (!selection || event?.detail > 1 || document.getElementById('wordListModal').style.display !== 'flex') return;
    const { key, word, undo } = selection;
    if (!undo && (!ensureTrialAccess() || wordListSelection !== selection)) return;
    const previous = getWordListStateForKey(key);
    if (undo) {
        // Never apply a stale undo to a newly loaded account or a newer answer.
        if (undo.owner !== gameState.srsData || previous !== 'weak' ||
            undo.reviewedAt !== gameState.srsData[key]?.lastReviewedAt) return renderWordList();
    } else if (previous === 'weak' || !findWordListItemByKey(wordListState.level, key)) {
        return renderWordList();
    }

    const before = captureWordProgress(key);
    const view = undo?.view || captureWordListView();
    const current = gameState.currentWord;
    const onStudyCard = current && getWordKeySafe(current, current.__sourceLevel || gameState.currentLevel) === key;
    const previousLevel = gameState.vocabLevel;
    if (undo) restoreWordProgress(undo.before);
    else recordIncorrectWord(key, previous);
    const next = getWordListStateForKey(key);
    applyLearningProgressStateChange(key, previous, next);
    gameState.vocabLevel = buildLearningProgressSnapshot().worldLevel;
    if (!saveGame()) {
        restoreWordProgress(before);
        invalidateLearningProgressSnapshot();
        gameState.vocabLevel = previousLevel;
        showWordListSelection(selection, '保存失敗');
        return;
    }

    let pending = null;
    if (undo) {
        gameStateHistory = undo.history;
        gameState.decks = undo.decks;
        if (undo.queue && undo.scope === getReviewQueueShuffleScope()) {
            gameState.reviewQueueShuffleOrder = undo.queue;
            gameState.reviewQueueWasShuffled = true;
            persistReviewQueueShuffleOrder();
        }
        if (onStudyCard) {
            gameState.currentQuestionReason = undo.reason;
            gameState.isReviewWord = undo.isReview;
        }
        window.cloudSaveUndoKeys ||= new Set();
        window.cloudSaveUndoKeys.add(key);
        window.DailyStudy?.undoAnswer(key, undo.daily);
    } else {
        pending = {
            owner: gameState.srsData, reviewedAt: gameState.srsData[key].lastReviewedAt,
            before, view, daily: window.DailyStudy?.captureAnswer(key),
            history: gameStateHistory, decks: gameState.decks,
            queue: gameState.reviewQueueWasShuffled ? [...gameState.reviewQueueShuffleOrder] : null,
            scope: getReviewQueueShuffleScope(),
            reason: gameState.currentQuestionReason, isReview: gameState.isReviewWord
        };
        // An older study-screen undo would also rewind this answer's counters.
        gameStateHistory = [];
        const deck = gameState.decks?.[previous];
        if (deck?.length) {
            const remaining = deck.filter(item => getWordKeySafe(item, item.__sourceLevel || gameState.currentLevel) !== key);
            gameState.decks = { ...gameState.decks, [previous]: remaining };
        }
        if (onStudyCard) {
            gameState.currentQuestionReason = null;
            gameState.isReviewWord = false;
        }
        window.DailyStudy?.recordAnswer(key, previous, next);
    }
    updateUndoButton();
    updateDisplay(null, view);
    if (onStudyCard) updateQuestionReasonUI();
    showWordListSelection({ key, word, undo: pending }, undo ? '取消済み' : '');
    if (event?.detail === 0) focusWithoutScrolling(document.getElementById('wordListWeakAction'));
};

function bindWordListCards() {
    const grid = document.getElementById('wordListGrid');
    if (grid.dataset.bound) return;
    grid.addEventListener('click', event => {
        const card = event.target.closest('.word-list-card');
        if (!card) return;
        closeWordListAlphabet();
        const reveal = card.getAttribute('aria-pressed') !== 'true';
        card.setAttribute('aria-pressed', String(reveal));
        showWordListSelection(reveal ? {
            key: card.dataset.wordListKey,
            word: card.querySelector('.word-list-card-word').textContent
        } : null);
        updateWordListCardReset();
    });
    grid.dataset.bound = 'true';
}

function closeWordListAlphabet() {
    const alphabet = document.getElementById('wordListAlphabet');
    const button = document.getElementById('wordListAlphaButton');
    if (alphabet) alphabet.style.display = 'none';
    if (button) button.setAttribute('aria-expanded', 'false');
}

function findWordListItemByKey(level, key) {
    return window.WordIllustrations.accessibleWords(level, vocabularyDatabase).find(word => getWordKey(word, level) === key) || null;
}

window.openWordListModal = function () {
    wordListState.level = normalizeWordListLevel(gameState.currentLevel);
    wordListShuffleOrder = null;
    const modal = document.getElementById('wordListModal');
    if (!modal) return;
    if (modal.parentElement !== document.body) document.body.appendChild(modal);
    modal.style.display = 'flex';
    bindWordListCards();
    renderWordList();
};

window.closeWordListModal = function () {
    const modal = document.getElementById('wordListModal');
    if (modal) modal.style.display = 'none';
    wordListItems = [];
    wordListSelection = null;
    wordListShuffleOrder = null;
    closeWordListAlphabet();
};

window.setWordListLevel = function (level) {
    wordListState.level = normalizeWordListLevel(level);
    wordListShuffleOrder = null;
    renderWordList();
};

window.setWordListFilter = function (filter) {
    wordListState.filter = WORD_LIST_FILTERS.some(([key]) => key === filter) ? filter : 'all';
    renderWordList();
};

window.setWordListSort = function (sort) {
    wordListState.sort = ['pos', 'shuffle'].includes(sort) ? sort : 'abc';
    wordListShuffleOrder = null;
    renderWordList();
};

window.toggleWordListAlphabet = function () {
    const alphabet = document.getElementById('wordListAlphabet');
    const button = document.getElementById('wordListAlphaButton');
    if (!alphabet || !button) return;
    const opening = alphabet.style.display === 'none';
    alphabet.style.display = opening ? 'grid' : 'none';
    button.setAttribute('aria-expanded', opening ? 'true' : 'false');
};

window.jumpWordListToLetter = function (letter) {
    const targetLetter = String(letter || '').toUpperCase();
    if (!WORD_LIST_LETTERS.includes(targetLetter)) return;

    if (wordListState.sort !== 'abc') {
        wordListState.sort = 'abc';
        renderWordList();
    }

    const index = wordListItems.findIndex(word => word.word.trim().toUpperCase().startsWith(targetLetter));
    closeWordListAlphabet();
    if (index < 0) return;
    changeWordListPage(Math.floor(index / WORD_LIST_PAGE_SIZE));
    const card = document.getElementById('wordListGrid').children[index % WORD_LIST_PAGE_SIZE];
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'nearest' });
    const position = document.getElementById('wordListPosition');
    position.textContent = `${targetLetter} · ${position.textContent}`;
};

window.toggleWordListSearch = function () {
    wordListState.searchOpen = !wordListState.searchOpen;
    if (!wordListState.searchOpen) wordListState.query = '';
    renderWordList();
    if (wordListState.searchOpen) {
        setTimeout(() => {
            const input = document.getElementById('wordListSearchInput');
            if (input) input.focus();
        }, 0);
    }
};

window.setWordListSearch = function (value) {
    wordListState.query = value || '';
    renderWordList();
};

window.clearWordListSearch = function () {
    wordListState.query = '';
    wordListState.searchOpen = false;
    renderWordList();
};

window.openWordFromList = function (level, key) {
    const safeLevel = normalizeWordListLevel(decodeURIComponent(level || ''));
    const decodedKey = decodeURIComponent(key || '');
    const word = findWordListItemByKey(safeLevel, decodedKey);
    if (!word) return;
    if (!ensureTrialAccess()) return;
    window.WordIllustrations.resetPrevious();
    activateLearningSessionUI();

    if (gameState.currentLevel !== safeLevel) {
        if (safeLevel === 'my' || gameState.currentLevel === 'my') {
            gameStateHistory = [];
            updateUndoButton();
        }
        gameState.currentLevel = safeLevel;
        if (safeLevel !== 'my' && gameState.currentMode === 'all') gameState.currentMode = 'unlearned';
        invalidateLearningProgressSnapshot();
        persistLastLevel(safeLevel);
        gameState.decks = null;
        document.querySelectorAll('.level-btn').forEach(b => b.classList.remove('active'));
        const activeBtn = document.querySelector(`.level-btn[data-level="${safeLevel}"]`);
        if (activeBtn) activeBtn.classList.add('active');
        const wbBtn = document.getElementById('wordbookBtn');
        if (wbBtn) wbBtn.classList.remove('active');
        updateWordbookSelectionUI();
        updateLevelCurrentButton();
        loadVocabularyForLevel();
        initializeWordStates();
    }

    const state = gameState.wordStates[decodedKey];
    const questionReason = getReviewQuestionReasonForWord(decodedKey, state);
    hideNoWordsMessage();
    gameState.isReviewWord = questionReason === 'due-weak' || questionReason === 'due-learned';
    gameState.currentQuestionReason = questionReason;
    gameState.currentWordIndex = 0;
    gameState.currentWord = word;
    gameState.lastShownWordKey = getWordKey(word, safeLevel);
    showWord(word);
    updateDisplay();
    saveGame();
    closeWordListModal();
};

function isRetiredWordByKey(key) {
    const s = ensureSrsEntry(key);
    return !!(s.firstTryPerfect && !s.everWrong);
}

var reviewWordIndexByKey = null;
const renderedReviewSnapshots = new WeakMap();
const KNOWN_POS_VALUES = new Set(['名', '動', '形', '副', '助', '前', '接', '代']);

function invalidateReviewWordIndex() {
    reviewWordIndexByKey = null;
}

function ensureReviewWordIndex() {
    if (reviewWordIndexByKey) return reviewWordIndexByKey;

    const byKey = new Map();
    Object.entries(vocabularyDatabase || {}).forEach(([level, words]) => {
        if (!Array.isArray(words)) return;
        words.forEach((rawWord, wordOrder) => {
            if (!rawWord || !rawWord.word) return;
            const resolved = isWordbookLevel(level)
                ? resolveReferencedVocabularyWord(rawWord, level)
                : rawWord;
            const word = { ...resolved, __sourceLevel: level };
            const key = getWordKeySafe(word, level);
            const entries = byKey.get(key) || [];
            entries.push({ level, word, wordOrder });
            byKey.set(key, entries);
        });
    });
    reviewWordIndexByKey = byKey;
    return reviewWordIndexByKey;
}

function isWordAllowedByPOS(word, activeFilters = null) {
    const filters = activeFilters || new Set(gameState.posFilters || []);
    if (filters.size === 0) return false;
    return (word.senses || [word]).some(sense => {
        const pos = sense.pos || 'other';
        return filters.has(pos) || (!KNOWN_POS_VALUES.has(pos) && filters.has('other'));
    });
}

function getReviewQueueCandidatesAcrossLevels() {
    if (gameState.currentLevel === 'my') {
        return vocabularyDatabase.my.flatMap((word, wordOrder) => {
            const key = getWordKey(word, 'my');
            const state = gameState.wordStates[key];
            return ['weak', 'learned'].includes(state) && !isRetiredWordByKey(key) && isWordAllowedByPOS(word)
                ? [{ word, key, state, queueOrder: 0, wordOrder }] : [];
        });
    }
    const levels = gameState.activeReviewLevels || [];
    const activeRank = new Map(levels.map((level, index) => [level, index]));
    const activeFilters = new Set(gameState.posFilters || []);
    const wordIndex = ensureReviewWordIndex();
    const out = [];

    Object.entries(gameState.wordStates || {}).forEach(([key, state]) => {
        if (state !== 'weak' && state !== 'learned') return;
        if (isRetiredWordByKey(key)) return;

        const entries = wordIndex.get(key);
        if (!entries) return;
        let selected = null;
        let selectedRank = Number.POSITIVE_INFINITY;
        entries.forEach(entry => {
            if (!window.WordIllustrations.canUseWord(entry.word, entry.level, vocabularyDatabase)) return;
            // This curated book reviews only its own nouns, using shared history.
            if (gameState.currentLevel === 'illustrated') {
                if (entry.level === 'illustrated') { selected = entry; selectedRank = 0; }
                return;
            }
            const rank = activeRank.get(entry.level);
            if (rank === undefined || rank >= selectedRank) return;
            selected = entry;
            selectedRank = rank;
        });
        if (!selected || !isWordAllowedByPOS(selected.word, activeFilters)) return;
        out.push({
            word: selected.word,
            key,
            state,
            queueOrder: selectedRank,
            wordOrder: selected.wordOrder
        });
    });

    return out;
}

function buildReviewQueueSnapshot() {
    const now = Date.now();
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);
    const endMs = endOfDay.getTime();
    const startOfTomorrow = endMs + 1;
    const endOfTomorrow = new Date(endOfDay);
    endOfTomorrow.setDate(endOfTomorrow.getDate() + 1);
    const endTomorrowMs = endOfTomorrow.getTime();

    let dueNow = 0;
    let dueToday = 0;
    let dueTomorrow = 0;
    const weakDue = [];
    const learnedDue = [];

    getReviewQueueCandidatesAcrossLevels().forEach(item => {
        const s = ensureSrsEntry(item.key);
        if (s.dueAt <= now) dueNow++;
        if (s.dueAt <= endMs) dueToday++;
        if (s.dueAt >= startOfTomorrow && s.dueAt <= endTomorrowMs) dueTomorrow++;
        if (s.dueAt <= now) {
            const dueItem = {
                word: item.word,
                key: item.key,
                dueAt: s.dueAt || 0,
                queueOrder: item.queueOrder,
                wordOrder: item.wordOrder
            };
            if (item.state === 'weak') weakDue.push(dueItem);
            else learnedDue.push(dueItem);
        }
    });

    const byDue = (a, b) => (
        (a.dueAt - b.dueAt)
        || (a.queueOrder - b.queueOrder)
        || (a.wordOrder - b.wordOrder)
    );
    weakDue.sort(byDue);
    learnedDue.sort(byDue);

    const dueItems = applyReviewQueueShuffleOrder([...weakDue, ...learnedDue]);

    return {
        dueWords: dueItems.map(item => item.word),
        stats: { dueNow, dueToday, dueTomorrow }
    };
}

const REVIEW_QUEUE_SHUFFLE_STORAGE_KEY = 'vocabGame_reviewQueueShuffle_v1';
var reviewQueueShuffleStoredValue = null;
var reviewQueueShuffleScope = null;

function getReviewQueueShuffleScope() {
    const level = gameState.currentLevel;
    const scope = level === 'my' ? ['my', gameState.activeMyWordbookId]
        : level === 'illustrated' ? ['illustrated'] : ['review', gameState.activeReviewLevels || []];
    return JSON.stringify([scope, [...(gameState.posFilters || [])].sort()]);
}

function restoreReviewQueueShuffleOrder() {
    gameState.reviewQueueShuffleOrder = [];
    gameState.reviewQueueWasShuffled = false;
    reviewQueueShuffleStoredValue = null;
    reviewQueueShuffleScope = null;
    try {
        const raw = localStorage.getItem(REVIEW_QUEUE_SHUFFLE_STORAGE_KEY);
        reviewQueueShuffleStoredValue = raw;
        if (!raw) return;
        const saved = JSON.parse(raw);
        if (!saved || saved.scope !== getReviewQueueShuffleScope() || !Array.isArray(saved.order)) return;
        gameState.reviewQueueShuffleOrder = [...new Set(saved.order.filter(key => typeof key === 'string' && key))];
        gameState.reviewQueueWasShuffled = gameState.reviewQueueShuffleOrder.length > 0;
        reviewQueueShuffleScope = saved.scope;
    } catch (error) {
        console.warn('Review shuffle order could not be restored.');
    }
}

function persistReviewQueueShuffleOrder() {
    const order = gameState.reviewQueueShuffleOrder;
    const value = order.length ? JSON.stringify({ scope: getReviewQueueShuffleScope(), order }) : null;
    if (value === reviewQueueShuffleStoredValue) return true;
    try {
        if (value) localStorage.setItem(REVIEW_QUEUE_SHUFFLE_STORAGE_KEY, value);
        else localStorage.removeItem(REVIEW_QUEUE_SHUFFLE_STORAGE_KEY);
        reviewQueueShuffleStoredValue = value;
        reviewQueueShuffleScope = order.length ? getReviewQueueShuffleScope() : null;
        return true;
    } catch (error) {
        console.warn('Review shuffle order could not be saved.');
        return false;
    }
}

function resetReviewQueueShuffleOrder() {
    gameState.reviewQueueShuffleOrder = [];
    gameState.reviewQueueWasShuffled = false;
    persistReviewQueueShuffleOrder();
}

function applyReviewQueueShuffleOrder(items) {
    const savedOrder = Array.isArray(gameState.reviewQueueShuffleOrder)
        ? gameState.reviewQueueShuffleOrder
        : [];
    if (savedOrder.length === 0) return items;
    if (reviewQueueShuffleScope !== getReviewQueueShuffleScope()) {
        resetReviewQueueShuffleOrder();
        return items;
    }
    if (items.length === 0) {
        resetReviewQueueShuffleOrder();
        return items;
    }

    const itemByKey = new Map(items.map(item => [item.key, item]));
    const usedKeys = new Set();
    const ordered = [];

    savedOrder.forEach(key => {
        const item = itemByKey.get(key);
        if (!item || usedKeys.has(key)) return;
        ordered.push(item);
        usedKeys.add(key);
    });
    items.forEach(item => {
        if (usedKeys.has(item.key)) return;
        ordered.push(item);
        usedKeys.add(item.key);
    });

    gameState.reviewQueueShuffleOrder = ordered.map(item => item.key);
    persistReviewQueueShuffleOrder();
    return ordered;
}

function getDisplayedReviewKey() {
    const word = gameState.currentWord;
    return gameState.isReviewWord && word
        ? getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel)
        : null;
}

function showReviewShuffleStatus(message) {
    const statuses = document.querySelectorAll('#reviewShuffleStatus, #studyModeShuffleStatus');
    if (statuses.length === 0) return;
    statuses.forEach(status => {
        status.textContent = message;
        status.classList.add('is-visible');
    });
    if (reviewShuffleStatusTimer) clearTimeout(reviewShuffleStatusTimer);
    reviewShuffleStatusTimer = setTimeout(() => {
        statuses.forEach(status => status.classList.remove('is-visible'));
    }, 1800);
}

window.shuffleReviewQueue = function (event) {
    if (event) event.stopPropagation();
    const snapshot = buildReviewQueueSnapshot();
    const dueWords = snapshot.dueWords;
    const currentKey = getDisplayedReviewKey();
    const pinnedWord = currentKey
        ? dueWords.find(word => getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel) === currentKey)
        : null;
    const movableWords = pinnedWord
        ? dueWords.filter(word => getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel) !== currentKey)
        : [...dueWords];

    if (movableWords.length < 2) {
        showReviewShuffleStatus('シャッフルする復習がまだありません');
        return;
    }

    const beforeKeys = movableWords.map(word => getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel));
    const shuffledWords = createShuffledDeck(movableWords);
    const shuffledKeys = shuffledWords.map(word => getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel));
    if (shuffledKeys.every((key, index) => key === beforeKeys[index])) {
        [shuffledKeys[0], shuffledKeys[1]] = [shuffledKeys[1], shuffledKeys[0]];
    }

    const previousOrder = gameState.reviewQueueShuffleOrder;
    const previouslyShuffled = gameState.reviewQueueWasShuffled;
    gameState.reviewQueueShuffleOrder = pinnedWord ? [currentKey, ...shuffledKeys] : shuffledKeys;
    gameState.reviewQueueWasShuffled = true;
    if (!persistReviewQueueShuffleOrder()) {
        gameState.reviewQueueShuffleOrder = previousOrder;
        gameState.reviewQueueWasShuffled = previouslyShuffled;
        showReviewShuffleStatus('並び順を保存できませんでした');
        return;
    }
    const shuffledSnapshot = buildReviewQueueSnapshot();
    updateReviewQueueBadge(shuffledSnapshot);
    updateReviewProgressUI(shuffledSnapshot);
    showReviewShuffleStatus(pinnedWord ? '次の復習以降をシャッフルして保存しました' : 'シャッフルして保存しました');
};

function getCurrentReviewStats(snapshot = null) {
    return (snapshot || buildReviewQueueSnapshot()).stats;
}

function updateReviewQueueBadge(snapshot = null) {
    const el = document.getElementById('dueCountBadge');
    if (!el) return;
    const s = getCurrentReviewStats(snapshot);
    const display = s.dueNow > 999 ? '999+' : s.dueNow;
    el.textContent = `復習 ${display}`;
    el.style.background = s.dueNow > 0 ? '#e74c3c' : '#95a5a6';
    el.style.color = '#fff';
    el.style.boxShadow = '';
    el.title = `要復習: ${s.dueNow} / 今日予定: ${s.dueToday}`;
}

function getDueReviewWordsPool(snapshot = null) {
    return (snapshot || buildReviewQueueSnapshot()).dueWords;
}

function playQueuePopAnimation(container, text, kind = 'success') {
    return; // animation disabled by product decision
    if (!container) return;

    const color = kind === 'fail' ? '#5b9bd5' : '#8e9aaf';
    const bg = kind === 'fail' ? '#f2f8ff' : '#f8f9fb';
    const fg = kind === 'fail' ? '#2f5f8f' : '#5c6573';

    const chip = document.createElement('span');
    chip.textContent = text || '✓';
    chip.style.cssText = `position:absolute; left:0; top:0; display:inline-flex; align-items:center; padding:4px 8px; border-radius:999px; font-size:11px; font-weight:700; background:${bg}; border:1px solid ${color}; color:${fg}; pointer-events:none; z-index:3; filter:drop-shadow(0 1px 1px rgba(0,0,0,.06));`;
    container.appendChild(chip);

    // subtle trail for "task cleared" feel
    const trail = document.createElement('span');
    trail.style.cssText = `position:absolute; left:2px; top:4px; width:34px; height:16px; border-radius:999px; background:linear-gradient(90deg, ${color}22, transparent); pointer-events:none; z-index:2;`;
    container.appendChild(trail);

    chip.animate([
        { transform: 'translateX(0) scale(1)', opacity: 1 },
        { transform: 'translateX(-10px) scale(0.98)', opacity: 0.95, offset: 0.25 },
        { transform: 'translateX(-34px) scale(0.92)', opacity: 0 }
    ], { duration: 450, easing: 'cubic-bezier(.22,.61,.36,1)' }).onfinish = () => chip.remove();

    trail.animate([
        { transform: 'translateX(0)', opacity: 0.35 },
        { transform: 'translateX(-20px)', opacity: 0 }
    ], { duration: 420, easing: 'ease-out' }).onfinish = () => trail.remove();
}

function triggerReviewChipPop(wordText, isFail = false) {
    if (!wordText) return;
    // Defer until after UI re-render to avoid being wiped by innerHTML refresh
    gameState.pendingQueuePop = { text: wordText, kind: isFail ? 'fail' : 'success' };
}

function flashReviewQueueDecrease() {
    const badge = document.getElementById('dueCountBadge');
    const label = document.getElementById('reviewDueCount');
    if (badge) {
        badge.animate([
            { transform: 'scale(1)', filter: 'brightness(1)' },
            { transform: 'scale(0.9)', filter: 'brightness(1.25)' },
            { transform: 'scale(1)', filter: 'brightness(1)' }
        ], { duration: 260, easing: 'ease-out' });
    }
    if (label) {
        label.animate([{ color: '#23855c' }, {}], { duration: 500 });
    }
}

// updateDisplay can render a snapshot before showNextWord picks the question.
// Only the upcoming list and shuffle availability depend on that pick.
function renderUpcomingReviews(snapshot) {
    const list = document.getElementById('reviewQueuePreview');
    if (!list) return;
    const currentKey = getDisplayedReviewKey();
    if (renderedReviewSnapshots.get(snapshot) === currentKey) return;
    renderedReviewSnapshots.set(snapshot, currentKey);
    const { dueWords } = snapshot;
    const currentIndex = currentKey ? dueWords.findIndex(word =>
        getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel) === currentKey
    ) : -1;
    const remaining = dueWords.length - (currentIndex < 0 ? 0 : 1);
    document.querySelectorAll('#reviewQueueShuffleButton, #studyModeShuffleButton').forEach(button => {
        button.disabled = remaining < 2;
        button.classList.toggle('is-active', gameState.reviewQueueWasShuffled && dueWords.length > 0);
        button.title = button.disabled
            ? 'シャッフルするには、残りの復習が2語以上必要です'
            : '復習キューの残り順をシャッフルして、この端末に保存する';
    });

    const items = document.createDocumentFragment();
    function append(text, className) {
        const item = document.createElement('span');
        item.className = className;
        item.textContent = text;
        items.appendChild(item);
    }
    if (remaining === 0) {
        append(dueWords.length ? 'これが最後の1語です' : '今、復習する単語はありません', 'review-queue-empty');
    } else {
        const followsQueue = gameState.currentMode === 'unlearned' && gameState.reviewMode !== 'off' && !gameState.randomMode;
        append(followsQueue ? '次の復習' : '復習待ち', 'review-queue-caption');
        let shown = 0;
        for (let i = 0; i < dueWords.length && shown < 10; i++) {
            if (i === currentIndex) continue;
            append(dueWords[i].word, shown === 0 ? 'review-queue-chip is-head' : 'review-queue-chip');
            shown++;
        }
        if (remaining > shown) append('+' + (remaining - shown), 'review-queue-more');
    }
    list.replaceChildren(items);
    list.scrollLeft = 0;
}

function updateReviewProgressUI(snapshot = null) {
    const wrap = document.getElementById('reviewProgressWrap');
    const list = document.getElementById('reviewQueuePreview');
    const label = document.getElementById('reviewDueCount');
    const mode = document.getElementById('reviewModeInlineLabel');
    const modeModal = document.getElementById('dueOnlyModeLabelModal');
    const modeDescription = document.getElementById('reviewModeDescription');
    const tomorrowForecast = document.getElementById('reviewTomorrowForecast');
    if (!wrap || !list || !label) return;

    const reviewSnapshot = snapshot || buildReviewQueueSnapshot();
    const dueWords = reviewSnapshot.dueWords;
    const stats = reviewSnapshot.stats;
    const total = dueWords.length;
    renderReviewRecommendation(reviewSnapshot);
    const prevCount = (typeof gameState.lastReviewQueueCount === 'number') ? gameState.lastReviewQueueCount : total;

    const newHeadKey = total > 0
        ? getWordKeySafe(dueWords[0], dueWords[0].__sourceLevel || gameState.currentLevel)
        : null;

    const modeMap = {
        on: { text: '復習だけ', description: '復習キューの単語だけを出題します。', color: '#b42318' },
        random: { text: '新規＋復習', description: '復習を優先し、新しい単語もまぜて出題します。', color: '#a16207' },
        off: { text: '新規だけ', description: '未学習では新しい単語だけを出題します。', color: '#475467' }
    };
    const isMyAll = gameState.currentLevel === 'my' && gameState.currentMode === 'all' && gameState.reviewMode !== 'on';
    const m = isMyAll ? { ...modeMap.off, text: '単語帳の全語', description: 'このマイ単語帳の全語を、得意・完璧も含めて練習します。出題バランスを選ぶと通常の出題へ戻ります。' }
        : (modeMap[gameState.reviewMode] || modeMap.random);
    if (mode) mode.value = isMyAll ? 'all' : (modeMap[gameState.reviewMode] ? gameState.reviewMode : 'random');
    if (modeModal) {
        modeModal.textContent = m.text;
        modeModal.style.color = m.color;
    }
    if (modeDescription) modeDescription.textContent = m.description;
    document.querySelectorAll('[data-review-mode-option]').forEach(button => {
        const active = !isMyAll && button.dataset.reviewModeOption === gameState.reviewMode;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    label.textContent = total;
    if (tomorrowForecast) tomorrowForecast.textContent = '明日 ' + stats.dueTomorrow + '語';
    renderUpcomingReviews(reviewSnapshot);
    updateReviewScoreSummary();
    wrap.style.display = total > 0 || gameState.reviewMode === 'on' || stats.dueTomorrow > 0 ? 'block' : 'none';

    // Keep head snapshot for debug/consistency checks
    gameState.lastReviewQueueHeadKey = newHeadKey;
    gameState.lastReviewQueueCount = total;

    if (total < prevCount) {
        flashReviewQueueDecrease();
    }

    // Play pending pop after render (currently disabled)
    if (gameState.pendingQueuePop) {
        const p = gameState.pendingQueuePop;
        gameState.pendingQueuePop = null;
        requestAnimationFrame(() => playQueuePopAnimation(list, p.text, p.kind));
    }
}

function getBootstrapParamsByState(state) {
    if (state === 'perfect') {
        return { dueDelta: 30 * 24 * 60 * 60 * 1000, stability: 12, reviewStep: 5, scheduledIntervalDays: 30 };
    }
    if (state === 'learned') {
        return { dueDelta: 3 * 24 * 60 * 60 * 1000, stability: 4, reviewStep: 2, scheduledIntervalDays: 3 };
    }
    if (state === 'weak') {
        return { dueDelta: 0, stability: 1, reviewStep: 0, scheduledIntervalDays: 1 };
    }
    return { dueDelta: 0, stability: 1, reviewStep: 0, scheduledIntervalDays: 1 };
}

function bootstrapSrsFromWordStates() {
    if (!gameState.srsData) gameState.srsData = {};
    const now = Date.now();

    for (const [key, state] of Object.entries(gameState.wordStates || {})) {
        if (gameState.srsData[key]) continue;
        const p = getBootstrapParamsByState(state);
        gameState.srsData[key] = {
            dueAt: now + p.dueDelta,
            stability: p.stability,
            successCount: 0,
            failCount: 0,
            streak: 0,
            lastReviewedAt: 0,
            reviewStep: p.reviewStep,
            scheduledIntervalDays: p.scheduledIntervalDays
        };
    }

    gameState.srsBootstrapped = true;
}

function migrateWordKeySchemaIfNeeded() {
    const target = 2;
    if ((gameState.wordKeySchemaVersion || 0) >= target) return;

    if (!gameState.wordStates) gameState.wordStates = {};
    if (!gameState.srsData) gameState.srsData = {};
    if (!gameState.learnedWordIntervals) gameState.learnedWordIntervals = {};

    Object.entries(vocabularyDatabase || {}).forEach(([level, words]) => {
        if (!Array.isArray(words)) return;
        words.forEach(word => {
            if (!word || !word.word) return;
            const newKey = getWordKey(word, level);
            const legacyKeys = window.GameUtils.getLegacyWordKeys(word, level, vocabularyDatabase);

            if (!Object.prototype.hasOwnProperty.call(gameState.wordStates, newKey)) {
                const oldKey = legacyKeys.find(key => Object.prototype.hasOwnProperty.call(gameState.wordStates, key));
                if (oldKey) gameState.wordStates[newKey] = gameState.wordStates[oldKey];
            }

            if (!Object.prototype.hasOwnProperty.call(gameState.srsData, newKey)) {
                const oldKey = legacyKeys.find(key => Object.prototype.hasOwnProperty.call(gameState.srsData, key));
                if (oldKey) gameState.srsData[newKey] = { ...gameState.srsData[oldKey] };
            }

            if (!Object.prototype.hasOwnProperty.call(gameState.learnedWordIntervals, newKey)) {
                const oldKey = legacyKeys.find(key => Object.prototype.hasOwnProperty.call(gameState.learnedWordIntervals, key));
                if (oldKey) gameState.learnedWordIntervals[newKey] = gameState.learnedWordIntervals[oldKey];
            }

            const newLastKey = `${newKey}_last`;
            if (!Object.prototype.hasOwnProperty.call(gameState.learnedWordIntervals, newLastKey)) {
                const oldLastKey = legacyKeys
                    .map(key => `${key}_last`)
                    .find(key => Object.prototype.hasOwnProperty.call(gameState.learnedWordIntervals, key));
                if (oldLastKey) gameState.learnedWordIntervals[newLastKey] = gameState.learnedWordIntervals[oldLastKey];
            }
        });
    });

    gameState.wordKeySchemaVersion = target;
}

function migrateSrsSchemaIfNeeded() {
    const target = 5;
    if (!gameState.srsData) gameState.srsData = {};
    if ((gameState.srsSchemaVersion || 0) >= target) return;

    const now = Date.now();
    for (const [key, state] of Object.entries(gameState.wordStates || {})) {
        const p = getBootstrapParamsByState(state);
        const existing = gameState.srsData[key] || {};
        const hasScheduledInterval = Number.isFinite(existing.scheduledIntervalDays)
            && existing.scheduledIntervalDays > 0;
        const legacyRelearning = typeof existing.reviewScoreCycleId === 'string'
            && existing.reviewScoreCycleId.length > 0
            && existing.reviewScoreCycleResolved !== true;
        const shortRetry = Number.isFinite(existing.dueAt)
            && Number.isFinite(existing.lastReviewedAt)
            && existing.lastReviewedAt > 0
            && existing.dueAt - existing.lastReviewedAt <= 10 * 60 * 1000
            && existing.failCount > 0;

        let success = existing.successCount || 0;
        let fail = existing.failCount || 0;

        // Migration normalization policy:
        // learned => at least 1/2 equivalent, weak => at least 0/1 equivalent
        const total = success + fail;
        if (state === 'learned' && total < 2) {
            success = 1;
            fail = 1;
        } else if (state === 'weak' && total === 0) {
            success = 0;
            fail = 1;
        } else if (state === 'perfect' && total === 0) {
            success = 1;
            fail = 0;
        }

        gameState.srsData[key] = {
            dueAt: existing.dueAt || (now + p.dueDelta),
            stability: existing.stability || p.stability,
            successCount: success,
            failCount: fail,
            streak: existing.streak || 0,
            lastReviewedAt: existing.lastReviewedAt || 0,
            reviewStep: hasScheduledInterval && Number.isFinite(existing.reviewStep)
                ? existing.reviewStep
                : p.reviewStep,
            scheduledIntervalDays: hasScheduledInterval
                ? existing.scheduledIntervalDays
                : p.scheduledIntervalDays,
            lastReviewScoreDate: existing.lastReviewScoreDate,
            isRelearning: existing.isRelearning === true || legacyRelearning || shortRetry,
            everWrong: !!existing.everWrong,
            firstTryPerfect: !!existing.firstTryPerfect,
            ...(Array.isArray(existing.recentAnswers) ? { recentAnswers: getRecentAnswers(existing) } : {}),
            ...(existing.legacyReviewState ? { legacyReviewState: existing.legacyReviewState } : {})
        };
    }

    gameState.srsSchemaVersion = target;
}

function getDueOnlyPool(mode, pool, options = {}) {
    const now = Date.now();
    const { respectReviewLevels = true } = options;
    let basePool = pool;
    if (respectReviewLevels && (mode === 'weak' || mode === 'learned')) {
        basePool = pool.filter(w => isReviewLevelEnabledForWord(w, w.__sourceLevel || gameState.currentLevel));
    }
    return basePool.filter(w => {
        const key = getWordKeySafe(w, w.__sourceLevel || gameState.currentLevel);
        const s = ensureSrsEntry(key);
        return s.dueAt <= now;
    });
}

function getDueFilteredPool(mode, pool) {
    const basePool = pool;
    const due = getDueOnlyPool(mode, basePool, { respectReviewLevels: false });
    return due.length > 0 ? due : basePool;
}

// --- CLOUD SYNC HELPERS (v2.15) ---
window.isDirty = false; // Tracks if local changes need saving
var localSaveFailureNotified = false;

function hasPersistableSrsHistory(key, entry) {
    if (!entry || typeof entry !== 'object') return false;
    const state = gameState.wordStates?.[key];
    return (state && state !== 'unlearned')
        || (entry.successCount || 0) > 0
        || (entry.failCount || 0) > 0
        || entry.everWrong === true
        || entry.firstTryPerfect === true
        || entry.isRelearning === true
        || !!entry.lastReviewScoreDate;
}

function buildLocalSaveData() {
    const persistedWordStates = {};
    Object.entries(gameState.wordStates || {}).forEach(([key, state]) => {
        if (state && state !== 'unlearned') persistedWordStates[key] = state;
    });

    const persistedSrsData = {};
    Object.entries(gameState.srsData || {}).forEach(([key, entry]) => {
        if (hasPersistableSrsHistory(key, entry)) persistedSrsData[key] = entry;
    });

    return {
        points: gameState.points,
        wordStates: persistedWordStates,
        learnedWordIntervals: gameState.learnedWordIntervals,
        globalQuestionCount: gameState.globalQuestionCount,
        currentLevel: gameState.currentLevel,
        currentMode: gameState.currentMode,
        myWordbooks: window.MyWordbooks.normalizeBooks(gameState.myWordbooks),
        myCustomWords: window.MyWordbooks.normalizeCustomWords(gameState.myCustomWords),
        activeMyWordbookId: gameState.activeMyWordbookId,
        vocabLevel: gameState.vocabLevel,
        wordsLearned: gameState.wordsLearned, // Ensure wordsLearned is saved
        dailyStats: gameState.dailyStats, // Fix: Persist Daily Stats
        reviewScore: gameState.reviewScore,
        lastSaveTime: Date.now(), // Track local save time for Sync Logic
        firstPlayedAt: gameState.firstPlayedAt, // Persist Start Date
        actionCounts: gameState.actionCounts, // Persist Detailed Action Counts
        srsData: persistedSrsData,
        masteryThreshold: getMasteryThreshold(),
        reviewWindowSize: getReviewWindowSize(),
        reviewTiming: getReviewTiming(),
        relearningMinutes: getRelearningMinutes(),
        srsBootstrapped: gameState.srsBootstrapped,
        srsSchemaVersion: gameState.srsSchemaVersion,
        activeReviewLevels: gameState.activeReviewLevels,
        reviewMode: gameState.reviewMode,
        mixCycleCounter: gameState.mixCycleCounter,
        wordKeySchemaVersion: gameState.wordKeySchemaVersion,
        wordGroupingVersion: gameState.wordGroupingVersion,
        localCompactVersion: 1
    };
}

function saveGame() {
    const data = buildLocalSaveData();
    try {
        localStorage.setItem('vocabClickerSave', JSON.stringify(data));
        window.lastGameSaveError = null;
    } catch (error) {
        window.lastGameSaveError = {
            name: error?.name || 'Error',
            message: error?.message || String(error),
            at: Date.now()
        };
        console.error('Local game save failed:', error);
        if (!localSaveFailureNotified) {
            localSaveFailureNotified = true;
            window.setTimeout(() => {
                alert('学習データを端末に保存できませんでした。アプリを終了せず、お問い合わせください。');
            }, 0);
        }
        return false;
    }

    // Mark as Dirty for Cloud Sync
    window.isDirty = true;

    return true;
}

function loadGame() {
    const saved = localStorage.getItem('vocabClickerSave');
    if (saved) {
        const data = JSON.parse(saved);
        gameState = { ...gameState, ...data };
        gameState.reviewWindowSize = getReviewWindowSize(data.reviewWindowSize ?? 5);
        gameState.reviewTiming = getReviewTiming(data.reviewTiming ?? 'standard');
        gameState.relearningMinutes = getRelearningMinutes(data.relearningMinutes ?? 5);
        gameState.masteryThreshold = getMasteryThreshold(data.masteryThreshold ?? 80);

        // Backfill firstPlayedAt if missing
        if (!gameState.firstPlayedAt) {
            gameState.firstPlayedAt = Date.now();
        }
        if (!gameState.actionCounts) {
            gameState.actionCounts = {
                unlearned_correct: 0,
                unlearned_incorrect: 0,
                weak_correct: 0,
                weak_incorrect: 0,
                learned_correct: 0,
                learned_incorrect: 0,
                perfect_correct: 0,
                perfect_incorrect: 0
            };
        }
        if (!gameState.srsData) {
            gameState.srsData = {};
        }
        ensureReviewScoreState();
        if (typeof gameState.srsBootstrapped !== 'boolean') {
            gameState.srsBootstrapped = false;
        }
        if (typeof gameState.srsSchemaVersion !== 'number') {
            gameState.srsSchemaVersion = 0;
        }
        if (!Array.isArray(gameState.activeReviewLevels)) {
            gameState.activeReviewLevels = ['junior', 'basic', 'daily', 'exam1', 'selection1400', 'selection1900', 'sys_2000'];
        }
        // migrate old boolean dueOnlyMode -> reviewMode
        if (typeof gameState.reviewMode !== 'string') {
            gameState.reviewMode = gameState.dueOnlyMode ? 'on' : 'random';
        }
        if (!['off','random','on'].includes(gameState.reviewMode)) gameState.reviewMode = 'random';
        if (typeof gameState.lastReviewQueueHeadKey !== 'string') gameState.lastReviewQueueHeadKey = null;
        if (typeof gameState.mixCycleCounter !== 'number') gameState.mixCycleCounter = 0;
        gameState.reviewQueueShuffleOrder = [];
        gameState.reviewQueueWasShuffled = false;
        gameState.randomMode = false; // random mode retired

        migrateWordKeySchemaIfNeeded();
        if (window.WordGrouping.resetMergedHistory(gameState, wordGrouping, data.wordGroupingVersion || 0)) {
            gameStateHistory = [];
            gameState.decks = { weak: [], learned: [], perfect: [], unlearned: [] };
            gameState.currentWord = null;
            gameState.lastShownWordKey = null;
            gameState.lastReviewQueueHeadKey = null;
            gameState.pendingQueuePop = null;
        }
        migrateSrsSchemaIfNeeded();
        bootstrapSrsFromWordStates();
        migrateRecentReviewHistory();

        // Fix: Update global reference for fallback scripts
        window.gameState = gameState;

        // Initialize Decks if missing (v2.79)
        if (!gameState.decks) {
            gameState.decks = {
                weak: [],
                learned: [],
                perfect: [],
                unlearned: [] // Optional
            };
        }
    } else {
        // First ever launch
        gameState.wordKeySchemaVersion = 2;
        gameState.wordGroupingVersion = window.WordGrouping.VERSION;
        if (!gameState.firstPlayedAt) {
            gameState.firstPlayedAt = Date.now();
        }
    }
}

// Hard Reset for Logout
window.resetGameData = function () {
    console.log("Hard Resetting Game Data...");
    window.DailyStudy?.reset();
    localStorage.removeItem('vocabClickerSave');
    localStorage.removeItem('vocabGame_beforeCloudRestore_v1');
    resetReviewQueueShuffleOrder();
    localStorage.removeItem(LAST_LEVEL_STORAGE_KEY);
    localStorage.removeItem('vocabGame_userId');
    localStorage.removeItem('vocabGame_playerName');
    localStorage.removeItem('vocabGame_isUnlocked');
    localStorage.removeItem('vocabGame_expiry');
    localStorage.removeItem('vocabGame_trialState_v2');
    // We don't clear 'vocabGame_skipWelcome' so guests don't see tutorial every time if they just relog
};

function startPlayTimeCounter() {
    gameState.sessionStartTime = Date.now();
    playTimeInterval = setInterval(updatePlayTime, 1000);
}

function updatePlayTime() {
    const elapsed = Date.now() - gameState.sessionStartTime;
    const hours = Math.floor(elapsed / 3600000);
    const minutes = Math.floor((elapsed % 3600000) / 60000);
    const seconds = Math.floor((elapsed % 60000) / 1000);
    document.getElementById('playTime').textContent =
        `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function setupPOSFilters() {
    const checkboxes = document.querySelectorAll('.pos-filter');
    checkboxes.forEach(checkbox => {
        checkbox.addEventListener('change', () => {
            updatePOSFilters();
            showNextWord();
            renderMasterySettings();
            saveGame();
        });
    });
}

function updatePOSFilters() {
    const checkboxes = document.querySelectorAll('.pos-filter');
    gameState.posFilters = [];
    checkboxes.forEach(checkbox => {
        if (checkbox.checked) {
            gameState.posFilters.push(checkbox.dataset.pos);
        }
    });
    // v2.80: Reset Decks on Filter Change to prevent filtered words from lingering
    gameState.decks = null;
    resetReviewQueueShuffleOrder();
    invalidateLearningProgressSnapshot();
}

function filterWordsByPOS(words) {
    const activeFilters = new Set(gameState.posFilters || []);
    return words.filter(word => isWordAllowedByPOS(word, activeFilters));
}

function checkVocabLevelUp() {
    // Re-calculate World Level
    const categories = ['junior', 'basic', 'daily', 'exam1'];
    let newWorldLevel = 0;
    categories.forEach(cat => {
        newWorldLevel += getCategoryLevel(cat);
    });

    if (newWorldLevel > gameState.vocabLevel) {
        gameState.vocabLevel = newWorldLevel;
        showCoinPopup(`🎉 ワールドレベル ${gameState.vocabLevel} にアップ！`, true);
    }
    updateVocabLevelDisplay();
}

function updateVocabLevelDisplay() {
    document.querySelectorAll('.js-vocab-level-value').forEach(el => {
        el.textContent = gameState.vocabLevel;
    });
}

function getWordsByMode(mode) {
    if (mode === 'all' && gameState.currentLevel === 'my') return filterWordsByPOS(vocabulary);
    const modeWords = vocabulary.filter(v => {
        const key = getWordKey(v, gameState.currentLevel);
        return (gameState.wordStates[key] || 'unlearned') === mode;
    });
    return filterWordsByPOS(modeWords);
}

function getEligibleLearnedWords() {
    const learnedWords = getWordsByMode('learned');
    const eligibleWords = [];

    for (const word of learnedWords) {
        const key = getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel);
        const interval = gameState.learnedWordIntervals[key] || 0;
        const requiredInterval = Math.pow(2, interval) * 12;
        const lastShown = gameState.learnedWordIntervals[`${key}_last`] || 0;

        if (gameState.globalQuestionCount - lastShown >= requiredInterval) {
            eligibleWords.push(word);
        }
    }

    if (eligibleWords.length === 0 && learnedWords.length > 0) {
        return learnedWords;
    }

    return eligibleWords;
}

// Web Audio API Context for keeping hardware awake
// let audioContext = null; // Removed to avoid collision with global
let audioWakeLockSet = false;

function enableAudioStayAwake() {
    if (audioWakeLockSet) return;

    try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;

        gameAudioContext = new AudioContext();

        // OPTIMIZATION: Use a looped empty buffer instead of an oscillator.
        // Oscillators can cause high CPU usage or "denormal" math issues on some PCs,
        // leading to slow/robotic speech. Buffers are lighter.
        const buffer = gameAudioContext.createBuffer(1, 1, 22050); // 1 sample
        const source = gameAudioContext.createBufferSource();
        source.buffer = buffer;
        source.loop = true;

        // Connect to destination (no gain node needed for empty buffer, but safety first)
        const gainNode = gameAudioContext.createGain();
        gainNode.gain.value = 0.0001; // Just enough to be "active" but silent

        source.connect(gainNode);
        gainNode.connect(gameAudioContext.destination);

        source.start(0);
        audioWakeLockSet = true;
        console.log("Audio Wake Lock engaged (Buffer Mode).");
    } catch (e) {
        console.error("Audio Wake Lock failed:", e);
    }
}

function getPreferredEnglishVoice() {
    if (!window.speechSynthesis || typeof window.speechSynthesis.getVoices !== 'function') return null;

    const blockedName = /japanese|japan|kyoko|otoya|haruka|ayumi|nanami/i;
    const voices = window.speechSynthesis.getVoices().filter(voice => {
        const lang = String(voice.lang || '').replace('_', '-').toLowerCase();
        return /^en(?:-|$)/.test(lang) && !blockedName.test(String(voice.name || ''));
    });
    if (voices.length === 0) return null;

    if (preferredEnglishVoiceId) {
        const stableVoice = voices.find(voice => (
            `${voice.voiceURI || voice.name}|${voice.lang}` === preferredEnglishVoiceId
        ));
        if (stableVoice) return stableVoice;
    }

    const scoreVoice = (voice, index) => {
        const name = String(voice.name || '');
        const lowerName = name.toLowerCase();
        const lang = String(voice.lang || '').replace('_', '-').toLowerCase();
        let score = 0;

        // Preserve the voices used before this selector became asynchronous.
        if (name === 'Google US English') score += 10000;
        if (name === 'Samantha') score += 9500;

        if (lang === 'en-us') score += 1000;
        else if (lang === 'en-gb') score += 800;
        else if (lang.startsWith('en-')) score += 600;

        if (/natural|neural|premium|enhanced/.test(lowerName)) score += 700;
        if (lowerName.includes('google')) score += 400;
        if (lowerName.includes('microsoft')) score += 350;
        if (/samantha|ava|serena|daniel|alex/.test(lowerName)) score += 300;
        if (voice.default) score += 20;

        return { voice, score, index };
    };

    const selectedVoice = voices
        .map(scoreVoice)
        .sort((a, b) => (b.score - a.score) || (a.index - b.index))[0].voice;
    preferredEnglishVoiceId = `${selectedVoice.voiceURI || selectedVoice.name}|${selectedVoice.lang}`;
    return selectedVoice;
}

function waitForPreferredEnglishVoice(timeoutMs = 1000) {
    const startedAt = Date.now();
    return new Promise(resolve => {
        const check = () => {
            const voice = getPreferredEnglishVoice();
            if (voice || Date.now() - startedAt >= timeoutMs) {
                resolve(voice);
                return;
            }
            setTimeout(check, 50);
        };
        check();
    });
}

function speakEnglishText(text, options = {}) {
    const value = String(text || '').trim();
    if (!value) return;
    if (options.automatic && !speechSettings.autoRead) return;
    const volume = typeof options.volume === 'number' && Number.isFinite(options.volume)
        ? Math.max(0, Math.min(1, options.volume)) : speechSettings.volume;
    if (volume === 0) return;

    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
        console.warn('Speech synthesis is not supported in this browser.');
        return;
    }

    // Ensure audio engine is awake
    if (!audioWakeLockSet) {
        enableAudioStayAwake();
    }
    if (typeof gameAudioContext !== 'undefined' && gameAudioContext && gameAudioContext.state === 'suspended') {
        gameAudioContext.resume();
    }

    const requestToken = ++speechRequestToken;
    const speak = async () => {
        const preferredVoice = await waitForPreferredEnglishVoice();
        if (requestToken !== speechRequestToken) return;
        if (!preferredVoice) {
            console.warn('No English speech synthesis voice is available.');
            return;
        }

        const utterance = new SpeechSynthesisUtterance(value);
        utterance.lang = 'en-US';
        utterance.voice = preferredVoice;

        utterance.rate = options.rate || 0.9;
        utterance.pitch = options.pitch || 1.0;
        utterance.volume = volume;

        speechSynthesis.speak(utterance);
    };

    speechSynthesis.cancel();
    speak();
}

function speakWord(word) {
    speakEnglishText(word);
}

function speakText(text) {
    speakEnglishText(text);
}

function speakCurrentWord() {
    if (!gameState.currentWord) return;
    if (wordSpeechTimer) clearTimeout(wordSpeechTimer);
    wordSpeechTimer = null;
    speakWord(gameState.currentWord.word);
}

function speakCurrentExample() {
    if (!gameState.currentWord) return;
    if (wordSpeechTimer) {
        clearTimeout(wordSpeechTimer);
        wordSpeechTimer = null;
    }
    speakText(gameState.currentWord.senses?.[currentExampleIndex]?.example || gameState.currentWord.example || gameState.currentWord.word);
}

// --- SHUFFLE BAG HELPERS (v2.79) ---
function createShuffledDeck(words) {
    // Clone array to avoid modifying source
    const deck = [...words];
    // Fisher-Yates Shuffle
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
}

function getWordFromDeck(category, sourceWords) {
    if (!gameState.decks) gameState.decks = {};
    const wordKey = word => getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel);
    let deck = (gameState.decks[category] || []).filter(word =>
        window.WordIllustrations.canUseWord(word, gameState.currentLevel, vocabularyDatabase));

    if (deck.length && (category === 'weak' || category === 'learned')) {
        // The category and the due-first pool may have changed since the last draw.
        const eligible = new Set(sourceWords);
        deck = deck.filter(word => eligible.has(word));
        if (deck.length === 1 && eligible.size > 1 && wordKey(deck[0]) === gameState.lastShownWordKey) {
            deck = [];
        }
    }

    if (deck.length === 0) {
        deck = createShuffledDeck(sourceWords);
    }
    const next = deck.length - 1; // pop() draws from this end.
    if (next > 0 && wordKey(deck[next]) === gameState.lastShownWordKey) {
        const other = deck.findIndex(word => wordKey(word) !== gameState.lastShownWordKey);
        if (other >= 0) [deck[next], deck[other]] = [deck[other], deck[next]];
    }
    gameState.decks[category] = deck;
    return deck.pop() || null;
}

function showNextWord(reviewSnapshot = null, afterAnswer = false) {
    window.WordIllustrations?.clear();
    if (!learningSessionStarted) {
        showLearningStartPrompt();
        return;
    }
    if (!ensureTrialAccess()) return;

    renderCorrectAnswerConfirmation(false);
    gameState.meaningCardFlipped = false;
    if (wordSpeechTimer) {
        clearTimeout(wordSpeechTimer);
        wordSpeechTimer = null;
    }

    // In review ON mode, force unified mixed lane for intuition
    if (gameState.reviewMode === 'on' && gameState.currentMode !== 'unlearned') {
        gameState.currentMode = 'unlearned';
    }

    let words;
    let offerPracticeAgain = false;
    let shouldShowReview = false;
    let reviewType = null;
    let selectedCategory = null; // 'unlearned', 'learned', 'weak'
    gameState.currentQuestionReason = null;

    if (!gameState.randomMode) {
        // STANDARD MODE
        // For Review Modes (Weak/Learned/Perfect), use Deck Logic
        const mode = gameState.currentMode;
        if (mode === 'weak' || mode === 'learned') {
            const pool = getDueFilteredPool(mode, getWordsByMode(mode));
            const word = getWordFromDeck(mode, pool);
            const key = word && getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel);
            offerPracticeAgain = !!word && afterAnswer && key === gameState.lastShownWordKey && !gameState.srsData[key]?.isRelearning;
            if (word && !offerPracticeAgain) {
                words = [word]; // Wrap in array to match downstream logic
                selectedCategory = mode;
                if (mode === 'learned' || mode === 'perfect') {
                    shouldShowReview = true;
                    reviewType = 'learned'; // Use 'learned' badge for both learned/perfect
                } else if (mode === 'weak') {
                    shouldShowReview = true;
                    reviewType = 'weak';
                }
                const manualReason = mode === 'weak' ? 'manual-weak' : 'manual-learned';
                gameState.currentQuestionReason = getReviewQuestionReasonForWord(key, mode, manualReason);
            } else {
                words = [];
            }
            gameState.isReviewWord = shouldShowReview;
        } else if (mode === 'all' && gameState.currentLevel === 'my') {
            const word = getWordFromDeck('all', getWordsByMode('all'));
            words = word ? [word] : [];
            if (word) {
                const key = getWordKey(word, 'my');
                const state = gameState.wordStates[key] || 'unlearned';
                gameState.currentQuestionReason = getReviewQuestionReasonForWord(key, state, state === 'unlearned' ? null : `manual-${state}`);
                shouldShowReview = ['due-weak', 'due-learned'].includes(gameState.currentQuestionReason);
            }
        } else if (mode === 'perfect') {
            // Perfect is not part of routine review queue; manual mode only
            words = getWordsByMode(mode);
            const word = getWordFromDeck(mode, words);
            words = word ? [word] : [];
            gameState.isReviewWord = true;
            reviewType = 'learned';
            gameState.currentQuestionReason = 'manual-perfect';
        } else {
            // Unlearned mode behaves as MIXED queue:
            // - reviewMode=on: review 100%
            // - reviewMode=random: review:new = 7:3 cycle
            // - reviewMode=off: new 100%
            reviewSnapshot = reviewSnapshot || buildReviewQueueSnapshot();
            const dueQueue = getDueReviewWordsPool(reviewSnapshot);
            const newPool = getWordsByMode(mode);

            let pickReview = false;
            if (gameState.reviewMode === 'on') {
                pickReview = (dueQueue.length > 0);
            } else if (gameState.reviewMode === 'off') {
                pickReview = false;
            } else {
                const cycle = gameState.mixCycleCounter % 10; // 0..9
                const reviewSlot = cycle < 7;
                pickReview = reviewSlot && dueQueue.length > 0;
                if (!pickReview && newPool.length === 0 && dueQueue.length > 0) {
                    pickReview = true;
                }
            }

            if (pickReview) {
                const word = dueQueue[0]; // strict queue
                words = word ? [word] : [];
                const k = getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel);
                const st = gameState.wordStates[k];
                shouldShowReview = true;
                reviewType = (st === 'weak') ? 'weak' : 'learned';
                gameState.isReviewWord = true;
                gameState.currentQuestionReason = st === 'weak' ? 'due-weak' : 'due-learned';
                gameState.mixCycleCounter = (gameState.mixCycleCounter + 1) % 10;
            } else {
                if (gameState.reviewMode === 'on') {
                    words = [];
                    gameState.isReviewWord = false;
                } else {
                    const word = getWordFromDeck(mode, newPool);
                    words = word ? [word] : [];
                    gameState.isReviewWord = false;
                    gameState.mixCycleCounter = (gameState.mixCycleCounter + 1) % 10;
                }
            }
        }

    } else {
        // NEW: Adaptive Weighted Probability Logic (v2.79)
        const unlearnedWords = getWordsByMode('unlearned');
        const learnedWords = getDueFilteredPool('learned', getEligibleLearnedWords());
        const weakWords = getDueFilteredPool('weak', getWordsByMode('weak'));

        // Weights defaults: Unlearned(75), Learned(10), Weak(15)
        let weightUnlearned = 75;
        let weightLearned = 10;
        let weightWeak = 15;

        const weakCount = weakWords.length;

        // Dynamic Adjustment based on Weak Count
        if (weakCount >= 150) {
            weightUnlearned = 5; weightLearned = 5; weightWeak = 90;
        } else if (weakCount >= 100) {
            weightUnlearned = 20; weightLearned = 10; weightWeak = 70;
        } else if (weakCount >= 50) {
            weightUnlearned = 50; weightLearned = 10; weightWeak = 40;
        }

        if (unlearnedWords.length === 0) weightUnlearned = 0;
        if (learnedWords.length === 0) weightLearned = 0;
        if (weakWords.length === 0) weightWeak = 0;

        const totalWeight = weightUnlearned + weightLearned + weightWeak;

        if (totalWeight === 0) {
            words = [];
        } else {
            const r = Math.random() * totalWeight;

            if (r < weightUnlearned) {
                // Select Unlearned
                // words = unlearnedWords; // OLD
                const word = getWordFromDeck('unlearned', unlearnedWords);
                words = word ? [word] : [];
                gameState.isReviewWord = false;
            } else if (r < weightUnlearned + weightLearned) {
                // Select Learned
                const word = getWordFromDeck('learned', learnedWords); // Note: Eligible subset
                words = word ? [word] : [];
                shouldShowReview = true;
                reviewType = 'learned';
                gameState.currentQuestionReason = 'due-learned';
            } else {
                // Select Weak
                const word = getWordFromDeck('weak', weakWords);
                words = word ? [word] : [];
                shouldShowReview = true;
                reviewType = 'weak';
                gameState.currentQuestionReason = 'due-weak';
            }
        }
    }

    gameState.isReviewWord = shouldShowReview;
    gameState.globalQuestionCount++;

    if (words.length === 0) {
        if (offerPracticeAgain) gameState.currentWord = null;
        showNoWordsMessage(offerPracticeAgain);
        if (reviewSnapshot && renderedReviewSnapshots.has(reviewSnapshot)) renderUpcomingReviews(reviewSnapshot);
        else updateReviewProgressUI(reviewSnapshot);
        return;
    }

    hideNoWordsMessage();
    // Since we now select a SINGLE word via Deck, existing logic needs adjustment
    // Old: words = array, index = random.
    // New: words = [singleWord]. index = 0.

    gameState.currentWordIndex = 0;
    const word = words[0];
    gameState.currentWord = word;

    window.WordIllustrations.refreshPrevious(word, getWordSourceLevel(word, gameState.currentLevel), vocabularyDatabase);

    // Track Last Shown (for next continuity check)
    gameState.lastShownWordKey = getWordKeySafe(word, word.__sourceLevel || gameState.currentLevel);

    document.getElementById('vocabWord').innerHTML = renderVocabWordMarkup(word);

    document.getElementById('meaningText').innerHTML = renderMeaningMarkup(word);

    renderWordExample(word);
    renderWordSpeechButton();
    markLearningContentReady();
    document.getElementById('meaningCard').classList.remove('flipped');

    const vocabCard = document.getElementById('vocabCard');
    const existingBadge = vocabCard.querySelector('.review-badge');
    if (existingBadge) existingBadge.remove();

    updateQuestionReasonUI();

    fitVocabWordText();

    // DOM更新後、少し待ってから音声再生
    wordSpeechTimer = setTimeout(() => {
        wordSpeechTimer = null;
        speakEnglishText(word.word, { automatic: true });
    }, 200);

    checkLevelUp();
    // Keep preview aligned with the next actual pick
    if (reviewSnapshot && renderedReviewSnapshots.has(reviewSnapshot)) renderUpcomingReviews(reviewSnapshot);
    else updateReviewProgressUI(reviewSnapshot);
}

// NEW: Function to show a SPECIFIC word (for Undo/Restore)
function showWord(word) {
    word = window.MyWordbooks.resolveWord(word);
    if (word && !window.WordIllustrations.canUseWord(word, gameState.currentLevel, vocabularyDatabase)) {
        gameState.currentWord = null;
        gameState.decks = null;
        loadVocabularyForLevel();
        showNextWord();
        return;
    }
    window.WordIllustrations?.clear();
    window.WordIllustrations.refreshPrevious(word, getWordSourceLevel(word, gameState.currentLevel), vocabularyDatabase);
    if (!word) return;
    gameState.currentWord = word;

    // Reset Card State
    renderCorrectAnswerConfirmation(false);
    gameState.meaningCardFlipped = false;
    document.getElementById('meaningCard').classList.remove('flipped');

    document.getElementById('vocabWord').innerHTML = renderVocabWordMarkup(word);

    document.getElementById('meaningText').innerHTML = renderMeaningMarkup(word);

    renderWordExample(word);
    renderWordSpeechButton();
    markLearningContentReady();
    updateQuestionReasonUI();
    fitVocabWordText();
}

function showNoWordsMessage(offerPracticeAgain = false) {
    window.WordIllustrations?.clear();
    const cardsArea = document.getElementById('cardsArea');
    const modeNames = {
        'unlearned': '未学習',
        'learned': '得意',
        'perfect': '完璧',
        'weak': '苦手'
    };

    let message = `この${modeNames[gameState.currentMode] || gameState.currentMode}モードには単語がありません`;
    if (gameState.reviewMode === 'on' && gameState.currentMode === 'unlearned') {
        message = '復習だけモード中: 今、復習する単語はありません';
    }

    cardsArea.innerHTML = `<div class="no-words">${message}</div>`;
    if (offerPracticeAgain) {
        const notice = cardsArea.querySelector('.no-words');
        notice.textContent = 'ほかに練習する単語はありません。';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'review-timing-link';
        button.textContent = 'もう一度練習';
        button.addEventListener('click', () => showNextWord());
        notice.append(document.createElement('br'), button);
    }
    window.WordIllustrations.refreshPrevious(null);
    const hasPreviousIllustration = !document.getElementById('previousIllustrationBtn').hidden;
    document.getElementById('exampleArea').style.display = hasPreviousIllustration || gameStateHistory.length > 0 ? 'flex' : 'none';
    document.getElementById('exampleArea').classList.add('no-question');
    window.ExampleReading?.render(null);
}

function hideNoWordsMessage() {
    const cardsArea = document.getElementById('cardsArea');
    if (cardsArea.querySelector('.no-words')) {
        cardsArea.innerHTML = `
                    <div class="card vocab-card" id="vocabCard" role="button" tabindex="0"
                        aria-label="英単語を正解として回答">
                        <button type="button" class="answer-meaning-btn" id="answerMeaningBtn"
                            aria-label="正解にして意味を表示" hidden><span class="app-picto" aria-hidden="true"></span></button>
                        <button type="button" class="word-speech-btn" id="wordSpeechBtn"
                            aria-label="英単語を再生" title="英単語を再生" hidden><span class="speaker-icon" aria-hidden="true"></span></button>
                        <div class="card-content" id="vocabWord" aria-busy="true"></div>
                        <div class="question-reason-label" id="questionReasonLabel" style="display:none;"></div>
                    </div>
                    <div class="card meaning-card" id="meaningCard">
                        <div class="card-label">意味カード</div>
                        <button type="button" class="illustration-mode-btn" id="illustrationModeButton"
                            onclick="WordIllustrations.openVisibilitySettings(event)" aria-disabled="false"
                            aria-label="イラスト常時表示中：表示設定を開く" aria-haspopup="dialog" aria-controls="studyModeModal" hidden><span>イラスト</span><span class="illustration-mode-status">常時表示中</span></button>
                        <button type="button" class="current-illustration-btn" id="currentIllustrationBtn" onclick="event.stopPropagation(); WordIllustrations.openCurrent()" hidden>イラスト</button>
                        <div class="card-front">
                            <div class="card-content" role="img" aria-label="意味を見る">?</div>
                        </div>
                        <div class="card-back">
                            <div class="card-content" id="meaningText">意味</div>
                        </div>
                    </div>
                `;
        setupCardListeners();
    }
    document.getElementById('exampleArea').style.display = 'flex';
    document.getElementById('exampleArea').classList.remove('no-question');
}

function setupCardListeners() {
    const vocabCard = document.getElementById('vocabCard');
    const meaningCard = document.getElementById('meaningCard');

    if (vocabCard) {
        const newVocab = vocabCard.cloneNode(true);
        vocabCard.parentNode.replaceChild(newVocab, vocabCard);
        newVocab.addEventListener('click', handleVocabCardClick);
        newVocab.addEventListener('keydown', (event) => {
            if (event.target !== newVocab) return;
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            handleVocabCardClick();
        });
        newVocab.querySelector('#wordSpeechBtn')?.addEventListener('click', (event) => {
            event.stopPropagation();
            speakCurrentWord();
        });
        newVocab.querySelector('#answerMeaningBtn')?.addEventListener('click', (event) => {
            event.stopPropagation();
            handleVocabCardClick(undefined, true);
        });
        renderWordSpeechButton();
        renderAnswerMeaningButton();
    }

    if (meaningCard) {
        const newMeaning = meaningCard.cloneNode(true);
        meaningCard.parentNode.replaceChild(newMeaning, meaningCard);
        newMeaning.addEventListener('click', handleMeaningCardClick);
    }
    if (typeof window.renderLiveTutorial === 'function') window.renderLiveTutorial();
    fitVocabWordText();
}

function handleVocabCardClick(event, revealMeaning = false) {
    // Keep native button activation (including Enter/Space) separate from answers.
    if (event?.target?.closest('#wordSpeechBtn, #answerMeaningBtn')) return;
    if (!ensureTrialAccess()) return;
    if (!learningSessionStarted || !gameState.currentWord) {
        startLearningSession();
        return;
    }
    // A revealed answer has already been scored, whether correct or incorrect.
    if (gameState.meaningCardFlipped) {
        showNextWord(null, true);
        return;
    }

    if (typeof window.liveTutorialEvent === 'function') window.liveTutorialEvent('vocab_correct');

    const currentWord = gameState.currentWord;
    if (!currentWord) return;

    if (gameState.isReviewWord) {
        triggerReviewChipPop(currentWord.word, false);
    }

    // Save state for Undo
    saveState();
    // incrementDailyStats(); // Moved below to exclude "Unlearned -> Perfect" cases
    window.WordIllustrations.rememberAnswer(currentWord, getWordSourceLevel(currentWord, gameState.currentLevel), vocabularyDatabase);

    const key = getWordKeySafe(currentWord, currentWord.__sourceLevel || gameState.currentLevel);
    let msg = "";

    const currentState = gameState.wordStates[key];
    const previousIntervalDays = getPreviousReviewIntervalDays(ensureSrsEntry(key));

    if (currentState === 'unlearned') {
        gameState.actionCounts.unlearned_correct++;
    } else if (currentState === 'weak') {
        gameState.actionCounts.weak_correct++;
        msg = "克服！";
        gameState.learnedWordIntervals[key] = 0;
        gameState.learnedWordIntervals[`${key}_last`] = gameState.globalQuestionCount;
    } else if (currentState === 'learned') {
        gameState.actionCounts.learned_correct++;
        msg = "👍 進捗アップ！";
    } else if (currentState === 'perfect') {
        gameState.actionCounts.perfect_correct++;
        msg = "✨ 完璧維持！";
    }

    checkDailyReset();
    awardReviewScore(key, true, previousIntervalDays);
    updateSrsForWord(key, true, currentState);
    const nextState = deriveStateFromAccuracy(key);
    gameState.wordStates[key] = nextState;
    applyLearningProgressStateChange(key, currentState, nextState);

    window.DailyStudy?.recordAnswer(key, currentState, nextState);

    // RPG Animation Trigger
    // RPG Animation Trigger
    if (currentState === 'weak') {
        playAnimation('attack'); // Weakness Overcome -> Battle
        //} else if (msg.includes('完璧')) {
        //    // Perfect -> Victory
        //    playAnimation('victory');
    } else {
        playAnimation('idle'); // Standard
    }

    const reviewSnapshot = updateDisplay();
    if (showMeaningOnCorrect || (answerMeaningMode === 'button' && revealMeaning)) {
        gameState.meaningCardFlipped = true;
        document.getElementById('meaningCard').classList.add('flipped');
        renderCorrectAnswerConfirmation(true);
        window.WordIllustrations?.show(resolveReferencedVocabularyWord(currentWord, getWordSourceLevel(currentWord, gameState.currentLevel)),
            getWordSourceLevel(currentWord, gameState.currentLevel), vocabularyDatabase);
    } else {
        showNextWord(reviewSnapshot, true);
    }
    animateCharacter();
    saveGame();
}

// Both entry points record the same miss. Only the study screen awards review points.
function recordIncorrectWord(key, currentState) {
    updateSrsForWord(key, false, currentState);
    const counter = currentState + '_incorrect';
    if (Object.prototype.hasOwnProperty.call(gameState.actionCounts, counter)) gameState.actionCounts[counter]++;
    if (currentState === 'perfect') {
        gameState.learnedWordIntervals[key] = 0;
        gameState.learnedWordIntervals[`${key}_last`] = gameState.globalQuestionCount;
    }
    const nextState = deriveStateFromAccuracy(key);
    gameState.wordStates[key] = nextState;
    return nextState;
}

function handleMeaningCardClick(e) {
    if (!ensureTrialAccess()) return;
    if (!learningSessionStarted || !gameState.currentWord) return;

    const card = e.currentTarget;

    if (!gameState.meaningCardFlipped) {
        // Save state for Undo
        saveState();
        checkDailyReset(); // Track interaction for Growth Pace
        window.WordIllustrations.rememberAnswer(gameState.currentWord, getWordSourceLevel(gameState.currentWord, gameState.currentLevel), vocabularyDatabase);

        // Flip = Incorrect / Check
        card.classList.add('flipped');
        gameState.meaningCardFlipped = true;
        renderAnswerMeaningButton();
        window.WordIllustrations?.show(
            resolveReferencedVocabularyWord(gameState.currentWord, getWordSourceLevel(gameState.currentWord, gameState.currentLevel)),
            getWordSourceLevel(gameState.currentWord, gameState.currentLevel), vocabularyDatabase
        );
        if (typeof window.liveTutorialEvent === 'function') window.liveTutorialEvent('meaning_open');

        const currentWord = gameState.currentWord;
        if (!currentWord) return;

        if (gameState.isReviewWord) {
            triggerReviewChipPop(currentWord.word, true);
        }

        const key = getWordKeySafe(currentWord, currentWord.__sourceLevel || gameState.currentLevel);
        const currentState = gameState.wordStates[key];
        const previousIntervalDays = getPreviousReviewIntervalDays(ensureSrsEntry(key));

        awardReviewScore(key, false, previousIntervalDays);
        const nextState = recordIncorrectWord(key, currentState);
        applyLearningProgressStateChange(key, currentState, nextState);
        if (currentState === 'unlearned') checkLevelUp();

        window.DailyStudy?.recordAnswer(key, currentState, nextState);

        updateDisplay();
        animateCharacter();
        saveGame();
    } else {
        // If already flipped, clicking it again = Next Word
        showNextWord(null, true);
    }
}

// ... checkLevelUp ...
// ... addNextWordSet ...

// FIX: Remove legacy function inside loop or whatever caused issues

function checkLevelUp() {
    const unlearnedCount = getWordsByMode('unlearned').length;
    const addWordsContainer = document.getElementById('addWordsContainer');
    if (!addWordsContainer) return;

    let maxSet = 0;
    if (vocabularyDatabase[gameState.currentLevel] && vocabularyDatabase[gameState.currentLevel].length > 0) {
        maxSet = Math.max(...vocabularyDatabase[gameState.currentLevel].map(v => v.set));
    }

    if (unlearnedCount === 0 && gameState.vocabLevel < maxSet) {
        addWordsContainer.style.display = 'block';
    } else {
        addWordsContainer.style.display = 'none';
    }
}

function addNextWordSet() {
    let maxSet = 0;
    if (vocabularyDatabase[gameState.currentLevel] && vocabularyDatabase[gameState.currentLevel].length > 0) {
        maxSet = Math.max(...vocabularyDatabase[gameState.currentLevel].map(v => v.set));
    }
    if (gameState.vocabLevel >= maxSet) {
        alert('すでに全てのセットが追加されています！');
        return;
    }

    gameState.vocabLevel++;
    invalidateLearningProgressSnapshot();
    loadVocabularyForLevel();
    initializeWordStates();
    showCoinPopup(`🎉 レベルアップ！語彙レベル ${gameState.vocabLevel}`, true);
    const reviewSnapshot = updateDisplay();
    saveGame();
    showNextWord(reviewSnapshot);
}

function animateCharacter() {
    // Character UI removed. No-op.
}

function updateDisplay(reviewSnapshot = null, wordListView = null) {
    const snapshot = reviewSnapshot || buildReviewQueueSnapshot();
    const progressSnapshot = buildLearningProgressSnapshot();
    updateWordStats(progressSnapshot);
    updateModeButtons();
    updateProgress(progressSnapshot);
    updateReviewQueueBadge(snapshot);
    updateReviewProgressUI(snapshot);
    renderWordList(wordListView);
    window.MyWordbooks.refreshStudyUI();
    return snapshot;
}

// --- RPG Animation Logic ---
// --- RPG Animation Logic ---
const ENABLE_BATTLE_ANIMATION = false;
let animTimer = null;

function playAnimation(type) {
    if (!ENABLE_BATTLE_ANIMATION) return;
    const hero = document.getElementById('heroCharacter');
    const slime = document.getElementById('enemySlime');

    // Clear previous timers to prevent overlap
    if (animTimer) {
        clearTimeout(animTimer);
        animTimer = null;
    }

    // Default State: Idle (Row 1), Slime hidden
    // Reset to ensure clean transition
    hero.className = 'pixel-art';

    if (type === 'idle') {
        hero.classList.add('anim-idle');
        slime.className = '';
        slime.style.opacity = '0';
        return;
    }

    if (type === 'attack') {
        hero.className = 'pixel-art anim-attack';
        slime.className = 'pixel-art anim-slime'; // Ensure animation runs
        slime.style.opacity = '1';

        // Duration: 0.8s * 2 loops = 1600ms
        animTimer = setTimeout(() => {
            // Revert to Idle
            hero.className = 'pixel-art anim-idle';
            // Hide Slime
            slime.className = '';
            slime.style.opacity = '0';
        }, 1600);

    } else if (type === 'victory') {
        hero.className = 'pixel-art anim-cheer';
        // Slime should be hidden
        slime.className = '';
        slime.style.opacity = '0';

        // Duration: 0.8s * 2 loops = 1600ms
        animTimer = setTimeout(() => {
            hero.className = 'pixel-art anim-idle';
        }, 1600);
    }
}

function getCategoryLevel(category) {
    // Fix: Iterate over the actual vocabulary list for this category
    // instead of relying on key prefixes (which fail for referenced words).
    const words = vocabularyDatabase[category] || [];
    let count = 0;

    words.forEach(word => {
        // Use the shared helper to get the correct key (handles refs)
        const key = getWordKey(word, category);
        const state = gameState.wordStates[key];
        if (state === 'learned' || state === 'perfect' || state === 'weak') {
            count++;
        }
    });

    return Math.floor(count / 20) + 1;
}

var learningProgressCache = null;

function getLearningProgressCacheKey() {
    const filters = [...new Set(gameState.posFilters || [])].sort().join(',');
    return `${gameState.currentLevel}|${filters}`;
}

function invalidateLearningProgressSnapshot() {
    learningProgressCache = null;
}

function refreshLearningProgressSnapshot(cache) {
    const categories = cache.categories;
    let worldLevel = 0;
    categories.forEach(category => {
        worldLevel += Math.floor((cache.learnedCounts[category] || 0) / 20) + 1;
    });
    const localLevel = Math.floor((cache.learnedCounts[cache.currentLevel] || 0) / 20) + 1;
    cache.snapshot = {
        worldLevel,
        localLevel,
        stateCounts: { ...cache.stateCounts }
    };
    return cache.snapshot;
}

function addLearningProgressOccurrence(map, key, category) {
    let categories = map.get(key);
    if (!categories) {
        categories = {};
        map.set(key, categories);
    }
    categories[category] = (categories[category] || 0) + 1;
}

function applyLearningProgressStateChange(key, previousState, nextState) {
    const cache = learningProgressCache;
    if (!cache || cache.cacheKey !== getLearningProgressCacheKey()) return;

    const before = previousState || 'unlearned';
    const after = nextState || 'unlearned';
    if (before === after) return;

    const currentOccurrences = cache.currentStateOccurrences.get(key) || 0;
    if (currentOccurrences > 0) {
        cache.stateCounts[before] = Math.max(0, (cache.stateCounts[before] || 0) - currentOccurrences);
        cache.stateCounts[after] = (cache.stateCounts[after] || 0) + currentOccurrences;
    }

    const learnedBoundaryChanged = (before === 'unlearned') !== (after === 'unlearned');
    if (learnedBoundaryChanged) {
        const direction = after === 'unlearned' ? -1 : 1;
        const memberships = cache.learnedOccurrences.get(key) || {};
        Object.entries(memberships).forEach(([category, count]) => {
            cache.learnedCounts[category] = Math.max(
                0,
                (cache.learnedCounts[category] || 0) + (direction * count)
            );
        });
    }

    refreshLearningProgressSnapshot(cache);
}

function buildLearningProgressSnapshot() {
    const categories = (window.GameConfig && window.GameConfig.CATEGORIES) ? window.GameConfig.CATEGORIES : ['junior', 'basic', 'daily', 'exam1'];
    const currentLevel = gameState.currentLevel;
    const activeFilters = new Set(gameState.posFilters || []);
    const cacheKey = getLearningProgressCacheKey();
    if (learningProgressCache && learningProgressCache.cacheKey === cacheKey) {
        return learningProgressCache.snapshot;
    }

    const stateCounts = { unlearned: 0, weak: 0, learned: 0, perfect: 0 };
    const learnedCounts = {};
    const learnedOccurrences = new Map();
    const currentStateOccurrences = new Map();

    categories.forEach(category => {
        let learnedCount = 0;
        const isCurrentLevel = category === currentLevel;
        (vocabularyDatabase[category] || []).forEach(word => {
            const key = getWordKey(word, category);
            const state = gameState.wordStates[key] || 'unlearned';
            addLearningProgressOccurrence(learnedOccurrences, key, category);
            if (state !== 'unlearned') learnedCount++;
            if (isCurrentLevel && isWordAllowedByPOS(word, activeFilters)) {
                stateCounts[state] = (stateCounts[state] || 0) + 1;
                currentStateOccurrences.set(key, (currentStateOccurrences.get(key) || 0) + 1);
            }
        });
        learnedCounts[category] = learnedCount;
    });

    if (!categories.includes(currentLevel)) {
        let currentLearnedCount = 0;
        (vocabularyDatabase[currentLevel] || []).forEach(word => {
            const key = getWordKey(word, currentLevel);
            addLearningProgressOccurrence(learnedOccurrences, key, currentLevel);
            if ((gameState.wordStates[key] || 'unlearned') !== 'unlearned') currentLearnedCount++;
        });
        learnedCounts[currentLevel] = currentLearnedCount;

        vocabulary.forEach(word => {
            if (!isWordAllowedByPOS(word, activeFilters)) return;
            const key = getWordKey(word, currentLevel);
            const state = gameState.wordStates[key] || 'unlearned';
            stateCounts[state] = (stateCounts[state] || 0) + 1;
            currentStateOccurrences.set(key, (currentStateOccurrences.get(key) || 0) + 1);
        });
    }

    learningProgressCache = {
        cacheKey,
        categories,
        currentLevel,
        stateCounts,
        learnedCounts,
        learnedOccurrences,
        currentStateOccurrences,
        snapshot: null
    };
    return refreshLearningProgressSnapshot(learningProgressCache);
}

function updateProgress(progressSnapshot = null) {
    const progress = progressSnapshot || buildLearningProgressSnapshot();
    const worldLevel = progress.worldLevel;

    // Update Game State
    gameState.vocabLevel = worldLevel;

    // Update World Level Display (Support multiple instances)
    document.querySelectorAll('.js-vocab-level-value').forEach(el => {
        el.textContent = worldLevel;
    });

    // --- Local Level Calculation (for current category) ---
    const localLevel = progress.localLevel;
    document.querySelectorAll('.js-local-level-value').forEach(el => {
        el.textContent = localLevel;
    });

    const vocabLevelDisplay = document.getElementById('vocabLevelDisplay');
    if (vocabLevelDisplay) {
        vocabLevelDisplay.textContent = worldLevel;
    }

    // Update Label to "ワールドレベル"
    const labelContainer = document.querySelector('.vocab-level-display');
    if (labelContainer && labelContainer.childNodes[0].nodeType === 3) {
        labelContainer.childNodes[0].textContent = "ワールドレベル: ";
    }

    const titleDisplay = document.querySelector('.title-display');
    if (titleDisplay) {
        // Removed Lv display appending as per user request
        let levelSpan = document.getElementById('playerLevelDisplay');
        if (levelSpan) {
            levelSpan.style.display = 'none'; // Ensure hidden if it exists
        }
    }
}



function updateWordStats(progressSnapshot = null) {
    const counts = (progressSnapshot || buildLearningProgressSnapshot()).stateCounts;
    document.getElementById('unlearnedCount').textContent = counts.unlearned || 0;
    document.getElementById('learnedCount').textContent = counts.learned || 0;
    document.getElementById('perfectCount').textContent = counts.perfect || 0;
    document.getElementById('weakCount').textContent = counts.weak || 0;
}

function updateModeButtons() {
    if (gameState.reviewMode === 'on') {
        gameState.currentMode = 'unlearned';
    }

    document.querySelectorAll('.mode-btn').forEach(btn => {
        const selected = btn.dataset.mode === gameState.currentMode;
        btn.classList.toggle('active', selected);
        btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });

    // Random mode retired
    gameState.randomMode = false;
    const randomNotice = document.getElementById('randomNotice');
    if (randomNotice) randomNotice.style.display = 'none';
    const lockModeSelect = gameState.reviewMode === 'on';
    const modeButtonsShell = document.getElementById('modeButtonsShell');
    const modeSelectionLock = document.getElementById('modeSelectionLock');
    if (modeButtonsShell) {
        modeButtonsShell.classList.toggle('is-locked', lockModeSelect);
        modeButtonsShell.setAttribute('aria-disabled', lockModeSelect ? 'true' : 'false');
    }
    if (modeSelectionLock) {
        modeSelectionLock.setAttribute('aria-hidden', lockModeSelect ? 'false' : 'true');
    }
    document.querySelectorAll('.mode-btn').forEach(btn => {
        if (lockModeSelect) {
            btn.classList.add('disabled');
            btn.disabled = true;
            btn.title = '復習だけモード中は分類を選べません';
        } else {
            btn.classList.remove('disabled');
            btn.disabled = false;
            btn.removeAttribute('title');
        }
    });

}

function showCoinPopup(amount, isLevelUp = false) {
    // Disable normal gold popups (User Request)
    if (!isLevelUp) return;

    const popup = document.createElement('div');
    popup.className = 'coin-popup';

    if (isLevelUp) {
        popup.textContent = amount;
    } else {
        popup.textContent = `+${Math.floor(amount)} gold`;
    }

    document.body.appendChild(popup);

    setTimeout(() => {
        popup.remove();
    }, 600);
}

// --- PURCHASE MODAL LOGIC ---
window.openPurchaseModal = function () {
    const modal = document.getElementById('purchaseModal');
    if (modal) {
        modal.style.display = 'flex';
        // Analytics or specific init if needed
    }
};

window.closePurchaseModal = function () {
    const modal = document.getElementById('purchaseModal');
    if (modal) {
        modal.style.display = 'none';
    }
};

// --- Leaderboard & Cloud Modal UI Logic (Moved from Module) ---
async function openLeaderboard() {
    document.getElementById('leaderboardModal').style.display = 'flex';
    updateReviewRankingSummary();
    const weekLabel = document.getElementById('leaderboardWeekLabel');
    if (weekLabel) {
        const start = getWeekStartDate();
        weekLabel.textContent = `${start.getMonth() + 1}月${start.getDate()}日から今日まで`;
    }

    const currentUser = window.firebaseAuth ? window.firebaseAuth.currentUser : null;

    if (showReviewRankingPreview()) return;

    if (!currentUser) {
        document.getElementById('loginRequiredMessage').style.display = 'block';
        document.getElementById('nameInputParams').style.display = 'none';
        document.getElementById('leaderboardContent').style.display = 'none';
        document.getElementById('renameBtn').style.display = 'none';
    } else {
        document.getElementById('loginRequiredMessage').style.display = 'none';
        checkNameRegistration();
    }
}

function closeLeaderboard() {
    document.getElementById('leaderboardModal').style.display = 'none';
}

function openCloudModal() {
    document.getElementById('cloudModal').style.display = 'flex';
}

let playerName = localStorage.getItem('vocabGame_playerName');
let selectedReviewAvatarId = getReviewAvatarId();

function updateReviewAvatarPicker() {
    document.querySelectorAll('.review-avatar-option').forEach(button => {
        const selected = button.dataset.avatarId === selectedReviewAvatarId;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
}

function selectReviewAvatar(avatarId) {
    selectedReviewAvatarId = REVIEW_AVATAR_IDS.includes(avatarId) ? avatarId : 'hero';
    updateReviewAvatarPicker();
}

function updateReviewRankingSummary(serverData = null) {
    const avatar = document.getElementById('reviewRankingMyAvatar');
    const name = document.getElementById('reviewRankingMyName');
    const weekPoints = document.getElementById('reviewRankingWeekPoints');
    const todayPoints = document.getElementById('reviewRankingTodayPoints');
    const rank = document.getElementById('reviewRankingMyRank');
    const guestNotice = document.getElementById('guestRankingNotice');
    const myEntry = serverData && serverData.me ? serverData.me : null;
    const rankingUser = window.firebaseAuth?.currentUser || null;
    const isGuest = Boolean(rankingUser?.isAnonymous);

    if (avatar) avatar.src = getReviewAvatarPath(myEntry?.avatarId || getReviewAvatarId());
    if (name) name.textContent = myEntry?.name || (isGuest ? ensureGuestPlayerName(rankingUser.uid) : playerName) || 'あなた';
    const score = serverData?.useLocalScore ? getReviewWeekPoints() : myEntry?.score ?? getReviewWeekPoints();
    if (weekPoints) weekPoints.textContent = `${score.toLocaleString()}pt`;
    if (todayPoints) todayPoints.textContent = `今日 ${getReviewTodayPoints().toLocaleString()}pt`;
    if (rank) rank.textContent = myEntry?.rank ? `${myEntry.rank}位` : '--位';
    if (guestNotice) guestNotice.style.display = isGuest ? 'flex' : 'none';
}

function checkNameRegistration() {
    selectedReviewAvatarId = getReviewAvatarId();
    updateReviewAvatarPicker();
    const currentUser = window.firebaseAuth?.currentUser || null;
    if (currentUser?.isAnonymous) {
        ensureGuestPlayerName(currentUser.uid);
        document.getElementById('nameInputParams').style.display = 'none';
        document.getElementById('leaderboardContent').style.display = 'block';
        const renameButton = document.getElementById('renameBtn');
        renameButton.style.display = 'block';
        renameButton.textContent = 'アバター変更';
        loadRankingData('top');
        return;
    }
    if (!playerName) {
        document.getElementById('nameInputParams').style.display = 'block';
        document.getElementById('leaderboardContent').style.display = 'none';
        document.getElementById('renameBtn').style.display = 'none';
    } else {
        document.getElementById('nameInputParams').style.display = 'none';
        document.getElementById('leaderboardContent').style.display = 'block';
        const renameButton = document.getElementById('renameBtn');
        renameButton.style.display = 'block';
        renameButton.textContent = 'プロフィール編集';
        loadRankingData('top');
    }
}

function prepareReviewProfileEditor() {
    const currentUser = window.firebaseAuth?.currentUser || null;
    const isGuest = Boolean(currentUser?.isAnonymous);
    const nameInput = document.getElementById('playerNameInput');
    const profileCopy = document.getElementById('leaderboardProfileCopy');
    const registerButton = document.getElementById('registerNameBtn');
    nameInput.value = isGuest ? '' : playerName;
    nameInput.style.display = isGuest ? 'none' : '';
    if (profileCopy) {
        profileCopy.textContent = isGuest
            ? 'ゲストはアバターを選べます。名前の変更はGoogle連携後に利用できます。'
            : '表示するアバターと8文字以内の名前を選んでください。';
    }
    if (registerButton) registerButton.textContent = isGuest ? 'アバターを保存' : '登録して参加';
    selectedReviewAvatarId = getReviewAvatarId();
    updateReviewAvatarPicker();

    // Show input, hide content
    document.getElementById('nameInputParams').style.display = 'block';
    document.getElementById('leaderboardContent').style.display = 'none';
    document.getElementById('renameBtn').style.display = 'none';

    // Show cancel button
    document.getElementById('cancelRenameBtn').style.display = 'inline-block';
}

function cancelRename() {
    checkNameRegistration();
}

async function registerName() {
    const input = document.getElementById('playerNameInput');
    const currentUser = window.firebaseAuth?.currentUser || null;
    const isGuest = Boolean(currentUser?.isAnonymous);
    const val = isGuest ? ensureGuestPlayerName(currentUser.uid) : input.value.trim();
    if (val.length > 0 && val.length <= 8) {
        playerName = val;
        localStorage.setItem('vocabGame_playerName', playerName);
        localStorage.setItem('vocabGame_reviewAvatarId', selectedReviewAvatarId);
        if (typeof window.updateReviewRankingProfile === 'function') {
            await window.updateReviewRankingProfile(playerName, selectedReviewAvatarId);
        }
        checkNameRegistration();
    } else {
        alert("名前は1〜8文字で入力してください");
    }
}

// Fallback Stubs for Cloud Functions (in case module fails to load)
if (!window.uploadSaveData) {
    window.uploadSaveData = function () { alert("機能の読み込み中、または通信環境により無効化されています。\n(ローカルファイルで開いている場合は動作しないことがあります)"); };
}
if (!window.restoreSaveData) {
    window.restoreSaveData = function () { alert("機能の読み込み中、または通信環境により無効化されています。"); };
}

let currentLeaderboardTab = 'top';
var reviewRankingLoadSequence = 0;

function cancelReviewLeaderboardLoad() {
    reviewRankingLoadSequence++;
}

window.refreshReviewLeaderboard = function () {
    if (document.getElementById('leaderboardModal')?.style.display !== 'flex'
        || document.getElementById('nameInputParams')?.style.display !== 'none') return;
    if (window.firebaseAuth?.currentUser) {
        const loginMessage = document.getElementById('loginRequiredMessage');
        if (loginMessage) loginMessage.style.display = 'none';
    }
    updateReviewRankingSummary();
    loadRankingData('top', true);
};

function switchTab(tab) {
    currentLeaderboardTab = tab;
    loadRankingData('top', true);
}

async function loadRankingData(type, force = false) {
    const container = document.getElementById('lb-list-top');
    const loading = document.getElementById('lb-loading');
    const pinned = document.getElementById('reviewRankingPinned');
    const pinnedRow = document.getElementById('reviewRankingPinnedRow');
    const status = document.getElementById('reviewRankingStatus');
    const retry = document.getElementById('reviewRankingRetry');
    if (!container || document.getElementById('forceUpdateModal')?.style.display === 'flex') return;
    const sequence = ++reviewRankingLoadSequence;
    const userId = window.firebaseAuth?.currentUser?.uid || null;
    const weekKey = getReviewWeekKey();
    const isCurrent = () => sequence === reviewRankingLoadSequence
        && userId === (window.firebaseAuth?.currentUser?.uid || null) && weekKey === getReviewWeekKey()
        && document.getElementById('leaderboardModal')?.style.display === 'flex'
        && document.getElementById('forceUpdateModal')?.style.display !== 'flex';
    const cached = window.getCachedReviewLeaderboard?.();
    if (loading) loading.style.display = cached ? 'none' : 'block';
    if (status) status.textContent = cached ? reviewRankingCacheLabel(cached) + '・更新中' : '';
    if (retry) { retry.disabled = true; retry.textContent = '更新'; }
    if (pinned) pinned.style.display = 'none';
    if (cached) renderReviewLeaderboardData(cached, container, pinned, pinnedRow);
    else container.replaceChildren();
    let timer;
    try {
        if (!window.fetchReviewLeaderboard) throw new Error('現在はランキングに接続できません。');
        const data = await Promise.race([
            window.fetchReviewLeaderboard(force),
            new Promise((resolve, reject) => {
                timer = setTimeout(() => reject(new Error('接続に時間がかかっています。')), 14000);
            })
        ]);
        if (!isCurrent()) return;
        if (!data || (data.error && !data.stale)) throw new Error(data?.error || 'ランキングを取得できませんでした。');
        renderReviewLeaderboardData(data, container, pinned, pinnedRow);
        if (status) status.textContent = data.stale ? reviewRankingCacheLabel(data) : '';
        if (retry) retry.textContent = data.error ? '再試行' : '更新';
    } catch (error) {
        if (!isCurrent()) return;
        const fallback = window.getCachedReviewLeaderboard?.();
        if (fallback) renderReviewLeaderboardData(fallback, container, pinned, pinnedRow);
        else container.innerHTML = '<div class="leaderboard-empty">ランキングを取得できませんでした</div>';
        if (status) status.textContent = fallback ? reviewRankingCacheLabel(fallback) : error.message;
        if (retry) retry.textContent = '再試行';
    } finally {
        clearTimeout(timer);
        if (isCurrent()) {
            if (loading) loading.style.display = 'none';
            if (retry) retry.disabled = false;
        }
    }
}

function reviewRankingCacheLabel(data) {
    const time = new Date(data.cachedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
    return `前回の表示（${time}）`;
}

function renderReviewLeaderboardData(data, container, pinned, pinnedRow) {

    const results = Array.isArray(data.results) ? data.results : [];
    if (results.length === 0) {
        container.innerHTML = '<div class="leaderboard-empty"><strong>まだ参加者がいません</strong><span>今日の復習からランキングが始まります</span></div>';
    } else {
        container.innerHTML = results.map(renderReviewRankingItem).join('');
    }

    if (data.me && data.me.rank) {
        if (!data.stale) {
            window.latestReviewRank = data.me.rank;
            try { localStorage.setItem(`vocabGame_reviewRank_${getReviewWeekKey()}`, String(data.me.rank)); }
            catch (error) { console.warn('Ranking position could not be saved.'); }
            updateReviewScoreSummary();
        }
        updateReviewRankingSummary(data);

        const includedInTop = results.some(item => item.isMe);
        if (!includedInTop && pinned && pinnedRow) {
            pinnedRow.innerHTML = renderReviewRankingItem({ ...data.me, isMe: true });
            pinned.style.display = 'block';
        }
    } else {
        updateReviewRankingSummary(data);
    }
}

function renderReviewRankingItem(item) {
    const rank = Number(item.rank) || '--';
    const isTop3 = Number(item.rank) > 0 && Number(item.rank) <= 3;
    const name = window.GameUtils.escapeHtml(item.name || '参加者');
    const avatarPath = getReviewAvatarPath(item.avatarId);
    const score = Number(item.score) || 0;
    return `
        <div class="ranking-item ${item.isMe ? 'is-me' : ''}">
            <span class="rank-num ${isTop3 ? 'top3' : ''}" data-rank="${rank}">${rank}</span>
            <img class="rank-avatar" src="${avatarPath}" alt="">
            <div class="rank-player">
                <span class="rank-name">${name}</span>
                ${item.isMe ? '<span class="rank-self">あなた</span>' : ''}
            </div>
            <span class="rank-score">${score.toLocaleString()}<span>pt</span></span>
        </div>`;
}

function showReviewRankingPreview() {
    const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    if (!isLocal || new URLSearchParams(window.location.search).get('reviewRankingPreview') !== '1') return false;

    const previewData = {
        results: [
            { rank: 1, name: 'Haru', avatarId: 'rose', score: 184 },
            { rank: 2, name: 'Sora', avatarId: 'blue', score: 163 },
            { rank: 3, name: 'Mika', avatarId: 'hero', score: 142, isMe: true },
            { rank: 4, name: 'Ren', avatarId: 'green', score: 127 },
            { rank: 5, name: 'Aoi', avatarId: 'violet', score: 116 },
            { rank: 6, name: 'Yuki', avatarId: 'auburn', score: 98 }
        ],
        me: { rank: 3, name: 'Mika', avatarId: 'hero', score: 142, isMe: true }
    };
    document.getElementById('loginRequiredMessage').style.display = 'none';
    document.getElementById('nameInputParams').style.display = 'none';
    document.getElementById('leaderboardContent').style.display = 'block';
    document.getElementById('renameBtn').style.display = 'block';
    document.getElementById('lb-loading').style.display = 'none';
    document.getElementById('lb-list-top').innerHTML = previewData.results.map(renderReviewRankingItem).join('');
    updateReviewRankingSummary(previewData);
    return true;
}

window.selectReviewAvatar = selectReviewAvatar;
window.ensureGuestPlayerName = ensureGuestPlayerName;
window.prepareReviewProfileEditor = prepareReviewProfileEditor;
window.updateReviewScoreSummary = updateReviewScoreSummary;
window.applyServerReviewScore = applyServerReviewScore;
window.renderReviewRankingItem = renderReviewRankingItem;
window.showReviewRankingPreview = showReviewRankingPreview;

// escapeHtml removed: Use window.GameUtils.escapeHtml

init();

// Help Modal Fix
const helpBtnGlobal = document.getElementById('helpBtn');
if (helpBtnGlobal) {
    helpBtnGlobal.onclick = function () {
        const hModal = document.getElementById('helpModal');
        if (hModal) hModal.style.display = 'flex';
    };
}
const closeHelpBtnGlobal = document.getElementById('closeHelpModal');
if (closeHelpBtnGlobal) {
    closeHelpBtnGlobal.onclick = function () {
        const hModal = document.getElementById('helpModal');
        if (hModal) hModal.style.display = 'none';
    };
}
const helpModalGlobal = document.getElementById('helpModal');
if (helpModalGlobal) {
    helpModalGlobal.onclick = function (e) {
        if (e.target === helpModalGlobal) helpModalGlobal.style.display = 'none';
    }
}

// Wordbook Modal Fix
const wbBtnGlobal = document.getElementById('wordbookBtn');
const wbModalGlobal = document.getElementById('wordbookModal');
const closeWbGlobal = document.getElementById('closeWordbookModal');

if (wbBtnGlobal && wbModalGlobal) {
    wbBtnGlobal.onclick = function () {
        closeLevelSelector();
        updateWordbookSelectionUI();
        wbModalGlobal.style.display = 'flex';
    };
}
if (closeWbGlobal && wbModalGlobal) {
    closeWbGlobal.onclick = function () {
        wbModalGlobal.style.display = 'none';
    };
}
if (wbModalGlobal) {
    wbModalGlobal.onclick = function (e) {
        if (e.target === wbModalGlobal) wbModalGlobal.style.display = 'none';
    };
}

const wordListModalGlobal = document.getElementById('wordListModal');
if (wordListModalGlobal) {
    wordListModalGlobal.onclick = function (e) {
        if (e.target === wordListModalGlobal) closeWordListModal();
    };
}
