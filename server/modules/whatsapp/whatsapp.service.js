import { execFile } from 'node:child_process';
import { connect } from 'node:net';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { database } from '../../db/connection.js';
import { processBotMessage } from './whatsapp.bot.js';
import { logger } from '../../lib/logger.js';
import { setWhatsappState } from '../../startup.js';
import { transcribeVoiceSamples } from './voice-transcription.service.js';

const sessionPath = resolve('server/data/whatsapp-session');
const windowsChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const configuredChrome = process.env.CHROME_PATH || (existsSync(windowsChrome) ? windowsChrome : undefined);
const chromeUserAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';
const saveLinked = database.prepare(`
  UPDATE whatsapp_connections SET status = 'linked', phone = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1
`);
const saveUnlinked = database.prepare(`
  UPDATE whatsapp_connections SET status = 'unlinked', phone = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = 1
`);
const selectProductCodes = database.prepare('SELECT code FROM products WHERE code IS NOT NULL AND TRIM(code) <> \'\' AND archived = 0 AND permanently_deleted = 0');

let client = null;
let clientInitialization = null;
let generation = 0;
let connection = { status: 'unlinked', phone: null, qrImage: null, error: null };
let waiters = [];
let reconnectTimer = null;
let initializationTimer = null;
let reconnectAttempt = 0;
let lastInitStartedAt = 0;
let lastFastResetAt = 0;
let shuttingDown = false;
let barcodeDecoderPromise = null;
let whatsappRuntimePromise = null;
let qrCodePromise = null;
const lidPhoneCache = new Map();
const activeBarcodeJobs = new Map();
const handledVoiceMessages = new Set();
const LID_CACHE_LIMIT = 1000;
const MEDIA_DOWNLOAD_RETRY_DELAYS = [0];
const MEDIA_FALLBACK_RETRY_DELAYS = [0, 750, 1500, 3000];
const barcodeSelfTestRequestPath = resolve('temp/whatsapp-barcode-self-test.request');
const barcodeSelfTestResultPath = resolve('temp/whatsapp-barcode-self-test.result.json');

const wait = (milliseconds) => new Promise((resolveWait) => setTimeout(resolveWait, milliseconds));

// Reconnect backoff ladder: the first retry after any disconnect is near-instant
// (fast enough to bound the perceived recovery time), then it climbs
// exponentially and is capped at 60s so a persistent outage never hammers the
// browser. A successful 'ready' resets the counter back to the fast slot.
const RECONNECT_DELAYS = [600, 2000, 4000, 8000, 16000, 32000, 60000];

// ── Reliability primitives ────────────────────────────────────────────────────
// Centralized outbound queue: serializes every sendMessage, applies conservative
// per-chat + global pacing to avoid bursts, drops stale entries, and performs a
// bounded retry only on transient failures. Normal single replies send immediately.
const MIN_CHAT_INTERVAL_MS = 250;
const MIN_GLOBAL_INTERVAL_MS = 100;
const OUTBOUND_TTL_MS = 40000;
const MAX_SEND_ATTEMPTS = 2;
const SEND_RETRY_DELAY_MS = 250;
const OUTBOUND_CHAT_CACHE_LIMIT = 500;

const outboundQueue = {
  chain: Promise.resolve(),
  lastChatSendAt: new Map(),
  lastSendAt: 0,
  pending: 0,
};

// Per-chat FIFO lock so messages from the same chat are processed strictly in
// order, preventing interleaved / out-of-order / duplicate replies.
const senderLocks = new Map();
const SENDER_LOCK_LIMIT = 200;

function clearOutboundQueue() {
  outboundQueue.chain = Promise.resolve();
  outboundQueue.lastChatSendAt.clear();
  outboundQueue.lastSendAt = 0;
  outboundQueue.pending = 0;
}

