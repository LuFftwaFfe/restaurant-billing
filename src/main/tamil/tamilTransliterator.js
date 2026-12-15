/**
 * Spells an English (or romanised Tamil) word in Tamil script by sound.
 *
 * This is the last resort in tamilSuggester.js, for a word that is neither in
 * the dictionary nor learned from the menu. English spelling is not phonetic,
 * so the result is a reasonable first draft, not a guarantee. The owner sees it
 * in the Tamil Name box before saving and can correct it, and a corrected
 * name is learned for next time.
 *
 * Works offline and uses no external service.
 */

const PULLI = '்'; // ் — a consonant with no vowel after it

const INDEPENDENT_VOWEL = {
  a: 'அ', aa: 'ஆ', i: 'இ', ii: 'ஈ', u: 'உ', uu: 'ஊ',
  e: 'எ', ee: 'ஏ', ai: 'ஐ', o: 'ஒ', oo: 'ஓ', au: 'ஔ',
};

const VOWEL_SIGN = {
  a: '', aa: 'ா', i: 'ி', ii: 'ீ', u: 'ு', uu: 'ூ',
  e: 'ெ', ee: 'ே', ai: 'ை', o: 'ொ', oo: 'ோ', au: 'ௌ',
};

const VOWEL_LETTERS = 'aeiou';
const isVowelChar = (ch) => ch !== undefined && VOWEL_LETTERS.includes(ch);

/**
 * Vowel spellings, longest first. 'y' is handled separately because it is a
 * consonant before a vowel and a vowel everywhere else.
 */
const VOWEL_PATTERNS = [
  ['aa', 'aa'], ['ai', 'ai'], ['ay', 'ee'], ['au', 'aa'], ['aw', 'aa'],
  ['ee', 'ii'], ['ea', 'ii'], ['ei', 'ee'], ['ey', 'ee'],
  ['ie', 'ii'],
  ['oo', 'uu'], ['ou', 'uu'], ['oa', 'oo'], ['ow', 'oo'],
  ['ui', 'uu'],
  ['a', 'a'], ['e', 'e'], ['i', 'i'], ['o', 'o'], ['u', 'u'],
];

/** Consonant digraphs, longest first. Values are Tamil consonants without a vowel. */
const CONSONANT_PATTERNS = [
  ['tch', ['ச', 'ச']], ['sch', 'ஷ'],
  ['ch', 'ச'], ['sh', 'ஷ'], ['th', 'த'], ['dh', 'த'], ['ph', 'ஃப'],
  ['kh', 'க'], ['gh', 'க'], ['bh', 'ப'], ['ck', 'க'], ['wh', 'வ'],
  ['zh', 'ழ'], ['qu', 'க்வ'],
];

const SINGLE_CONSONANT = {
  b: 'ப', d: 'ட', f: 'ஃப', h: 'ஹ', j: 'ஜ', k: 'க', l: 'ல', m: 'ம',
  p: 'ப', q: 'க', r: 'ர', t: 'ட', v: 'வ', w: 'வ', x: 'க்ஸ', z: 'ஸ',
};

/**
 * Breaks a lowercase word into consonant and vowel units:
 * [{ c: 'ட' }, { v: 'ii' }, ...].
 */
