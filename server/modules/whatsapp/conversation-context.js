const CONTEXT_TTL = 5 * 60 * 1000;
const contexts = new Map();

export function getConversationContext(chatId) {
  const context = contexts.get(chatId);
  if (!context) return null;
  if (context.expiresAt <= Date.now()) {
    contexts.delete(chatId);
    return null;
  }
  return context;
}

export function updateConversationContext(chatId, patch) {
  const previous = getConversationContext(chatId) || {};
  const now = Date.now();
  const next = { ...previous, ...patch, updatedAt: now, expiresAt: now + CONTEXT_TTL };
  contexts.set(chatId, next);
  return next;
}

export function clearConversationContext(chatId) {
  contexts.delete(chatId);
}

export function conversationContextSnapshot(chatId) {
  const context = getConversationContext(chatId);
  if (!context) return null;
  return {
    lastIntent: context.lastIntent || null,
    lastQuery: context.lastQuery || null,
    lastSearchResults: context.lastSearchResults?.length || 0,
    lastResolvedProduct: context.lastResolvedProduct?.id || null,
    lastMentionedProducts: context.lastMentionedProducts?.map((item) => item.id) || [],
    source: context.source || null,
    updatedAt: context.updatedAt,
    expiresAt: context.expiresAt,
  };
}