function enqueueOutbound(send, { chat = null, ttl = OUTBOUND_TTL_MS } = {}) {
  outboundQueue.pending += 1;
  const entry = { send, chat, ttl, createdAt: Date.now(), attempts: 0 };
  const task = outboundQueue.chain.then(() => {
    if (Date.now() - entry.createdAt > entry.ttl) {
      logger.info(`WhatsApp outbound dropped (stale)${chat ? ` for ...${String(chat).slice(-4)}` : ''}`);
      return { dropped: true };
    }
    if (chat != null && outboundQueue.lastChatSendAt.size > OUTBOUND_CHAT_CACHE_LIMIT) {
      const oldestKey = outboundQueue.lastChatSendAt.keys().next().value;
      outboundQueue.lastChatSendAt.delete(oldestKey);
    }
    // Conservative pacing: avoid bursts while keeping a single reply instant.
    const chatWait = chat != null
      ? Math.max(0, MIN_CHAT_INTERVAL_MS - (Date.now() - (outboundQueue.lastChatSendAt.get(chat) || -Infinity)))
      : 0;
    const globalWait = Math.max(0, MIN_GLOBAL_INTERVAL_MS - (Date.now() - outboundQueue.lastSendAt));
    const pacing = Math.max(chatWait, globalWait);
    const attempt = async () => {
      if (pacing > 0) await wait(pacing);
      entry.attempts += 1;
      if (chat != null) outboundQueue.lastChatSendAt.set(chat, Date.now());
      outboundQueue.lastSendAt = Date.now();
      try {
        return await send();
      } catch (error) {
        // Bounded retry only for transient failures (client still connected) and
        // never re-send the same message more than once more.
        const transient = connection.status === 'linked' && entry.attempts < MAX_SEND_ATTEMPTS;
        if (transient) {
          await wait(SEND_RETRY_DELAY_MS * entry.attempts);
          return attempt();
        }
        logger.warn(`WhatsApp outbound send failed after ${entry.attempts} attempt(s): ${error?.message || String(error)}`);
        throw error;
      }
    };
    return attempt();
  });
  outboundQueue.chain = task.catch(() => {});
  return task.finally(() => { outboundQueue.pending -= 1; });
}

function loadWhatsappRuntime() {
  whatsappRuntimePromise ||= import('whatsapp-web.js').then(({ default: whatsappWeb }) => ({
    Client: whatsappWeb.Client,
    LocalAuth: whatsappWeb.LocalAuth,
    MessageMedia: whatsappWeb.MessageMedia,
  }));
  return whatsappRuntimePromise;
}

function renderQrCode(qrValue) {
  qrCodePromise ||= import('qrcode').then(({ default: qrcode }) => qrcode);
  return qrCodePromise.then((qrcode) => qrcode.toDataURL(qrValue, { width: 360, margin: 2 }));
}

function rememberLidPhone(lid, phone) {
  if (!lid || !phone) return;
  lidPhoneCache.set(lid, phone);
  if (lidPhoneCache.size > LID_CACHE_LIMIT) lidPhoneCache.delete(lidPhoneCache.keys().next().value);
}

function loadBarcodeDecoder() {
  barcodeDecoderPromise ||= import('./barcode-reader.js').then(({ decodeBarcodeImage }) => decodeBarcodeImage);
  return barcodeDecoderPromise;
}

