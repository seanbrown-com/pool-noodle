import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaults } from 'src/dtos/config.dto.js';
import type { VideoStreamInfo } from 'src/types.js';

/** What the stubbed ffmpeg run does before it reports `end`: write the frame, or write nothing as past the stream's end. */
let writeOutput: (path: string) => Promise<void>;
const attempts: { niceness: number; args: string[]; filters: string[] }[] = [];

vi.mock('fluent-ffmpeg', () => ({
  default: vi.fn((_input: string, { niceness }: { niceness: number }) => {
    const handlers: Record<string, (...args: unknown[]) => void> = {};
    let output = '';
    const command = {
      inputOptions: (args: string[]) => {
        attempts.push({ niceness, args, filters: [] });
        return command;
      },
      outputOptions: (args: string[]) => {
        attempts.at(-1)!.filters = args;
        return command;
      },
      output: (path: string) => {
        output = path;
        return command;
      },
      on: (event: string, handler: (...args: unknown[]) => void) => {
        handlers[event] = handler;
        return command;
      },
      run: () => {
        void writeOutput(output)
          .then(() => handlers.end?.())
          .catch((error) => handlers.error?.(error));
      },
    };
    return command;
  }),
}));

const { VideoFrameReader } = await import('src/gallery/utils/video-frames.js');

describe('VideoFrameReader.extractFrame', () => {
  let dir: string;
  const options = {
    ffmpeg: defaults.ffmpeg,
    videoStream: {
      index: 0,
      width: 1920,
      height: 1080,
      rotation: 0,
      codecName: 'h264',
      pixelFormat: 'yuv420p',
    } as VideoStreamInfo,
  };

  beforeEach(async () => {
    attempts.length = 0;
    dir = await mkdtemp(join(tmpdir(), 'video-frames-spec-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('resolves once ffmpeg wrote the frame', async () => {
    writeOutput = (path) => writeFile(path, 'jpeg');

    await expect(
      new VideoFrameReader().extractFrame('in.mp4', join(dir, 'f.jpeg'), 3, options),
    ).resolves.toBeUndefined();
    expect(attempts[0]).toMatchObject({ niceness: 10, args: ['-ss', '3.000'] });
  });

  it('keeps the seek, stream selection and filters when falling back for just one video', async () => {
    const reader = new VideoFrameReader({ nvdec: true });
    const videoStream = {
      ...options.videoStream,
      index: 2,
      width: 3840,
      height: 2160,
      codecName: 'hevc',
      pixelFormat: 'yuv420p10le',
    };
    writeOutput = async (path) => {
      await writeFile(path, 'jpeg');
      if (attempts.length === 1) {
        throw new Error('GPU unavailable');
      }
    };
    for (const t of [1.5, 3.5]) {
      await reader.extractFrame('in.mov', join(dir, `${t}.jpeg`), t, { ...options, videoStream });
    }
    await reader.extractFrame('other.mp4', join(dir, 'other.jpeg'), 1, options);
    expect(attempts.map(({ args }) => args.includes('cuda'))).toEqual([true, false, false, true]);
    expect(attempts[0].niceness).toBe(0);
    expect(attempts[0].args.slice(-2)).toEqual(['-ss', '1.500']);
    expect(attempts[1].args).toEqual(['-ss', '1.500']);
    expect(attempts[0].filters).toContain('0:2');
    expect(attempts[1].filters).toEqual(attempts[0].filters);
  });

  it('rejects an empty software retry after a partial hardware output', async () => {
    writeOutput = async (path) => {
      if (attempts.length !== 1) {
        return;
      }
      await writeFile(path, 'partial');
      throw new Error('failed');
    };
    await expect(
      new VideoFrameReader({ nvdec: true }).extractFrame('in.mp4', join(dir, 'f.jpeg'), 1, options),
    ).rejects.toThrow('No frame');
    expect(attempts).toHaveLength(2);
  });

  it.each([{ codecName: 'vp9' }, { pixelFormat: 'yuv420p10le' }, { width: 1280, height: 720 }])(
    'uses software directly for %o',
    async (patch) => {
      writeOutput = (path) => writeFile(path, 'jpeg');
      await new VideoFrameReader({ nvdec: true }).extractFrame('in.mp4', join(dir, 'f.jpeg'), 2, {
        ...options,
        videoStream: { ...options.videoStream, ...patch },
      });
      expect(attempts[0].args).toEqual(['-ss', '2.000']);
    },
  );

  it('rejects when ffmpeg exits cleanly without a frame, past the end of the video stream (issue 1306)', async () => {
    writeOutput = () => Promise.resolve();

    await expect(new VideoFrameReader().extractFrame('in.mp4', join(dir, 'f.jpeg'), 493.25, options)).rejects.toThrow(
      'No frame at 493.25s',
    );
  });

  it('rejects an empty frame file', async () => {
    writeOutput = (path) => writeFile(path, '');

    await expect(new VideoFrameReader().extractFrame('in.mp4', join(dir, 'f.jpeg'), 1, options)).rejects.toThrow(
      'No frame at 1s',
    );
  });
});
