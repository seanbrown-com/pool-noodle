import type { Request } from 'express';
import type { SelectQueryBuilder } from 'kysely';
import { CLS_REQ, ClsServiceManager } from 'nestjs-cls';
import { AssetType, AssetVisibility } from 'src/enum.js';
import type { DB } from 'src/schema/index.js';

// PoolNoodle web and TV opt into a narrower result set. Keep all existing ownership, space and
// visibility checks in the caller. In particular, never change the source asset or its albums.
export function withHomeVideos<O>(query: SelectQueryBuilder<DB, 'asset', O>) {
  const request = ClsServiceManager.getClsService().get<Request | undefined>(CLS_REQ);
  // GETs for folder paths, timeline buckets and map markers share URLs with ordinary Immich.
  if (request?.method === 'GET' && !request.res?.headersSent) {
    request.res?.vary('X-PoolNoodle-Web');
  }
  if (request?.headers?.['x-poolnoodle-web'] !== '1') {
    return query;
  }

  return (
    query
      .where('asset.type', '=', AssetType.Video)
      .where('asset.visibility', '=', AssetVisibility.Timeline)
      .where('asset.isOffline', '=', false)
      .where('asset.deletedAt', 'is', null)
      // The link lives on the still, so isMotion=false on a video would miss it.
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('asset as still')
              .select('still.id')
              .whereRef('still.livePhotoVideoId', '=', 'asset.id')
              .whereRef('still.ownerId', '=', 'asset.ownerId')
              .where('still.deletedAt', 'is', null),
          ),
        ),
      )
      // Video-only external libraries often lack the HEIC. Immich still extracts the pairing
      // identifier from the MOV. Keep ordinary short clips and longer videos with group metadata.
      .where((eb) =>
        eb.or([
          eb('asset.duration', '>', 5000),
          eb.not(
            eb.exists(
              eb
                .selectFrom('asset_exif as motion')
                .select('motion.assetId')
                .whereRef('motion.assetId', '=', 'asset.id')
                .where('motion.livePhotoCID', 'is not', null)
                .where('motion.livePhotoCID', '!=', ''),
            ),
          ),
        ]),
      )
  );
}
