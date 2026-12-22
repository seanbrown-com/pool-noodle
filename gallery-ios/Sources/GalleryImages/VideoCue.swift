public struct VideoHeading: Decodable, Sendable {
  public let id: String
  public let title: String
  public let name: String
  public let date: String
  public var subtitle: String { date.isEmpty ? "(\(name))" : "(\(name)) \(date)" }
}

public struct VideoCue: Codable, Sendable {
  public let startMs: Int
  public let endMs: Int
  public let text: String
}

extension Array where Element == VideoCue {
  /// The last cue starting at or before this millisecond, including after a seek.
  public func caption(at ms: Int) -> String? {
    var low = 0, high = count
    while low < high {
      let middle = low + (high - low) / 2
      if self[middle].startMs <= ms {
        low = middle + 1
      } else {
        high = middle
      }
    }
    guard low > 0, ms < self[low - 1].endMs else { return nil }
    return self[low - 1].text
  }
}
