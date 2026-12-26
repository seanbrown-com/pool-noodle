import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioCodec, HlsVideoResolution, TranscodePolicy, VideoCodec, VideoContainer } from 'src/enum.js';
import { preferOnDemandVideo } from 'src/gallery/utils/on-demand-video.js';

const config = {
  transcode: TranscodePolicy.Required,
  acceptedVideoCodecs: [VideoCodec.Hevc],
  acceptedAudioCodecs: [AudioCodec.Aac],
  acceptedContainers: [VideoContainer.Mov],
  realtime: { enabled: true, videoCodecs: [VideoCodec.H264], resolutions: [HlsVideoResolution.p480] },
};
const movie = {
  id: 'abc',
  originalPath: '/mnt/home-videos/user/IMG_123.MOV',
  videoStream: { codecName: 'hevc', pixelFormat: 'yuv420p10le' },
  audioStream: { codecName: 'aac' },
  format: { isFragmented: false },
  files: [{ isEdited: false }],
};
const streams = { getForMainPlaylist: vi.fn() };
describe('on-demand home video conversion', () => {
  beforeEach(() => {
    vi.stubEnv('POOLNOODLE_DIRECT_HEVC', '1');
    streams.getForMainPlaylist.mockReset().mockResolvedValue({
      videoStream: { timeBase: 600, timeBaseNum: 1 },
      packets: { outputFrames: 30, packetCount: 30, keyframePts: [0], totalDuration: 600 },
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('skips conversion without removing existing fallbacks', async () => {
    expect(await preferOnDemandVideo(movie, config, streams)).toBe(true);
    expect(await preferOnDemandVideo({ ...movie, files: [] }, config, streams)).toBe(true);
    expect(streams.getForMainPlaylist).toHaveBeenCalledWith(movie.id);
  });
  it('leaves other deployments unchanged', async () => {
    vi.stubEnv('POOLNOODLE_DIRECT_HEVC', undefined);
    expect(await preferOnDemandVideo(movie, config, streams)).toBe(false);
  });
  it('requires streaming metadata', async () => {
    streams.getForMainPlaylist.mockResolvedValue(undefined);
    expect(await preferOnDemandVideo(movie, config, streams)).toBe(false);
  });
  it.each([
    { originalPath: '/data/upload/movie.mov' },
    { originalPath: '/mnt/home-videos/movie.mkv' },
    { videoStream: { codecName: 'hevc', pixelFormat: 'yuv422p10le' } },
    { videoStream: { codecName: 'h264', pixelFormat: 'yuv420p10le' } },
    { audioStream: { codecName: 'ac3' } },
    { files: [{ isEdited: true }] },
    { format: { isFragmented: true } },
  ])('preserves normal processing for %j', async (patch) => {
    expect(await preferOnDemandVideo({ ...movie, ...patch }, config, streams)).toBe(false);
    expect(streams.getForMainPlaylist).not.toHaveBeenCalled();
  });
  it.each([
    { transcode: TranscodePolicy.All },
    { transcode: TranscodePolicy.Bitrate },
    { acceptedVideoCodecs: [] },
    { acceptedContainers: [] },
    { realtime: { ...config.realtime, enabled: false } },
    { realtime: { ...config.realtime, videoCodecs: [] } },
  ])('respects policy %j', async (patch) => {
    expect(await preferOnDemandVideo(movie, { ...config, ...patch }, streams)).toBe(false);
  });
});
