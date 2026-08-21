// Lightweight, dependency-free readiness tracker that separates Core (website)
// readiness from WhatsApp readiness so the site can be usable while WhatsApp
// continues connecting in the background.
const state = {
  startedAt: Date.now(),
  coreReadyAt: null,
  whatsappState: 'idle',
  whatsappReadyAt: null,
  whatsappError: null,
};

export function setCoreReady() {
  if (!state.coreReadyAt) state.coreReadyAt = Date.now();
}

export function setWhatsappState(status, error = null) {
  state.whatsappState = status;
  if (status === 'linked') state.whatsappReadyAt ??= Date.now();
  if (status === 'error') state.whatsappError = error;
}

export function getStartupStatus() {
  const now = Date.now();
  return {
    coreReadyMs: state.coreReadyAt ? state.coreReadyAt - state.startedAt : null,
    whatsappConnectingMs: state.coreReadyAt && state.whatsappState !== 'idle'
      ? Date.now() - state.startedAt
      : null,
    whatsappReadyMs: state.whatsappReadyAt ? state.whatsappReadyAt - state.startedAt : null,
    core: state.coreReadyAt ? 'ready' : 'starting',
    whatsapp: state.whatsappState,
    whatsappError: state.whatsappError ? String(state.whatsappError.message || state.whatsappError) : null,
  };
}