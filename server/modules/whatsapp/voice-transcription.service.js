import { resolve } from 'node:path';
import { logger } from '../../lib/logger.js';

const MODEL_ID = process.env.WHISPER_MODEL || 'onnx-community/whisper-tiny';
const MAX_AUDIO_SECONDS = 90;
const TRANSCRIPTION_TIMEOUT_MS = 60_000;
let pipelinePromise = null;
let testTranscriber = null;

async function loadPipeline() {
  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      const { env, pipeline } = await import('@huggingface/transformers');
      env.cacheDir = resolve('server/data/models');
      env.allowLocalModels = true;
      env.allowRemoteModels = true;
      logger.info(`Loading local voice model (${MODEL_ID})`);
      return pipeline('automatic-speech-recognition', MODEL_ID, {
        device: 'cpu',
        dtype: 'q8',
      });
    })().catch((error) => {
      pipelinePromise = null;
      throw error;
    });
  }
  return pipelinePromise;
}

function withTimeout(promise, milliseconds) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('VOICE_TRANSCRIPTION_TIMEOUT')), milliseconds);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function transcribeVoiceSamples(samples, { sampleRate = 16_000 } = {}) {
  if (!(samples instanceof Float32Array) || samples.length === 0) throw new Error('VOICE_AUDIO_EMPTY');
  const durationSeconds = samples.length / sampleRate;
  if (!Number.isFinite(durationSeconds) || durationSeconds > MAX_AUDIO_SECONDS) throw new Error('VOICE_AUDIO_TOO_LONG');

  const transcriber = testTranscriber || await loadPipeline();
  const startedAt = performance.now();
  const result = await withTimeout(Promise.resolve(transcriber(samples, {
    language: 'ar',
    task: 'transcribe',
    chunk_length_s: 20,
    stride_length_s: 3,
  })), TRANSCRIPTION_TIMEOUT_MS);
  const text = String(result?.text || '').trim().replace(/\s+/g, ' ');
  if (text.length < 2) throw new Error('VOICE_TRANSCRIPTION_UNCLEAR');
  logger.info(`Local voice transcription completed (${Math.round(performance.now() - startedAt)}ms, ${durationSeconds.toFixed(1)}s audio)`);
  return { text, durationSeconds, trustedForWrite: false };
}

export function setVoiceTranscriberForTests(transcriber) {
  testTranscriber = transcriber || null;
}
