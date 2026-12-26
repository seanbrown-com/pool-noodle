import { setTimeout as delay } from 'node:timers/promises';
import type { MachineLearningRequest } from 'src/repositories/machine-learning.repository.js';

const retryDelays = [500, 2500];
const transientCodes = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'UND_ERR_SOCKET', 'EAI_AGAIN', 'ETIMEDOUT']);

// Predictions are read-only. Replay the same buffered frame on a transport failure before
// discarding a whole video's work. Leave HTTP errors and deadline-bound calls to the caller.
export async function fetchPrediction(
  config: MachineLearningRequest,
  url: URL,
  init: RequestInit & { body: FormData },
) {
  if (init.signal || !('facial-recognition' in config || 'ocr' in config)) {
    return fetch(url, init);
  }

  for (const ms of retryDelays) {
    try {
      return await fetch(url, init);
    } catch (error) {
      const cause = error instanceof Error ? (error.cause ?? error) : undefined;
      if (!(cause instanceof Error && 'code' in cause && transientCodes.has(String(cause.code)))) {
        throw error;
      }
      await delay(ms);
    }
  }
  return fetch(url, init);
}
