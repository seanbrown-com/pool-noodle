import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/gallery/video/caption_track.dart';

void main() {
  test('the video title keeps the filename before the local date', () {
    final file = File(
      '../gallery-android/fixtures/actions/video-captions.json',
    );
    final fixture = jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
    final heading = VideoHeading.decode(jsonEncode(fixture['heading']), '123');
    expect(heading?.title, 'First swim');
    expect(heading?.subtitle, fixture['subtitle']);
    expect(
      VideoHeading.decode(jsonEncode(fixture['heading']), 'other'),
      isNull,
    );
  });
  test('captions follow seeks, clear in gaps and end at the cue boundary', () {
    final file = File(
      '../gallery-android/fixtures/actions/video-captions.json',
    );
    final fixture = jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
    final track = CaptionTrack.decode(jsonEncode(fixture['cues']));
    expect(
      (fixture['positions'] as List).cast<int>().map(track.at).toList(),
      fixture['expected'],
    );
  });
}
