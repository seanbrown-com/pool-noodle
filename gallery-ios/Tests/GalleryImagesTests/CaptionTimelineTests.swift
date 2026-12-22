import Foundation
import GalleryImages
import Testing

struct CaptionTimelineTests {
  struct Fixture: Decodable {
    var heading: VideoHeading
    var subtitle: String
    var cues: [VideoCue]
    var positions: [Int]
    var expected: [String?]
  }

  @Test func gapsBoundariesAndSeekingBack() throws {
    let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().deletingLastPathComponent()
    let data = try Data(contentsOf: repo.appendingPathComponent("gallery-android/fixtures/actions/video-captions.json"))
    let f = try JSONDecoder().decode(Fixture.self, from: data)
    #expect(f.heading.title == "First swim")
    #expect(f.heading.subtitle == f.subtitle)
    #expect(f.positions.map { f.cues.caption(at: $0) } == f.expected)
  }
}
