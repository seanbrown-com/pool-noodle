import { decodeImage, imageDimensions } from '@immich/native-core';
import ffmpeg from 'fluent-ffmpeg';
import { rm, stat } from 'node:fs/promises';
import type { ConfigFFmpegDto } from 'src/dtos/config.dto.js';
import { readFaceGreyscalePixels } from 'src/gallery/utils/image-quality.js';
import type { VideoStreamInfo } from 'src/types.js';
import { BaseConfig, ThumbnailConfig } from 'src/utils/media.js';

/** Short edge of a sampled frame. Well above what the detector uses, and enough for a sharp 250 px crop with room. */
export const VIDEO_FACE_FRAME_SHORT_EDGE = 1440;

/** ffmpeg's scene score above which a keyframe counts as a cut. */
const SCENE_CUT_THRESHOLD = 0.3;

/** Side of the square the face is resized to before measuring sharpness, so faces of any size score alike. */
const SHARPNESS_SIZE = 112;

/** The Laplacian of each pixel in 0..255 around 128, the edge pixels repeated outwards. */
const laplacian = (pixels: Buffer, size: number): Uint8ClampedArray => {
  const output = new Uint8ClampedArray(size * size);
  const at = (x: number, y: number) =>
    pixels[Math.min(Math.max(y, 0), size - 1) * size + Math.min(Math.max(x, 0), size - 1)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      output[y * size + x] = 128 + at(x, y - 1) + at(x - 1, y) + at(x + 1, y) + at(x, y + 1) - 4 * at(x, y);
    }
  }
  return output;
};

/**
ffmpeg and image work for video face sampling (specs/2026-10-31-video-face-frames-design.md), behind one object so the
detector's logic can be tested without either.
*/
export class VideoFrameReader {
  // A probe returns a fresh stream object for each video. Remember a failed decoder only for this pass.
  private readonly softwareOnly = new WeakSet<VideoStreamInfo>();

  constructor(private readonly options: { nvdec?: boolean } = {}) {}

  /**
  Times of hard cuts, from one pass over keyframes only, at a fraction of the cost of a full decode. It finds the
  cuts an encoder marked with a keyframe, which x264 and x265 usually do; a cut it did not mark is left to the
  interval samples.
  */
  findSceneCuts(input: string): Promise<number[]> {
    return new Promise((resolve, reject) => {
      const cuts: number[] = [];
      ffmpeg(input, { niceness: 10 })
        .inputOptions(['-skip_frame', 'nokey'])
        .outputOptions(['-an', '-vf', `select='gt(scene,${SCENE_CUT_THRESHOLD})',showinfo`, '-f', 'null'])
        .output('-')
        .on('stderr', (line: string) => {
          const match = /\bpts_time:\s*([\d.]+)/.exec(line);
          if (match && line.includes('Parsed_showinfo')) {
            cuts.push(Number(match[1]));
          }
        })
        .on('error', (error) => reject(error))
        .on('end', () => resolve(cuts))
        .run();
    });
  }

  /**
  One frame at `timeSeconds`, rotated upright, scaled and tone-mapped with the same filters the video poster uses,
  so an HDR phone video is not washed out.
  */
  async extractFrame(
    input: string,
    output: string,
    timeSeconds: number,
    { ffmpeg: ffmpegConfig, videoStream }: { ffmpeg: ConfigFFmpegDto; videoStream: VideoStreamInfo },
  ): Promise<void> {
    const config = ThumbnailConfig.create({
      ...ffmpegConfig,
      targetResolution: VIDEO_FACE_FRAME_SHORT_EDGE.toString(),
    });
    // BaseConfig's filters are the scale and tone-map steps on their own; ThumbnailConfig's own override adds the
    // poster-picking filters in front of them, which a frame at a chosen time must not have.
    const filters = BaseConfig.prototype.getFilterOptions.call(config, videoStream);
    const { width, height, codecName, pixelFormat } = videoStream;
    const longEdge = Math.max(width, height);
    const useNvdec =
      this.options.nvdec &&
      longEdge >= 1920 &&
      longEdge <= 4096 &&
      (codecName === 'hevc' || codecName === 'h264') &&
      (pixelFormat === 'yuv420p' ||
        pixelFormat === 'yuvj420p' ||
        (codecName === 'hevc' && pixelFormat === 'yuv420p10le')) &&
      !this.softwareOnly.has(videoStream);

    if (useNvdec) {
      try {
        await this.decodeFrame(input, output, timeSeconds, videoStream.index, filters, true);
        return;
      } catch {
        this.softwareOnly.add(videoStream);
        // A failed decoder can leave a partial JPEG at this sample's temporary path.
        await rm(output, { force: true });
      }
    }
    await this.decodeFrame(input, output, timeSeconds, videoStream.index, filters, false);
  }

