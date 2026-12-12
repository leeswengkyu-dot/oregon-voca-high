import { CURRICULUM } from './high-school-source.js';
import { EXAMPLE_DATA } from './example-data.js';
import { semanticIcon, unitTheme } from './icon-system.js';
import { curatedExamples } from './example-overrides.js';
import { FINAL400_WORDS, FINAL400_THEMES } from './final400.js';

export { STAGES } from './levels.js';

const curriculumExamples = (id) => {
  const item = EXAMPLE_DATA[id];
  if (!item) throw new Error(`Missing curriculum example data: ${id}`);
  return {
    partOfSpeech: item.partOfSpeech,
    ex: item.example,
    exKo: item.translation,
    ex2: item.example2,
    ex2Ko: item.translation2,
  };
};

const LEGACY_TOPICS = CURRICULUM.map((unit) => ({
  id: unit.id,
  stage: unit.stage,
  name: unit.name,
  en: unit.en,
  ...unitTheme(unit.id, unit.icon),
  words: unit.rows.map(([en, ko], index) => {
    const id = `${unit.id}:${en.toLowerCase()}`;
    const examples = curatedExamples(en, curriculumExamples(id));
    return {
    id,
    en,
    ko,
    icon: semanticIcon(en, ko, examples.partOfSpeech),
    topic: unit.id,
    stage: unit.stage,
    order: index + 1,
    source: unit.stage === 'prep' ? '예비고1 필수 영단어 200' : '2024~2026 모의고사 대비 후보본',
    reviewStatus: 'reviewed',
    legacyIds: [],
    ...examples,
  };
  }),
}));

const LEGACY_WORDS = LEGACY_TOPICS.flatMap((topic) => topic.words);
const LEGACY_BY_EN = new Map(LEGACY_WORDS.map((word) => [word.en.toLowerCase(), word]));

const grade1Topics = LEGACY_TOPICS.filter((topic) => topic.stage === 'prep').map((topic, index) => ({
  ...topic,
  stage: 'grade1',
  name: `${String(index + 1).padStart(2, '0')}단원`,
  en: `High 1 Unit ${String(index + 1).padStart(2, '0')}`,
  theme: '고1 필수 수능 어휘',
  words: topic.words.map((word, wordIndex) => ({
    ...word,
    stage: 'grade1',
    topic: topic.id,
    order: index * 20 + wordIndex + 1,
    source: '고1 수능 대비 필수 영단어 200',
  })),
}));

const grade23Topics = Array.from({ length: 20 }, (_, unitIndex) => {
  const start = unitIndex * 20;
  const theme = FINAL400_THEMES.find((item) => start >= item.start && start < item.end);
  const unitId = `grade23-${String(unitIndex + 1).padStart(2, '0')}`;
  return {
    id: unitId,
    stage: 'grade23',
    name: `${String(unitIndex + 1).padStart(2, '0')}단원`,
    en: `${theme.en} ${String((unitIndex % 5) + 1).padStart(2, '0')}`,
    ...unitTheme(unitId, theme.id === 'human' ? '🧠' : theme.id === 'economy' ? '⚖️' : theme.id === 'science' ? '🔬' : '🧭'),
    theme: theme.name,
    words: FINAL400_WORDS.slice(start, start + 20).map((en, wordIndex) => {
      const legacy = LEGACY_BY_EN.get(en);
      if (!legacy) throw new Error(`Missing final 400 curriculum word: ${en}`);
      return {
        ...legacy,
        topic: unitId,
        stage: 'grade23',
        order: start + wordIndex + 1,
        source: '고2~3 수능 대비 파이널 핵심빈출 영단어 400',
      };
    }),
  };
});

export const TOPICS = [...grade1Topics, ...grade23Topics];
export const ALL_WORDS = TOPICS.flatMap((topic) => topic.words);
export const WORD_BY_ID = Object.fromEntries(ALL_WORDS.map((word) => [word.id, word]));
export const topicById = (id) => TOPICS.find((topic) => topic.id === id);
