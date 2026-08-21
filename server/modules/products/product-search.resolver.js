import { getProductById, getProductIdByCode, listProducts } from './products.repository.js';
import { PRODUCT_CONCEPT_ALIASES, PRODUCT_CONCEPTS_BY_NAME } from './product-search.aliases.js';
import { normalizeDigits } from '../../lib/number-normalization.js';

// Search-only normalization. Stored database values and the exact-code lookup
// remain untouched.
export function normalizeProductText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ar')
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ى]/g, 'ي')
    .replace(/[ة]/g, 'ه')
    .replace(/[ؤ]/g, 'و')
    .replace(/[ئ]/g, 'ي')
    .replace(/[ـ]/g, '')
    .replace(/[-_/\\|]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsPhrase(normalized, phrase) {
  return ` ${normalized} `.includes(` ${phrase} `);
}

function expandImplications(concepts) {
  const expanded = new Set(concepts);
  for (const concept of concepts) {
    for (const implied of PRODUCT_CONCEPTS_BY_NAME.get(concept)?.implies || []) expanded.add(implied);
  }
  return expanded;
}

function analyzeConcepts(value) {
  const normalized = normalizeProductText(value);
  const explicitConcepts = new Set();
  const matchedWords = new Set();
  const definitions = [...PRODUCT_CONCEPT_ALIASES]
    .sort((left, right) => Math.max(...right.words.map((word) => normalizeProductText(word).length))
      - Math.max(...left.words.map((word) => normalizeProductText(word).length)));

  for (const definition of definitions) {
    const phrase = definition.words
      .map(normalizeProductText)
      .find((word) => containsPhrase(normalized, word));
    if (!phrase) continue;
    explicitConcepts.add(definition.concept);
    phrase.split(' ').forEach((word) => matchedWords.add(word));
  }

  // “USB C” describes one connector. USB is implied by Type-C, not an extra
  // requirement that could lower coverage independently.
  if (explicitConcepts.has('type_c') || explicitConcepts.has('micro_usb')) explicitConcepts.delete('usb');

  const concepts = expandImplications(explicitConcepts);
  const coreConcepts = new Set([...explicitConcepts].filter(
    (concept) => PRODUCT_CONCEPTS_BY_NAME.get(concept)?.kind === 'core',
  ));
  const optionalConcepts = new Set([...explicitConcepts].filter(
    (concept) => PRODUCT_CONCEPTS_BY_NAME.get(concept)?.kind === 'optional',
  ));
  const lexicalTokens = normalized.split(' ').filter((token) => token && !matchedWords.has(token));
  return { normalized, explicitConcepts, concepts, coreConcepts, optionalConcepts, lexicalTokens };
}

function editSimilarity(left, right) {
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (Math.abs(left.length - right.length) > 3) return 0;
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    let diagonal = previous[0];
    previous[0] = row;
    for (let column = 1; column <= right.length; column += 1) {
      const saved = previous[column];
      previous[column] = left[row - 1] === right[column - 1]
        ? diagonal
        : Math.min(diagonal + 1, previous[column] + 1, previous[column - 1] + 1);
      diagonal = saved;
    }
  }
  return 1 - previous[right.length] / Math.max(left.length, right.length);
}

function conflictingCoreGroups(queryInfo) {
  const grouped = new Map();
  for (const concept of queryInfo.coreConcepts) {
    const definition = PRODUCT_CONCEPTS_BY_NAME.get(concept);
    if (!definition?.group) continue;
    const values = grouped.get(definition.group) || [];
    values.push(concept);
    grouped.set(definition.group, values);
  }
  // Category and connector values identify mutually exclusive alternatives for
  // clarification, unless a real database product explicitly contains all.
  return [...grouped.entries()]
    .filter(([group, concepts]) => ['category', 'connector', 'platform'].includes(group) && concepts.length > 1)
    .map(([group, concepts]) => ({ group, concepts }));
}

