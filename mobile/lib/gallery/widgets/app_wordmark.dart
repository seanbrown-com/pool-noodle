import 'package:flutter/material.dart';
import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/widgets/common/immich_logo.dart';

/// Keep the same title width when the sync and sort controls appear.
class AppWordmark extends StatelessWidget {
  const AppWordmark({super.key});

  @override
  Widget build(BuildContext context) => AnimatedOpacity(
    opacity: IconTheme.of(context).opacity ?? 1,
    duration: kThemeChangeDuration,
    child: SizedBox(
      width: 148,
      height: 43,
      child: FittedBox(
        fit: BoxFit.scaleDown,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const ImmichLogo(size: 32),
            const SizedBox(width: 6),
            Text(
              kAppTitle,
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: context.primaryColor, letterSpacing: -0.6),
            ),
          ],
        ),
      ),
    ),
  );
}
