const CONFUSABLE_GROUPS = [
  ['adapt', 'adopt'], ['affect', 'effect'], ['economic', 'economical'], ['complement', 'compliment'],
  ['conscience', 'conscious'], ['considerable', 'considerate'], ['credible', 'credulous'], ['discreet', 'discrete'],
  ['emigrate', 'immigrate'], ['ensure', 'insure'], ['explicit', 'implicit'], ['industrial', 'industrious'],
  ['later', 'latter'], ['personal', 'personnel'], ['precede', 'proceed'], ['principal', 'principle'],
  ['sensible', 'sensitive'], ['stationary', 'stationery'], ['vary', 'very'], ['respectful', 'respective'],
];

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function frequentExpressions(word) {
  const examples = [word.ex, word.ex2].filter(Boolean);
  const target = word.en.toLowerCase();
  const phrases = examples.map((sentence) => {
    const tokens = String(sentence).replace(/[^A-Za-z'-]+/g, ' ').trim().split(/\s+/);
    const index = tokens.findIndex((token) => token.toLowerCase().replace(/^'+|'+$/g, '') === target);
    if (index < 0) return '';
    const start = Math.max(0, index - 2);
    return tokens.slice(start, Math.min(tokens.length, index + 3)).join(' ');
  }).filter(Boolean);
  const meaningParts = String(word.ko).split(/[;,/]/).map((item) => item.trim()).filter(Boolean);
  return [...new Set([...phrases, ...meaningParts.map((meaning) => `${word.en} · ${meaning}`)])].slice(0, 3);
}
export function meaningSenses(word) {
  return String(word.ko).split(/[;,/]/).map((item) => item.trim()).filter(Boolean).slice(0, 4);
}

export function confusableWords(word, allWords) {
  const target = word.en.toLowerCase();
  const group = CONFUSABLE_GROUPS.find((items) => items.includes(target));
  if (!group) return [];
  const byEnglish = new Map(allWords.map((item) => [item.en.toLowerCase(), item]));
  return group.filter((item) => item !== target).map((item) => byEnglish.get(item)).filter(Boolean);
}

export function hasTargetInExamples(word) {
  const re = new RegExp(`\\b${escapeRegExp(word.en)}\\b`, 'i');
  return re.test(word.ex || '') && re.test(word.ex2 || '');
}
// Metadata stays deterministic so browser and database audits agree.