function scoreProduct(queryInfo, product) {
  const productInfo = analyzeConcepts(`${product.name} ${product.categoryLabel || ''} ${product.code}`);
  if (normalizeProductText(product.code) === queryInfo.normalized) {
    return { score: 140, productInfo, coreCoverage: 1, hasAllCore: true, variantMismatch: false };
  }

  const required = [...queryInfo.coreConcepts];
  const covered = required.filter((concept) => productInfo.concepts.has(concept)).length;
  const coreCoverage = required.length ? covered / required.length : 1;
  const hasAllCore = coreCoverage === 1;

  // An explicit conflicting connector/category can never be rescued by fuzzy
  // spelling. A product containing the requested concept is still valid even if
  // it is a genuine multi-connector product.
  const variantMismatch = required.some((requiredConcept) => {
    const group = PRODUCT_CONCEPTS_BY_NAME.get(requiredConcept)?.group;
    if (!['category', 'connector', 'platform'].includes(group) || productInfo.concepts.has(requiredConcept)) return false;
    return [...productInfo.explicitConcepts].some(
      (candidateConcept) => PRODUCT_CONCEPTS_BY_NAME.get(candidateConcept)?.group === group,
    );
  });

  const exactName = normalizeProductText(product.name) === queryInfo.normalized;
  const productLexical = productInfo.normalized.split(' ').filter(Boolean);
  const lexicalCovered = queryInfo.lexicalTokens.filter((token) => productLexical.includes(token)).length;
  const lexicalCoverage = queryInfo.lexicalTokens.length ? lexicalCovered / queryInfo.lexicalTokens.length : 1;
  const optionalCovered = [...queryInfo.optionalConcepts].filter((concept) => productInfo.concepts.has(concept)).length;

  // With recognized core concepts, coverage dominates. With ordinary product
  // names/brands, lexical coverage becomes the primary score; an empty core set
  // must never grant every catalog item a free score.
  let score = required.length
    ? coreCoverage * 72 + lexicalCoverage * 18 + optionalCovered * 4
    : lexicalCoverage * 68 + optionalCovered * 4;
  if (exactName) score += 25;
  if (!hasAllCore && queryInfo.lexicalTokens.length) {
    const fuzzy = queryInfo.lexicalTokens.reduce((best, token) => Math.max(
      best,
      ...productLexical.map((candidate) => editSimilarity(token, candidate)),
    ), 0);
    if (fuzzy >= 0.72) score += fuzzy * 8;
  }
  if (variantMismatch) score -= 100;
  return { score, productInfo, coreCoverage, hasAllCore, variantMismatch };
}

function makeClarification(queryInfo, partialEntries) {
  const conflicts = conflictingCoreGroups(queryInfo);
  const conflictingConcepts = conflicts.flatMap((entry) => entry.concepts);
  const optionConcepts = conflictingConcepts;
  return {
    reason: conflicts.length ? 'conflicting-concepts' : 'missing-full-match',
    requiredConcepts: [...queryInfo.coreConcepts],
    labels: [...queryInfo.coreConcepts].map(
      (concept) => PRODUCT_CONCEPTS_BY_NAME.get(concept)?.label || concept,
    ),
    options: optionConcepts.slice(0, 4).map((concept) => ({
      concept,
      label: PRODUCT_CONCEPTS_BY_NAME.get(concept)?.label || concept,
      removeConcepts: conflictingConcepts.filter((item) => item !== concept),
    })),
    partialGroups: Object.fromEntries([...queryInfo.coreConcepts].map((concept) => [
      concept,
      partialEntries.filter((entry) => entry.productInfo.concepts.has(concept)).map((entry) => entry.item.id),
    ])),
  };
}

export function resolveProducts(query, { limit = 10, includeArchived = false } = {}) {
  const raw = normalizeDigits(String(query ?? '')).trim();
  if (!raw) return { query: raw, normalized: '', matches: [], product: null };
  const exactId = getProductIdByCode(raw);
  if (exactId) {
    const exactProduct = getProductById(exactId);
    return { query: raw, normalized: normalizeProductText(raw), matches: exactProduct ? [exactProduct] : [], product: exactProduct };
  }

  const queryInfo = analyzeConcepts(raw);
  const scored = listProducts({})
    .map((item) => ({ item, ...scoreProduct(queryInfo, item) }))
    .sort((left, right) => right.score - left.score || left.item.name.localeCompare(right.item.name, 'ar'));

  const fullEntries = scored.filter((entry) => entry.hasAllCore && !entry.variantMismatch && entry.score >= 50);
  const partialEntries = scored.filter((entry) => entry.coreCoverage > 0 && !entry.hasAllCore && entry.score >= 20);

  // All important concepts must resolve to the same real product. Partial
  // groups are retained only to construct clarification; they are never exposed
  // as matches and can never become a write target.
  if (queryInfo.coreConcepts.size > 1 && !fullEntries.length && partialEntries.length) {
    return {
      query: raw,
      normalized: queryInfo.normalized,
      matches: [],
      product: null,
      clarification: makeClarification(queryInfo, partialEntries),
      diagnostics: { coreConcepts: [...queryInfo.coreConcepts], fullMatches: 0, partialMatches: partialEntries.length },
    };
  }

  const ranked = (queryInfo.coreConcepts.size ? fullEntries : scored.filter((entry) => entry.score >= 50)).slice(0, limit);
  const matches = ranked.map((entry) => entry.item);
  const top = ranked[0];
  const second = ranked[1];
  const confident = top && top.hasAllCore && top.score >= 88 && (!second || top.score - second.score >= 8);
  return {
    query: raw,
    normalized: queryInfo.normalized,
    matches,
    product: confident ? top.item : null,
    diagnostics: {
      coreConcepts: [...queryInfo.coreConcepts],
      fullMatches: fullEntries.length,
      partialMatches: partialEntries.length,
    },
  };
}

export function removeProductSearchConcepts(value, concepts) {
  let result = String(value ?? '');
  for (const concept of concepts || []) {
    const definition = PRODUCT_CONCEPTS_BY_NAME.get(concept);
    for (const word of definition?.words || []) {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
      result = result.replace(new RegExp(`(^|\\s)${escaped}(?=\\s|$)`, 'giu'), ' ');
    }
  }
  return result.replace(/\s+/g, ' ').trim();
}

export function productSearchConcepts(value) {
  return [...analyzeConcepts(value).explicitConcepts];
}
