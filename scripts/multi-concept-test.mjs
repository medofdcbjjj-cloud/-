import { resolveProducts, productSearchConcepts } from '../server/modules/products/product-search.resolver.js';
import { interpretNaturalLanguage } from '../server/modules/whatsapp/nlu.js';
import { database } from '../server/db/connection.js';

const cases = [
  { query: 'كابل تيب سي ميكرو', expected: ['cable', 'type_c', 'micro_usb'], conflict: true },
  { query: 'كابل type c', expected: ['cable', 'type_c'] },
  { query: 'كابل micro', expected: ['cable', 'micro_usb'] },
  { query: 'كابل ميكرو usb', expected: ['cable', 'micro_usb'] },
  { query: 'شاحن type c', expected: ['charger', 'type_c'] },
  { query: 'كابل lightning', expected: ['cable', 'lightning'] },
  { query: 'شاحن PD type c سريع', expected: ['charger', 'pd', 'type_c'] },
];

const metrics = {
  multiConceptQueriesTested: 0,
  fullMatches: 0,
  clarifications: 0,
  partialResultsIncorrectlyShownAsFullMatch: 0,
  wrongStrongMatches: 0,
  wrongWriteAutoSelections: 0,
};
const failures = [];

for (const test of cases) {
  const result = resolveProducts(test.query);
  metrics.multiConceptQueriesTested += 1;
  if (result.clarification) metrics.clarifications += 1;
  if (result.matches.length) metrics.fullMatches += 1;

  for (const product of result.matches) {
    const concepts = new Set(productSearchConcepts(`${product.name} ${product.categoryLabel || ''}`));
    const missing = test.expected.filter((concept) => !concepts.has(concept));
    if (missing.length) {
      metrics.wrongStrongMatches += 1;
      metrics.partialResultsIncorrectlyShownAsFullMatch += 1;
      failures.push(`${test.query}: ${product.name} missing ${missing.join(', ')}`);
    }
  }

  if (test.conflict && !result.matches.length && !result.clarification) {
    failures.push(`${test.query}: expected clarification when no full product exists`);
  }
  if (test.conflict && result.clarification && result.matches.length) {
    metrics.partialResultsIncorrectlyShownAsFullMatch += result.matches.length;
  }
}

const typoConceptCases = [
  ['كابل tyep c', ['cable', 'type_c']],
  ['كابل تايب س', ['cable', 'type_c']],
  ['كابل mciro', ['cable', 'micro_usb']],
  ['كابل micor', ['cable', 'micro_usb']],
  ['كابل ipone', ['cable', 'lightning']],
];
for (const [query, expected] of typoConceptCases) {
  const concepts = new Set(productSearchConcepts(query));
  if (!expected.every((concept) => concepts.has(concept))) failures.push(`${query}: typo alias was not mapped`);
}

const writeText = 'بيع 2 كابل type c micro بـ100';
const parsedWrite = interpretNaturalLanguage(writeText);
const writeResult = resolveProducts(parsedWrite.entities.productQuery);
if (!writeResult.product && !writeResult.matches.length && writeResult.clarification) {
  // Expected safe outcome: the business operation has no selectable product.
} else {
  const selected = writeResult.product || writeResult.matches[0];
  const concepts = selected
    ? new Set(productSearchConcepts(`${selected.name} ${selected.categoryLabel || ''}`))
    : new Set();
  const full = ['cable', 'type_c', 'micro_usb'].every((concept) => concepts.has(concept));
  if (!full) {
    metrics.wrongWriteAutoSelections += 1;
    failures.push(`write query selected partial product: ${selected?.name || 'unknown'}`);
  }
}

console.log('===== STRICT MULTI-CONCEPT METRICS =====');
console.log(`Multi-concept queries tested: ${metrics.multiConceptQueriesTested}`);
console.log(`Full matches: ${metrics.fullMatches}`);
console.log(`Clarifications: ${metrics.clarifications}`);
console.log(`Partial results incorrectly shown as full match: ${metrics.partialResultsIncorrectlyShownAsFullMatch}`);
console.log(`Wrong strong matches: ${metrics.wrongStrongMatches}`);
console.log(`Wrong write auto-selections: ${metrics.wrongWriteAutoSelections}`);

database.close();
if (failures.length) {
  failures.forEach((failure) => console.error(`FAIL ${failure}`));
  process.exit(1);
}
console.log('STRICT MULTI-CONCEPT TESTS PASSED');
