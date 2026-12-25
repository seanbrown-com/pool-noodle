import { Writable } from 'node:stream';

// fluent-ffmpeg treats a destination's close event as cancellation and gives the
// child only 20 ms to exit. A memory-only sink has no file descriptor to close.
// Keep finish and error events, and let the actual FFmpeg exit decide success.
export function videoFrameSink(chunks: Buffer[]) {
  return new Writable({
    emitClose: false,
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk);
      callback();
    },
  });
}
