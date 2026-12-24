import { videoRequest } from '#lib/gallery/home-videos/request.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { TreeNode } from '#lib/utils/tree-utils.ts';
import {
  AssetTypeEnum,
  AssetVisibility,
  getUniqueOriginalPaths,
  searchAssets,
  type AssetResponseDto,
} from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

// Use only the viewer's indexed paths. Hide the deployment's mount prefix, but never
// collapse real single-child folders. Each directory needs its own album action.
export function folderTree(paths: string[]) {
  const tree = TreeNode.fromPaths(paths);

  const roots: TreeNode[] = [];
  const add = (node: TreeNode) => {
    if (!node.hasAssets && ['/', '/mnt', '/mnt/home-videos'].includes(node.path)) {
      for (const child of node.children) add(child);
    } else {
      roots.push(node);
    }
  };
  for (const node of tree.children) add(node);
  const trail = (path: string) => {
    const node = tree.traverse(path);
    if (!path || node.path !== path) return [];
    const chain = [...node.parents, node];
    return chain.slice(chain.findIndex((entry) => roots.includes(entry)));
  };
  return { roots, trail };
}

export const foldersQuery = (revision: number) =>
  queryOptions({
    queryKey: [...QueryKeys.folderPaths(), 'poolnoodle', revision],
    queryFn: ({ signal }) => getUniqueOriginalPaths(videoRequest(signal)),
    select: folderTree,
    gcTime: 0,
    retry: false,
  });

export const onlineVideos = {
  type: { eq: AssetTypeEnum.Video },
  visibility: { eq: AssetVisibility.Timeline },
  isOffline: { eq: false },
};

export function directoryFilter(path: string, recursive = false) {
  if (!path) throw new Error('No video folder selected');
  const prefix = path.endsWith('/') ? path : path + '/';
  const startsWith = prefix.replaceAll(/[\\%_]/g, String.raw`\$&`);
  return { startsWith, ...(!recursive && { notLike: startsWith + '%/%' }) };
}

// Search patterns are case and accent insensitive. Do a literal boundary check too so
// that /Lake, /lake and /Lakes never borrow each other's recordings.
export function inFolder(asset: AssetResponseDto, path: string, recursive = false) {
  const prefix = path.endsWith('/') ? path : path + '/';
  const relative = asset.originalPath?.startsWith(prefix) && asset.originalPath.slice(prefix.length);
  return (
    !!relative &&
    (recursive || !relative.includes('/')) &&
    asset.type === AssetTypeEnum.Video &&
    asset.visibility === AssetVisibility.Timeline &&
    !asset.isOffline &&
    !asset.isTrashed
  );
}

export async function folderVideoIds(path: string, recursive: boolean, signal: AbortSignal) {
  const ids = new Set<string>();
  const filter = { ...onlineVideos, originalPath: directoryFilter(path, recursive) };
  let cursor: string | undefined;
  do {
    const { assets } = await searchAssets({ metadataSearchDto: { filter, size: 1000, cursor } }, videoRequest(signal));
    for (const asset of assets.items) {
      if (inFolder(asset, path, recursive)) ids.add(asset.id);
    }
    cursor = assets.nextCursor ?? undefined;
  } while (cursor);
  return [...ids];
}