async function downloadIncomingMedia(instance, initialMessage) {
  let lastError = null;
  const initialMedia = initialMessage?._data ? {
    directPath: initialMessage._data.directPath,
    encFilehash: initialMessage._data.encFilehash,
    filehash: initialMessage._data.filehash,
    mediaKey: initialMessage._data.mediaKey,
    mediaKeyTimestamp: initialMessage._data.mediaKeyTimestamp,
    type: initialMessage._data.type || initialMessage.type,
    mimetype: initialMessage._data.mimetype,
    filename: initialMessage._data.filename,
    size: initialMessage._data.size,
  } : null;
  for (const delay of initialMedia?.directPath ? [] : MEDIA_DOWNLOAD_RETRY_DELAYS) {
    if (delay) await wait(delay);
    let message = initialMessage;
    if (delay && initialMessage.id?._serialized) {
      try {
        message = await instance.getMessageById(initialMessage.id._serialized) || initialMessage;
      } catch {
        message = initialMessage;
      }
    }
    try {
      const media = await message.downloadMedia();
      if (media?.data) return media;
      lastError = new Error('WHATSAPP_MEDIA_NOT_READY');
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error || 'WHATSAPP_MEDIA_DOWNLOAD_FAILED'));
    }
  }
  if ((initialMessage.id?._serialized || initialMedia?.directPath) && instance.pupPage) {
    for (const delay of MEDIA_FALLBACK_RETRY_DELAYS) {
      if (delay) await wait(delay);
      try {
        const fallback = await instance.pupPage.evaluate(async (messageId, incomingMedia) => {
        const collection = window.require('WAWebCollections').Msg;
        let message = Array.from(collection.models || collection._models || [])
          .find((candidate) => candidate.id?._serialized === messageId);
        if (!message) {
          try {
            message = collection.get(messageId);
          } catch {
            // Current WhatsApp Web versions may reject a serialized string here.
          }
        }
        if (!message) {
          try {
            message = (await collection.getMessagesById([messageId]))?.messages?.[0];
          } catch {
            // A newly received model may only be available in the in-memory collection.
          }
        }
        const mediaSource = message?.directPath && message?.mediaKey ? message : incomingMedia;
        if (!mediaSource?.directPath || !mediaSource.mediaKey) return null;
        if (message && message.mediaData?.mediaStage !== 'RESOLVED') {
          try {
            if (typeof message.forceDownloadMediaEvenIfExpensive === 'function') {
              await message.forceDownloadMediaEvenIfExpensive();
            } else {
              await message.downloadMedia({ downloadEvenIfExpensive: true, rmrReason: 1, isUserInitiated: true });
            }
          } catch {
            // The direct encrypted path may still be usable even when media-stage resolution fails.
          }
        }
        const mediaBlob = message?.mediaData?.mediaBlob;
        const blobUrls = [
          message?.mediaData?.renderableUrl,
          typeof mediaBlob?.url === 'function' ? mediaBlob.url() : null,
        ].filter(Boolean);
        for (const url of blobUrls) {
          try {
            const response = await fetch(url);
            if (response.ok) {
              const buffer = await response.arrayBuffer();
              if (buffer.byteLength) {
                return {
                  data: await window.WWebJS.arrayBufferToBase64Async(buffer),
                  mimetype: message?.mimetype || response.headers.get('content-type') || 'image/jpeg',
                  filename: message?.filename || null,
                  filesize: buffer.byteLength,
                };
              }
            }
          } catch {
            // Try the next in-memory representation.
          }
        }
        if (typeof mediaBlob?.formData === 'function') {
          try {
            const formData = mediaBlob.formData();
            for (const value of formData.values()) {
              if (typeof value?.arrayBuffer !== 'function') continue;
              const buffer = await value.arrayBuffer();
              if (!buffer.byteLength) continue;
              return {
                data: await window.WWebJS.arrayBufferToBase64Async(buffer),
                mimetype: value.type || message?.mimetype || 'image/jpeg',
                filename: message?.filename || null,
                filesize: buffer.byteLength,
              };
            }
          } catch {
            // Fall through to encrypted-path download.
          }
        }
        const flexibleQpl = new Proxy(() => flexibleQpl, {
          get: () => flexibleQpl,
          apply: () => flexibleQpl,
        });
        const decrypted = await window.require('WAWebDownloadManager').downloadManager.downloadAndMaybeDecrypt({
          directPath: mediaSource.directPath,
          encFilehash: mediaSource.encFilehash,
          filehash: mediaSource.filehash,
          mediaKey: mediaSource.mediaKey,
          mediaKeyTimestamp: mediaSource.mediaKeyTimestamp,
          type: mediaSource.type,
          signal: new AbortController().signal,
          downloadQpl: flexibleQpl,
        });
        return {
          data: await window.WWebJS.arrayBufferToBase64Async(decrypted),
          mimetype: mediaSource.mimetype || 'image/jpeg',
          filename: mediaSource.filename || null,
          filesize: mediaSource.size || null,
        };
        }, initialMessage.id?._serialized || '', initialMedia);
        if (fallback?.data) return fallback;
        lastError = new Error('WHATSAPP_MEDIA_FALLBACK_NOT_READY');
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error || 'WHATSAPP_MEDIA_FALLBACK_FAILED'));
      }
    }
  }
  throw lastError || new Error('WHATSAPP_MEDIA_DOWNLOAD_FAILED');
}

