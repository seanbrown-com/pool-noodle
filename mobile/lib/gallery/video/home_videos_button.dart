import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:url_launcher/url_launcher.dart';

Uri? homeVideosUri(String? endpoint) {
  final uri = Uri.tryParse(endpoint ?? '');
  if (uri == null || !const {'http', 'https'}.contains(uri.scheme) || uri.host.isEmpty || uri.userInfo.isNotEmpty) {
    return null;
  }
  final path = uri.path.replaceFirst(RegExp(r'(/api)?/?$'), '/tv');
  return Uri.parse(uri.origin + path);
}

class HomeVideosButton extends ConsumerWidget {
  const HomeVideosButton({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final uri = homeVideosUri(Store.tryGet(StoreKey.serverEndpoint));
    if (uri == null || ref.watch(readonlyModeProvider)) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: SizedBox(
        width: double.infinity,
        child: FilledButton.tonalIcon(
          icon: const Icon(Icons.live_tv_outlined),
          label: Text(context.t.home_videos),
          onPressed: () async {
            final messenger = ScaffoldMessenger.of(context);
            final error = context.t.home_video_browser_error;
            try {
              if (await launchUrl(uri, mode: LaunchMode.inAppBrowserView)) return;
            } catch (_) {
              // A managed phone may have no browser available.
            }
            if (messenger.mounted) messenger.showSnackBar(SnackBar(content: Text(error)));
          },
        ),
      ),
    );
  }
}
