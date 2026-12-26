import { DummyDriver, Kysely, SqliteAdapter, SqliteIntrospector, SqliteQueryCompiler } from 'kysely';
import { CLS_REQ, ClsServiceManager } from 'nestjs-cls';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { withHomeVideos } from 'src/gallery/utils/home-videos.js';
import type { DB } from 'src/schema/index.js';
import { searchAssetBuilderWithLocalTaken } from 'src/utils/asset-filter.js';
import { searchAssetBuilderLegacy } from 'src/utils/database.js';

describe('PoolNoodle video selection', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE asset (id TEXT, ownerId TEXT DEFAULT 'me', type TEXT DEFAULT 'VIDEO',
      duration INTEGER, visibility TEXT DEFAULT 'timeline', isOffline INTEGER DEFAULT 0,
      deletedAt TEXT, livePhotoVideoId TEXT);
    CREATE TABLE asset_exif (assetId TEXT, livePhotoCID TEXT);
    INSERT INTO asset (id,duration) VALUES ('clip',2000),('motion',3000),('unpaired',5000),
      ('grouped',5001),('missing',NULL),('blank',3100),('linked',7000);
    INSERT INTO asset_exif VALUES ('motion','CID'),('unpaired','UUID'),('grouped','UUID'),
      ('missing','CID'),('blank','');
    INSERT INTO asset (id,type,livePhotoVideoId) VALUES ('still','IMAGE','linked');
    INSERT INTO asset (id,ownerId) VALUES ('inaccessible','other');
    INSERT INTO asset (id,visibility) VALUES ('hidden','archive');
    INSERT INTO asset (id,isOffline) VALUES ('offline',1);
  `);
  const kysely = new Kysely<DB>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });
  afterAll(() => db.close());

  function ids(header?: string, source: 'direct' | 'map' | 'search' = 'direct') {
    const cls = ClsServiceManager.getClsService();
    return cls.run(() => {
      cls.set(CLS_REQ, { headers: { 'x-poolnoodle-web': header } });
      const queries = {
        direct: () => kysely.selectFrom('asset').$call(withHomeVideos),
        map: () => searchAssetBuilderLegacy(kysely, {}),
        search: () => searchAssetBuilderWithLocalTaken(kysely, {}),
      };
      const { sql, parameters } = queries[source]()
        .where('asset.ownerId', '=', 'me')
        .select('asset.id')
        .orderBy('asset.id')
        .compile();
      // SQLite uses integer booleans.
      return db
        .prepare(sql)
        .all(...parameters.map((value) => (typeof value === 'boolean' ? Number(value) : String(value))))
        .map((row) => row.id);
    });
  }

  it('keeps real short videos, skips identified motion companions and filters before paging', () => {
    expect(ids('1')).toEqual(['blank', 'clip', 'grouped']);
  });
  it.each(['map', 'search'] as const)('applies the same opt-in scope to legacy %s requests', (source) => {
    expect(ids('1', source)).toEqual(['blank', 'clip', 'grouped']);
    expect(ids(undefined, source)).toEqual(ids());
  });
  it.each([undefined, '0', 'true'])('leaves ordinary Immich and native requests alone (%s)', (header) => {
    expect(ids(header)).toEqual([
      'blank',
      'clip',
      'grouped',
      'hidden',
      'linked',
      'missing',
      'motion',
      'offline',
      'still',
      'unpaired',
    ]);
  });
});