async function runRequestedBarcodeSelfTest(instance) {
  if (!existsSync(barcodeSelfTestRequestPath)) return;
  let requestedMessageId = '';
  try {
    requestedMessageId = readFileSync(barcodeSelfTestRequestPath, 'utf8').trim();
    unlinkSync(barcodeSelfTestRequestPath);
  } catch {}
  const startedAt = Date.now();
  const result = { passed: false, startedAt: new Date().toISOString() };
  try {
    let messageId = requestedMessageId;
    let fetchedMediaDescriptor = null;
    if (requestedMessageId.startsWith('latest:')) {
      const remoteId = requestedMessageId.slice('latest:'.length);
      const chat = await instance.getChatById(remoteId);
      const messages = await chat?.fetchMessages({ limit: 100 }) || [];
      const latestImage = messages
        .filter((message) => message.type === 'image' && !message.fromMe)
        .sort((left, right) => Number(right.timestamp || 0) - Number(left.timestamp || 0))[0];
      if (!latestImage) throw new Error('BARCODE_SELF_TEST_LATEST_IMAGE_NOT_FOUND');
      messageId = latestImage.id?._serialized || '';
      fetchedMediaDescriptor = latestImage._data ? {
        directPath: latestImage._data.directPath,
        encFilehash: latestImage._data.encFilehash,
        filehash: latestImage._data.filehash,
        mediaKey: latestImage._data.mediaKey,
        mediaKeyTimestamp: latestImage._data.mediaKeyTimestamp,
        type: latestImage._data.type || latestImage.type,
        mimetype: latestImage._data.mimetype,
        filename: latestImage._data.filename,
        size: latestImage._data.size,
      } : null;
    }
    if (messageId) {
      const remoteId = messageId.split('_')[1];
      if (remoteId) {
        try {
          const chat = await instance.getChatById(remoteId);
          await chat?.fetchMessages({ limit: 50 });
        } catch {
          // The browser-side lookup below remains the source of truth.
        }
      }
    }
    messageId ||= await instance.pupPage.evaluate(() => {
      const collection = window.require('WAWebCollections').Msg;
      return Array.from(collection.models || collection._models || [])
        .filter((message) => message.type === 'image' && !message.id?.fromMe && message.id?.remote?.server !== 'broadcast')
        .sort((left, right) => (right.t || right.timestamp || 0) - (left.t || left.timestamp || 0))[0]
        ?.id?._serialized || null;
    });
    if (!messageId) throw new Error('BARCODE_SELF_TEST_IMAGE_NOT_FOUND');
    const mediaDescriptor = fetchedMediaDescriptor || await instance.pupPage.evaluate((targetMessageId) => {
      const collection = window.require('WAWebCollections').Msg;
      return (async () => {
      let message = Array.from(collection.models || collection._models || [])
        .find((candidate) => candidate.id?._serialized === targetMessageId);
      if (!message) {
        try {
          message = (await collection.getMessagesById([targetMessageId]))?.messages?.[0];
        } catch {
          return null;
        }
      }
      if (!message) return null;
      return {
        directPath: message.directPath,
        encFilehash: message.encFilehash,
        filehash: message.filehash,
        mediaKey: message.mediaKey,
        mediaKeyTimestamp: message.mediaKeyTimestamp,
        type: message.type,
        mimetype: message.mimetype,
        filename: message.filename,
        size: message.size,
      };
      })();
    }, messageId);
    if (!mediaDescriptor?.directPath || !mediaDescriptor.mediaKey) throw new Error('BARCODE_SELF_TEST_MEDIA_DESCRIPTOR_NOT_FOUND');
    const media = await downloadIncomingMedia(instance, {
      id: { _serialized: `descriptor_test_${messageId}` },
      _data: mediaDescriptor,
      downloadMedia: async () => { throw new Error('FORCE_PRODUCTION_FALLBACK'); },
    });
    const decodeBarcodeImage = await loadBarcodeDecoder();
    const barcode = await decodeBarcodeImage(media.data, {
      allowedCodes: selectProductCodes.all().map((product) => product.code),
    });
    result.passed = true;
    result.messageId = messageId;
    result.mediaBytes = Buffer.from(media.data, 'base64').length;
    result.barcode = barcode;
    result.productExists = Boolean(database.prepare('SELECT 1 FROM products WHERE code = ? COLLATE NOCASE AND archived = 0 AND permanently_deleted = 0').get(barcode));
    result.durationMs = Date.now() - startedAt;
    logger.info(`WhatsApp barcode end-to-end self-test passed (${result.mediaBytes} bytes, ${result.durationMs}ms)`);
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    result.durationMs = Date.now() - startedAt;
    logger.error('WhatsApp barcode end-to-end self-test failed', error instanceof Error ? error : new Error(result.error));
  }
  mkdirSync(resolve('temp'), { recursive: true });
  writeFileSync(barcodeSelfTestResultPath, JSON.stringify(result, null, 2), 'utf8');
}

function killStaleChromeProfiles() {
  return new Promise((resolveFinish) => {
    const script = [
      'Get-CimInstance Win32_Process -Filter "Name=\'chrome.exe\'" |',
      "Where-Object { $_.CommandLine -like '*session-apple-care*' } |",
      'ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
    ].join(' ');
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-EncodedCommand', encoded], { windowsHide: true }, (error) => {
      if (error && !/No such file|not found/i.test(String(error.message || ''))) {
        logger.warn(`Could not clear stale WhatsApp browser processes (${error.message || 'unknown error'})`);
      }
      resolveFinish();
    });
  });
}

// Lightweight, bounded connectivity probe used only for transient network
// disconnections. When the network is genuinely back, we reset the backoff so the
// very next retry is fast; when it is still down the probe fails quickly instead
// of letting a real outage silently eat into the reconnect ladder.
export function isNetworkUp(timeoutMs = 1200) {
  let socket;
  return new Promise((finish) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      try { socket?.destroy(); } catch {}
      finish(result);
    };
    socket = connect({ host: 'web.whatsapp.com', port: 443 }, () => done(true));
    socket.on('error', () => done(false));
    socket.setTimeout(timeoutMs, () => done(false));
  });
}

