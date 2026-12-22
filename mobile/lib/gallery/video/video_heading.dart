import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/gallery/video/caption_track.dart';
import 'package:immich_mobile/infrastructure/repositories/network.repository.dart';

final _heading = FutureProvider.autoDispose.family<VideoHeading?, String>((
  ref,
  id,
) async {
  try {
    final endpoint = Store.get(StoreKey.serverEndpoint);
    final response = await NetworkRepository.client
        .get(Uri.parse('$endpoint/home-videos/$id/title'))
        .timeout(const Duration(seconds: 10));
    if (response.statusCode == 200 && response.bodyBytes.length <= 8192) {
      return VideoHeading.decode(utf8.decode(response.bodyBytes), id);
    }
  } catch (_) {
    // Older servers and offline assets keep the original date and time.
  }
  return null;
});

class VideoHeadingBar extends ConsumerWidget {
  const VideoHeadingBar({super.key, required this.id, required this.fallback});

  final String? id;
  final Widget fallback;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final key = id;
    if (key == null) return fallback;
    final heading = ref.watch(_heading(key)).valueOrNull;
    if (heading == null) return fallback;
    final theme = Theme.of(context).textTheme;
    return Semantics(
      label: '${heading.title}, ${heading.subtitle}',
      excludeSemantics: true,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            child: Text(
              heading.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: theme.labelLarge?.copyWith(color: Colors.white),
            ),
          ),
          Flexible(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                heading.subtitle,
                style: theme.labelMedium?.copyWith(color: Colors.white70),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
