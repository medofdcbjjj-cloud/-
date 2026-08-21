const ARABIC_INDIC_ZERO = 0x0660;
const EXTENDED_ARABIC_INDIC_ZERO = 0x06F0;

// Converts every Unicode digit independently, including mixed digit strings.
export function normalizeDigits(value) {
  return String(value ?? '').replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => {
    const code = digit.codePointAt(0);
    const numeric = code >= EXTENDED_ARABIC_INDIC_ZERO
      ? code - EXTENDED_ARABIC_INDIC_ZERO
      : code - ARABIC_INDIC_ZERO;
    return String(numeric);
  });
}

// Normalizes numeric punctuation for conversation parsing without validating
// the value. Existing business rules still decide what values are allowed.
export function normalizeNumberText(value) {
  let normalized = normalizeDigits(value)
    .replace(/\u066B/g, '.')
    .replace(/\u066C/g, ',');
  let previous;
  do {
    previous = normalized;
    normalized = normalized.replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '');
  } while (normalized !== previous);
  return normalized;
}

const SPOKEN_NUMBERS = new Map([
  ['صفر', '0'], ['واحد', '1'], ['واحده', '1'], ['واحدة', '1'],
  ['اتنين', '2'], ['اثنين', '2'], ['اثنان', '2'], ['تنين', '2'],
  ['تلاته', '3'], ['تلاتة', '3'], ['ثلاثه', '3'], ['ثلاثة', '3'],
  ['اربعه', '4'], ['اربعة', '4'], ['أربعه', '4'], ['أربعة', '4'],
  ['خمسه', '5'], ['خمسة', '5'], ['سته', '6'], ['ستة', '6'],
  ['سبعه', '7'], ['سبعة', '7'], ['تمانيه', '8'], ['تمانية', '8'],
  ['ثمانيه', '8'], ['ثمانية', '8'], ['تسعه', '9'], ['تسعة', '9'],
  ['عشره', '10'], ['عشرة', '10'], ['ميه', '100'], ['مية', '100'], ['مئه', '100'], ['مئة', '100'],
]);

export function normalizeConversationNumbers(value) {
  let normalized = normalizeNumberText(value);
  normalized = normalized.replace(/(^|\s)ب(?:ميه|مية|مئه|مئة)(?=\s|$)/gu, '$1ب100');
  return normalized.replace(/[\p{L}]+/gu, (word) => SPOKEN_NUMBERS.get(word) || word);
}