async function closeWhatsappClient(instance) {
  if (!instance) return;
  const browserProcess = instance.pupBrowser?.process?.();
  let timeout = null;
  try {
    await Promise.race([
      instance.destroy().catch(() => {}),
      new Promise((resolveTimeout) => { timeout = setTimeout(resolveTimeout, 10000); }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
    if (browserProcess && browserProcess.exitCode === null && !browserProcess.killed) {
      browserProcess.kill();
    }
  }
}

function publicStatus() {
  return { status: connection.status, phone: connection.phone };
}

function settleWaiters(error = null) {
  const current = waiters;
  waiters = [];
  current.forEach(({ resolve: finish, reject }) => {
    if (error) reject(error);
    else finish(connection.status === 'linked'
      ? publicStatus()
      : { status: 'qr', qrImage: connection.qrImage });
  });
}

export function computeReconnectDelay(attempt) {
  return RECONNECT_DELAYS[Math.min(Math.max(0, attempt), RECONNECT_DELAYS.length - 1)];
}

function scheduleReconnect(reason, error = null) {
  if (shuttingDown || reconnectTimer) return;
  if (initializationTimer) clearTimeout(initializationTimer);
  initializationTimer = null;
  const staleClient = client;
  client = null;
  clientInitialization = null;
  generation += 1;
  connection = { status: 'reconnecting', phone: null, qrImage: null, error };
  setWhatsappState('reconnecting');
  const delay = computeReconnectDelay(reconnectAttempt);
  reconnectAttempt += 1;
  logger.warn(`WhatsApp reconnect scheduled in ${Math.round(delay / 1000)}s (${reason})`);
  // Start client teardown and the stale-profile sweep immediately, in parallel
  // with the backoff wait, so neither adds latency on top of the delay. Both are
  // awaited only at fire time (almost always already finished).
  const cleanupPromise = closeWhatsappClient(staleClient);
  const killPromise = killStaleChromeProfiles().then(() => {
    logger.info('WhatsApp stale-profile sweep finished');
  });
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    await cleanupPromise;
    await killPromise;
    if (shuttingDown || client) return;
    // A transient network/offline disconnection should not be forced through the
    // whole backoff ladder: once connectivity is confirmed back, reset the counter
    // and attempt a single quick retry. The reset is guarded by a short cooldown so
    // a still-unstable link climbs normally instead of hot-looping at the fast slot.
    // Real AUTH_FAILURE never reaches here and still requires manual re-link.
    if (/network|offline|disconnected|socket|temporary|connect/i.test(String(reason || ''))) {
      if (await isNetworkUp()) {
        const now = Date.now();
        if (now - lastFastResetAt >= RECONNECT_DELAYS[1]) {
          reconnectAttempt = 0;
          lastFastResetAt = now;
        }
      }
    }
    logger.info('WhatsApp reconnect attempt started');
    initializeWhatsapp();
  }, delay);
}

function attachEvents(instance, currentGeneration, MessageMedia) {
  const dispatchMessage = async (message) => {
    const sender = String(message.from || '').split('@')[0];
    // Cancel any in-flight barcode decode for this sender so stale results are never sent.
    const existingJob = activeBarcodeJobs.get(sender);
    if (existingJob) existingJob.cancelled = true;
    try {
      let body = message.body || message._data?.body || message._data?.caption || '';
      const messageId = message.id?._serialized || `${message.from}:${message.timestamp}:${body}`;
      let barcode = null;
      let barcodeError = false;
      let documentPayload = null;
      let voiceForceConfirmation = false;
      const isSpreadsheetMimetype = (mimetype = '') => {
        const lower = String(mimetype || '').toLowerCase();
        return lower.includes('spreadsheetml')
          || lower.includes('excel')
          || lower.includes('csv')
          || /\.(xlsx|xls|csv)$/i.test(lower);
      };
      if (message.hasMedia && ['ptt', 'audio'].includes(message.type)) {
        if (handledVoiceMessages.has(messageId)) return;
        handledVoiceMessages.add(messageId);
        if (handledVoiceMessages.size > 500) handledVoiceMessages.delete(handledVoiceMessages.values().next().value);
        try {
          await instance.sendMessage(message.from, '🎙️ جاري تحويل الرسالة الصوتية...');
          const media = await downloadIncomingMedia(instance, message);
          if (!media?.data || !String(media.mimetype || message._data?.mimetype || '').startsWith('audio/')) {
            throw new Error('VOICE_MEDIA_INVALID');
          }
          const decoded = await instance.pupPage.evaluate(async (base64) => {
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
            const context = new AudioContext();
            try {
              const source = await context.decodeAudioData(bytes.buffer.slice(0));
              if (!source.duration || source.duration > 90) throw new Error('VOICE_AUDIO_TOO_LONG');
              const frames = Math.ceil(source.duration * 16000);
              const offline = new OfflineAudioContext(1, frames, 16000);
              const node = offline.createBufferSource();
              node.buffer = source;
              node.connect(offline.destination);
              node.start();
              const rendered = await offline.startRendering();
              const floatBytes = new Uint8Array(rendered.getChannelData(0).buffer);
              let encoded = '';
              const chunk = 0x8000;
              for (let offset = 0; offset < floatBytes.length; offset += chunk) {
                encoded += String.fromCharCode(...floatBytes.subarray(offset, offset + chunk));
              }
              return { samples: btoa(encoded), duration: source.duration };
            } finally {
              await context.close();
            }
          }, media.data);
          const bytes = Buffer.from(decoded.samples, 'base64');
          const samples = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
          const transcription = await transcribeVoiceSamples(new Float32Array(samples), { sampleRate: 16_000 });
          body = transcription.text;
          voiceForceConfirmation = true;
          logger.info(`WhatsApp voice converted to text for ...${sender.slice(-4)} (${decoded.duration.toFixed(1)}s)`);
        } catch (error) {
          logger.warn(`Could not transcribe WhatsApp voice from ...${sender.slice(-4)} (${error?.message || 'unknown'})`);
          await instance.sendMessage(message.from, error?.message === 'VOICE_AUDIO_TOO_LONG'
            ? 'الرسالة الصوتية طويلة جدًا. أرسل رسالة أقصر من دقيقة ونصف أو اكتب الطلب.'
            : 'تعذر فهم الرسالة الصوتية بوضوح. أعد إرسالها أو اكتب الطلب نصيًا.');
          return;
        }
      } else if (message.hasMedia && message.type === 'document' && isSpreadsheetMimetype(message._data?.mimetype)) {
        // A real document (Excel/CSV) that should feed the product import flow.
        try {
          const media = await downloadIncomingMedia(instance, message);
          if (media?.data) {
            documentPayload = {
              buffer: Buffer.from(media.data, 'base64'),
              filename: media.filename || String(message._data?.filename || 'import.xlsx'),
              mimetype: media.mimetype || message._data?.mimetype || '',
              fromMe: message.fromMe,
            };
          }
        } catch (error) {
          logger.warn(`Could not download WhatsApp document media (...${sender.slice(-4)}): ${error?.message || 'unknown'}`);
          documentPayload = { error: true, fromMe: message.fromMe };
        }
      } else if (message.hasMedia && message.type === 'image') {
        const currentJob = { cancelled: false };
        activeBarcodeJobs.set(sender, currentJob);
        let notificationTimer = null;
        try {
          // Send a 'reading' notification only if decode takes more than 2.5 seconds.
          notificationTimer = setTimeout(async () => {
            if (!currentJob.cancelled) {
              try { await instance.sendMessage(message.from, '🔍 جاري قراءة الباركود...'); } catch {}
            }
          }, 2500);
          const media = await downloadIncomingMedia(instance, message);
          if (currentJob.cancelled) {
            logger.info(`WhatsApp barcode decode superseded for ...${sender.slice(-4)}`);
            return;
          }
          if (media?.data && String(media.mimetype || '').startsWith('image/')) {
            const decodeBarcodeImage = await loadBarcodeDecoder();
            barcode = await decodeBarcodeImage(media.data, {
              allowedCodes: selectProductCodes.all().map((product) => product.code),
            });
            logger.info(`WhatsApp barcode image decoded for ...${sender.slice(-4)}`);
          } else {
            barcodeError = true;
          }
        } catch (error) {
          if (!currentJob.cancelled) {
            barcodeError = true;
            logger.warn(`Could not decode WhatsApp barcode image from ...${sender.slice(-4)} (${error.message || 'unknown error'})`);
          }
        } finally {
          clearTimeout(notificationTimer);
          if (activeBarcodeJobs.get(sender) === currentJob) activeBarcodeJobs.delete(sender);
        }
        if (currentJob.cancelled) {
          logger.info(`WhatsApp barcode result discarded for ...${sender.slice(-4)}`);
          return;
        }
      }
      let senderPhone = sender;
      if (String(message.from).endsWith('@lid')) {
        const cachedPhone = lidPhoneCache.get(message.from);
        if (cachedPhone) senderPhone = cachedPhone;
        else {
          try {
            const [identity] = await instance.getContactLidAndPhone([message.from]);
            if (identity?.pn) {
              senderPhone = identity.pn.split('@')[0];
              rememberLidPhone(message.from, senderPhone);
            }
          } catch (error) {
            logger.warn(`Could not resolve WhatsApp LID ...${sender.slice(-4)} to a phone number`);
          }
        }
      }
      logger.info(`WhatsApp message received from ...${sender.slice(-4)} (${message.type || 'unknown'})`);
      const handled = await processBotMessage({
        id: messageId,
        from: message.from,
        senderPhone,
        body,
        barcode,
        barcodeError,
        document: documentPayload,
        reply: async (text) => {
          const sentMessage = await enqueueOutbound(
            () => instance.sendMessage(message.from, text),
            { chat: message.from },
          );
          logger.info(`WhatsApp bot reply queued for ...${sender.slice(-4)}`);
          return sentMessage;
        },
        sendDocument: async ({ buffer, filename, mimetype, caption }) => {
          const media = new MessageMedia(mimetype, Buffer.from(buffer).toString('base64'), filename);
          const sentMessage = await enqueueOutbound(
            () => instance.sendMessage(message.from, media, { caption }),
            { chat: message.from },
          );
          logger.info(`WhatsApp Excel report queued for ...${sender.slice(-4)}`);
          return sentMessage;
        },
        forceConfirmation: voiceForceConfirmation,
      });
      if (handled === false) logger.info(`WhatsApp message from ...${sender.slice(-4)} did not match a bot command`);
    } catch (error) {
      logger.error('Failed to process WhatsApp bot message', error);
    }
  };

  const handleMessage = (message) => {
    if (currentGeneration !== generation || message.fromMe) return;
    if (!/@(?:c\.us|lid)$/.test(String(message.from || ''))) return;
    // Per-chat FIFO serialization keeps replies in order and prevents two
    // async flows from the same chat from acting on the same request.
    const lockKey = String(message.from);
    const previous = senderLocks.get(lockKey) || Promise.resolve();
    const task = previous.then(() => dispatchMessage(message), () => dispatchMessage(message));
    senderLocks.set(lockKey, task.catch(() => {}));
    if (senderLocks.size > SENDER_LOCK_LIMIT) senderLocks.delete(senderLocks.keys().next().value);
  };
  instance.on('message', handleMessage);

  instance.on('message_ack', (message, ack) => {
    if (currentGeneration === generation && message.fromMe && ack < 0) logger.warn('WhatsApp reported a failed outgoing message');
  });

  instance.on('qr', async (qrValue) => {
    if (initializationTimer) clearTimeout(initializationTimer);
    initializationTimer = null;
    try {
      const qrImage = await renderQrCode(qrValue);
      if (currentGeneration !== generation) return;
      connection = { status: 'qr', phone: null, qrImage, error: null };
      settleWaiters();
    } catch (error) {
      if (currentGeneration !== generation) return;
      logger.error('Failed to render WhatsApp QR code', error);
      connection = { status: 'error', phone: null, qrImage: null, error };
      settleWaiters(error);
    }
  });

  instance.on('ready', () => {
    if (currentGeneration !== generation) return;
    if (initializationTimer) clearTimeout(initializationTimer);
    initializationTimer = null;
    instance.pupBrowser?.once('disconnected', () => {
      if (currentGeneration !== generation) return;
      logger.warn('WhatsApp browser process exited');
      scheduleReconnect('browser process exited');
    });
    const number = instance.info?.wid?.user || '';
    const phone = number ? `+${number}` : 'WhatsApp';
    connection = { status: 'linked', phone, qrImage: null, error: null };
    reconnectAttempt = 0;
    lastFastResetAt = 0;
    saveLinked.run(phone);
    setWhatsappState('linked');
    logger.info(`WhatsApp connected successfully (...${number.slice(-4)}) in ${Date.now() - lastInitStartedAt}ms since init`);
    settleWaiters();
    void loadBarcodeDecoder().catch((error) => logger.warn(`Could not preload the barcode decoder (${error.message})`));
    void runRequestedBarcodeSelfTest(instance);
  });

  instance.on('authenticated', () => {
    if (currentGeneration !== generation) return;
    if (initializationTimer) clearTimeout(initializationTimer);
    initializationTimer = setTimeout(() => {
      if (currentGeneration !== generation || connection.status !== 'initializing') return;
      logger.warn('WhatsApp ready event timed out after authentication');
      scheduleReconnect('ready event timeout after authentication');
    }, 30000);
    logger.info(`WhatsApp session restored (${Date.now() - lastInitStartedAt}ms since init)`);
  });

  instance.on('auth_failure', (message) => {
    if (currentGeneration !== generation) return;
    if (initializationTimer) clearTimeout(initializationTimer);
    initializationTimer = null;
    const reasonText = String(message || '').trim();
    // Transient network/backend errors are not real auth failures: keep the
    // session and retry with backoff instead of unlinking.
    if (/TEMPORARY|NETWORK|CONNECTION|SESSION_TEMP|SOCKET|timed? ?out/i.test(reasonText)) {
      const error = new Error(`WhatsApp auth network/temporary failure: ${reasonText}`);
      logger.warn(`WhatsApp auth temporary failure; reconnect scheduled (${reasonText})`);
      scheduleReconnect('auth network failure', error);
      return;
    }
    // Real AUTH_FAILURE (session no longer valid): show a clear error and stop
    // auto-reconnect instead of looping. User re-links via QR on demand.
    const error = new Error(`WhatsApp authentication failed: ${reasonText || 'unknown reason'}`);
    logger.error('WhatsApp authentication failure (real); awaiting re-link', error);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    clearOutboundQueue();
    const staleClient = client;
    client = null;
    clientInitialization = null;
    generation += 1;
    connection = { status: 'error', phone: null, qrImage: null, error };
    setWhatsappState('error', error);
    saveUnlinked.run();
    settleWaiters(error);
    void closeWhatsappClient(staleClient);
  });

  instance.on('disconnected', (reason) => {
    if (currentGeneration !== generation) return;
    if (initializationTimer) clearTimeout(initializationTimer);
    initializationTimer = null;
    logger.warn(`WhatsApp disconnected (${reason}); session preserved, reconnecting`);
    scheduleReconnect(`disconnected: ${reason}`);
  });
}

export function initializeWhatsapp() {
  if (shuttingDown || client || clientInitialization || reconnectTimer) return;
  const currentGeneration = ++generation;
  lastInitStartedAt = Date.now();
  connection = { status: 'initializing', phone: null, qrImage: null, error: null };
  setWhatsappState('initializing');
  initializationTimer = setTimeout(() => {
    if (currentGeneration !== generation || connection.status !== 'initializing') return;
    logger.warn('WhatsApp initialization timed out');
    scheduleReconnect('initialization timeout');
  }, 180000);
  const initialization = (async () => {
    const runtimeStartedAt = Date.now();
    const { Client, LocalAuth, MessageMedia } = await loadWhatsappRuntime();
    if (currentGeneration !== generation || shuttingDown) return;
    logger.info(`WhatsApp Web runtime import resolved in ${Date.now() - runtimeStartedAt}ms`);
    const instance = new Client({
      authStrategy: new LocalAuth({ dataPath: sessionPath, clientId: 'apple-care' }),
      authTimeoutMs: 60000,
      userAgent: chromeUserAgent,
      browserName: 'Chrome',
      deviceName: 'Apple Care',
      puppeteer: {
        headless: true,
        ...(configuredChrome ? { executablePath: configuredChrome } : {}),
        args: [
          '--disable-gpu',
          '--no-first-run',
          '--no-default-browser-check',
        ],
      },
    });
    client = instance;
    attachEvents(instance, currentGeneration, MessageMedia);
    const launchStartedAt = Date.now();
    await instance.initialize();
    logger.info(`WhatsApp Web initialize() (Chromium launch + page load) completed in ${Date.now() - launchStartedAt}ms`);
  })();
  clientInitialization = initialization;
  initialization.catch((error) => {
    if (currentGeneration !== generation) return;
    logger.error('Failed to initialize WhatsApp Web', error);
    settleWaiters(error);
    scheduleReconnect('initialization failure', error);
  }).finally(() => {
    if (clientInitialization === initialization) clientInitialization = null;
  });
}

export function getWhatsappStatus() {
  initializeWhatsapp();
  return publicStatus();
}

export function waitForWhatsappQr(timeoutMs = 45000) {
  initializeWhatsapp();
  if (connection.status === 'linked') return Promise.resolve(publicStatus());
  if (connection.status === 'qr' && connection.qrImage) {
    return Promise.resolve({ status: 'qr', qrImage: connection.qrImage });
  }
  if (connection.status === 'error') return Promise.reject(connection.error);

  return new Promise((finish, reject) => {
    const waiter = { resolve: finish, reject };
    waiters.push(waiter);
    const timer = setTimeout(() => {
      waiters = waiters.filter((item) => item !== waiter);
      reject(new Error('Timed out while waiting for a WhatsApp QR code'));
    }, timeoutMs);
    waiter.resolve = (value) => { clearTimeout(timer); finish(value); };
    waiter.reject = (error) => { clearTimeout(timer); reject(error); };
  });
}

export async function unlinkWhatsapp() {
  if (initializationTimer) clearTimeout(initializationTimer);
  initializationTimer = null;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  reconnectAttempt = 0;
  const activeClient = client;
  client = null;
  clientInitialization = null;
  generation += 1;
  connection = { status: 'unlinked', phone: null, qrImage: null, error: null };
  saveUnlinked.run();
  clearOutboundQueue();
  senderLocks.clear();
  if (activeClient) {
    try {
      await Promise.race([
        activeClient.logout(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('WhatsApp logout timed out')), 10000)),
      ]);
    } catch {}
    await closeWhatsappClient(activeClient);
  }
  initializeWhatsapp();
}

export async function sendWhatsappMessage(phone, text) {
  if (!client || connection.status !== 'linked') throw new Error('WhatsApp Web is not ready');
  const digits = String(phone || '').replace(/\D/g, '');
  const phoneId = `${digits}@c.us`;
  let targetId = phoneId;
  try {
    const [identity] = await client.getContactLidAndPhone([phoneId]);
    targetId = identity?.lid || identity?.pn || phoneId;
  } catch {
    // Direct phone JIDs remain a valid fallback for existing WhatsApp contacts.
  }
  const sentMessage = await enqueueOutbound(() => client.sendMessage(targetId, text), { chat: targetId });
  logger.info(`WhatsApp test message queued for ...${digits.slice(-4)}`);
  return { id: sentMessage?.id?._serialized || null };
}

export async function shutdownWhatsapp() {
  shuttingDown = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  if (initializationTimer) clearTimeout(initializationTimer);
  initializationTimer = null;
  generation += 1;
  const activeClient = client;
  client = null;
  clientInitialization = null;
  lidPhoneCache.clear();
  clearOutboundQueue();
  senderLocks.clear();
  if (activeClient) await closeWhatsappClient(activeClient);
}
