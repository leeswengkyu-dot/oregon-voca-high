import test from 'node:test';
import assert from 'node:assert/strict';
import { TOPICS, ALL_WORDS, WORD_BY_ID } from '../src/data/words.js';
import { STAGES, stageById, wordProgress, levelProgress, masteryFor, masterySummary, reviewCandidates, quizForTopic, passingScore, normalizeSentence } from '../src/data/levels.js';
import { FINAL400_WORDS, FINAL400_THEMES } from '../src/data/final400.js';

test('student curriculum exposes high1 200 and high2-3 final 400', () => {
  assert.equal(TOPICS.length, 30);
  assert.equal(ALL_WORDS.length, 600);
  assert.equal(new Set(ALL_WORDS.map((word) => word.id)).size, 600);
  assert.deepEqual(STAGES.map((stage) => stage.target), [200, 400]);
  assert.deepEqual(STAGES.map((stage) => stage.units), [10, 20]);
  for (const stage of STAGES) {
    const topics = TOPICS.filter((topic) => topic.stage === stage.id);
    assert.equal(topics.length, stage.units);
    assert.equal(topics.flatMap((topic) => topic.words).length, stage.target);
    for (const topic of topics) {
      assert.equal(topic.words.length, 20);
      for (const word of topic.words) {
        for (const key of ['en', 'ko', 'icon', 'ex', 'exKo', 'ex2', 'ex2Ko']) assert.ok(word[key]?.trim(), `${word.id} ${key}`);
        assert.notEqual(word.icon, '🔤');
        assert.equal(WORD_BY_ID[word.id], word);
      }
    }
  }
});

test('semantic icons replace the repeated abc placeholder', () => {
  const prep = TOPICS.find((topic) => topic.id === 'prep-01').words;
  assert.deepEqual(prep.slice(0, 5).map((word) => word.icon), ['🚪', '💪', '🧽', '💭', '🎓']);
  assert.equal(ALL_WORDS.some((word) => /abc|🔤/i.test(word.icon)), false);
  assert.ok(new Set(ALL_WORDS.map((word) => word.icon)).size >= 20);
  assert.equal(ALL_WORDS.some((word) => word.icon === '🧩' && word.en !== 'integrate'), false);
  assert.ok(Math.max(...Object.values(Object.groupBy(ALL_WORDS, (word) => word.icon)).map((items) => items.length)) < 300);
  assert.ok(new Set(TOPICS.map((topic) => topic.icon)).size >= 10);
  assert.ok(TOPICS.every((topic) => topic.theme?.length >= 4));
});

test('mastery and review helpers prioritize weak words without mixing stages', () => {
  const words = TOPICS.find((topic) => topic.id === 'prep-01').words;
  const progress = { [words[0].id]: [1, 3], [words[1].id]: [5, 0], [words[2].id]: [8, 0] };
  assert.equal(masteryFor(progress, words[0]), 'learning');
  assert.equal(masteryFor(progress, words[1]), 'solid');
  assert.equal(masteryFor(progress, words[2]), 'mastered');
  assert.deepEqual(masterySummary(progress, words), { new: 17, learning: 1, solid: 1, mastered: 1 });
  assert.deepEqual(reviewCandidates(progress, words).map((word) => word.id), [words[0].id]);
});

test('every word has contextual examples, translations, and a part of speech', () => {
  const allowedParts = new Set(['noun', 'verb', 'adjective', 'adverb', 'conjunction', 'preposition']);
  const oldPlaceholder = /The passage uses|Readers should understand|이 글에서는|글쓴이의 요지/;
  for (const word of ALL_WORDS) {
    const escaped = word.en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const target = new RegExp(`(?<![a-z])${escaped}(?![a-z])`, 'i');
    assert.ok(allowedParts.has(word.partOfSpeech), `${word.id} partOfSpeech`);
    assert.ok(target.test(word.ex), `${word.id} ex target`);
    assert.ok(target.test(word.ex2), `${word.id} ex2 target`);
    assert.notEqual(word.ex, word.ex2, `${word.id} distinct examples`);
    assert.equal(oldPlaceholder.test(`${word.ex} ${word.exKo} ${word.ex2} ${word.ex2Ko}`), false, word.id);
    assert.match(word.exKo, /[가-힣]/, `${word.id} exKo`);
    assert.match(word.ex2Ko, /[가-힣]/, `${word.id} ex2Ko`);
  }
});

test('high1 list preserves the approved prep-image order and boundaries', () => {
  const prep = TOPICS.filter((topic) => topic.stage === 'grade1').flatMap((topic) => topic.words);
  assert.equal(prep[0].en, 'abandon');
  assert.equal(prep[0].ko, '버리다, 포기하다');
  assert.equal(prep.at(-1).en, 'yield');
  assert.equal(prep.at(-1).ko, '산출하다, 양보하다');
  assert.equal(new Set(prep.map((word) => word.en.toLowerCase())).size, 200);
});

test('high2-3 final list keeps the approved 400-word theme order', () => {
  const finalWords = TOPICS.filter((topic) => topic.stage === 'grade23').flatMap((topic) => topic.words).map((word) => word.en.toLowerCase());
  assert.deepEqual(finalWords, FINAL400_WORDS);
  assert.equal(new Set(finalWords).size, 400);
  assert.deepEqual(FINAL400_THEMES.map((theme) => theme.end - theme.start), [100, 100, 100, 100]);
  assert.equal(finalWords[3], 'applaud');
  assert.equal(finalWords[262], 'opaque');
  assert.equal(finalWords[373], 'precede');
});

test('legacy word ids are preserved for existing progress', () => {
  const ability = ALL_WORDS.find((word) => word.en.toLowerCase() === 'ability');
  assert.ok(ability.id.startsWith('prep-'));
  const progress = { [ability.id]: [2, 1] };
  assert.deepEqual(wordProgress(progress, ability), [2, 1]);
});

test('context quizzes have unique choices and include the answer', () => {
  for (const topic of TOPICS) {
    const stage = stageById(topic.stage);
    const quiz = quizForTopic(topic, () => 0.37);
    assert.equal(quiz.length, stage.quizSize);
    for (const question of quiz) {
      assert.equal(question.type, 'context');
      assert.equal(question.opts.length, stage.choices);
      assert.equal(new Set(question.opts.map((option) => option.id)).size, question.opts.length);
      assert.equal(question.opts.filter((option) => option.id === question.w.id).length, 1);
      assert.ok(question.cloze.includes('_____'), question.w.id);
    }
  }
  assert.deepEqual(STAGES.map((stage) => passingScore(stage.quizSize)), [8, 12]);
});

test('level progress reaches exact denominators', () => {
  const progress = Object.fromEntries(ALL_WORDS.map((word) => [word.id, [1, 0]]));
  for (const stage of STAGES) assert.deepEqual(levelProgress(progress, TOPICS, stage.id), { learned: stage.target, total: stage.target });
  assert.equal(stageById('invalid').id, 'grade1');
});

test('sentence checking preserves grammar and ignores terminal punctuation and case', () => {
  assert.equal(normalizeSentence(' I can do it. '), normalizeSentence('i can do it'));
  assert.notEqual(normalizeSentence('I can do it.'), normalizeSentence('I do it.'));
});