  private decodeFrame(
    input: string,
    output: string,
    timeSeconds: number,
    streamIndex: number,
    filters: string[],
    hardware: boolean,
  ): Promise<void> {
    // Only offload decoding. Keep rotation, scaling and tone mapping on the existing software filter path.
    const decoder = hardware ? ['-hwaccel', 'cuda', '-threads', '1', '-filter_threads', '1'] : [];
    return new Promise((resolve, reject) => {
      ffmpeg(input, { niceness: this.options.nvdec ? 0 : 10 })
        .inputOptions([...decoder, '-ss', timeSeconds.toFixed(3)])
        .outputOptions([
          '-map',
          `0:${streamIndex}`,
          '-frames:v',
          '1',
          '-q:v',
          '2',
          ...(filters.length > 0 ? ['-vf', filters.join(',')] : []),
        ])
        .output(output)
        .on('error', (error) => reject(error))
        // Past the start of the last frame ffmpeg encodes nothing and still exits 0. The sample and sharpen times are
        // planned within the duration, which ends later: by the last frame's own length, and in a phone video of
        // issue 1306 by 0.13 s of audio after it.
        .on('end', () => {
          stat(output)
            .then(({ size }) => (size > 0 ? resolve() : reject(new Error(`No frame at ${timeSeconds}s`))))
            .catch(() => reject(new Error(`No frame at ${timeSeconds}s, past the end of the video stream`)));
        })
        .run();
    });
  }

  /** Variance of the Laplacian over the face, a standard focus measure: low for a blurred face, high for a sharp one. */
  async measureSharpness(
    framePath: string,
    box: { x1: number; y1: number; x2: number; y2: number },
    frame: { width: number; height: number },
  ): Promise<number> {
    const left = Math.max(0, Math.floor(box.x1));
    const top = Math.max(0, Math.floor(box.y1));
    const width = Math.min(frame.width, Math.ceil(box.x2)) - left;
    const height = Math.min(frame.height, Math.ceil(box.y2)) - top;
    if (width < 2 || height < 2) {
      return 0;
    }

    const region = { x1: left, y1: top, x2: left + width, y2: top + height };
    const data = laplacian(await readFaceGreyscalePixels(framePath, region, frame, SHARPNESS_SIZE), SHARPNESS_SIZE);

    let sum = 0;
    let sumOfSquares = 0;
    for (const value of data) {
      const centred = value - 128;
      sum += centred;
      sumOfSquares += centred * centred;
    }
    const mean = sum / data.length;
    return sumOfSquares / data.length - mean * mean;
  }

  /** One region of a frame as its own JPEG, for tiled detection. */
  async extractTile(
    framePath: string,
    output: string,
    tile: { left: number; top: number; width: number; height: number },
  ): Promise<void> {
    const bitmap = await decodeImage(framePath, { profile: 'srgb', strict: true });
    try {
      await bitmap.save(
        output,
        { format: 'jpeg', quality: 95, progressive: false, effort: 'medium', decodingTier: 0 },
        { crop: tile, steps: [], fit: 'inside' },
      );
    } finally {
      bitmap.close();
    }
  }

  async getDimensions(framePath: string): Promise<{ width: number; height: number }> {
    return imageDimensions(framePath);
  }
}
