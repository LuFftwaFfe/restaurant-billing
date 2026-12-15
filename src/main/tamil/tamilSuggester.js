/**
 * Suggests a Tamil name for an English menu item name. Fully offline.
 *
 * It tries three things, in this order:
 *
 *   1. The same name is already on the menu (this machine's or the bundled
 *      one). Its Tamil name is reused exactly, so a dish never gets two
 *      different spellings.
 *   2. Otherwise the name is built word by word. Each word, or phrase like
 *      "fried rice", comes from the hand-checked dictionary or from words
 *      learned off the existing menu. "Vadacurry Dosa" = வடை கறி தோசை teaches
 *      that "vadacurry" is வடை கறி, because "dosa" is already known.
 *      Owner-corrected names on this machine are learned the same way.
 *   3. A word that is still unknown is spelled in Tamil script by sound
 *      (tamilTransliterator.js) and reported back in `guessed`, so the screen
 *      can ask the owner to check those words.
 *
 * No Electron or database dependency. The caller passes in the known
 * name pairs, so this file can be tested directly with Node.
 */
const { PHRASES, RICE_AS_LOANWORD_CONTEXT } = require('./tamilDictionary');
const { transliterateWord } = require('./tamilTransliterator');

const MAX_PHRASE_WORDS = 3;

/**
 * Splits a name into words, numbers and punctuation, remembering the gap
 * before each one so the Tamil name keeps the same layout
 * ("Water Bottle - Mini" -> "தண்ணீர் பாட்டில் - மினி").
 */
function tokenize(name) {
  const tokens = [];
  const re = /(\d+\/\d+|\d+(?:\.\d+)?)|([A-Za-z]+(?:'[A-Za-z]+)?)\.?|(\S)/g;
  let lastEnd = 0;
  let m;
  while ((m = re.exec(name)) !== null) {
    const gap = name.slice(lastEnd, m.index);
    lastEnd = m.index + m[0].length;
    if (m[1]) tokens.push({ kind: 'num', text: m[1], key: m[1], gap });
    else if (m[2]) tokens.push({ kind: 'word', text: m[0], key: m[2].toLowerCase(), gap });
    else tokens.push({ kind: 'punct', text: m[3], key: m[3], gap });
  }
  return tokens;
}

/** "Idli 1 No." -> the "No." is a count marker, not "without". */
function isCountMarker(tokens, i) {
  const t = tokens[i];
  return (
    t.kind === 'word' &&
    (t.key === 'no' || t.key === 'nos') &&
    i > 0 &&
    tokens[i - 1].kind === 'num'
  );
}

/** Lowercase, single-spaced key used to spot the same name typed differently. */
function nameKey(name) {
  return tokenize(String(name || ''))
    .map((t) => t.key)
    .join(' ');
}

function riceFor(tokens) {
  return tokens.some((t) => RICE_AS_LOANWORD_CONTEXT.has(t.key)) ? 'ரைஸ்' : 'சாதம்';
}

/**
 * Walks the English tokens and returns one entry per matched span:
 * { start, length, tamil } where tamil is null for an unknown word.
 * `lookup(phrase)` returns a Tamil string ('' = drop) or undefined.
 */
function matchSpans(tokens, lookup) {
  const spans = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'num') {
      // "1/2" is read out as அரை; plain numbers stay as digits.
      const mapped = lookup(t.key);
      spans.push(
        mapped !== undefined
          ? { start: i, length: 1, tamil: mapped }
          : { start: i, length: 1, tamil: t.text, structural: true }
      );
      i += 1;
      continue;
    }
    if (isCountMarker(tokens, i)) {
      spans.push({ start: i, length: 1, tamil: '' });
      i += 1;
      continue;
    }
    if (t.kind === 'punct') {
      const mapped = lookup(t.key);
      spans.push({ start: i, length: 1, tamil: mapped !== undefined ? mapped : t.text, structural: true });
      i += 1;
      continue;
    }

    // Longest phrase first. A phrase may only span words separated by plain
    // spaces, so "Vada - Curry" is not read as "vada curry".
    let matched = null;
    for (let len = MAX_PHRASE_WORDS; len >= 1 && !matched; len--) {
      const slice = tokens.slice(i, i + len);
      if (slice.length < len) continue;
      if (slice.some((s, k) => s.kind !== 'word' || (k > 0 && !/^\s+$/.test(s.gap)))) continue;
      const phrase = slice.map((s) => s.key).join(' ');
      const tamil = phrase === 'rice' ? riceFor(tokens) : lookup(phrase);
      if (tamil !== undefined) matched = { start: i, length: len, tamil };
    }
    spans.push(matched || { start: i, length: 1, tamil: null });
    i += matched ? matched.length : 1;
  }
  return spans;
}

/** Tamil words of a name, without numbers, brackets or dashes. */
function tamilWords(nameTa) {
  return String(nameTa || '')
    .replace(/[()\-–/+,&.]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^\d+$/.test(w));
}

