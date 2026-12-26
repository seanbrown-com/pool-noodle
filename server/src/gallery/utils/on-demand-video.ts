import type { ConfigFFmpegDto } from 'src/dtos/config.dto.js';
import { AudioCodec, HlsVideoResolution, TranscodePolicy, VideoCodec, VideoContainer } from 'src/enum.js';
import type { VideoStreamRepository } from 'src/repositories/video-stream.repository.js';

type Policy = Pick<
  ConfigFFmpegDto,
  'transcode' | 'acceptedVideoCodecs' | 'acceptedAudioCodecs' | 'acceptedContainers' | 'realtime'
>;
type Movie = {
  id: string;
  originalPath: string;
  videoStream: { codecName: string | null; pixelFormat: string };
  audioStream?: { codecName: string | null } | null;
  format: { isFragmented: boolean };
  files: { isEdited: boolean }[];
};

// Skip the whole job, including Immich's cleanup branch. A policy change must never
// unlink a previously generated fallback or an edit during a rescan.
export async function preferOnDemandVideo(
  movie: Movie,
  config: Policy,
  streams: Pick<VideoStreamRepository, 'getForMainPlaylist'>,
) {
  if (
    process.env.POOLNOODLE_DIRECT_HEVC !== '1' ||
    config.transcode !== TranscodePolicy.Required ||
    !config.realtime.enabled ||
    !config.realtime.videoCodecs.includes(VideoCodec.H264) ||
    !config.realtime.resolutions.includes(HlsVideoResolution.p480) ||
    !config.acceptedVideoCodecs.includes(VideoCodec.Hevc) ||
    !config.acceptedContainers.includes(VideoContainer.Mov)
  ) {
    return false;
  }

  if (
    !movie.originalPath.startsWith('/mnt/home-videos/') ||
    !movie.originalPath.toLowerCase().endsWith('.mov') ||
    movie.videoStream.codecName !== VideoCodec.Hevc ||
    movie.videoStream.pixelFormat !== 'yuv420p10le' ||
    movie.format.isFragmented ||
    movie.files.some((file) => file.isEdited) ||
    (movie.audioStream && !config.acceptedAudioCodecs.includes(movie.audioStream.codecName as AudioCodec))
  ) {
    return false;
  }

  const metadata = await streams.getForMainPlaylist(movie.id);
  return (
    !!metadata &&
    metadata.packets.outputFrames > 0 &&
    metadata.packets.totalDuration > 0 &&
    metadata.packets.packetCount > 0 &&
    metadata.packets.keyframePts.length > 0 &&
    (metadata.videoStream.timeBase ?? 0) > 0 &&
    (metadata.videoStream.timeBaseNum ?? 0) > 0
  );
}
