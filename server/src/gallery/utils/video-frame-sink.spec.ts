import { once } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { videoFrameSink } from 'src/gallery/utils/video-frame-sink.js';

describe('video thumbnail frame output', () => {
  it('finishes buffering without triggering fluent-ffmpeg cancellation while the encoder exits', async () => {
    const chunks: Buffer[] = [];
    const output = videoFrameSink(chunks);
    const closed = vi.fn();
    output.on('close', closed);
    const finished = once(output, 'finish');
    output.write(Buffer.from([0, 255]));
    output.end(Buffer.from([1, 2]));
    await finished;
    await setImmediate();

    expect(Buffer.concat(chunks)).toEqual(Buffer.from([0, 255, 1, 2]));
    expect(output.destroyed).toBe(true);
    expect(closed).not.toHaveBeenCalled();
  });

  it('still reports a stream error', async () => {
    const output = videoFrameSink([]);
    const error = new Error('frame output failed');
    const failed = once(output, 'error');
    output.destroy(error);
    expect(await failed).toEqual([error]);
  });
});
