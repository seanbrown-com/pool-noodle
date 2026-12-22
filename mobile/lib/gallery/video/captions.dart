import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/gallery/video/caption_track.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/infrastructure/repositories/network.repository.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/asset_viewer/video_player_provider.dart';

final _enabled = StateProvider.autoDispose.family<bool, String>((ref, id) => false);

// The native session handles cookies and the selected server. Never put credentials in the track URL.
final _captions = FutureProvider.autoDispose.family<CaptionTrack?, String>((ref, id) async {
  try {
    final endpoint = Store.get(StoreKey.serverEndpoint);
    final response = await NetworkRepository.client
        .get(Uri.parse('$endpoint/home-videos/$id/cues'))
        .timeout(const Duration(seconds: 15));
    if (response.statusCode != 200 || response.bodyBytes.length > 4 * 1024 * 1024) return null;
    return CaptionTrack.decode(utf8.decode(response.bodyBytes));
  } catch (_) {
    // No companion, signed out or offline. Local video playback is independent.
    return null;
  }
});

class CaptionButton extends ConsumerWidget {
  const CaptionButton({super.key, required this.player});
  final String player;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final asset = ref.watch(assetViewerProvider.select((s) => s.currentAsset));
    final id = asset?.remoteId;
    if (id == null || asset?.id != player || ref.watch(_captions(id)).valueOrNull?.isEmpty != false) {
      return const SizedBox.shrink();
    }
    final on = ref.watch(_enabled(id));
    return IconButton(
      tooltip: on ? context.t.media_chrome.disable_captions : context.t.media_chrome.enable_captions,
      icon: Icon(on ? Icons.closed_caption : Icons.closed_caption_outlined, color: Colors.white),
      onPressed: () => ref.read(_enabled(id).notifier).state = !on,
    );
  }
}

class CaptionLine extends ConsumerWidget {
  const CaptionLine({super.key, required this.player, required this.remoteId});
  final String player;
  final String? remoteId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final id = remoteId;
    if (id == null) return const SizedBox.shrink();
    final track = ref.watch(_captions(id)).valueOrNull;
    if (!ref.watch(_enabled(id)) || track == null) return const SizedBox.shrink();
    final text = ref.watch(videoPlayerProvider(player).select((s) => track.at(s.position.inMilliseconds)));
    if (text == null) return const SizedBox.shrink();
    final controls = ref.watch(assetViewerProvider.select((s) => s.showingControls));
    return Align(
      alignment: Alignment.bottomCenter,
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 0, 16, controls ? 108 : 12),
        child: Text(
          text,
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 18, color: Colors.white, backgroundColor: Colors.black87),
        ),
      ),
    );
  }
}
