// Per-request only. The regular Immich UI, TV and background workers share the same server.
export const videoHeaders = { 'x-poolnoodle-web': '1' };
export const videoRequest = (signal: AbortSignal) => ({ signal, headers: videoHeaders });
