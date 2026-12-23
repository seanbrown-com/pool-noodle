import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/gallery/video/home_videos_button.dart';

void main() {
  test('Home videos preserves the active server and never includes credentials', () {
    expect(homeVideosUri('http://10.0.2.2:2284/api/').toString(), 'http://10.0.2.2:2284/tv');
    expect(homeVideosUri('https://video.example/family/api?q=secret#part').toString(), 'https://video.example/family/tv');
    expect(homeVideosUri('https://user:password@video.example/api'), isNull);
    expect(homeVideosUri('file:///api'), isNull);
    expect(homeVideosUri(null), isNull);
  });
}