function toUnits(word) {
  const units = [];
  let i = 0;

  // Silent final e: "rice", "rose", "cake". The vowel before the last
  // consonant is lengthened instead, and the e is not spoken.
  let end = word.length;
  let magicE = false;
  if (
    word.length >= 4 &&
    word.endsWith('e') &&
    !isVowelChar(word[word.length - 2]) &&
    isVowelChar(word[word.length - 3]) &&
    !isVowelChar(word[word.length - 4])
  ) {
    end = word.length - 1;
    magicE = true;
  }

  while (i < end) {
    const rest = word.slice(i, end);
    const ch = rest[0];

    // y: a consonant before a vowel ("biryani"), otherwise the vowel i ("spicy").
    if (ch === 'y') {
      if (isVowelChar(rest[1])) units.push({ c: 'ய' });
      else units.push({ v: i === 0 ? 'ai' : 'i' });
      i += 1;
      continue;
    }

    const vowel = VOWEL_PATTERNS.find(([pat]) => rest.startsWith(pat));
    if (vowel) {
      units.push({ v: vowel[1] });
      i += vowel[0].length;
      continue;
    }

    const digraph = CONSONANT_PATTERNS.find(([pat]) => rest.startsWith(pat));
    if (digraph) {
      // "tch" is a doubled sound in Tamil: "kitchadi" -> கிச்சடி.
      for (const c of [].concat(digraph[1])) units.push({ c });
      i += digraph[0].length;
      continue;
    }

    // ff, hh, xx, zz and ww are spelling, not doubled sounds ("coffee"), and
    // neither is any double letter at the very end ("roll", "grill").
    if (!isVowelChar(ch) && rest[1] === ch && ('fhxzw'.includes(ch) || i + 2 === end)) {
      i += 1;
      continue;
    }

    // A final "ng" is the single sound ங் ("spring" -> ஸ்பிரிங்).
    if (ch === 'n' && rest === 'ng') {
      units.push({ c: 'ங' });
      i += 2;
      continue;
    }

    const prev = word[i - 1];
    const next = word[i + 1];

    if (ch === 'c') {
      // Soft before e/i/y ("rice" -> ரைஸ்), hard otherwise ("corn" -> கார்ன்).
      units.push({ c: next === 'e' || next === 'i' || next === 'y' ? 'ஸ' : 'க' });
    } else if (ch === 'g') {
      units.push({ c: next === 'e' || next === 'i' ? 'ஜ' : 'க' });
    } else if (ch === 's') {
      // Between or before vowels Tamil uses ச ("rasam", "soda"); next to a
      // consonant or at the end it keeps the borrowed ஸ ("chips", "lassi").
      units.push({ c: isVowelChar(next) && (i === 0 || isVowelChar(prev)) ? 'ச' : 'ஸ' });
    } else if (ch === 'n') {
      // Tamil writes n as the nasal that matches the next consonant.
      if (next === 'd' || next === 't') units.push({ c: 'ண' });
      else if (next === 'k' || next === 'g') units.push({ c: 'ங' });
      else if (next === 'j' || (next === 'c' && word[i + 2] === 'h')) units.push({ c: 'ஞ' });
      else units.push({ c: i === 0 ? 'ந' : 'ன' });
    } else if (ch === 'h' && i > 0 && i === end - 1) {
      // Silent final h after a vowel ("masalah").
    } else if (SINGLE_CONSONANT[ch]) {
      units.push({ c: SINGLE_CONSONANT[ch] });
    }
    // Anything else (an apostrophe, a stray accent) is dropped.
    i += 1;
  }

  if (magicE) {
    // Lengthen the last vowel: a -> ee (cake), i -> ai (rice), o -> oo (rose), u -> uu.
    for (let k = units.length - 1; k >= 0; k--) {
      if (!units[k].v) continue;
      const lengthened = { a: 'ee', i: 'ai', o: 'oo', u: 'uu', e: 'ii' }[units[k].v];
      if (lengthened) units[k].v = lengthened;
      break;
    }
  }

  // A final a or o is long in borrowed words ("pasta" -> பாஸ்தா, "mango" -> மாங்கோ).
  const last = units[units.length - 1];
  if (last && last.v === 'a' && units.length > 1) last.v = 'aa';
  if (last && last.v === 'o' && units.length > 1) last.v = 'oo';

  return addEpentheticVowels(units);
}

/**
 * Tamil does not start a syllable with two consonants. The bundled menu
 * writes "Fried" as ஃபிரைடு and "Dry" as டிரை, with an i between the
 * consonant and the r or l. The same happens here, except after s ("sweet"
 * stays ஸ்வீட், and "spring" keeps its ஸ்).
 */
function addEpentheticVowels(units) {
  const out = [];
  for (let k = 0; k < units.length; k++) {
    const u = units[k];
    out.push(u);
    const next = units[k + 1];
    const prev = units[k - 1];
    const startsSyllable = !prev || prev.c; // not after a vowel
    if (
      u.c &&
      u.c !== 'ஸ' &&
      u.c !== 'ர' &&
      u.c !== 'ல' &&
      next &&
      (next.c === 'ர' || next.c === 'ல') &&
      startsSyllable
    ) {
      out.push({ v: 'i' });
    }
  }
  return out;
}

function renderUnits(units) {
  let out = '';
  for (let k = 0; k < units.length; k++) {
    const u = units[k];
    const next = units[k + 1];
    if (u.c) {
      if (next && next.v) {
        out += u.c + VOWEL_SIGN[next.v];
        k += 1; // the vowel is spent
      } else {
        out += u.c + PULLI;
      }
    } else {
      const prev = units[k - 1];
      if (prev && prev.v) {
        // Two vowels in a row are joined by a glide, as Tamil does: ய after
        // i/e sounds, வ after the others.
        const glide = ['i', 'ii', 'e', 'ee', 'ai'].includes(prev.v) ? 'ய' : 'வ';
        out += glide + VOWEL_SIGN[u.v];
      } else {
        out += INDEPENDENT_VOWEL[u.v];
      }
    }
  }
  return out;
}

/** Tamil spelling of one word, or '' if it has no letters. */
function transliterateWord(word) {
  const clean = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return '';
  return renderUnits(toUnits(clean));
}

module.exports = { transliterateWord };
