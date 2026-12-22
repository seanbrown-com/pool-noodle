import 'dart:convert';

class VideoHeading {
  const VideoHeading(this.title, this.subtitle);
  final String title;
  final String subtitle;

  static VideoHeading? decode(String body, String id) {
    if (jsonDecode(body) case {
      'id': String key,
      'title': String title,
      'name': String name,
      'date': String date,
    }) {
      if (key == id && title.trim().isNotEmpty) {
        return VideoHeading(title.trim(), '($name) $date'.trim());
      }
    }
    return null;
  }
}

typedef _Cue = ({int start, int end, String text});

class CaptionTrack {
  const CaptionTrack._(this._cues);
  final List<_Cue> _cues;
  bool get isEmpty => _cues.isEmpty;

  factory CaptionTrack.decode(String body) {
    final rows = jsonDecode(body) as List;
    final cues = <_Cue>[];
    for (final row in rows) {
      if (row case {
        'startMs': int start,
        'endMs': int end,
        'text': String text,
      }) {
        if (start >= 0 && end > start && text.trim().isNotEmpty) {
          cues.add((start: start, end: end, text: text));
        }
      }
    }
    cues.sort((a, b) => a.start.compareTo(b.start));
    return CaptionTrack._(cues);
  }

  String? at(int ms) {
    int lo = 0;
    int hi = _cues.length;
    while (lo < hi) {
      final mid = (lo + hi) ~/ 2;
      if (_cues[mid].start <= ms) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo > 0 && ms < _cues[lo - 1].end ? _cues[lo - 1].text : null;
  }
}
