// Central vocabulary for product search. `kind: core` changes the product
// identity and therefore must be present in a strong match. Optional concepts
// can improve ranking but never make an otherwise valid product fail.
export const PRODUCT_CONCEPT_ALIASES = [
  {
    concept: 'type_c', label: 'Type-C', kind: 'core', group: 'connector',
    implies: ['usb'],
    words: ['type c', 'typec', 'typ c', 'tybe c', 'tyep c', 'usb c', 'usbc', 'تايب سي', 'تيب سي', 'تايبسي', 'تايب سى', 'تايب س'],
  },
  {
    concept: 'micro_usb', label: 'Micro USB', kind: 'core', group: 'connector',
    implies: ['usb'],
    words: ['micro usb', 'microusb', 'micro', 'mciro', 'micor', 'مايكرو', 'ميكرو', 'ميكروو'],
  },
  {
    concept: 'lightning', label: 'Lightning', kind: 'core', group: 'connector',
    words: ['lightning', 'لايتنينج', 'لايتننج', 'ايفون', 'ايفن', 'iphone', 'iphon', 'ipone'],
  },
  {
    concept: 'hdmi', label: 'HDMI', kind: 'core', group: 'connector',
    words: ['hdmi', 'اتش دي ام اي', 'إتش دي إم آي'],
  },
  {
    concept: 'usb', label: 'USB', kind: 'core', group: 'connector-family',
    words: ['usb', 'يو اس بي'],
  },
  {
    concept: 'pd', label: 'PD', kind: 'core', group: 'protocol',
    words: ['power delivery', 'pd', 'بي دي'],
  },
  {
    concept: 'android', label: 'Android', kind: 'core', group: 'platform',
    words: ['android', 'اندرويد', 'أندرويد'],
  },
  {
    concept: 'power_bank', label: 'Power Bank', kind: 'core', group: 'category',
    words: ['power bank', 'powerbank', 'باور بانك', 'باوربانك'],
  },
  {
    concept: 'audio', label: 'سماعة', kind: 'core', group: 'category',
    words: ['headset', 'earphone', 'earbuds', 'سماعه', 'سماعة'],
  },
  {
    concept: 'charger', label: 'شاحن', kind: 'core', group: 'category',
    words: ['charger', 'شاحن', 'شواحن'],
  },
  {
    concept: 'cable', label: 'كابل', kind: 'core', group: 'category',
    words: ['cable', 'كابل', 'كابلات', 'كيبل'],
  },
  {
    concept: 'case', label: 'جراب', kind: 'core', group: 'category',
    words: ['case', 'cover', 'جراب', 'كفر'],
  },
  {
    concept: 'fast', label: 'سريع', kind: 'optional', group: 'feature',
    words: ['fast', 'quick charge', 'سريع', 'سريعة'],
  },
];

export const PRODUCT_CONCEPTS_BY_NAME = new Map(
  PRODUCT_CONCEPT_ALIASES.map((definition) => [definition.concept, definition]),
);