/**
 * Learns single English words from known (English, Tamil) name pairs. A pair
 * teaches a word when every other word in it is already known and appears in
 * its Tamil name, so whatever Tamil is left over must belong to the one
 * unknown word. Runs a few passes because each word learned can unlock
 * another pair.
 *
 * A pair whose Tamil does not contain the known words, such as a reordered or
 * freely translated name, teaches nothing. That is the safe answer.
 */
function learnWords(pairs) {
  const learned = new Map();
  const lookup = (phrase) =>
    Object.prototype.hasOwnProperty.call(PHRASES, phrase) ? PHRASES[phrase] : learned.get(phrase);

  for (let pass = 0; pass < 4; pass++) {
    let progress = false;
    for (const { name, nameTa } of pairs) {
      const tokens = tokenize(name);
      const remaining = tamilWords(nameTa);
      let unknown = null;
      let reliable = true;

      for (const span of matchSpans(tokens, lookup)) {
        if (span.structural) continue;
        if (span.tamil === null) {
          if (unknown) {
            reliable = false; // two unknown words: cannot tell which Tamil is whose
            break;
          }
          unknown = tokens[span.start].key;
          continue;
        }
        for (const word of tamilWords(span.tamil)) {
          // "rice" is either spelling; accept whichever this pair used.
          let idx = remaining.indexOf(word);
          if (idx === -1 && (word === 'சாதம்' || word === 'ரைஸ்')) {
            idx = remaining.indexOf(word === 'சாதம்' ? 'ரைஸ்' : 'சாதம்');
          }
          if (idx === -1) {
            reliable = false;
            break;
          }
          remaining.splice(idx, 1);
        }
        if (!reliable) break;
      }

      if (reliable && unknown && !learned.has(unknown) && remaining.length >= 1 && remaining.length <= 3) {
        learned.set(unknown, remaining.join(' '));
        progress = true;
      }
    }
    if (!progress) break;
  }
  return learned;
}

/**
 * Builds the suggester from the names already known. `pairs` is
 * [{ name, nameTa }] — this machine's menu first, then the bundled menu, so
 * the owner's own spelling wins when the two disagree.
 */
function createSuggester(pairs) {
  const usable = pairs.filter((p) => p && p.name && p.nameTa && String(p.nameTa).trim());
  const exact = new Map();
  for (const p of usable) {
    const key = nameKey(p.name);
    if (key && !exact.has(key)) exact.set(key, String(p.nameTa).trim());
  }
  const learned = learnWords(usable);
  const lookup = (phrase) =>
    Object.prototype.hasOwnProperty.call(PHRASES, phrase) ? PHRASES[phrase] : learned.get(phrase);

  /**
   * Returns { nameTa, source, guessed }.
   *   source: 'menu'  — copied from an item with the same name
   *           'built' — assembled from known words (plus any guesses)
   *           'none'  — nothing to suggest (empty name)
   *   guessed: English words that were spelled by sound and should be checked.
   */
  function suggest(name) {
    const text = String(name || '').trim();
    const tokens = tokenize(text);
    if (!tokens.some((t) => t.kind === 'word')) {
      return { nameTa: '', source: 'none', guessed: [] };
    }

    const known = exact.get(nameKey(text));
    if (known) return { nameTa: known, source: 'menu', guessed: [] };

    const guessed = [];
    let out = '';
    const spans = matchSpans(tokens, lookup);
    // Tamil puts "without" after the thing left out: "Without Rice" is
    // சாதம் இல்லாமல். Swap the two spans' text and keep the original gaps.
    for (let k = 0; k < spans.length - 1; k++) {
      const s = spans[k];
      if (s.length === 1 && tokens[s.start].key === 'without' && !spans[k + 1].structural) {
        [spans[k], spans[k + 1]] = [
          { ...spans[k + 1], gapFrom: s.start },
          { ...s, gapFrom: spans[k + 1].start },
        ];
        k += 1;
      }
    }
    for (const span of spans) {
      let tamil = span.tamil;
      if (tamil === null) {
        const word = tokens[span.start];
        tamil = transliterateWord(word.key);
        if (tamil) guessed.push(word.text.replace(/\.$/, ''));
      }
      if (!tamil) continue; // dropped word ("with", "plain", "No.")
      const gapToken = tokens[span.gapFrom !== undefined ? span.gapFrom : span.start];
      const gap = /\s/.test(gapToken.gap) ? ' ' : '';
      out += (out ? gap : '') + tamil;
    }

    const nameTa = out
      .replace(/\s+/g, ' ')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .replace(/\(\)/g, '')
      .replace(/^[\s\-–]+|[\s\-–]+$/g, '')
      .trim();
    return { nameTa, source: 'built', guessed };
  }

  return { suggest, learnedWordCount: learned.size };
}

module.exports = { createSuggester, tokenize, nameKey };
