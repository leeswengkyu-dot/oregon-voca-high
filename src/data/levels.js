export const STAGES = [
  { id: 'grade1', level: 1, label: '고1', name: '고1 핵심 200', grade: '고등학교 1학년', icon: 'H1', color: '#0f766e', target: 200, units: 10, description: '고등 영어를 시작하는 수능 필수 200단어', skills: '기본 독해 · 문맥 이해 · 핵심 표현', quizSize: 10, choices: 4 },
  { id: 'grade23', level: 2, label: '고2~3', name: '파이널 빈출 400', grade: '고등학교 2~3학년', icon: 'H2·3', color: '#075b3a', target: 400, units: 20, description: '모의고사와 수능에 반복 출제되는 주제별 400단어', skills: '수능 문맥 · 빈출 표현 · 혼동어 구별', quizSize: 15, choices: 4 },
];

export const stageById = (id) => STAGES.find((stage) => stage.id === id) ?? STAGES[0];
export const normalizeSentence = (sentence) => String(sentence).normalize('NFKC').trim().toLowerCase().replace(/[.!?]+$/, '').trim().replace(/\s+/g, ' ');
export const passingScore = (total) => Math.ceil(total * 0.8);

const normalizeMatchingLabel = (label) => String(label ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');

export function matchingWords(topic, count = 6, random = Math.random) {
  const labels = new Set();
  return shuffleWith(topic?.words ?? [], random).filter((word) => {
    const label = normalizeMatchingLabel(word.ko);
    if (!label || labels.has(label)) return false;
    labels.add(label);
    return true;
  }).slice(0, count);
}

export function wordProgress(progress, word) {
  return [word.id, ...(word.legacyIds ?? [])].reduce((sum, key) => {
    const value = progress?.[key] ?? [0, 0];
    return [sum[0] + Number(value[0] ?? 0), sum[1] + Number(value[1] ?? 0)];
  }, [0, 0]);
}

export function levelProgress(progress, topics, stage) {
  const words = topics.filter((topic) => topic.stage === stage).flatMap((topic) => topic.words);
  return { learned: words.filter((word) => wordProgress(progress, word)[0] > 0).length, total: words.length };
}

export function masteryFor(progress, word) {
  const [correct, wrong] = wordProgress(progress, word);
  const attempts = correct + wrong;
  const rate = attempts ? correct / attempts : 0;
  if (attempts >= 8 && rate >= 0.9) return 'mastered';
  if (attempts >= 5 && rate >= 0.75) return 'solid';
  if (attempts > 0) return 'learning';
  return 'new';
}

export function masterySummary(progress, words) {
  return words.reduce((summary, word) => {
    summary[masteryFor(progress, word)] += 1;
    return summary;
  }, { new: 0, learning: 0, solid: 0, mastered: 0 });
}

export function reviewCandidates(progress, words, limit = 12) {
  return words.map((word) => {
    const [correct, wrong] = wordProgress(progress, word);
    const state = masteryFor(progress, word);
    return { word, correct, wrong, state, priority: wrong * 5 + (state === 'learning' ? 3 : 0) - correct };
  }).filter((item) => item.state === 'learning' || item.wrong > 0)
    .sort((a, b) => b.priority - a.priority || a.correct - b.correct || a.word.order - b.word.order)
    .slice(0, limit).map((item) => item.word);
}

const shuffleWith = (items, random) => {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
};

export function clozeExample(word) {
  const escaped = word.en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return word.ex.replace(new RegExp(`\\b${escaped}\\b`, 'i'), '_____');
}

export function quizForTopic(topic, random = Math.random) {
  const stage = stageById(topic.stage);
  return shuffleWith(topic.words, random).slice(0, stage.quizSize).map((word) => ({
    w: word,
    type: 'context',
    opts: shuffleWith([word, ...shuffleWith(topic.words.filter((other) => other.id !== word.id), random).slice(0, stage.choices - 1)], random),
    cloze: clozeExample(word),
  }));
}
